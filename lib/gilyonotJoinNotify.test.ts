import { describe, expect, it } from 'vitest'
import { ilTime, joinNoticeMail, summaryProblems, weeklySummaryMail, type JoinApp, type SummaryData } from './gilyonotJoinNotify'

const app = (over: Partial<JoinApp> = {}): JoinApp => ({
  id: 'a1', full_name: 'משה כהן', phone: '0521234567', email: 'm@x.co', city: 'בני ברק', synagogue: 'אהל משה',
  address: 'רבי עקיבא 10', quantity: 20, notes: 'בדלת', status: 'pending', created_at: '2026-12-14T10:00:00Z', ...over,
})

const NOW = new Date('2026-12-20T07:00:00Z')
const data = (over: Partial<SummaryData> = {}): SummaryData => ({
  since: '2026-12-13T07:00:00Z', until: NOW.toISOString(), week: [], totalWeb: 12, unsentOld: [],
  state: { lastRunAt: '2026-12-20T06:58:00Z', lastSent: 0, lastFailed: 0, lastError: null }, ...over,
})

describe('ilTime', () => {
  it('formats in Israel time', () => expect(ilTime('2026-12-14T10:00:00Z')).toBe('14.12.2026 · 12:00'))
  it('empty for missing/invalid', () => { expect(ilTime(null)).toBe(''); expect(ilTime('x')).toBe('') })
})

describe('joinNoticeMail', () => {
  it('includes every field the registrant filled', () => {
    const { subject, html } = joinNoticeMail(app())
    expect(subject).toBe('נרשם חדש למערך המפיצים: משה כהן · בני ברק · אהל משה')
    for (const v of ['0521234567', 'm@x.co', 'רבי עקיבא 10', '20', 'בדלת', '14.12.2026 · 12:00', 'ממתינה לאישור']) expect(html).toContain(v)
  })
  it('marks a late (backfilled) registration', () => {
    expect(joinNoticeMail(app(), true).html).toContain('לפני שהופעלה השליחה')
    expect(joinNoticeMail(app(), false).html).not.toContain('לפני שהופעלה השליחה')
  })
  it('escapes HTML in user input', () => {
    expect(joinNoticeMail(app({ notes: '<script>x</script>' })).html).not.toContain('<script>x')
  })
})

describe('weekly summary', () => {
  it('all good when everything was sent and the worker ran recently', () => {
    const d = data({ week: [app({ notify_sent_at: '2026-12-14T10:00:20Z', delivery: 'delivered' } as never)] })
    expect(summaryProblems(d, NOW)).toEqual([])
    const m = weeklySummaryMail(d, NOW)
    expect(m.subject).toContain('נרשם אחד')
    expect(m.subject).toContain('הכול תקין')
    expect(m.html).toContain('נמסר לתיבה')
  })
  it('flags unsent, bounced, stale worker and older unsent', () => {
    const d = data({
      week: [app({ id: 'a', notify_sent_at: null, notify_error: 'boom' }), app({ id: 'b', notify_sent_at: '2026-12-14T10:01:00Z', delivery: 'bounced' } as never)],
      unsentOld: [app({ id: 'c', created_at: '2026-12-01T10:00:00Z' })],
      state: { lastRunAt: '2026-12-19T00:00:00Z', lastSent: 0, lastFailed: 1, lastError: 'boom' },
    })
    const p = summaryProblems(d, NOW)
    expect(p.join('\n')).toContain('הרשמות מהשבוע לא נשלחו')
    expect(p.join('\n')).toContain('מלפני השבוע')
    expect(p.join('\n')).toContain('חזרו')
    expect(p.join('\n')).toContain('לא רצה מאז')
    expect(weeklySummaryMail(d, NOW).subject).toContain('יש בעיה')
  })
  it('empty week still reports', () => {
    expect(weeklySummaryMail(data(), NOW).subject).toContain('אין נרשמים השבוע')
  })
})
