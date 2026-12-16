import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const remove = vi.fn(async () => ({ error: null }))
const upload = vi.fn(async () => ({ error: null }))
const inserts: unknown[] = []
// הזנה במשרד: איש צוות מחובר עם הרשאת הוספה בסיוע (ברירת מחדל: אין)
const staffState = vi.hoisted(() => ({ staff: null as null | { userId: string } }))
vi.mock('@/lib/apiAuth', () => ({ requirePermission: async () => staffState.staff }))
vi.mock('@/lib/activityLog', () => ({ logActivity: async () => {} }))
vi.mock('@/lib/govData', () => ({ isKnownCity: async () => true }))
const admin = {
  storage: { from: () => ({ upload, remove, getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) },
  from: () => ({ insert: (p: unknown) => { inserts.push(p); return { select: () => ({ single: async () => ({ data: null, error: { message: 'boom' } }) }) } } }),
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => admin }))
vi.mock('@/lib/departmentGates', () => ({ isDepartmentAccessible: async () => true, departmentClosedMessage: () => '' }))
// ברירת מחדל: הת"ז רשומה באיגוד. הבדיקות של מי שלא רשום מחליפות ל-null
const registry = vi.hoisted(() => ({ found: true }))
vi.mock('@/lib/portalBeneficiary', () => ({ resolveBeneficiaryByEnteredId: async () => (registry.found ? { id: 'b1' } : null) }))

import { POST } from '@/app/api/medical/submit/route'
import { createVerifyToken } from '@/lib/verifyToken'

const NO_ANSWERS = JSON.stringify({ hechal: 'no', extra: 'no', medKind: 'ongoing', medDetails: 'פירוט המצוקה' })
const RABBI_DOC = 'המלצה מרב המכיר את המשפחה ואת המקרה (לא חובה)'
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])
const contactsJson = (o: Record<string, string> = {}) => JSON.stringify({ rabbiName: '', rabbiRole: '', rabbiPhone: '', askanName: '', askanPhone: '', ...o })
const BANK = JSON.stringify({ bankCode: '12', branchCode: '532', branchName: '', account: '123456' })
const RABBI = { rabbiName: 'הרב דוגמה', rabbiPhone: '0527158493' }
const ASKAN = { askanName: 'עסקן דוגמה', askanPhone: '0548293716' }
// המלצת רב כמסמך מתויג (חובה בסיוע רפואי)
const addRecommendation = (f: FormData) => { f.append('doc_0', new File([PDF_BYTES], 'rec.pdf')); f.set('doc_label_0', RABBI_DOC) }
// 🔴 16.12.2026: בבקשת "אחר" חובה דפי בנק (עד 3 קבצים) ומסמך המעיד על המקרה
const BANK_DOC = 'דפי חשבון בנק של 3 החודשים האחרונים', CASE_DOC = 'מסמך המעיד על נכונות המקרה ועל העלות החריגה שלו'
const addOtherDocs = (f: FormData) => { [BANK_DOC, CASE_DOC].forEach((l, i) => { f.append(`doc_${i + 1}`, new File([PDF_BYTES], `o${i}.pdf`)); f.set(`doc_label_${i + 1}`, l) }) }

