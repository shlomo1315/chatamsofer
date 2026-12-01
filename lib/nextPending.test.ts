import { describe, it, expect, vi, afterEach } from 'vitest'
import { goToNextPending } from './nextPending'
import { endOfBucketMessage, workingBucket, pickNextPendingAfter } from './maternityBuckets'

const opts = {
  table: 'maternity_aids', statusColumn: 'status', pendingValues: ['deep_review'],
  currentId: 'a', detailBase: '/admin/maternity', listPath: '/admin/maternity', detailQuery: '?st=deep_review',
}
const mockFetch = (id: string | null) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ id }) }))

afterEach(() => vi.unstubAllGlobals())

describe('מעבר ללידה הבאה אחרי אישור או דחייה', () => {
  it('יש לידה הבאה: עוברים אליה באותה לשונית, בלי הודעה', async () => {
    mockFetch('b')
    const router = { push: vi.fn(), refresh: vi.fn() }
    const onEmpty = vi.fn()
    await goToNextPending({} as never, router, { ...opts, onEmpty })
    expect(router.push).toHaveBeenCalledWith('/admin/maternity/b?st=deep_review')
    expect(onEmpty).not.toHaveBeenCalled()
  })

  it('הרשימה התרוקנה: הודעה ואז מעבר לרשימה (הכל)', async () => {
    mockFetch(null)
    const router = { push: vi.fn(), refresh: vi.fn() }
    const onEmpty = vi.fn()
    await goToNextPending({} as never, router, { ...opts, onEmpty })
    expect(onEmpty).toHaveBeenCalledTimes(1)
    expect(router.push).toHaveBeenCalledWith('/admin/maternity')
  })
})

describe('הודעת סוף הרשימה', () => {
  it('מציגה את שם הלשונית שהסתיימה', () => {
    expect(endOfBucketMessage('deep_review')).toBe(
      'שימו לב: אין יותר לידות בסטטוס ממתין לאישור מנהל. הינך מועבר לכל הלידות.')
    expect(endOfBucketMessage('pending')).toContain('ממתין לאישור.')
  })
  it('הלשונית נקבעת לפי st, ואחרת לפי סטטוס התיק', () => {
    expect(workingBucket('deep_review', 'pending')).toBe('deep_review')
    expect(workingBucket(null, 'deep_review')).toBe('deep_review')
    expect(workingBucket('all', 'pending')).toBe('pending')
  })
})

describe('בחירת הלידה הבאה', () => {
  const rows = [
    { id: 'c', created_at: '2026-03-01', status: 'deep_review' },
    { id: 'b', created_at: '2026-02-01', status: 'deep_review' },
  ]
  it('הלידה שטופלה לא ברשימה, והבאה היא זו שמתחתיה', () => {
    expect(pickNextPendingAfter(rows, { id: 'a', created_at: '2026-04-01' })).toBe('c')
  })
  it('אין שום לידה נוספת: null', () => {
    expect(pickNextPendingAfter([], { id: 'a', created_at: '2026-04-01' })).toBeNull()
  })
})
