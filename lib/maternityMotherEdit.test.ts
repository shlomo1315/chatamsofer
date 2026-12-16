import { describe, it, expect } from 'vitest'
import { cleanMotherPatch } from './maternityMotherEdit'

describe('cleanMotherPatch — פרטי היולדת מדף עריכת היולדת', () => {
  it('מנקה ומחזיר רק שדות מותרים', () => {
    const r = cleanMotherPatch({ phone: '050-123-4567', email: ' A@B.co ', city: ' בני ברק ', id_number: '123', eligibility_status: 'approved' })
    expect(r).toEqual({ ok: true, patch: { phone: '0501234567', email: 'a@b.co', city: 'בני ברק' } })
  })
  it('ריק נשמר כ-null, נייח מותר רק בטלפון הנוסף', () => {
    expect(cleanMotherPatch({ phone2: '02-5381234', address: '' })).toEqual({ ok: true, patch: { phone2: '025381234', address: null } })
    expect(cleanMotherPatch({ phone: '02-5381234' }).ok).toBe(false)
  })
  it('מייל שגוי או אין שינויים — שגיאה', () => {
    expect(cleanMotherPatch({ email: 'abc' }).ok).toBe(false)
    expect(cleanMotherPatch({ id_number: '1' }).ok).toBe(false)
    expect(cleanMotherPatch(null).ok).toBe(false)
  })
})
