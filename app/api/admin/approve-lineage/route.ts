// סנכרון צבע צומת הדורות עם סטטוס המשפחה: אישור משפחה → הצומת של הנרשם
// (וכל אבותיו ה"ממתינים" שהוא הוסיף) הופכים ל"מאומת" (ירוק). סטטוס אחר → חזרה ל"ממתין".
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { syncChildrenOfBeneficiary } from '@/lib/lineageFamilyChildren'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { guardDowngrade } from '@/lib/lineageStatusGuard'
import { previewUnifiedApproval, runUnifiedApproval } from '@/lib/lineageApproveUnified'

export const dynamic = 'force-dynamic'

// 🔴 (13.12) התצוגה המקדימה והאישור עוברים דרך האישור האחיד (lib/lineageApproveUnified):
// אותה חלונית, אותם כללים ואותה תוצאה כמו בעץ החדש. נשארו כאן השדות הישנים
// (chain, ancestors, merges) כדי שהמסך הקיים ימשיך לעבוד.
export async function GET(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const beneficiaryId = request.nextUrl.searchParams.get('beneficiaryId') ?? ''
  if (!beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const p = await previewUnifiedApproval(admin, { beneficiaryId }, { isAdmin: staff.role === 'admin' })
  return NextResponse.json({
    ...p,
    hasNode: !!p.startId,
    chain: p.steps,
    ancestors: p.steps.filter(s => !s.isSelf).length,
    isAdmin: staff.role === 'admin',
  })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  let body: { beneficiaryId?: string; approved?: boolean; acceptMerges?: unknown; confirmOutside?: unknown }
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

  // אישור: האישור האחיד — הנרשם וכל מי שמעליו, כפילויות בשרשרת מתאחדות, דורות
  // 2–5 נכנסים לקובץ המאושר, ובסוף שחרור מבדיקה מעמיקה. ⚠️ (13.12) דור שנפסל
  // בשרשרת חוסם (עד כה הכרטסת אישרה גם אותו), ואב מחוץ לקובץ — מנהל בלבד.
  const accept = Array.isArray(body.acceptMerges) ? body.acceptMerges.filter((x): x is string => typeof x === 'string') : []
  const { data: who } = await admin.from('beneficiaries').select('full_name, family_name').eq('id', beneficiaryId).maybeSingle()
  const w = who as { full_name?: string | null; family_name?: string | null } | null
  const run = await runUnifiedApproval(admin, { beneficiaryId }, {
    userId: staff.userId, isAdmin: staff.role === 'admin', accept, confirmOutside: body.confirmOutside === true,
    from: 'beneficiary', beneficiaryId, selfName: [w?.full_name, w?.family_name].filter(Boolean).join(' '),
  })
  if (!run.ok && run.code !== 'already') {
    return NextResponse.json({ error: run.error, code: run.code, plan: run.plan }, { status: run.code === 'failed' ? 500 : 409 })
  }
  const updated = run.approved.length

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

  return NextResponse.json({ ok: true, updated, merged: run.merged, batchId: run.batchId, released: run.after?.released ?? 0, children })
}
