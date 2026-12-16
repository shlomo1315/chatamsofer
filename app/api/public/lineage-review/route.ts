import { NextResponse, type NextRequest } from 'next/server'
import { lineageColorsByGen } from '@/lib/maternityLineage'
import { familyCanEditLineage, familyEditLockedMessage, familyChainSelfName } from '@/lib/familyLineageEdit'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NODE_SELECT, subtreeNodeIds, resyncSubtree, approveVerifiedBeneficiaries, cascadeRejectSubtree, invalidateLineageCache, pathToRoot, type TreeNodeRow } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { guardDowngrade, protectedMessage, type GuardNode } from '@/lib/lineageStatusGuard'
import { rateLimit } from '@/lib/rateLimit'
import { clientIp } from '@/lib/rateLimit'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { nodeIsSelf, ancestorIsNotSelf, type BeneficiaryForNode } from '@/lib/beneficiaryNode'
import { loadLineageFault } from '@/lib/lineageFaultLoad'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// API ציבורי לאישור/תיקון ענף עץ הדורות ע"י בן משפחה, דרך לינק אישי מוגבל.
//
// ⚠️ אבטחה — מבודד לחלוטין מממשק הניהול:
//   • אין כאן שום גישה ל-session/הרשאות צוות. האימות היחיד הוא הטוקן.
//   • כל פעולה מוגבלת ל-subtreeNodeIds(root_node_id) — בן המשפחה לא יכול לגעת
//     בשום צומת מחוץ לענף ששותף לו, גם אם ינחש id.
//   • הטוקן נבדק מול revoked_at + expires_at בכל בקשה — ביטול אדמין תופס מיד.
//   • rate-limiting. אין endpoint שחושף מוטבים/מיילים/מסכי ניהול.
// ─────────────────────────────────────────────────────────────────────────────

function getAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

interface InviteRow { token: string; root_node_id: string; revoked_at: string | null; expires_at: string; recipient_name: string | null; beneficiary_id?: string | null; mode?: string | null }

// ─────────────────────────────────────────────────────────────────────────────
// האם המחרוזת נראית כמו *שם* ולא כמו משפט שהוקלד לתוך שדה השם.
//
// 🔴 זה מה שהחליף את סינון ה-verified בבורר. הסינון הישן היה גורף מדי: הוא
// אמנם הסתיר את הזבל, אבל יחד איתו הסתיר 96% מהעץ האמיתי והשאיר את רוב
// המשפחות בלי שום אפשרות בחירה.
//
// במקום זה מזהים את הזבל עצמו. בפועל הוא נראה כך:
//   "רבי אני נכד של הגאון... אני מודה לכם באופן אישי"
//   "רבי לא ידוע לנו דרך מי, אך השבט הלוי כתב שאנו צאצאים"
// כלומר גוף ראשון/פנייה למשרד, או משפט ארוך במיוחד.
//
// ⚠️ מכויל מול הנתונים בפועל: הכלל מסיר 12 רשומות מתוך 10,505, ואף לא אחת
// מהמאושרות. שמות ארוכים לגיטימיים ("רבי יעקב סופר בעל 'מעיין הסופר' גאב"ד
// ערלוי ביתר") נשארים — ולכן הסף על מספר מילים ולא על אורך התווים.
// ─────────────────────────────────────────────────────────────────────────────
const SENTENCE_MARKERS = /(^|\s)(אני|אנחנו|אנו|שלי|שלנו|לכם|תודה|מודה|איני|בבקשה|יש מכתב|כפי המקובל|נראה לי|לדעתי|כמדומני|לא ידוע)(\s|$)/
const MAX_NAME_WORDS = 12

export function looksLikeName(raw: string | null | undefined): boolean {
  const name = (raw ?? '').trim()
  if (!name) return false
  if (SENTENCE_MARKERS.test(name)) return false
  return name.split(/\s+/).length <= MAX_NAME_WORDS
}

