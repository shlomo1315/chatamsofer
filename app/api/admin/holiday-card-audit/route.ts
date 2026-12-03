import { NextResponse } from 'next/server'
import { requireStaff, getServiceClient } from '@/lib/apiAuth'
import { getHolidayNedarimCreds, getClientsTable, normalizeZeout, parseNedarimAmount } from '@/lib/nedarim'
import { fetchAllRows } from '@/lib/fetchAllRows'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// ─────────────────────────────────────────────────────────────────────────────
// בדיקת כרטיסים במוסד החגים בנדרים — קריאה בלבד (03.12).
//
// 🔴 פנייה אחת לנדרים (GetClient_Table) ולא פנייה לכל משפחה: ב-05.10 נדרים
// חסמו את ה-IP אחרי ~380 פניות ברצף. לפני ניתוק הכרטיסים הישנים צריך לדעת
// כמה כרטיסים פעילים וכמה כסף עדיין טעון — בלי לגעת בכלום.
//
// ⚠️ שמות השדות בטבלה אינם מתועדים, ולכן מוחזרים גם המפתחות של שורה לדוגמה
// וזיהוי לפי שם (Card/Magnetic, Amount/Balance).
// ─────────────────────────────────────────────────────────────────────────────

const cardKey = (k: string) => /cardscount|magnetic/i.test(k)
const amountKey = (k: string) => /^ytra$|freeamount|balance/i.test(k)

export async function GET() {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const creds = await getHolidayNedarimCreds()
  if (!creds) return NextResponse.json({ error: 'הרשאות נדרים לחגים אינן מוגדרות' }, { status: 400 })

  let table
  try { table = await getClientsTable(creds) } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
  const rows = table.families
  const keys = rows[0] ? Object.keys(rows[0]) : []
  const cKeys = keys.filter(cardKey)
  const aKeys = keys.filter(amountKey)

  const db = getServiceClient()
  const ours = new Map<string, { status: string | null; name: string }>()
  if (db) {
    const { rows: bens } = await fetchAllRows<{ id_number: string | null; spouse_id_number: string | null; eligibility_status: string | null; family_name: string | null; full_name: string | null }>(
      (f, t) => db.from('beneficiaries').select('id_number, spouse_id_number, eligibility_status, family_name, full_name').range(f, t))
    for (const b of bens) {
      const v = { status: b.eligibility_status, name: [b.family_name, b.full_name].filter(Boolean).join(' ') }
      for (const z of [b.id_number, b.spouse_id_number]) { const n = normalizeZeout(z); if (n) ours.set(n, v) }
    }
  }

  let withCard = 0, withBalance = 0, totalBalance = 0, notOurs = 0
  const byStatus: Record<string, number> = {}
  const groups: Record<string, number> = {}
  const top: { name: string; balance: number }[] = []
  const hol = { families: 0, withCard: 0, cards: 0, withBalance: 0, balance: 0 }
  for (const r of rows) {
    const g = String(r.Groupe ?? r.Group ?? r.GroupName ?? '')
    // ⚠️ GetClient_Table מחזירה CardsCount (מספר) ולא את מספר הכרטיס עצמו.
    const hasCard = Number(r.CardsCount ?? 0) > 0
    const bal = aKeys.reduce((s, k) => s + (parseNedarimAmount(r[k]) ?? 0), 0)
    if (hasCard) withCard++
    if (bal > 0) { withBalance++; totalBalance += bal; top.push({ name: String(r.ClientName ?? r.LastName ?? r.Name ?? ''), balance: bal }) }
    groups[g] = (groups[g] ?? 0) + 1
    if (g === 'חלוקת חגים') { hol.families++; if (hasCard) { hol.withCard++; hol.cards += Number(r.CardsCount ?? 0) || 1 } if (bal > 0) { hol.withBalance++; hol.balance += bal } }
    const zeout = normalizeZeout(r.Zeout ?? r.ZeoutNumber ?? r.Tz ?? '')
    const o = zeout ? ours.get(zeout) : undefined
    if (!o) notOurs++
    else if (hasCard) byStatus[o.status ?? '—'] = (byStatus[o.status ?? '—'] ?? 0) + 1
  }

  return NextResponse.json({
    mosadId: creds.mosadId, holidayGroup: { ...hol, balance: Math.round(hol.balance * 100) / 100 },
    total: rows.length, reportedTotal: table.total, keys, cardKeys: cKeys, amountKeys: aKeys,
    sample: rows[0] ? Object.fromEntries(Object.entries(rows[0]).map(([k, v]) => [k, /zeout|tz|phone|tel|mail|address|name/i.test(k) ? '***' : v])) : null,
    withCard, withBalance, totalBalance: Math.round(totalBalance * 100) / 100,
    withCardByOurStatus: byStatus, notInOurSystem: notOurs, groups,
    topBalances: top.sort((a, b) => b.balance - a.balance).slice(0, 15),
  })
}
