// 22.12 (שמרלר): ת"ז שנרשמת לחלוקת הש"ס בטלפון ומופיעה במאגר הצאצאים — מציעים מיד את השם שכבר
// רשום: "האם ברצונכם לרשום את הרב משה כהן? לאישור 1, לרישום שם אחר 2".
// הת"ז יכולה להיות של הצאצא עצמו או של בן/בת הזוג (spouse_id_number).
import type { SupabaseClient } from '@supabase/supabase-js'
import { idOrFilter, sameId } from '@/lib/idLookup'

export type DescendantRow = {
  id_number: string | null; spouse_id_number: string | null
  full_name: string | null; family_name: string | null; spouse_name: string | null; gender: string | null
}

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()

/** "שם פרטי + משפחה", בלי להכפיל את שם המשפחה כשכבר כתוב בשם. */
function joinName(first: string, family: string): string {
  if (!first) return ''
  return family && !first.includes(family) ? `${first} ${family}` : first
}

/** טהור: מי בעל הת"ז ואיך פונים אליו. null = אין שם לקריאה. */
export function descendantWho(row: DescendantRow, idNumber: string): { who: string; name: string } | null {
  const isSpouse = !sameId(row.id_number, idNumber) && sameId(row.spouse_id_number, idNumber)
  const family = clean(row.family_name)
  const name = joinName(clean(isSpouse ? row.spouse_name : row.full_name), family)
  if (!name) return null
  const g = row.gender === 'male' || row.gender === 'female' ? row.gender : null
  const gender = g && isSpouse ? (g === 'male' ? 'female' : 'male') : g
  const title = gender === 'male' ? 'הרב ' : gender === 'female' ? 'מרת ' : ''
  return { who: `${title}${name}`, name }
}

export async function findDescendantById(db: SupabaseClient, idNumber: string): Promise<{ who: string; name: string } | null> {
  const filter = idOrFilter(idNumber, ['id_number', 'spouse_id_number'])
  if (!filter) return null
  const { data, error } = await db.from('beneficiaries')
    .select('id_number, spouse_id_number, full_name, family_name, spouse_name, gender')
    .or(filter).limit(5)
  if (error) { console.warn('[shas] חיפוש במאגר הצאצאים נכשל:', error.message); return null }
  const rows = ((data ?? []) as DescendantRow[]).filter((r) => sameId(r.id_number, idNumber) || sameId(r.spouse_id_number, idNumber))
  // קודם מי שהת"ז היא שלו עצמו, ואחר כך בן/בת זוג
  rows.sort((a, b) => Number(sameId(b.id_number, idNumber)) - Number(sameId(a.id_number, idNumber)))
  for (const r of rows) { const w = descendantWho(r, idNumber); if (w) return w }
  return null
}
