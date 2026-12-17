import { describe, it, expect } from 'vitest'
import { babiesEditPatch, syncChildrenWithBabies, type EditBaby } from './maternityBabiesEdit'

const b = (name: string, idNumber: string, gender: EditBaby['gender'] = 'male'): EditBaby => ({ name, idType: 'id', idNumber, gender })

describe('babiesEditPatch', () => {
  it('לידה רגילה — תינוק אחד, השדות הסקלריים', () => {
    const p = babiesEditPatch([b('משה', '123')], false)
    expect(p).toMatchObject({ is_twins: false, baby_name: 'משה', baby_name_pending: false, baby_id_number: '123', baby_gender: 'male' })
    expect(p.babies).toEqual([{ name: 'משה', gender: 'male', id_type: 'id', id_number: '123' }])
  })
  it('תאומים — שני תינוקות, לכל אחד מין ות"ז; ממתין לשם כשלאחד אין', () => {
    const p = babiesEditPatch([b('משה', '123'), b('', '456', 'female')], false)
    expect(p).toMatchObject({ is_twins: true, baby_name: 'משה', baby_name_pending: true })
    expect((p.babies as unknown[])[1]).toEqual({ name: null, gender: 'female', id_type: 'id', id_number: '456' })
  })
  it('"עדיין אין שם" — כל השמות ריקים', () => {
    const p = babiesEditPatch([b('משה', '1'), b('שרה', '2', 'female')], true)
    expect(p.baby_name).toBeNull()
    expect((p.babies as { name: unknown }[]).every(x => x.name === null)).toBe(true)
  })
})

describe('syncChildrenWithBabies', () => {
  const kids = [{ name: 'יעקב', id_number: '999' }, { name: 'ישן', id_number: '123', maternity_aid_id: 'A' }]
  it('מעדכן לפי ת"ז ישנה ומוסיף תאום שני', () => {
    const r = syncChildrenWithBabies(kids, 'A', [b('משה', '124'), b('שרה', '456', 'female')], ['123', ''], '2026-12-01', false)
    expect(r.touched).toBe(true)
    expect(r.children).toHaveLength(3)
    expect(r.children[1]).toMatchObject({ name: 'משה', id_number: '124', birth_date: '2026-12-01' })
    expect(r.children[2]).toMatchObject({ name: 'שרה', id_number: '456', gender: 'female', maternity_aid_id: 'A', birth_status: 'pending' })
    expect(r.children[0]).toEqual(kids[0])
  })
  it('תאומים → רגילה: הילד השני לא נמחק', () => {
    const twins = [...kids, { name: 'שרה', id_number: '456', maternity_aid_id: 'A' }]
    const r = syncChildrenWithBabies(twins, 'A', [b('משה', '123')], ['123'], '2026-12-01', false)
    expect(r.children).toHaveLength(3)
  })
})
