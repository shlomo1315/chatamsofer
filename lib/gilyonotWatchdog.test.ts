import { describe, it, expect } from 'vitest'
import { checkDelivery, diagnose, STALL_MS, type WatchIssue, type WatchStats } from './gilyonotWatchdog'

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

describe('checkDelivery', () => {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString()
  const done = (o: Partial<WatchStats>) => stats({ pending: 0, ...o })
  it('ויחי 23.12: 1,311 נמסרו מתוך 11,311 = התראה', () => {
    expect(checkDelivery(issue({ status: 'sent', completed_at: ago(61) }), done({ sent: 11311, delivered: 1311 }), now)?.kind).toBe('report_low')
  })
  it('ויגש: 9,791 מתוך 11,357 = דוח תקין', () => {
    expect(checkDelivery(issue({ status: 'sent', completed_at: ago(61) }), done({ sent: 11357, delivered: 9791 }), now)?.kind).toBe('report_ok')
  })
  it('כישלונות שנרשמו נספרים במכנה', () => {
    expect(checkDelivery(issue({ status: 'sent', completed_at: ago(61) }), done({ sent: 1311, failed: 10000, delivered: 1311 }), now)?.kind).toBe('report_low')
  })
  it('פחות משעה אחרי הסיום: עוד לא מדווחים', () => {
    expect(checkDelivery(issue({ status: 'sent', completed_at: ago(20) }), done({ sent: 11311, delivered: 1311 }), now)).toBeNull()
  })
  it('באמצע שליחה: התראה אחרי חצי שעה עם מסירה נמוכה, ולא לפני', () => {
    const s = stats({ pending: 9000, sent: 2300, delivered: 250 })
    expect(checkDelivery(issue({ started_at: ago(31) }), s, now)?.kind).toBe('low_midway')
    expect(checkDelivery(issue({ started_at: ago(10) }), s, now)).toBeNull()
  })
})
