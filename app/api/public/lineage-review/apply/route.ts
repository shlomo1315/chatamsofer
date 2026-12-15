import { NextResponse, type NextRequest } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NODE_SELECT, pathToRoot, type TreeNodeRow } from '@/lib/lineageSync'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { loadApprovedRefStrict } from '@/lib/earlyLineageGate'
import { normalizeLineageNodeName } from '@/lib/lineageNameFormat'
import { markMaternityInquiryAnswered } from '@/lib/maternityInquiry'
import { markLineageInquiryReturned } from '@/lib/lineageInquiry'
import { sanitizeEditedChain, type ChainStep } from '@/lib/lineageChainEdit'
import { saveChainFromLink } from '@/lib/lineageChainSave'
import { lineageSaveDeps } from '@/lib/lineageChainSaveDeps'
import { registrantGeneration, tooFewGenerations, tooFewMessage } from '@/lib/minGenerations'

// 🔴 פחות משבעה דורות לא נקלט (lib/minGenerations): שום דבר לא נשמר, הכרטסת
// נשארת כפי שהיא (נדחה), והמשפחה רואה בעורך מה לתקן.
function tooFewResponse(chain: unknown): NextResponse | null {
  const gen = registrantGeneration(chain)
  return tooFewGenerations(gen) ? NextResponse.json({ error: tooFewMessage(gen as number), tooFew: true }, { status: 400 }) : null
}

export const dynamic = 'force-dynamic'

// 🔴 כשל בטעינת הקובץ המאושר = שום דור אינו "מאושר", והתיקון עובר לתור
// הצוות במקום להיכנס ולשחרר לאישור ראשוני (getApprovedRefTree מתירני בכשל).
async function approvedRefOrDeny(db: SupabaseClient) {
  const ref = await loadApprovedRefStrict(db)
  if (!ref) console.error('[lineage-review/apply] הקובץ המאושר לא נטען — התיקון לא יוחל אוטומטית')
  return ref ?? (() => false)
}

// ─────────────────────────────────────────────────────────────────────────────
// קישור תיקון סדר הדורות — החלת התיקון *מיד* (החלטת המשתמש 11.10).
//
// המשפחה בונה את הסדר מחדש באותו בורר של הרישום, והתוצאה נשמרת כאילו נרשמה
// מחדש: השרשרת והצומת שלה מתעדכנים, והכרטסת חוזרת ל"ממתין לאישור ראשוני"
// (eligibility_status='pending').
//
// 🔴 רק כש-5 הדורות הראשונים תקינים (lib/lineageFixApply). אחרת — וגם כשהצומת
// של המשפחה נושא צאצאים או משפחות נוספות — הבקשה נכנסת לתור הצוות כהערה,
// בדיוק כמו קודם. תיקון של משפחה אחת לעולם אינו מזיז צומת משותף.
//
// שני מסלולים:
//   { token, chain } — העורך המלא (components/lineage/LineageChainEditor):
//     הוספה, מחיקה, סידור ותיקון של כל דור. מאומת בשרת (sanitizeEditedChain)
//     ומוחל דרך העץ (lib/lineageChainSave) — רק לכרטסת שבהזמנה, ורק כש-5
//     הדורות הראשונים תואמים את הקובץ המאושר. אחרת נכנס לתור הצוות.
//   { token, lineage_node_id, lineage_new_nodes } — הבורר הישן (תאימות).
//     כאן השרשרת נבנית בשרת מהעץ.
// ─────────────────────────────────────────────────────────────────────────────

function getAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

const MAX_NEW = 12
const MAX_NAME = 120
type Rel = 'son' | 'son_in_law' | null
const rel = (r: unknown): Rel => (r === 'son' || r === 'son_in_law' ? r : null)