describe('הגשת בקשה ציבורית', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
    remove.mockClear()
    upload.mockClear()
  })

  it('כשהשמירה נכשלת מוחקים את הקבצים שהועלו', async () => {
    const form = new FormData()
    form.set('id_number', '123456782')
    form.set('phone', '0501234567')
    form.set('amount', '1000')
    form.set('reason', 'צריך סיוע לטיפול רפואי')
    form.append('medical', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], 'a.pdf'))
    form.set('answers', NO_ANSWERS)
    form.set('contacts', contactsJson(RABBI))
    form.set('bank', BANK)
    addRecommendation(form)
    form.set('privacy_consent', '1')
    form.append('signature', new File([PNG], 'signature.png'))
    const req = { nextUrl: new URL('http://x/api/medical/submit'), headers: new Headers({ 'x-forwarded-for': '9.9.9.9' }), cookies: { get: () => undefined }, formData: async () => form } as never
    const res = await POST(req)
    expect(res.status).toBe(500)
    expect(upload).toHaveBeenCalledTimes(3)
    expect(remove).toHaveBeenCalledTimes(1)
    const paths = (remove.mock.calls[0] as unknown as [string[]])[0]
    expect(paths).toHaveLength(3)
  })

  const post = (form: FormData, ip: string) => POST({ nextUrl: new URL('http://x/api/medical/submit'), headers: new Headers({ 'x-forwarded-for': ip }), cookies: { get: () => undefined }, formData: async () => form } as never)
  const base = () => {
    const f = new FormData()
    f.set('id_number', '123456782')
    f.set('phone', '0501234567')
    f.set('answers', NO_ANSWERS)
    f.set('contacts', contactsJson(RABBI))
    f.set('bank', BANK)
    return f
  }

  // 500 = עברה את כל הבדיקות והגיעה לשמירה (שכאן מדומה ככישלון); 400 = נדחתה בבדיקה
  it('הגשה בלי סכום, בלי הכנסות ובלי ילדים עוברת את הבדיקות', async () => {
    for (const [type, ip] of [['medical', '7.7.7.1'], ['other', '7.7.7.2']]) {
      const f = base()
      f.set('reason', 'צריך סיוע')
      f.set('aid_type', type)
      f.set('children_count', '0')
      f.set('answers', NO_ANSWERS)
      f.set('other_text', 'פירוט')
      if (type === 'medical') addRecommendation(f)
      else addOtherDocs(f)
      f.set('family', JSON.stringify({ wife: null, kids: [], counts: null }))
      f.set('privacy_consent', '1')
      f.append('signature', new File([PNG], 'signature.png'))
      f.append('medical', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], 'a.pdf'))
      const res = await post(f, ip)
      expect(res.status, type).toBe(500)
    }
  })

  it('בקשה ישנה עם סכום והכנסות ממשיכה לעבור', async () => {
    const f = base()
    f.set('id_number', '000000018') // מגבלת 3 בקשות ליום לכל ת"ז
    f.set('reason', 'צריך סיוע')
    f.set('amount', '1500')
    f.set('income', JSON.stringify({ husband: 3000 }))
    f.set('answers', NO_ANSWERS)
    addRecommendation(f)
    f.set('privacy_consent', '1')
    f.append('signature', new File([PNG], 'signature.png'))
    f.append('medical', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], 'a.pdf'))
    expect((await post(f, '7.7.7.3')).status).toBe(500)
  })

  // בקשה מלאה לבדיקת שתי השאלות ו"אחר": הכול תקין חוץ ממה שהבדיקה משנה
  // ת"ז תקפה חדשה לכל בקשה (מגבלה של 3 ביום לכל ת"ז)
  let seq = 0
  const freshId = () => {
    const p = String(20000000 + ++seq)
    let s = 0
    for (let i = 0; i < 8; i++) { let d = Number(p[i]) * (i % 2 ? 2 : 1); if (d > 9) d -= 9; s += d }
    return p + ((10 - (s % 10)) % 10)
  }
  const full = (answers: unknown, extra: Record<string, string> = {}) => {
    const f = base()
    f.set('id_number', freshId())
    f.set('reason', 'צריך סיוע')
    f.set('aid_type', 'medical')
    if (answers === undefined) f.delete('answers')
    else f.set('answers', JSON.stringify(answers))
    for (const [k, v] of Object.entries(extra)) f.set(k, v)
    if (f.get('aid_type') === 'medical') addRecommendation(f)
    if (f.get('aid_type') === 'other') addOtherDocs(f)
    f.set('privacy_consent', '1')
    f.append('signature', new File([PNG], 'signature.png'))
    f.append('medical', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], 'a.pdf'))
    return f
  }
  const MED = { medKind: 'ongoing', medDetails: 'פירוט' }
  const HECHAL = { hechalAmount: '500', hechalDate: '1.3.2026', hechalReason: 'ניתוח' }

  it('בלי תשובות לשתי השאלות הבקשה נדחית', async () => {
    const res = await post(full(undefined), '6.6.6.1')
    expect(res.status).toBe(400)
    expect((await post(full({ hechal: 'no' }), '6.6.6.2')).status).toBe(400)
    expect((await post(full({ extra: 'no' }), '6.6.6.3')).status).toBe(400)
  })

  it('"כן" בלי פירוט או עם פירוט חלקי נדחה', async () => {
    expect((await post(full({ hechal: 'yes', extra: 'no' }), '6.6.7.1')).status).toBe(400)
    expect((await post(full({ hechal: 'yes', hechalAmount: '500', extra: 'no' }), '6.6.7.2')).status).toBe(400)
    expect((await post(full({ hechal: 'yes', ...HECHAL, hechalReason: ' ', extra: 'no' }), '6.6.7.3')).status).toBe(400)
    expect((await post(full({ hechal: 'no', extra: 'yes' }), '6.6.7.4')).status).toBe(400)
  })

  it('"כן" עם פירוט מלא עובר, וגם "לא" בשתיים', async () => {
    expect((await post(full({ hechal: 'yes', ...HECHAL, extra: 'yes', extraDetails: 'מענק מהקופה', ...MED }), '6.6.8.1')).status).toBe(500)
    expect((await post(full({ hechal: 'no', extra: 'no', ...MED }), '6.6.8.2')).status).toBe(500)
  })

  it('"אחר" בלי טקסט נדחה ועם טקסט עובר', async () => {
    const other = (extra: Record<string, string>, ip: string) => {
      const f = full({ hechal: 'no', extra: 'no' }, { aid_type: 'other', ...extra })
      return post(f, ip)
    }
    const res = await other({}, '6.6.9.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/סוג הבקשה/)
    expect((await other({ other_text: '   ' }, '6.6.9.2')).status).toBe(400)
    expect((await other({ other_text: 'עזרה בשכר לימוד' }, '6.6.9.3')).status).toBe(500)
  })

  // רב או עסקן: חובה לפחות אחד, בשלושת הסוגים (רפואי, אלמנות ויתומים, אחר)
  const KINDS: [string, Record<string, string>, string][] = [
    ['medical', {}, JSON.stringify({ hechal: 'no', extra: 'no', medKind: 'ongoing', medDetails: 'פירוט' })],
    ['widow', { marital_status: 'אלמנה' }, JSON.stringify({ hechal: 'no', extra: 'no', widKind: 'ongoing', fund: 'no', support: 'no' })],
    ['other', { other_text: 'עזרה בשכר לימוד' }, NO_ANSWERS],
  ]
  const withKind = (type: string, extra: Record<string, string>, answers: string, contacts: string) => {
    const f = full(undefined, { aid_type: type === 'widow' ? 'widow' : type, ...extra, answers, contacts })
    return f
  }

  // 🔴 15.12.2026: הרב הממליץ (שם + טלפון) חובה תמיד. עסקן לא חובה ולא מחליף את הרב
  it('בלי רב הבקשה נדחית בכל סוג בקשה — גם כשיש עסקן', async () => {
    let n = 0
    for (const [type, extra, answers] of KINDS) {
      const res = await post(withKind(type, extra, answers, contactsJson()), `5.5.1.${++n}`)
      expect(res.status, type).toBe(400)
      expect((await res.json()).error, type).toMatch(/הרב הממליץ/)
      expect((await post(withKind(type, extra, answers, contactsJson(ASKAN)), `5.5.5.${n}`)).status, `${type} עסקן בלבד`).toBe(400)
    }
  })

  it('עם רב (עם או בלי עסקן) הבקשה עוברת, בכל סוג בקשה', async () => {
    let n = 0
    for (const [type, extra, answers] of KINDS) {
      expect((await post(withKind(type, extra, answers, contactsJson(RABBI)), `5.5.2.${++n}`)).status, `${type} רב`).toBe(500)
      expect((await post(withKind(type, extra, answers, contactsJson({ ...RABBI, ...ASKAN })), `5.5.3.${n}`)).status, `${type} רב ועסקן`).toBe(500)
    }
  })

  it('רב בלי טלפון נדחה, גם לצד עסקן שלם', async () => {
    const [type, extra, answers] = KINDS[0]
    expect((await post(withKind(type, extra, answers, contactsJson({ rabbiName: 'הרב דוגמה' })), '5.5.4.1')).status).toBe(400)
    expect((await post(withKind(type, extra, answers, contactsJson({ rabbiName: 'הרב דוגמה', ...ASKAN })), '5.5.4.2')).status).toBe(400)
  })

  it('"אחר" בלי דפי בנק או בלי מסמך המקרה נדחה; דפי בנק בשלושה קבצים מתקבלים, ארבעה לא', async () => {
    const other = (labels: string[], ip: string) => {
      const f = base()
      f.set('id_number', freshId()); f.set('reason', 'צריך סיוע'); f.set('aid_type', 'other'); f.set('other_text', 'פירוט')
      f.set('privacy_consent', '1'); f.append('signature', new File([PNG], 'signature.png'))
      labels.forEach((l, i) => { f.append(`doc_${i}`, new File([PDF_BYTES], `d${i}.pdf`)); f.set(`doc_label_${i}`, l) })
      return post(f, ip)
    }
    const res = await other([BANK_DOC], '5.7.1.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain(CASE_DOC)
    expect((await other([CASE_DOC], '5.7.1.2')).status).toBe(400)
    expect((await other([BANK_DOC, BANK_DOC, BANK_DOC, CASE_DOC], '5.7.1.3')).status).toBe(500)
    expect((await other([BANK_DOC, BANK_DOC, BANK_DOC, BANK_DOC, CASE_DOC], '5.7.1.4')).status).toBe(400)
  })

  it('ת"ז וספח בנפרד: ת"ז בלי ספח נדחה, שניהם מתקבלים; נשואים בנפרד — ארבעה קבצים', async () => {
    const withIds = (labels: string[], marital: string, ip: string) => {
      const f = full({ hechal: 'no', extra: 'no', ...MED }, { marital_status: marital })
      labels.forEach((l, i) => { f.append(`doc_${i + 5}`, new File([PDF_BYTES], `id${i}.pdf`)); f.set(`doc_label_${i + 5}`, l) })
      return post(f, ip)
    }
    const res = await withIds(['צילום תעודת זהות'], 'רווק', '5.7.2.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('צילום ספח')
    expect((await withIds(['צילום תעודת זהות', 'צילום ספח'], 'רווק', '5.7.2.2')).status).toBe(500)
    expect((await withIds(['צילום תעודת זהות - הבעל', 'צילום ספח - הבעל', 'צילום תעודת זהות עם ספח - האישה'], 'נשואים', '5.7.2.3')).status).toBe(500)
    expect((await withIds(['צילום תעודת זהות - הבעל', 'צילום ספח - הבעל', 'צילום תעודת זהות - האישה'], 'נשואים', '5.7.2.4')).status).toBe(400)
  })

  it('נשואים: חובה צילום ת"ז של הבעל ושל האישה', async () => {
    const married = (labels: string[], ip: string) => {
      const f = full({ hechal: 'no', extra: 'no', ...MED }, { marital_status: 'נשואים' })
      labels.forEach((l, i) => { f.append(`doc_${i + 5}`, new File([PDF_BYTES], `id${i}.pdf`)); f.set(`doc_label_${i + 5}`, l) })
      return post(f, ip)
    }
    const H = 'צילום תעודת זהות עם ספח - הבעל', W = 'צילום תעודת זהות עם ספח - האישה'
    const res = await married([H], '5.6.1.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain(W)
    expect((await married([H, W], '5.6.1.2')).status).toBe(500)
  })

  const med = (a: Record<string, string>, ip: string) => post(full({ hechal: 'no', extra: 'no', ...a }), ip)
  it('סיוע רפואי: חובה לבחור סוג ולפרט לפיו', async () => {
    expect((await med({}, '5.5.5.1')).status).toBe(400)
    expect((await med({ medKind: 'ongoing' }, '5.5.5.2')).status).toBe(400)
    expect((await med({ medKind: 'ongoing', medDetails: 'עקב מחלה הפסקתי לעבוד' }, '5.5.5.3')).status).toBe(500)
    expect((await med({ medKind: 'treatment' }, '5.5.5.4')).status).toBe(400)
    expect((await med({ medKind: 'treatment', treatCost: '8000' }, '5.5.5.5')).status).toBe(400)
    expect((await med({ medKind: 'treatment', treatCovered: 'קופה 2000' }, '5.5.5.6')).status).toBe(400)
    expect((await med({ medKind: 'treatment', treatCost: '8000', treatCovered: 'קופה 2000' }, '5.5.5.7')).status).toBe(500)
  })

  it('סיוע רפואי בלי המלצה מרב מתקבל (המלצה אופציונלית)', async () => {
    const f = full({ hechal: 'no', extra: 'no', medKind: 'ongoing', medDetails: 'פירוט' })
    f.delete('doc_0'); f.delete('doc_label_0')
    const res = await post(f, '5.5.6.1')
    expect(res.status).not.toBe(400)
  })

  const wid = (a: Record<string, string>, ip: string, withInvite = false) => {
    const f = full({ hechal: 'no', extra: 'no', ...a }, { aid_type: 'widow', marital_status: 'אלמנה' })
    if (withInvite) { f.append('doc_1', new File([PDF_BYTES], 'inv.pdf')); f.set('doc_label_1', 'הזמנה לחתונה') }
    return post(f, ip)
  }
  const WID_OK = { fund: 'no', support: 'no' }
  it('אלמנות ויתומים: בחירה, קרן ותמיכה חובה', async () => {
    expect((await wid({ ...WID_OK }, '5.5.7.1')).status).toBe(400)
    expect((await wid({ widKind: 'ongoing', support: 'no' }, '5.5.7.2')).status).toBe(400)
    expect((await wid({ widKind: 'ongoing', fund: 'no' }, '5.5.7.3')).status).toBe(400)
    expect((await wid({ widKind: 'ongoing', fund: 'no', support: 'yes' }, '5.5.7.4')).status).toBe(400)
    expect((await wid({ widKind: 'ongoing', ...WID_OK }, '5.5.7.5')).status).toBe(500)
    expect((await wid({ widKind: 'ongoing', fund: 'yes', support: 'yes', supportDetails: 'למחייתם' }, '5.5.7.6')).status).toBe(500)
  })

  it('אלמנות ויתומים, מקרה מיוחד: חובה לבחור ולפרט', async () => {
    expect((await wid({ widKind: 'special', ...WID_OK }, '5.5.8.1')).status).toBe(400)
    expect((await wid({ widKind: 'special', widSpecial: 'other', ...WID_OK }, '5.5.8.2')).status).toBe(400)
    expect((await wid({ widKind: 'special', widSpecial: 'other', widSpecialText: 'ריהוט', ...WID_OK }, '5.5.8.3')).status).toBe(500)
  })

  it('חתונת יתומים: חובה קרן/ערבים (כן/לא + פירוט) והזמנה לחתונה', async () => {
    const W = { widKind: 'special', widSpecial: 'wedding', ...WID_OK }
    expect((await wid({ ...W }, '5.5.9.1', true)).status).toBe(400) // בלי תשובה על קרן
    expect((await wid({ ...W, wedFund: 'yes' }, '5.5.9.2', true)).status).toBe(400) // כן בלי פירוט
    const noInvite = await wid({ ...W, wedFund: 'no' }, '5.5.9.3')
    expect(noInvite.status).toBe(400)
    expect((await noInvite.json()).error).toMatch(/הזמנה לחתונה/)
    expect((await wid({ ...W, wedFund: 'no' }, '5.5.9.4', true)).status).toBe(500)
    expect((await wid({ ...W, wedFund: 'yes', wedFundDetails: 'ערבים' }, '5.5.9.5', true)).status).toBe(500)
  })

  it('בלי אישור פרטיות הבקשה נחסמת', async () => {
    const f = base(); addRecommendation(f)
    f.append('signature', new File([PNG], 'signature.png'))
    const res = await post(f, '8.8.8.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/פרטיות/)
  })

  it('בלי חתימה, או עם חתימה שאינה תמונה, הבקשה נחסמת', async () => {
    const f = base(); addRecommendation(f)
    f.set('privacy_consent', '1')
    expect((await post(f, '8.8.8.2')).status).toBe(400)
    f.append('signature', new File(['hello'], 'signature.png'))
    const res = await post(f, '8.8.8.3')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/לחתום/)
    expect(upload).not.toHaveBeenCalled()
  })

  describe('מי שלא רשום באיגוד חייב לאמת טלפון ומייל', () => {
    const EMAIL = 'new@example.com'
    const unreg = (extra: Record<string, string> = {}) => full(MED_ANSWERS, { email: EMAIL, ...extra })
    const MED_ANSWERS = { hechal: 'no', extra: 'no', ...MED }
    beforeEach(() => { registry.found = false })
    afterEach(() => { registry.found = true })

    it('בלי טוקן טלפון הבקשה נדחית', async () => {
      const res = await post(unreg({ email_verify_token: createVerifyToken('email', EMAIL) }), '4.4.4.1')
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/לאמת את מספר הטלפון/)
    })

    it('בלי טוקן מייל הבקשה נדחית', async () => {
      const res = await post(unreg({ phone_verify_token: createVerifyToken('phone', '0501234567') }), '4.4.4.2')
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/לאמת את כתובת המייל/)
    })

    it('טוקן שהונפק למספר אחר נדחה', async () => {
      const res = await post(unreg({
        phone_verify_token: createVerifyToken('phone', '0529999999'),
        email_verify_token: createVerifyToken('email', EMAIL),
      }), '4.4.4.3')
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/לאמת את מספר הטלפון/)
    })

    it('עם שני הטוקנים התקפים עוברים את שער האימות', async () => {
      const res = await post(unreg({
        phone_verify_token: createVerifyToken('phone', '0501234567'),
        email_verify_token: createVerifyToken('email', EMAIL),
      }), '4.4.4.4')
      const err = (await res.json()).error as string
      expect(err).not.toMatch(/לאמת את/)
    })

    it('צאצא רשום לא נדרש לטוקנים', async () => {
      registry.found = true
      const res = await post(full(MED_ANSWERS), '4.4.4.5')
      expect(res.status).toBe(500)
    })
  })

  it('בלי פרטי חשבון בנק, או עם פרטים לא תקינים, הבקשה נדחית', async () => {
    const MEDA = { hechal: 'no', extra: 'no', ...MED }
    const noBank = full(MEDA)
    noBank.delete('bank')
    expect((await post(noBank, '6.9.1.1')).status).toBe(400)
    const bad = [
      { bankCode: '77', branchCode: '532', account: '123456' },
      { bankCode: '12', branchCode: '', account: '123456' },
      { bankCode: '12', branchCode: '5321', account: '123456' },
      { bankCode: '12', branchCode: '532', account: '12' },
    ]
    for (const [i, b] of bad.entries()) {
      expect((await post(full(MEDA, { bank: JSON.stringify(b) }), `6.9.2.${i}`)).status, JSON.stringify(b)).toBe(400)
    }
    // בנק הדואר אינו במאגר הסניפים: מספר סניף מוקלד מתקבל
    expect((await post(full(MEDA, { bank: JSON.stringify({ bankCode: '9', branchCode: '1', account: '12345678' }) }), '6.9.3.1')).status).toBe(500)
  })
})

