// סנכרון צבע צומת הדורות עם סטטוס המשפחה: אישור משפחה → הצומת של הנרשם
// (וכל אבותיו ה"ממתינים" שהוא הוסיף) הופכים ל"מאומת" (ירוק). סטטוס אחר → חזרה ל"ממתין".
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { syncChildrenOfBeneficiary } from '@/lib/lineageFamilyChildren'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { guardDowngrade } from '@/lib/lineageStatusGuard'
import { planSmartApproval } from '@/lib/lineageSmartApprove'
import { loadSmartInputs, runSmartApproval } from '@/lib/lineageSmartApproveRun'
import { logActivity } from '@/lib/activityLog'
import { ACTION_APPROVED } from '@/lib/lineageNewTree'

export const dynamic = 'force-dynamic'

/**
 * טוען את העץ ומחזיר את "האישור החכם": מה יאושר ומה יאוחד אם יאושר הנרשם.
 *
 * 🔴 אותה planSmartApproval משמשת את התצוגה המקדימה ואת הביצוע
 * (runSmartApproval מחשב אותה מחדש) — מה שהמנהל רואה הוא מה שקורה.
 */
async function loadPlan(admin: NonNullable<ReturnType<typeof getServiceClient>>, beneficiaryId: string, isAdmin: boolean) {
  const { data: ben } = await admin.from('beneficiaries')
    .select('lineage_node_id').eq('id', beneficiaryId).maybeSingle()
  const nodeId = (ben as { lineage_node_id?: string | null } | null)?.lineage_node_id ?? null
  if (!nodeId) return { nodeId: null, plan: null }
  const { nodes, notDup } = await loadSmartInputs(admin)
  return { nodeId, plan: planSmartApproval(nodes, nodeId, notDup, { isAdmin }) }
}

// ─────────────────────────────────────────────────────────────────────────────
// תצוגה מקדימה — מה יאושר, לפני שמאשרים.
//
// ⚠️ אישור נרשם מאמת גם את כל אבותיו הממתינים, וזו פעולה רחבה בהרבה ממה
// שהכפתור מרמז. המנהל צריך לראות את הרשימה המלאה, לפי סדר הדורות, *לפני*
// הלחיצה — ולא לגלות בדיעבד שצבע חצי ענף.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const beneficiaryId = request.nextUrl.searchParams.get('beneficiaryId') ?? ''
  if (!beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { nodeId, plan } = await loadPlan(admin, beneficiaryId, staff.role === 'admin')
  const chain = plan?.steps ?? []
  return NextResponse.json({
    hasNode: !!nodeId,
    chain,
    // כמה מהם אבות ולא הנרשם עצמו — זה המספר שמפתיע, ולכן הוא מוחזר בנפרד.
    ancestors: chain.filter(s => !s.isSelf).length,
    // כפילויות על השרשרת: auto מתאחדות לבד, השאר מחכות לסימון בחלונית.
    merges: plan?.merges ?? [],
    mergedTotal: plan?.mergedTotal ?? 0,
  })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  let body: { beneficiaryId?: string; approved?: boolean; acceptMerges?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  const beneficiaryId = String(body.beneficiaryId ?? '')
  const approved = !!body.approved
  if (!beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data: ben } = await admin.from('beneficiaries').select('lineage_node_id').eq('id', beneficiaryId).maybeSingle()
  const nodeId = ben?.lineage_node_id as string | null | undefined
  if (!nodeId) return NextResponse.json({ ok: true, updated: 0 }) // אין צומת מקושר — אין מה לעדכן

  if (!approved) {
    // החזרת הצומת של הנרשם בלבד ל"ממתין" (לא נוגעים באבות שעשויים להיות משותפים)
    // 🔴 (02.12) אלא אם הצומת עצמו הוא אב משותף: נרשם שמקושר בטעות לצומת של
    // דור 2–5 מהקובץ המאושר, או לצומת שיש מתחתיו מאושרים, היה מנתק בלחיצה אחת
    // ענף שלם מהבורר (הכתב סופר: 220 צמתים). ביטול הזכאות של המשפחה לא תלוי בזה.
    const blocked = await guardDowngrade(admin, [nodeId], 'pending')
    if (blocked.length) {
      console.warn('[approve-lineage] צומת משותף לא הוחזר לממתין:', blocked[0].name, blocked[0].reason)
      return NextResponse.json({ ok: true, updated: 0, keptVerified: blocked[0].name })
    }
    await admin.from('lineage_nodes').update({ status: 'pending' }).eq('id', nodeId).then(undefined, () => {})
    invalidateLineageCache()
    return NextResponse.json({ ok: true, updated: 1 })
  }

  // אישור: "האישור החכם" — מאחדים כפילויות על השרשרת (רמה A לבד, השאר רק
  // כשסומנו בחלונית), ואז מאמתים את הצומת של הנרשם וכל אבותיו הממתינים.
  // ⚠️ allowRejected: מכרטסת המשפחה גם צומת שנדחה בעבר מתאשר — כך היה תמיד.
  const accept = Array.isArray(body.acceptMerges) ? body.acceptMerges.filter((x): x is string => typeof x === 'string') : []
  const run = await runSmartApproval(admin, {
    startNodeId: nodeId, userId: staff.userId, isAdmin: staff.role === 'admin', accept, source: 'staff', allowRejected: true,
  })
  if (!run.ok) console.error('[approve-lineage] smart approval failed:', run.error)
  const updated = run.approved.length
  if (updated || run.merged) {
    const { data: who } = await admin.from('beneficiaries').select('full_name, family_name').eq('id', beneficiaryId).maybeSingle()
    const w = who as { full_name?: string | null; family_name?: string | null } | null
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_APPROVED, entityType: 'lineage_node', entityId: run.plan.selfId ?? nodeId,
      details: {
        batchId: run.batchId, selfId: run.plan.selfId ?? nodeId, selfName: `${w?.full_name ?? ''} ${w?.family_name ?? ''}`.trim(),
        ids: run.approved, count: updated, merged: run.merged, movedFamilies: run.movedFamilies, beneficiaryId, from: 'beneficiary',
      },
    })
  }

  // ── הילדים שהמשפחה הזינה נכנסים לעץ כמאושרים ──
  // ⚠️ החיסכון האמיתי: היחוס של הילדים *הוא* היחוס של המשפחה שאושרה כעת, ואין
  // סיבה לאשר כל אחד מהם שוב כשיבוא להירשם. משנכנסו לעץ כמאושרים הם מופיעים
  // ברשימת הבחירה, הנרשם בוחר את עצמו במקום ליצור רשומה חדשה, וכשמשפחתו שלו
  // תאושר — גם ילדיו ייכנסו כמאושרים, וכן הלאה.
  // best-effort: כשל כאן לא הופך את האישור עצמו לכושל.
  let children = { created: 0, verified: 0, linked: 0 }
  try {
    children = (await syncChildrenOfBeneficiary(admin, beneficiaryId)) ?? children
    // ⚠️ "ממתינים" ולא "אושרו": הסנכרון אינו מאשר איש. ראו syncApprovedFamilyChildren.
    if (children.created || children.linked) {
      console.log(`[approve-lineage] ${beneficiaryId} → ${children.created} ילדים נוספו לעץ כממתינים, ${children.linked} קושרו לצומת קיים`)
    }
  } catch (e) {
    console.error('[approve-lineage] children sync failed:', e)
  }

  return NextResponse.json({ ok: true, updated, merged: run.merged, batchId: run.batchId, children })
}
