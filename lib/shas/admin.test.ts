import { describe, expect, it } from 'vitest'
import { dafOwners, matchesLearner, parseTesters, percent, sourceLabel } from './admin'
import { tractateByKey } from './catalog'
import { isAllowed } from './data'

describe('רשימת בודקים', () => {
  it('ת"ז וטלפונים, שורה לכל אחד, בלי כפילויות', () => {
    const r = parseTesters('039337423\n050-123-4567\n\n 0501234567 \n+972 50 765 4321')
    expect(r.testers).toEqual(['039337423', '0501234567', '0507654321'])
    expect(r.invalid).toEqual([])
  })
  it('שורה שאינה ת"ז ואינה טלפון נדחית', () => {
    const r = parseTesters('123\nabc\n039337423')
    expect(r.testers).toEqual(['039337423'])
    expect(r.invalid).toEqual(['123', 'abc'])
  })
  it('הרשימה שנשמרת מזוהה ב-isAllowed', () => {
    const { testers } = parseTesters('+972-50-765-4321\n39337423')
    expect(isAllowed({ open: false, testers }, { phone: '0507654321' })).toBe(true)
    expect(isAllowed({ open: false, testers }, { idNumber: '039337423' })).toBe(true)
    expect(isAllowed({ open: false, testers }, { phone: '0500000000' })).toBe(false)
  })
})

describe('חיפוש לומד', () => {
  const l = { full_name: 'משה כהן', id_number: '039337423', phone: '0501234567', city: 'בני ברק' }
  it('לפי שם ועיר', () => {
    expect(matchesLearner(l, 'כהן')).toBe(true)
    expect(matchesLearner(l, 'בני  ברק')).toBe(true)
    expect(matchesLearner(l, 'לוי')).toBe(false)
  })
  it('לפי ת"ז, גם בלי אפס מוביל', () => {
    expect(matchesLearner(l, '39337423')).toBe(true)
    expect(matchesLearner(l, '0393')).toBe(true)
  })
  it('לפי טלפון, גם עם מקפים או 972', () => {
    expect(matchesLearner(l, '050-123')).toBe(true)
    expect(matchesLearner(l, '972501234567')).toBe(true)
    expect(matchesLearner(l, '4567')).toBe(true)
  })
  it('חיפוש ריק מחזיר הכול', () => {
    expect(matchesLearner(l, '  ')).toBe(true)
  })
})

describe('מפת דפים', () => {
  it('כל דף שייך להתחייבות שמכסה אותו, ורק בתוך המסכת', () => {
    const tr = tractateByKey('berachot')!
    const m = dafOwners(tr, [{ id: 'a', from_daf: 2, to_daf: 4 }, { id: 'b', from_daf: 64, to_daf: 70 }])
    expect([...m.keys()]).toEqual([2, 3, 4, 64])
    expect(m.get(3)?.id).toBe('a')
    expect(m.get(64)?.id).toBe('b')
  })
})

describe('תוויות', () => {
  it('מקור ואחוז', () => {
    expect(sourceLabel('nedarim')).toBe('נדרים')
    expect(sourceLabel('xx')).toBe('—')
    expect(percent(1234, 2711)).toBe(45.5)
    expect(percent(1, 0)).toBe(0)
  })
})
