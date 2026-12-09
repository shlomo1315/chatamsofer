import { describe, it, expect } from 'vitest'
import { mergeRecipients } from './gilyonotLists'

const g = (id: string, rows: [string, string | null][]) => ({ id, name: id, rows: rows.map(([email, subscriberId]) => ({ email, subscriberId })) })

describe('mergeRecipients', () => {
  it('מי שבכמה רשימות מקבל פעם אחת', () => {
    const r = mergeRecipients([g('a', [['x@a.com', 's1'], ['y@a.com', 's2']]), g('b', [['X@a.com ', null], ['z@a.com', null]])], new Set())
    expect(r.recipients.map(x => x.email).sort()).toEqual(['x@a.com', 'y@a.com', 'z@a.com'])
    expect(r.duplicates).toBe(1)
  })
  it('שומר subscriberId גם אם הרשימה בלעדיו הופיעה קודם', () => {
    const r = mergeRecipients([g('b', [['x@a.com', null]]), g('a', [['x@a.com', 's1']])], new Set())
    expect(r.recipients).toEqual([{ email: 'x@a.com', subscriberId: 's1' }])
  })
  it('מסנן מוסרים וכתובות לא תקינות', () => {
    const r = mergeRecipients([g('a', [['x@a.com', null], ['bad', null], ['gone@a.com', null]]), g('b', [['gone@a.com', null]])], new Set(['gone@a.com']))
    expect(r.recipients.map(x => x.email)).toEqual(['x@a.com'])
    expect(r.suppressed).toBe(1)
    expect(r.perList[1].count).toBe(0)
  })
  it('מתקן דומיין שגוי מהרשימה המפורשת, ולא שולח פעמיים לכתובת שכבר קיימת', () => {
    const r = mergeRecipients([g('a', [['moshe@gmil.com', 's1'], ['moshe@gmail.com', 's2']]), g('b', [['dov@gmaij.com', null]])], new Set())
    expect(r.recipients).toEqual([
      { email: 'moshe@gmail.com', subscriberId: 's1' },
      { email: 'dov@gmail.com', subscriberId: null },
    ])
    expect(r.duplicates).toBe(1)
    expect(r.fixed).toEqual([
      { from: 'moshe@gmil.com', to: 'moshe@gmail.com', subscriberId: 's1' },
      { from: 'dov@gmaij.com', to: 'dov@gmail.com', subscriberId: null },
    ])
  })
  it('לא מנחש: gmall.com ו-jmail.com נשארים כמו שהם', () => {
    const r = mergeRecipients([g('a', [['a@gmall.com', null], ['b@jmail.com', null]])], new Set())
    expect(r.recipients.map(x => x.email)).toEqual(['a@gmall.com', 'b@jmail.com'])
    expect(r.fixed).toEqual([])
  })
  it('מדלג על כתובות מתות (חזרו שוב ושוב), אבל הכתובת המתוקנת מקבלת הזדמנות', () => {
    const dead = new Set(['a@gmall.com', 'moshe@gmil.com'])
    const r = mergeRecipients([g('a', [['a@gmall.com', null], ['moshe@gmil.com', 's1'], ['ok@x.com', null]])], new Set(), dead)
    expect(r.recipients.map(x => x.email)).toEqual(['moshe@gmail.com', 'ok@x.com'])
    expect(r.bounced).toBe(1)
    expect(r.perList[0].count).toBe(2)
  })
  it('מי שהסיר את הכתובת השגויה לא מקבל גם אחרי התיקון', () => {
    const r = mergeRecipients([g('a', [['moshe@gmil.com', null]])], new Set(['moshe@gmil.com']))
    expect(r.recipients).toEqual([])
    expect(r.suppressed).toBe(1)
  })
})
