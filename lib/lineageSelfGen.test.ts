import { describe, it, expect } from 'vitest'
import { withSelfGen, ancestorIsNotSelf } from './lineageSelfGen'

const gens = [
  { generation: 1, name: 'מרן החתם סופר', status: 'verified' as const },
  { generation: 5, name: 'רבי ראובן ומרת לאה כהן', status: 'verified' as const },
]

describe('הנרשם מול אב קדמון בדורות 1–5', () => {
  // נרשם שהת"ז שלו חתומה על צומת הסבא, והשרשרת מסתיימת בו.
  const ben = { id: 'b', id_number: '000000018', full_name: 'פלוני', spouse_name: 'פלונית', family_name: 'פלוני',
    lineage_chain: [{ generation: 5, name: 'רבי ראובן ומרת לאה כהן' }] }
  const terminal = { name: 'רבי ראובן ומרת לאה כהן', id_number: '000000018', generation: 5 }

  it('צומת של סבא בדור 5 אינו הנרשם, גם כשהת"ז שלו חתומה עליו', () => {
    expect(ancestorIsNotSelf(ben, terminal)).toBe(true)
    const r = withSelfGen(gens, ben, terminal)
    expect(r.selfIsNode).toBe(false)
    expect(r.gens[r.gens.length - 1]).toMatchObject({ generation: 6, status: 'pending' })
  })
  it('משפחה שנרשמה בדור 3 בשמה שלה — הצומת הוא היא', () => {
    const adler = { id: 'a', id_number: '771486081', full_name: 'אברהם', spouse_name: 'חוה', family_name: 'אדלר', lineage_chain: [] }
    expect(ancestorIsNotSelf(adler, { name: 'רבי אברהם ומרת חוה אדלר', generation: 3 })).toBe(false)
  })
  it('מדור 6 ומטה — ההתנהגות הקיימת לא משתנה', () => {
    expect(ancestorIsNotSelf(ben, { ...terminal, generation: 6 })).toBe(false)
  })
})
