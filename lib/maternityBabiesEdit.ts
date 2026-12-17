// ─────────────────────────────────────────────────────────────────────────────
// 🔴 17.12.2026 (שלמה): "עריכת תאומים ותינוק שני במסך העריכה" של היולדת.
// עד היום המסך ערך שם לכל תינוק, אבל מין, ת"ז וסוג מסמך — רק לתינוק הראשון, ולא
// היה אפשר להפוך לידה רגילה לתאומים או להפך. כאן: patch אחד לתיק ולכרטסת.
// ─────────────────────────────────────────────────────────────────────────────

export interface EditBaby {
  name: string
  idType: 'id' | 'passport'
  idNumber: string
  gender: 'male' | 'female' | ''
}

const clean = (v: unknown) => { const s = String(v ?? '').trim(); return s || null }
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** ה-patch לתיק: מערך התינוקות + השדות הסקלריים (= התינוק הראשון) + is_twins. */
export function babiesEditPatch(babies: EditBaby[], namePending: boolean): Record<string, unknown> {
  const arr = babies.map(b => ({
    name: namePending ? null : clean(b.name),
    gender: clean(b.gender),
    id_type: b.idType,
    id_number: clean(b.idNumber),
  }))
  const first = arr[0] ?? { name: null, gender: null, id_type: 'id', id_number: null }
  return {
    babies: arr,
    is_twins: arr.length > 1,
    baby_name: first.name,
    baby_name_pending: namePending || !arr.every(b => b.name),
    baby_gender: first.gender,
    baby_id_type: first.id_type,
    baby_id_number: first.id_number,
    updated_at: new Date().toISOString(),
  }
}

type Child = Record<string, unknown>

/**
 * סנכרון התינוקות לרשימת הילדים בכרטסת המשפחה.
 * ילד מזוהה לפי הת"ז (החדשה או זו שנטענה), ואם אין — לפי השיוך לתיק (לפי הסדר).
 * תינוק שאין לו ילד בכרטסת (תאום שני שנוסף עכשיו) — נוסף, כמו בפתיחת לידה.
 * ⚠️ ילד שכבר אינו בתיק (תאומים → רגילה) אינו נמחק: אולי הוא ילד אמיתי. מוחקים בכרטסת.
 */
export function syncChildrenWithBabies(
  children: Child[], aidId: string, babies: EditBaby[], origIds: string[], birthDate: string, namePending: boolean,
): { children: Child[]; touched: boolean } {
  const out = children.map(c => ({ ...c }))
  const used = new Set<number>()
  let touched = false
  babies.forEach((b, i) => {
    const want = [digits(b.idNumber), digits(origIds[i])].filter(Boolean)
    let idx = out.findIndex((c, k) => !used.has(k) && !!digits(c.id_number) && want.includes(digits(c.id_number)))
    if (idx === -1) idx = out.findIndex((c, k) => !used.has(k) && c.maternity_aid_id === aidId)
    const fields = {
      name: namePending ? '' : b.name.trim(),
      id_number: clean(b.idNumber),
      doc_type: b.idType,
      gender: clean(b.gender),
      birth_date: birthDate || null,
    }
    if (idx !== -1) {
      used.add(idx)
      out[idx] = { ...out[idx], ...fields }
      touched = true
      return
    }
    if (!fields.id_number && !fields.name) return
    out.push({ ...fields, marital_status: 'single', maternity_aid_id: aidId, birth_status: 'pending' })
    used.add(out.length - 1)
    touched = true
  })
  return { children: out, touched }
}
