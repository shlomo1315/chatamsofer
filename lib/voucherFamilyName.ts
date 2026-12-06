// ─────────────────────────────────────────────────────────────────────────────
// השם על שובר החגים — הבעל והאשה (06.12, לבקשת שלמה):
//   "משפחת ויסברג שלמה וגיטא רייזל"
// 🔴 הבעל קודם, גם כשהאשה היא הנרשמת (gender=female ⇒ spouse_name הוא הבעל).
// ⚠️ spouse_name מכיל לפעמים גם את שם המשפחה ("רות צוויג") — מוסר.
// ─────────────────────────────────────────────────────────────────────────────

export interface VoucherNameSource {
  family_name?: string | null
  full_name?: string | null
  spouse_name?: string | null
  gender?: string | null
}

/** ניקוי: תווי כיווניות, גרשים/מירכאות בקצוות ורווחים כפולים. */
const clean = (s: string | null | undefined) => String(s ?? '')
  .replace(/[‎‏‪-‮⁦-⁩]/g, '')
  .replace(/^['"׳״\s]+|['"׳״\s]+$/g, '')
  .replace(/\s+/g, ' ')
  .trim()

/** שם פרטי בלי שם המשפחה שהוצמד אליו ("רות צוויג" ⇒ "רות"). */
const firstOnly = (name: string, family: string) => {
  if (!family) return name
  const words = name.split(' ').filter(w => w !== family)
  return words.join(' ')
}

export function voucherFamilyName(b: VoucherNameSource | null | undefined): string {
  const family = clean(b?.family_name)
  const self = firstOnly(clean(b?.full_name), family)
  const spouse = firstOnly(clean(b?.spouse_name), family)
  const female = String(b?.gender ?? '').toLowerCase() === 'female'
  const husband = female ? spouse : self
  const wife = female ? self : spouse
  const first = husband && wife ? `${husband} ו${wife}` : (husband || wife)
  const full = [family, first].filter(Boolean).join(' ')
  return full ? `משפחת ${full}` : 'משפחה'
}
