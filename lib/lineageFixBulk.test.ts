import { describe, it, expect } from 'vitest'
import { splitFixBulk, FIX_BULK_BATCH } from '@/lib/lineageFixBulk'

const row = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, full_name: `שם ${id}`, family_name: `משפחה ${id}`, email: `${id}@x.co`, ...extra }) as never

const now = new Date('2026-12-01T10:00:00Z')
const plan = (o: Partial<Record<'toSend' | 'noEmail' | 'noLineage' | 'alreadySent' | 'otherReason' | 'chainOk', unknown[]>>) =>
  ({ toSend: [], noEmail: [], noLineage: [], alreadySent: [], otherReason: [], chainOk: [], ...o }) as never

describe('splitFixBulk', () => {
  it('נמענים רגילים נשארים, ומי שקיבל קישור היום מדולג', () => {
    const r = splitFixBulk(plan({
      toSend: [row('a'), row('b', { lineage_link_sent_at: '2026-12-01T08:00:00Z' }), row('c', { lineage_link_sent_at: '2026-11-20T08:00:00Z' })],
    }), now)
    expect(r.toSend.map(p => p.id)).toEqual(['a', 'c'])
    expect(r.skipped.sentToday.map(p => p.id)).toEqual(['b'])
  })

  it('מי שבלי מייל או בלי עץ, סדר תקין או סיבה אחרת מדווחים כדילוג עם הסיבה', () => {
    const r = splitFixBulk(plan({
      noEmail: [row('n1')], noLineage: [row('n2')], chainOk: [row('k')], otherReason: [row('o')], alreadySent: [row('s')],
    }), now)
    expect(r.toSend).toEqual([])
    expect(r.skipped.noEmail.map(p => p.id)).toEqual(['n1', 'n2'])
    expect(r.skipped.chainOk.map(p => p.id)).toEqual(['k'])
    expect(r.skipped.otherReason.map(p => p.id)).toEqual(['o'])
    expect(r.skipped.sentToday.map(p => p.id)).toEqual(['s'])
  })

  it('קבוצת שליחה קטנה מספיק לקריאה אחת', () => {
    expect(FIX_BULK_BATCH).toBeGreaterThan(0)
    expect(FIX_BULK_BATCH).toBeLessThanOrEqual(20)
  })
})
