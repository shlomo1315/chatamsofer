import { centerName } from './distributionRow'

// ─────────────────────────────────────────────────────────────────────────────
// פילוח "בחירת מוקדים — מצב חי": כמה משפחות בחרו בכל מוקד, לפי שם.
//
// 🔴 שני מקורות, אותה תוצאה:
//   • centerCountsFrom — מהספירה שבשרת (holiday_center_counts). מגיע מיד.
//   • centerCountsFromRows — מהשורות שעל המסך. נכון רק כשכולן נטענו.
// ⚠️ שם ולא מזהה: המנהל חושב במונחי "בני ברק · חזון איש", ושני המקורות
// משתמשים באותו centerName כדי שהשמות יתאימו לטבלה.
// ─────────────────────────────────────────────────────────────────────────────

export type CenterCounts = { list: [string, number][]; chosen: number }

const UNKNOWN = 'מוקד לא ידוע'

function finish(byName: Map<string, number>, chosen: number): CenterCounts {
  return { list: [...byName.entries()].sort((a, b) => b[1] - a[1]), chosen }
}

export function centerCountsFrom(
  centers: { id: string; city?: string | null; name?: string | null }[],
  counts: Record<string, number>,
): CenterCounts {
  const byId = new Map(centers.map(c => [c.id, c]))
  const byName = new Map<string, number>()
  let chosen = 0
  for (const [id, raw] of Object.entries(counts)) {
    const n = Number(raw) || 0
    if (n <= 0) continue
    chosen += n
    const c = byId.get(id)
    const label = (c && centerName({ city: c.city ?? undefined, name: c.name ?? undefined })) || UNKNOWN
    byName.set(label, (byName.get(label) ?? 0) + n)
  }
  return finish(byName, chosen)
}

export function centerCountsFromRows(
  rows: { center_id?: string | null; center_name?: string | null }[],
): CenterCounts {
  const byName = new Map<string, number>()
  let chosen = 0
  for (const r of rows) {
    if (!r.center_id) continue
    chosen++
    const label = r.center_name?.trim() || UNKNOWN
    byName.set(label, (byName.get(label) ?? 0) + 1)
  }
  return finish(byName, chosen)
}
