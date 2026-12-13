import { describe, it, expect, vi } from 'vitest'

const msgs: Record<string, { text: string }> = {
  temp_notice: { text: 'הודעה זמנית' }, welcome: { text: 'ברוכים הבאים' },
  menu: { text: 'תפריט' }, invalid: { text: 'הקשה שגויה' },
  overload_notice: { text: 'עומס חריג' },
}
vi.mock('@/lib/mainMenuPhone', () => ({ getMainMenuMessages: async () => msgs }))
vi.mock('./holidays', () => ({ holidays: async () => ({ type: 'simpleMessage', files: [{ text: 'חגים' }] }) }))
const postponed = { on: false }
vi.mock('./holidaysData', () => ({
  findMembersByPhone: async () => [{ id: 'b1' }],
  getRecipient: async () => ({ center_id: 'c1' }),
  isCenterPostponed: async () => postponed.on,
}))
vi.mock('@/lib/holidayDistributions', () => ({ getLiveDistribution: async () => ({ id: 'd1' }) }))
vi.mock('@/lib/holidayPhoneMessages', () => ({ getHolidayMessages: async () => ({ center_postponed: { text: 'המוקד נדחה' } }) }))
vi.mock('@/lib/awaitingFix', () => ({ isAwaitingFix: () => false }))
const guard = { pausedUntil: null as number | null }
vi.mock('@/lib/nedarimGuard', () => ({ nedarimPausedUntil: async () => guard.pausedUntil }))
vi.mock('./maternity', () => ({ maternity: async () => ({ type: 'simpleMessage', files: [{ text: 'יולדות' }] }) }))

import { mainMenu } from './menu'

const ctx = (params: Record<string, string> = {}) => ({ system: 'main' as const, ext: 'menu', params, phone: '972501234567', callId: 'c1' })
const text = (r: unknown) => JSON.stringify(r)

describe('תפריט ראשי: בלי שיוך וטעינה למוקדים', () => {
  it('התפריט מציע רק 1,2,9', async () => {
    const r = text(await mainMenu(ctx()))
    expect(r).toContain('1,2,9')
  })
  it('מקש 3 הוא הקשה שגויה, גם ממספר של מוקד', async () => {
    const r = text(await mainMenu(ctx({ menuChoice: '3' })))
    expect(r).toContain('הקשה שגויה')
    expect(r).not.toContain('טעינת מוקד')
  })
  it('ההודעה הזמנית נשמעת בפתיחה לפני "ברוכים הבאים", ולא אחרי הקשה שגויה', async () => {
    const open = text(await mainMenu(ctx()))
    expect(open.indexOf('הודעה זמנית')).toBeGreaterThan(-1)
    expect(open.indexOf('הודעה זמנית')).toBeLessThan(open.indexOf('ברוכים הבאים'))
    expect(text(await mainMenu(ctx({ menuChoice: '5' })))).not.toContain('הודעה זמנית')
  })
  it('הודעה זמנית ריקה מדלגים עליה', async () => {
    msgs.temp_notice.text = ''
    const open = (await mainMenu(ctx())) as { files?: unknown[] }
    msgs.temp_notice.text = 'הודעה זמנית'
    expect(JSON.stringify(open)).toContain('ברוכים הבאים')
    expect(JSON.stringify(open)).not.toContain('"text":""')
  })
  it('בחירה 1 וגם 2 עובדות כרגיל', async () => {
    expect(text(await mainMenu(ctx({ menuChoice: '1' })))).toContain('חגים')
    expect(text(await mainMenu(ctx({ menuChoice: '2' })))).toContain('יולדות')
  })
})

describe('מוקד שנדחה (07.12)', () => {
  it('בפתיחה ובמקש 9: הודעת הדחייה במקום ההודעה הכללית', async () => {
    postponed.on = true
    const a = text(await mainMenu(ctx()))
    const b = text(await mainMenu(ctx({ menuChoice: '9' })))
    postponed.on = false
    expect(a).toContain('המוקד נדחה')
    expect(a).not.toContain('הודעה זמנית')
    expect(b).toContain('המוקד נדחה')
  })
  it('משפחה רגילה שומעת את ההודעה הכללית', async () => {
    const r = text(await mainMenu(ctx()))
    expect(r).toContain('הודעה זמנית')
    expect(r).not.toContain('המוקד נדחה')
  })
})

describe('עומס חריג — השומר על נדרים עצר (13.12)', () => {
  it('בפתיחה ובמקשים 1 ו-2: הודעת העומס וניתוק, בלי התפריט', async () => {
    guard.pausedUntil = Date.now() + 600_000
    const open = text(await mainMenu(ctx()))
    const one = text(await mainMenu(ctx({ menuChoice: '1' })))
    const two = text(await mainMenu(ctx({ menuChoice: '2' })))
    guard.pausedUntil = null
    for (const r of [open, one, two]) {
      expect(r).toContain('עומס חריג')
      expect(r).toContain('hangup')
      expect(r).not.toContain('ברוכים הבאים')
    }
    expect(one).not.toContain('חגים')
    expect(two).not.toContain('יולדות')
  })
  it('בלי עצירה — התפריט הרגיל, בלי הודעת העומס', async () => {
    const r = text(await mainMenu(ctx()))
    expect(r).not.toContain('עומס חריג')
    expect(r).toContain('ברוכים הבאים')
  })
  it('נוסח ריק — לא חוסמים גם בזמן עצירה', async () => {
    guard.pausedUntil = Date.now() + 600_000
    msgs.overload_notice.text = ''
    const r = text(await mainMenu(ctx()))
    msgs.overload_notice.text = 'עומס חריג'
    guard.pausedUntil = null
    expect(r).toContain('ברוכים הבאים')
  })
})
