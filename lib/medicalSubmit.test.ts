import { describe, it, expect, vi, beforeEach } from 'vitest'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const remove = vi.fn(async () => ({ error: null }))
const upload = vi.fn(async () => ({ error: null }))
const admin = {
  storage: { from: () => ({ upload, remove, getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) },
  from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: 'boom' } }) }) }) }),
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => admin }))
vi.mock('@/lib/departmentGates', () => ({ isDepartmentAccessible: async () => true, departmentClosedMessage: () => '' }))
vi.mock('@/lib/portalBeneficiary', () => ({ resolveBeneficiaryByEnteredId: async () => ({ id: 'b1' }) }))

import { POST } from '@/app/api/medical/submit/route'

const NO_ANSWERS = JSON.stringify({ hechal: 'no', extra: 'no' })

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
    form.set('privacy_consent', '1')
    form.append('signature', new File([PNG], 'signature.png'))
    const req = { nextUrl: new URL('http://x/api/medical/submit'), headers: new Headers({ 'x-forwarded-for': '9.9.9.9' }), cookies: { get: () => undefined }, formData: async () => form } as never
    const res = await POST(req)
    expect(res.status).toBe(500)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledTimes(1)
    const paths = (remove.mock.calls[0] as unknown as [string[]])[0]
    expect(paths).toHaveLength(2)
  })

  const post = (form: FormData, ip: string) => POST({ nextUrl: new URL('http://x/api/medical/submit'), headers: new Headers({ 'x-forwarded-for': ip }), cookies: { get: () => undefined }, formData: async () => form } as never)
  const base = () => {
    const f = new FormData()
    f.set('id_number', '123456782')
    f.set('phone', '0501234567')
    f.set('answers', NO_ANSWERS)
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
    f.set('privacy_consent', '1')
    f.append('signature', new File([PNG], 'signature.png'))
    f.append('medical', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], 'a.pdf'))
    return f
  }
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
    expect((await post(full({ hechal: 'yes', ...HECHAL, extra: 'yes', extraDetails: 'מענק מהקופה' }), '6.6.8.1')).status).toBe(500)
    expect((await post(full({ hechal: 'no', extra: 'no' }), '6.6.8.2')).status).toBe(500)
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

  it('בלי אישור פרטיות הבקשה נחסמת', async () => {
    const f = base()
    f.append('signature', new File([PNG], 'signature.png'))
    const res = await post(f, '8.8.8.1')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/פרטיות/)
  })

  it('בלי חתימה, או עם חתימה שאינה תמונה, הבקשה נחסמת', async () => {
    const f = base()
    f.set('privacy_consent', '1')
    expect((await post(f, '8.8.8.2')).status).toBe(400)
    f.append('signature', new File(['hello'], 'signature.png'))
    const res = await post(f, '8.8.8.3')
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/לחתום/)
    expect(upload).not.toHaveBeenCalled()
  })
})

describe('קישור /medical/new', () => {
  it('עמוד הקישור קיים ומציג את הטופס בלי כניסה', async () => {
    const mod = await import('@/app/medical/new/page')
    expect(typeof mod.default).toBe('function')
    expect(mod.metadata.title).toMatch(/בקשת סיוע/)
  })
})
