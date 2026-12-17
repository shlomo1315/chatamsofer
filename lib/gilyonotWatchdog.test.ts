import { describe, it, expect } from 'vitest'
import { diagnose, STALL_MS, type WatchIssue, type WatchStats } from './gilyonotWatchdog'

// 17.12 ויגש: הגיליון נסגר כ"נשלח" אחרי 2 שניות, 11,358 נשארו ממתינים ואף אחד לא קיבל
const now = new Date('2026-12-17T13:20:00Z')
const issue = (o: Partial<WatchIssue> = {}): WatchIssue => ({
  id: 'i1', parasha: 'פרשת ויגש', status: 'sending', started_at: '2026-12-17T13:06:52Z', completed_at: null, total_count: 11358, ...o,
})
const stats = (o: Partial<WatchStats> = {}): WatchStats => ({ pending: 11358, sent: 0, failed: 0, lastSentAt: null, ...o })

describe('diagnose', () => {
  it('"נשלח" עם ממתינים = נעצר באמצע', () => {
    expect(diagnose(issue({ status: 'sent', completed_at: '2026-12-17T13:06:54Z' }), stats(), now)?.kind).toBe('closed_early')
  })
  it('"נשלח" בלי ממתינים = תקין', () => {
    expect(diagnose(issue({ status: 'sent' }), stats({ pending: 0, sent: 11358 }), now)).toBeNull()
  })
  it('בשליחה בלי התקדמות 5 דקות = תקוע', () => {
    expect(diagnose(issue(), stats(), now)?.kind).toBe('stalled')
  })
  it('בשליחה עם מייל שיצא לפני דקה = תקין', () => {
    expect(diagnose(issue(), stats({ sent: 500, lastSentAt: new Date(now.getTime() - 60_000).toISOString() }), now)).toBeNull()
  })
  it('שליחה שהתחילה עכשיו עוד לא נחשבת תקועה', () => {
    expect(diagnose(issue({ started_at: new Date(now.getTime() - STALL_MS + 1000).toISOString() }), stats(), now)).toBeNull()
  })
  it('עצירה ידנית (paused) לא נחשבת תקיעה', () => {
    expect(diagnose(issue({ status: 'paused' }), stats(), now)).toBeNull()
  })
  it('טיוטה לא נבדקת', () => {
    expect(diagnose(issue({ status: 'draft' }), stats(), now)).toBeNull()
  })
})
