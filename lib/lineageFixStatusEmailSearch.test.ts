import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// חיפוש "בדוק מצב תיקון" לפי מייל: נתוני דמה בלבד.

const calls: { ilike: unknown[][]; or: unknown[] } = { ilike: [], or: [] }
let rows: { id: string; id_number: string | null; full_name: string | null; family_name: string | null; eligibility_status: string | null }[] = []
const loadFault = vi.fn()

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => ({ userId: 'u1' }),
  forbidden: () => new Response('forbidden', { status: 403 }),
  getServiceClient: () => ({
    from: () => ({
      select: () => {
        const done = () => ({ limit: async () => ({ data: rows, error: null }) })
        return {
          ilike: (...a: unknown[]) => { calls.ilike.push(a); return done() },
          or: (a: unknown) => { calls.or.push(a); return done() },
        }
      },
    }),
  }),
}))
vi.mock('@/lib/lineageFaultLoad', () => ({ loadLineageFault: (...a: unknown[]) => loadFault(...a) }))
vi.mock('@/lib/sendMail', () => ({ deliverMail: vi.fn() }))
vi.mock('@/lib/activityLog', () => ({ logActivity: vi.fn() }))

import { GET } from '@/app/api/admin/lineage-fix-status/route'

const get = (doc: string) => GET(new Request(`http://x/api/admin/lineage-fix-status?doc=${encodeURIComponent(doc)}`) as unknown as NextRequest)
const fam = (id: string, name: string) => ({ id, id_number: '000000001', full_name: name, family_name: name, eligibility_status: 'deep_review' })

beforeEach(() => {
  calls.ilike = []; calls.or = []; rows = []
  loadFault.mockReset().mockResolvedValue({ ok: false, status: 404, error: 'stop' })
})

describe('GET lineage-fix-status לפי מייל', () => {
  it('מייל תקין מחפש בשדה email בלי הבדל אותיות וברווחים, ולא לפי ת.ז.', async () => {
    rows = [fam('b1', 'דמו')]
    await get('  Demo.User@Example.com ')
    expect(calls.ilike).toEqual([['email', 'demo.user@example.com']])
    expect(calls.or).toEqual([])
    expect(loadFault).toHaveBeenCalledWith(expect.anything(), 'b1')
  })

  it('מייל עם תווי LIKE מוברח', async () => {
    await get('a_b%c@example.com')
    expect(calls.ilike[0][1]).toBe('a\\_b\\%c@example.com')
  })

  it('מייל שלא נמצא: הודעה ברורה ו-404', async () => {
    const r = await get('nobody@example.com')
    expect(r.status).toBe(404)
    expect((await r.json()).error).toBe('לא נמצא תיק עם כתובת המייל הזו')
  })

  it('מייל של כמה משפחות: רשימה לבחירה, בלי לבחור אחת', async () => {
    rows = [fam('b1', 'דמו א'), fam('b2', 'דמו ב')]
    const r = await get('shared@example.com')
    const d = await r.json()
    expect(d.matches.map((m: { id: string }) => m.id)).toEqual(['b1', 'b2'])
    expect(loadFault).not.toHaveBeenCalled()
  })

  it('ת.ז. ממשיכה לעבוד כמו קודם', async () => {
    rows = [fam('b1', 'דמו')]
    await get('012345678')
    expect(calls.ilike).toEqual([])
    expect(String(calls.or[0])).toContain('id_number.in.(012345678,12345678)')
    expect(loadFault).toHaveBeenCalledWith(expect.anything(), 'b1')
  })

  it('קלט שאינו ת.ז., דרכון או מייל: שגיאה שמזכירה גם מייל', async () => {
    const r = await get('not valid!')
    expect(r.status).toBe(400)
    expect((await r.json()).error).toContain('מייל')
  })
})