// POST { token, lineage_node_id, lineage_new_nodes: [{name, relation}], self_is_existing }
//   lineage_node_id — הדור העמוק ביותר שנבחר מהרשימה (או הצומת שסומן "זה אני").
//   lineage_new_nodes — הדורות שהוקלדו ידנית, ובסוף הנמען עצמו (אלא אם self_is_existing).
export async function POST(request: NextRequest) {
  const admin = getAdmin()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  // 🔴 (29.11) קודם: 10 שמירות בשעה לכתובת IP. משפחות בנטפרי יוצאות דרך כתובות
  // משותפות, ובשעת השיא (24.11, 30 שמירות בשעה) משפחה קיבלה "יותר מדי בקשות"
  // בגלל משפחות אחרות. המגבלה האמיתית היא לקישור, ולכתובת נשארת תקרה רחבה.
  if (!rateLimit(`lineage-apply-ip:${clientIp(request)}`, 300, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב מאוחר יותר.' }, { status: 429 })
  }

  let body: { token?: string; chain?: unknown; lineage_node_id?: string; lineage_new_nodes?: { name?: string; relation?: string }[]; self_is_existing?: boolean }
  try { body = await request.json() } catch { console.warn('[lineage-review/apply] 400: גוף בקשה לא תקין'); return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  if (!rateLimit(`lineage-apply:${String(body.token ?? '')}`, 20, 60 * 60 * 1000)) {
    console.warn(`[lineage-review/apply] 429: יותר מדי שמירות לקישור (${String(body.token ?? '').slice(0, 6)}…)`)
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב מאוחר יותר.' }, { status: 429 })
  }

  const { data: inv } = await admin.from('lineage_share_invites')
    .select('token, root_node_id, revoked_at, expires_at, recipient_name, beneficiary_id, mode')
    .eq('token', String(body.token ?? '')).maybeSingle()
  if (!inv || inv.revoked_at || new Date(inv.expires_at) < new Date() || inv.mode !== 'order' || !inv.beneficiary_id) {
    console.warn(`[lineage-review/apply] 403: קישור לא תקין/פג/בוטל (${String(body.token ?? '').slice(0, 6)}…)`)
    return NextResponse.json({ error: 'הקישור אינו תקין, בוטל, או פג תוקפו' }, { status: 403 })
  }

  // ── העורך המלא ──
  if (Array.isArray(body.chain)) {
    const clean = sanitizeEditedChain(body.chain)
    if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 })
    const few = tooFewResponse(clean.chain)
    if (few) return few
    return saveAndAnswer(admin, inv, clean.chain)
  }

  const selfExisting = body.self_is_existing === true
  const newNodes = Array.isArray(body.lineage_new_nodes) ? body.lineage_new_nodes.slice(0, MAX_NEW) : []
  if (!selfExisting && !newNodes.length) console.warn(`[lineage-review/apply] 400: לא נשלחו דורות (${inv.beneficiary_id})`)
  if (!selfExisting && !newNodes.length) return NextResponse.json({ error: 'יש להשלים את סדר הדורות עד אליכם' }, { status: 400 })

  const { rows: nodes } = await fetchAllRows<TreeNodeRow>((from, to) =>
    admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
  )
  const anchor = nodes.find(n => n.id === body.lineage_node_id)
  if (!anchor) console.warn(`[lineage-review/apply] 400: עוגן לא נמצא ${body.lineage_node_id} (${inv.beneficiary_id})`)
  if (!anchor) return NextResponse.json({ error: 'הדור שנבחר לא נמצא בעץ' }, { status: 400 })
  const path = pathToRoot(nodes, anchor.id)

  const { data: ben } = await admin.from('beneficiaries')
    .select('id, full_name, family_name, spouse_name, marital_status, gender, id_number, lineage_chain, lineage_chain_before_fix, lineage_node_id, eligibility_status')
    .eq('id', inv.beneficiary_id).maybeSingle()
  if (!ben) return NextResponse.json({ error: 'הכרטסת לא נמצאה' }, { status: 404 })

  // שם הנמען — מחושב בשרת כמו בתיקון בפורטל ("שלמה ושרה ניימאן"), לא מהדפדפן.
  const married = String(ben.marital_status ?? '').startsWith('נשו')
  const given = married && ben.spouse_name ? `${ben.full_name} ו${ben.spouse_name}`.trim() : (ben.full_name || '')
  const selfName = [given, ben.family_name].filter(Boolean).join(' ').trim()

  // הדורות הידניים + הנמען (האחרון), בשמות מנורמלים.
  const manual = (selfExisting ? newNodes : newNodes.slice(0, -1))
    .map(n => ({ name: normalizeLineageNodeName({ name: String(n?.name ?? '').trim() }) || String(n?.name ?? '').trim(), relation: rel(n?.relation) }))
    .filter(n => n.name && n.name.length <= MAX_NAME)
  const selfRel = selfExisting ? rel(anchor.relation) : rel(newNodes[newNodes.length - 1]?.relation)

  // השרשרת המוצעת — לתור הצוות ולכרטסת.
  const proposed = [
    { generation: 1, name: 'רבינו החתם סופר', relation: null as Rel },
    ...path.slice(1).map(n => ({ generation: n.generation, name: n.name, relation: rel(n.relation) })),
    ...manual.map((m, k) => ({ generation: anchor.generation + 1 + k, name: m.name, relation: m.relation })),
    ...(selfExisting ? [] : [{ generation: anchor.generation + 1 + manual.length, name: selfName, relation: selfRel }]),
  ]

  const few = tooFewResponse(proposed)
  if (few) return few

  // 🔴 15.12: גם הבורר הישן נשמר באותה שמירה בדיוק (saveFamilyChain): עד היום
  // הוא כתב לבד, ואף העביר משפחה *מאושרת* ל"ממתין לאישור ראשוני".
  return saveAndAnswer(admin, inv, proposed as ChainStep[])
}

async function saveAndAnswer(
  admin: SupabaseClient,
  inv: { token: string; root_node_id: string | null; recipient_name: string | null; beneficiary_id: string },
  chain: ChainStep[],
) {
  const res = await saveChainFromLink(admin, lineageSaveDeps, {
    token: inv.token, root_node_id: inv.root_node_id, recipient_name: inv.recipient_name, beneficiary_id: inv.beneficiary_id,
  }, chain, await approvedRefOrDeny(admin))
  if (!res.ok) {
    return NextResponse.json({ error: res.error, ...(res.locked ? { locked: true } : {}) }, { status: res.locked ? 403 : 500 })
  }
  await markMaternityInquiryAnswered(admin, inv.beneficiary_id, res.applied
    ? 'המשפחה תיקנה את סדר הדורות דרך הקישור'
    : 'המשפחה שלחה תיקון לסדר הדורות דרך הקישור (ממתין לבדיקה)')
  // "חזר מבירור" — מוצג רק אם נשאר בבדיקה מעמיקה (lib/lineageInquiry).
  await markLineageInquiryReturned(admin, inv.beneficiary_id)
  // השרשרת כפי שהעץ בנה אותה — כדי שהמסך יתעדכן מיד, כמו באזור האישי.
  const { data: fresh } = await admin.from('beneficiaries')
    .select('lineage_chain, eligibility_status').eq('id', inv.beneficiary_id).maybeSingle()
  const f = fresh as { lineage_chain?: unknown; eligibility_status?: string } | null
  return NextResponse.json({ ...res, ...(f?.eligibility_status ? { status: f.eligibility_status } : {}), lineage_chain: f?.lineage_chain ?? null })
}
