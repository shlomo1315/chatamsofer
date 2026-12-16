import { describe, it, expect } from 'vitest'
import { familyCanEditLineage, earlyGenerationsTouched, familyChainSelfName, isFamilyEarlyEditReason, familyEarlyEditReason } from './familyLineageEdit'
import { isAutoDeepReason } from './earlyLineageGate'
import { tooFewReason } from './minGenerations'

const c = (...names: (string | [string, string])[]) => names.map((n, i) => ({
  generation: i + 1, name: Array.isArray(n) ? n[0] : n, relation: Array.isArray(n) ? n[1] : (i ? 'son' : null),
}))

describe('familyCanEditLineage — מי רשאית לתקן', () => {
  it('ממתין ובדיקה מעמיקה — כן; מאושר, נדחה, ממתין למסמכים — לא', () => {
    expect(familyCanEditLineage('pending')).toBe(true)
    expect(familyCanEditLineage('deep_review', 'x')).toBe(true)
    expect(familyCanEditLineage('approved')).toBe(false)
    expect(familyCanEditLineage('rejected', 'אין ייחוס')).toBe(false)
    expect(familyCanEditLineage('docs_pending')).toBe(false)
  })
  it('נדחתה רק כי חסרים דורות — רשאית להשלים', () => {
    expect(familyCanEditLineage('rejected', tooFewReason(5))).toBe(true)
  })
  it('נדחתה ידנית — נעולה: בלי סיבה, עם סיבה, או סדר דורות שגוי', () => {
    expect(familyCanEditLineage('rejected', null)).toBe(false)
    expect(familyCanEditLineage('rejected', '')).toBe(false)
    expect(familyCanEditLineage('rejected', 'דור 2–5 אינו בקובץ המאושר (דור 4: פלוני)')).toBe(false)
  })
})

describe('earlyGenerationsTouched — נגיעה בחמשת הדורות הראשונים', () => {
  const before = c('מרן', 'א', 'ב', 'ג', 'ד', 'ה', 'ו')
  it('שינוי רק בדורות 6 ומטה — לא נגעה', () => {
    expect(earlyGenerationsTouched(before, c('רבינו החתם סופר', 'א', 'ב', 'ג', 'ד', 'ה ומרת שרה', 'ו', 'ז'))).toBeNull()
  })
  it('שם אחר בדור 3 — נגעה בדור 3', () => {
    expect(earlyGenerationsTouched(before, c('מרן', 'א', 'אחר', 'ג', 'ד', 'ה'))).toBe(3)
  })
  it('בן↔חתן בדור 4 (גם כשלא נכתב לצומת המשותף) — נגעה בדור 4', () => {
    expect(earlyGenerationsTouched(before, before, c('מרן', 'א', 'ב', ['ג', 'son_in_law'], 'ד'))).toBe(4)
  })
  it('סימון בן/חתן שהיה חסר ונוסף — לא נחשב שינוי', () => {
    const noRel = c('מרן', ['א', ''], 'ב', 'ג', 'ד').map(r => ({ ...r, relation: r.generation === 2 ? null : r.relation }))
    expect(earlyGenerationsTouched(noRel, c('מרן', 'א', 'ב', 'ג', 'ד'))).toBeNull()
  })
  it('משפחה שלא הייתה משויכת — כל דור חדש הוא נגיעה', () => {
    expect(earlyGenerationsTouched(null, c('מרן', 'א', 'ב', 'ג', 'ד', 'ה'))).toBe(2)
  })
})

describe('סיבת הנגיעה', () => {
  it('אינה "אוטומטית" — הבדיקה החוזרת לא משחררת, רק מנהל', () => {
    const r = familyEarlyEditReason(4)
    expect(isFamilyEarlyEditReason(r)).toBe(true)
    expect(isAutoDeepReason(r)).toBe(false)
  })
})

describe('familyChainSelfName — אותו שם בכל המסכים', () => {
  it('נשואים: "שלמה ושרה כהן"', () => {
    expect(familyChainSelfName({ full_name: 'שלמה', spouse_name: 'שרה', family_name: 'כהן', marital_status: 'נשואים' })).toBe('שלמה ושרה כהן')
  })
  it('לא נשואים: שם ומשפחה', () => {
    expect(familyChainSelfName({ full_name: 'יוסף', family_name: 'כהן', marital_status: 'רווק' })).toBe('יוסף כהן')
  })
})

describe('17.12 — משפחה שננעלה לפני התיקון (#1073) משתחררת', async () => {
  const { isAutoRejection } = await import('./familyLineageEdit')
  const { OUT_OF_REF_FAMILY_TEXT } = await import('./outOfRefReason')
  const early = familyEarlyEditReason(4)
  it('נדחה עם נוסח "מחוץ לקובץ" וסיבת בדיקה מעמיקה — אוטומטי ורשאית לתקן', () => {
    expect(isAutoRejection('rejected', early, OUT_OF_REF_FAMILY_TEXT)).toBe(true)
    expect(familyCanEditLineage('rejected', early, OUT_OF_REF_FAMILY_TEXT)).toBe(true)
    expect(familyCanEditLineage('rejected', null, `  ${OUT_OF_REF_FAMILY_TEXT}\n`)).toBe(true)
  })
  it('דחייה ידנית של המשרד — נשארת נעולה', () => {
    expect(isAutoRejection('rejected', early, 'לא צאצא')).toBe(false)
    expect(familyCanEditLineage('rejected', null, 'לא צאצא')).toBe(false)
    expect(isAutoRejection('rejected', null, null)).toBe(false)
  })
  it('מאושר עם הנוסח (שארית) — לא נחשב נדחה', () => {
    expect(isAutoRejection('approved', null, OUT_OF_REF_FAMILY_TEXT)).toBe(false)
    expect(familyCanEditLineage('approved', null, OUT_OF_REF_FAMILY_TEXT)).toBe(false)
  })
})