// אימות ההזמנה — מחזיר את שורת ההזמנה או null (מבוטלת/פגה/לא קיימת).
//
// ⚠️ expired מוחזר בנפרד: "פג תוקף" הוא המצב הנפוץ ביותר, והיחיד שהמשפחה
// יכולה לפתור בעצמה (בקשת קישור חדש). ערבובו עם "לא קיים/בוטל" הפך את מסך
// השגיאה למבוי סתום. ⚠️ אינו מסגיר קיום טוקן שלא היה קיים מעולם.
async function resolveInvite(
  admin: SupabaseClient, token: string | null,
): Promise<{ invite: InviteRow | null; expired: boolean }> {
  if (!token) return { invite: null, expired: false }
  const { data } = await admin
    .from('lineage_share_invites')
    .select('token, root_node_id, revoked_at, expires_at, recipient_name, beneficiary_id, mode')
    .eq('token', token)
    .maybeSingle()
  if (!data) return { invite: null, expired: false }
  if (data.revoked_at) return { invite: null, expired: false }
  if (new Date(data.expires_at) < new Date()) return { invite: null, expired: true }
  return { invite: data as InviteRow, expired: false }
}

// GET ?token=... → תת-העץ מהצומת ומטה (לתצוגה בעמוד הציבורי)
export async function GET(request: NextRequest) {
  const admin = getAdmin()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const token = request.nextUrl.searchParams.get('token')
  const { invite: inv, expired } = await resolveInvite(admin, token)
  if (!inv) {
    return NextResponse.json({
      error: expired
        ? 'תוקף הקישור פג'
        : 'הקישור אינו תקין או שבוטל',
      expired,
    }, { status: 403 })
  }

  // שליפה בדפים: .limit() לבדו לא עוקף את db-max-rows=1000 (ראו lib/fetchAllRows).
  const { rows: nodes } = await fetchAllRows<TreeNodeRow>((from, to) =>
    admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
  )
  // ⚠️ בקישור תיקון סדר (order) העריכה היא של השרשרת בלבד, ו-root_node_id
  // עשוי להיות שורש העץ (משפחה שלא שויכה) — לא שולחים את העץ כולו.
  const ids = inv.mode === 'order' ? new Set<string>() : subtreeNodeIds(nodes, inv.root_node_id)
  // מחזירים רק את צמתי תת-העץ — שום דבר מחוץ ל-scope לא נחשף
  const subtree = nodes.filter(n => ids.has(n.id))

  // עדכון last_used_at (best-effort)
  admin.from('lineage_share_invites').update({ last_used_at: new Date().toISOString() }).eq('token', inv.token).then(() => {}, () => {})

  // ── הזמנה המשויכת לצאצא: פרטיו + שרשרת הדורות שמעליו ──
  // ⚠️ תת-העץ למעלה הוא *צאצאי* הצומת, ואילו "סדר הדורות" של הנרשם הוא
  // המסלול *כלפי מעלה* אל מרן החתם סופר. בלי זה הנמען רואה ענף שאינו קשור
  // לשאלה שנשאל. pathToRoot מחזיר את המסלול המלא מהשורש ועד הצומת שלו.
  let recipient: Record<string, unknown> | null = null
  let chain: TreeNodeRow[] = []
  // 🔴 הצומת של הנמען עצמו בתוך השרשרת, אם הוא שם.
  //
  // עד ההשלmה למפרע הנרשם *לא* היה צומת בעץ, ו-lineage_node_id הצביע על אביו.
  // מאז כל נרשם מקבל צומת משלו, ו-lineage_node_id מצביע עליו — ולכן האיבר
  // האחרון בשרשרת הוא הנרשם, לא האב. בלי ההבחנה הזאת הדף תייג את הנרשם עצמו
  // כ"האב שלכם", והנמען ראה את עצמו מוצג כאביו.
  let selfNodeId: string | null = null
  // השרשרת השמורה בכרטסת — נקודת המוצא של העורך כשהמשפחה לא משויכת לעץ.
  let savedChain: unknown[] = []
  let canEdit = true
  // 🔴 שם המשפחה לדור האחרון — אותה פונקציה כמו באזור האישי
  let selfName: string | null = null
  let lockedMessage: string | null = null
  if (inv.beneficiary_id) {
    const { data: ben } = await admin.from('beneficiaries')
      .select('full_name, family_name, spouse_name, marital_status, id_number, phone, address, city, gender, lineage_chain, lineage_node_id, eligibility_status, deep_review_reason, rejection_reason')
      .eq('id', inv.beneficiary_id).maybeSingle()
    if (ben) {
      // ⚠️ ת"ז מוסתרת חלקית: הדף ציבורי ונפתח מקישור במייל, ואין סיבה לחשוף
      // מספר מלא כדי שהנמען יזהה שזו הכרטסת שלו.
      const idNum = typeof ben.id_number === 'string' && ben.id_number.length > 4
        ? `••••${ben.id_number.slice(-4)}` : null
      recipient = {
        name: [ben.family_name, ben.spouse_name || ben.full_name].filter(Boolean).join(' '),
        idMasked: idNum, phone: ben.phone ?? null,
        address: [ben.address, ben.city].filter(Boolean).join(', ') || null,
      }
      savedChain = Array.isArray(ben.lineage_chain) ? ben.lineage_chain : []
      // 🔴 15.12 — אותו כלל כמו באזור האישי ובשמירה (lib/familyLineageEdit)
      selfName = familyChainSelfName(ben as Parameters<typeof familyChainSelfName>[0])
      canEdit = familyCanEditLineage(ben.eligibility_status as string | null, ben.deep_review_reason as string | null, ben.rejection_reason as string | null)
      if (!canEdit) lockedMessage = familyEditLockedMessage(ben.eligibility_status as string | null)
      if (ben.lineage_node_id) {
        chain = pathToRoot(nodes, ben.lineage_node_id as string)
        // אותה בדיקת בעלות כמו בהשלמה למפרע: ת"ז זהה, או שם הצומת זהה לשם
        // המחושב של הנרשם. שני הסימנים מכסים גם צמתים שנוצרו לפני שהוטבעה ת"ז.
        const last = chain[chain.length - 1]
        // 🔴 15.12: צומת אב קדמון בדורות 1–5 (בשם אחר) אינו הנרשם — גם אם הת"ז חתומה עליו.
        if (last && !ancestorIsNotSelf({ ...ben, id: inv.beneficiary_id } as BeneficiaryForNode, { name: last.name, generation: (last as { generation?: number | null }).generation ?? null })) {
          if (nodeIsSelf({ ...ben, id: inv.beneficiary_id } as BeneficiaryForNode, last.name)) {
            selfNodeId = last.id
          } else {
            // ⚠️ שאילתה נפרדת ולא הרחבת NODE_SELECT: מערך nodes נשלח לדף
            // ציבורי, והוספת id_number שם הייתה חושפת תעודות זהות של כל העץ.
            const cleanId = (v: unknown) => String(v ?? '').replace(/\D/g, '')
            const mine = cleanId(ben.id_number)
            if (mine) {
              const { data: row } = await admin.from('lineage_nodes')
                .select('id_number').eq('id', last.id).maybeSingle()
              if (cleanId(row?.id_number) === mine) selfNodeId = last.id
            }
          }
        }
      }
    }
  }

  // 🔴 הדור שהבדיקה קבעה כשגוי, אותו חישוב של "מה התקלה" בכרטסת. נשלח רק המספר,
  // והדף צובע באדום רק אותו. כשל בחישוב = לא מסמנים כלום (לא מציגים סטטוס שלא נבדק).
  let failedGeneration: number | null = null
  if (inv.mode === 'order' && inv.beneficiary_id) {
    try {
      const fault = await loadLineageFault(admin, inv.beneficiary_id)
      if (fault.ok) failedGeneration = fault.explanation.failedGeneration
    } catch { /* בלי סימון */ }
  }

  // 🔴 15.12 (שלמה: "תצבע גם אצל המשפחות") — צבע כל דור, אותו חישוב כמו בניהול.
  // נשלחים רק מספרי דורות וצבעים. כשל = בלי צבעים (לא מציגים סטטוס שלא חושב).
  let genColors: Record<number, 'green' | 'orange' | 'red'> = {}
  if (inv.beneficiary_id) {
    try { genColors = await lineageColorsByGen(admin, inv.beneficiary_id) } catch { /* בלי צבעים */ }
  }

  // ⚠️ fullTree (כל העץ, ~11,000 צמתים) נשלח כאן בעבר לבורר "החלף דור".
  // מאז 11.10 התיקון נעשה בבורר של הרישום (/api/lineage, דור אחר דור), ולכן
  // אין צורך לשלוח את כל העץ לכל פתיחת קישור.
  return NextResponse.json({
    rootNodeId: inv.root_node_id, recipientName: inv.recipient_name,
    mode: inv.mode ?? 'full', recipient, chain, selfNodeId, savedChain, failedGeneration, genColors, nodes: subtree,
    canEdit, lockedMessage, selfName,
  })
}

