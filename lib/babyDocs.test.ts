import { describe, it, expect } from 'vitest'
import { babiesOf, babyDocPatch, babyNamesPatch, childMatchesSingleBaby } from './babyNames'

// המקרה מהשטח (אסתר, 30.11): בעריכה דרכון התינוק תוקן ל-000038640, אך במסך הראשי
// נשאר 222222222 — העותק הישן שבתוך babies[0] ובכרטסת המשפחה.

const esther = {
  baby_id_type: 'passport',
  baby_id_number: '000038640',
  baby_gender: 'male',
  babies: [{ name: 'שמעון', gender: 'male', id_type: 'passport', id_number: '222222222' }],
}

describe('מספר מסמך התינוק — מקור אמת אחד', () => {
  it('המסך הראשי מציג את המספר מהשדה הערוך ולא עותק ישן מהמערך', () => {
    const [b] = babiesOf(esther)
    expect(b.id_number).toBe('000038640')
    expect(b.id_type).toBe('passport')
    expect(b.name).toBe('שמעון')
  })

  it('במערך בלי ת"ז ומין (רשומות ותיקות) → משלימים מהשדות', () => {
    const [b] = babiesOf({ baby_id_type: 'id', baby_id_number: '246932792', baby_gender: 'male', babies: [{ name: 'שמעון', gender: null, id_type: null, id_number: null }] })
    expect(b.id_number).toBe('246932792')
    expect(b.id_type).toBe('id')
    expect(b.gender).toBe('male')
  })

  it('תאומים — המערך נשאר כמות שהוא', () => {
    const babies = [{ name: 'א', id_number: '1' }, { name: 'ב', id_number: '2' }]
    expect(babiesOf({ baby_id_number: '9', babies })).toEqual(babies)
  })

  it('עריכה בלידה בודדת כותבת את המספר גם ל-babies[0] ושומרת על השם החדש', () => {
    const named = babyNamesPatch({ babies: esther.babies }, ['שמעון חיים'])
    const patch = babyDocPatch({ babies: named.babies }, { idType: 'passport', idNumber: ' 000038640 ', gender: 'male' })
    expect(patch.baby_id_number).toBe('000038640')
    expect(patch.babies).toEqual([{ name: 'שמעון חיים', gender: 'male', id_type: 'passport', id_number: '000038640' }])
  })

  it('ניקוי המספר בעריכה מנקה אותו גם במערך', () => {
    const patch = babyDocPatch({ babies: esther.babies }, { idType: 'passport', idNumber: '', gender: 'male' })
    expect(patch.baby_id_number).toBeNull()
    expect((patch.babies as { id_number: unknown }[])[0].id_number).toBeNull()
  })

  it('תאומים — העריכה לא נוגעת במערך', () => {
    const patch = babyDocPatch({ babies: [{ id_number: '1' }, { id_number: '2' }] }, { idType: 'id', idNumber: '1', gender: 'male' })
    expect(patch).not.toHaveProperty('babies')
  })
})

describe('כרטסת המשפחה אחרי עריכת מספר', () => {
  const aidId = 'aid-1'
  it('הילד מזוהה לפי שיוך לתיק גם כשהמספר בכרטסת ישן', () => {
    expect(childMatchesSingleBaby({ id_number: '222222222', maternity_aid_id: aidId }, aidId, ['000038640', '222222222'])).toBe(true)
  })
  it('ילד ללא שיוך מזוהה לפי המספר הישן', () => {
    expect(childMatchesSingleBaby({ id_number: '222222222' }, aidId, ['000038640', '222222222'])).toBe(true)
  })
  it('אח אחר לא מזוהה', () => {
    expect(childMatchesSingleBaby({ id_number: '771011384' }, aidId, ['000038640', '222222222'])).toBe(false)
    expect(childMatchesSingleBaby({ id_number: null }, aidId, ['', null])).toBe(false)
  })
})