describe('🔴 14.12: הזנת בקשה במשרד (?office=1)', () => {
  const office = (form: FormData) => POST({ nextUrl: new URL('http://x/api/medical/submit?office=1'), headers: new Headers({ 'x-forwarded-for': '10.0.0.1' }), cookies: { get: () => undefined }, formData: async () => form } as never)
  const form = () => {
    const f = new FormData()
    f.set('id_number', '123456782'); f.set('phone', '0501234567'); f.set('email', 'x@example.com')
    f.set('reason', 'צריך סיוע'); f.set('aid_type', 'medical')
    f.set('answers', NO_ANSWERS); f.set('contacts', contactsJson(RABBI)); f.set('bank', BANK)
    f.append('medical', new File([PDF_BYTES], 'a.pdf'))
    f.set('full_name', 'ישראל ישראלי'); f.set('birth_date', '1980-01-01'); f.set('marital_status', 'נשואים'); f.set('address', 'רחוב 1'); f.set('city', 'בני ברק')
    f.append('id_card', new File([PDF_BYTES], 'id.pdf'))
    addRecommendation(f)
    return f
  }
  beforeEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; inserts.length = 0; registry.found = false })
  afterEach(() => { staffState.staff = null; registry.found = true })

  it('בלי איש צוות מחובר — נחסם', async () => {
    expect((await office(form())).status).toBe(403)
    expect(inserts).toHaveLength(0)
  })
  it('צוות: בלי קוד אימות ובלי חתימה, נשמר כ"הוזנה במשרד"', async () => {
    staffState.staff = { userId: 'u1' }
    const res = await office(form())
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(500) // הגיע לשמירה (מדומה ככישלון)
    expect((inserts[0] as { source?: string }).source).toBe('admin')
  })
  it('גם בצוות — בלי בנק נדחה', async () => {
    staffState.staff = { userId: 'u1' }
    const f = form(); f.delete('bank')
    expect((await office(f)).status).toBe(400)
  })
})

describe('קישור /medical/new', () => {
  it('עמוד הקישור קיים ומציג את הטופס בלי כניסה', async () => {
    const mod = await import('@/app/medical/new/page')
    expect(typeof mod.default).toBe('function')
    expect(mod.metadata.title).toMatch(/בקשת סיוע/)
  })
})