// POST { token, nodeId, action, name? } → אישור/דחייה/תיקון-שם של צומת בתוך ה-scope
export async function POST(request: NextRequest) {
  const admin = getAdmin()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const ip = clientIp(request)
  if (!rateLimit(`lineage-review:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: 'יותר מדי בקשות — נסו שוב בעוד רגע' }, { status: 429 })
  }

  let body: { token?: string; nodeId?: string; action?: 'verify' | 'reject' | 'rename'; name?: string }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }

  const { invite: inv, expired: postExpired } = await resolveInvite(admin, body.token ?? null)
  if (!inv) {
    return NextResponse.json({
      error: postExpired ? 'תוקף הקישור פג' : 'הקישור אינו תקין או שבוטל',
      expired: postExpired,
    }, { status: 403 })
  }

  const { nodeId, action } = body
  if (!nodeId || !action) return NextResponse.json({ error: 'חסרים פרמטרים' }, { status: 400 })

  // ⚠️ אכיפת mode='order' בשרת ולא רק בממשק: verify/reject כותבים *ישירות*
  // לעץ (כולל דחייה שמדרדרת לכל הצאצאים), והסתרת הכפתורים בלקוח אינה הגבלה.
  // בקישור אישי שנשלח מכרטסת הצאצא מותרות רק פעולות שנכנסות לתור אישור.
  if (inv.mode === 'order' && (action === 'verify' || action === 'reject')) {
    return NextResponse.json({ error: 'בקישור זה ניתן להציע תיקונים בלבד' }, { status: 403 })
  }

  // ⚠️ בדיקת ה-scope הקריטית: הצומת חייב להיות בתוך תת-העץ ששותף. אחרת — חסום.
  // שליפה בדפים: .limit() לבדו לא עוקף את db-max-rows=1000 (ראו lib/fetchAllRows).
  const { rows: nodes } = await fetchAllRows<TreeNodeRow>((from, to) =>
    admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
  )
  const ids = subtreeNodeIds(nodes, inv.root_node_id)
  if (!ids.has(nodeId)) return NextResponse.json({ error: 'הצומת מחוץ להרשאה' }, { status: 403 })

  const node = nodes.find(n => n.id === nodeId)
  if (!node) return NextResponse.json({ error: 'הצומת לא נמצא' }, { status: 404 })

  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  let newStatus: string | null = null
  let newName: string | null = null

  if (action === 'verify') { update.status = 'verified'; newStatus = 'verified' }
  else if (action === 'reject') {
    // 🔴 (02.12) בודק חיצוני לא דוחה אב משותף מהקובץ המאושר — ראו lib/lineageStatusGuard.
    const blocked = await guardDowngrade(admin, [nodeId], 'rejected', nodes as unknown as GuardNode[])
    if (blocked.length) return NextResponse.json({ error: protectedMessage(blocked) }, { status: 409 })
    update.status = 'rejected'; newStatus = 'rejected'
  }
  else if (action === 'rename') {
    const clean = String(body.name ?? '').replace(/[^֐-׿ ׳״'"-]/g, '').trim()
    if (!clean) return NextResponse.json({ error: 'שם לא תקין (אותיות עבריות בלבד)' }, { status: 400 })
    if (clean.length > 120) return NextResponse.json({ error: 'השם ארוך מדי' }, { status: 400 })
    update.name = clean; newName = clean

    // ─────────────────────────────────────────────────────────────────────
    // 🔴 בקישור משפחתי (order) שינוי שם נכנס לתור האישור — לא נכתב לעץ.
    //
    // ⚠️ הבאג (עהרנטאל, 23.09): שורש הקישור הוא הצומת *של המשפחה עצמה*.
    // הם רצו להוסיף את הסבים החסרים, ובמקום זה שינו את שם הצומת שלהם
    // ל"דוד והינדל שישא" — והשינוי נכתב מיד. הכרטסת הציגה אותם כסבא שלהם,
    // ובמקביל 47 בקשות "הוספת דור" ישבו בתור ולא נראו — אז ניסו שוב ושוב.
    // כאן, כמו verify/reject למעלה, מותרות רק פעולות שנכנסות לתור אישור.
    // ─────────────────────────────────────────────────────────────────────
    if (inv.mode === 'order') {
      if (clean === node.name) return NextResponse.json({ ok: true, queued: false, cascaded: [] })
      const { error: qErr } = await admin.from('lineage_review_suggestions').insert({
        token: inv.token,
        root_node_id: inv.root_node_id,
        kind: 'rename',
        node_id: nodeId,
        parent_id: null,
        proposed_name: clean,
        relation: null,
        payload: { previous_name: node.name, source: 'order_link_rename' },
        reviewer_name: inv.recipient_name,
        status: 'pending',
      })
      if (qErr) return NextResponse.json({ error: qErr.message }, { status: 500 })
      return NextResponse.json({ ok: true, queued: true, cascaded: [] })
    }
  } else {
    return NextResponse.json({ error: 'פעולה לא מוכרת' }, { status: 400 })
  }

  const { error } = await admin.from('lineage_nodes').update(update).eq('id', nodeId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  invalidateLineageCache()

  // סנכרון לכל האגפים — בדיוק כמו ב-PATCH האדמין:
  // דחיית מפל (צומת נדחה → כל צאצאיו נדחים), רענון lineage_chain, וקידום משפחות.
  let cascaded: string[] = []
  try {
    // שליפה בדפים: .limit() לבדו לא עוקף את db-max-rows=1000 (ראו lib/fetchAllRows).
    const { rows: fresh } = await fetchAllRows<TreeNodeRow>((from, to) =>
      admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
    )
    if (fresh.length) {
      // דחייה מפילה את כל תת-העץ (לא ייתכן דור נדחה ודור אחריו מאושר)
      if (newStatus === 'rejected') cascaded = await cascadeRejectSubtree(admin, fresh, nodeId)
      await resyncSubtree(admin, fresh, nodeId)
      if (newStatus === 'verified') await approveVerifiedBeneficiaries(admin, fresh, nodeId)
    }
  } catch (e) {
    console.error('[lineage-review] sync failed:', e)
  }

  // לוג — מי (שם/מייל מההזמנה), מתי (created_at), מה. user_id=null (בן משפחה חיצוני).
  await logActivity(admin, {
    userId: null,
    action: action === 'rename' ? 'lineage_node_family_renamed' : action === 'verify' ? 'lineage_node_family_verified' : 'lineage_node_family_rejected',
    entityType: 'lineage_node', entityId: nodeId,
    details: {
      reviewerName: inv.recipient_name, shareToken: inv.token,
      previousStatus: node.status, newStatus,
      previousName: node.name, newName,
    },
  })

  // cascaded — מזהי הצמתים שנדחו במפל (הצומת עצמו + צאצאיו); ה-UI מעדכן אותם
  return NextResponse.json({ ok: true, cascaded })
}
