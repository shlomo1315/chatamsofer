import { describe, it, expect } from 'vitest'
import { displayStatus, parseManagerReply, sanitizeFamily, sanitizeIncome, totalIncome, souls, perCapita, ageFrom, findPrevious, prevText, NEED, isOptionalDoc, maskId, sourceLabel } from './aidDepartmentV2'

describe('displayStatus', () => {
  it('אצל המנהל מתפצל לפי תשובה', () => {
    expect(displayStatus({ status: 'awaiting_decision' })).toBe('manager')
    expect(displayStatus({ status: 'awaiting_decision', decision_reply: 'מאושר' })).toBe('back')
    expect(displayStatus({ status: 'approved' })).toBe('approved')
    expect(displayStatus({ status: 'pending' })).toBe('pending')
  })
})

describe('parseManagerReply', () => {
  it('מזהה אישור עם סכום', () => {
    expect(parseManagerReply('מאושר 6000. לחלק לשני תשלומים')).toEqual({ decision: 'approved', amount: 6000, currency: 'ILS' })
    expect(parseManagerReply('מאושר 6,000')).toEqual({ decision: 'approved', amount: 6000, currency: 'ILS' })
  })
  it('"לא מאושר" הוא דחייה ולא אישור', () => {
    expect(parseManagerReply('לא מאושר כרגע. שיפנו לגמ"ח')).toEqual({ decision: 'rejected', amount: null, currency: 'ILS' })
  })
  it('מתעלם מהציטוט של המייל המקורי', () => {
    expect(parseManagerReply('מאושר 3000\n> לא מאושר')).toEqual({ decision: 'approved', amount: 3000, currency: 'ILS' })
  })
  it('טקסט לא ברור לא מנוחש', () => {
    expect(parseManagerReply('נדבר מחר').decision).toBeNull()
    expect(parseManagerReply('').decision).toBeNull()
  })
})

describe('משפחה והכנסות', () => {
  const f = sanitizeFamily({ wife: { name: 'שרה', id: '12-345', birth: '1987-09-02' }, kids: [{ name: 'אליעזר', status: 'נשוי' }, { name: 'חיה', status: 'בבית' }, { name: '' }, { name: 'נתן', status: 'זבל' }] })
  it('מנקה ילדים ריקים ומצב לא חוקי', () => {
    expect(f.kids.map(k => k.name)).toEqual(['אליעזר', 'חיה', 'נתן'])
    expect(f.kids[2].status).toBe('בבית')
    expect(f.wife?.id).toBe('12345')
  })
  it('מגביל את מספר הילדים', () => {
    expect(sanitizeFamily({ kids: Array.from({ length: 50 }, () => ({ name: 'א' })) }).kids).toHaveLength(30)
  })
  it('שומר מספרי ילדים (סך, בבית, נשואים) גם בלי שמות', () => {
    expect(sanitizeFamily({ kids: [], counts: { total: 3, home: 2, married: 1 } }).counts).toEqual({ total: 3, home: 2, married: 1 })
    expect(sanitizeFamily({ kids: [], counts: { total: 99, home: -4, married: 'x' } }).counts).toEqual({ total: 40, home: 0, married: 0 })
  })
  it('בלי ילדים (0) אין מספרים שמורים והגשה תקינה', () => {
    const z = sanitizeFamily({ kids: [], counts: { total: 0, home: 0, married: 0 } })
    expect(z.counts).toBeUndefined()
    expect(z.kids).toEqual([])
    expect(sanitizeFamily({}).kids).toEqual([])
  })
  it('מחשב סה"כ ולנפש בלי ילדים נשואים', () => {
    const i = sanitizeIncome({ husband: '3,200', wife: 5400, benefits: 1150, other: -5, rent: 4300 })
    expect(totalIncome(i)).toBe(9750)
    expect(souls(f)).toBe(4)
    expect(perCapita(i, f)).toBe(2438)
    expect(i.other).toBe(0)
  })
  it('גיל מתאריך לידה', () => {
    expect(ageFrom('1985-03-14', new Date('2026-11-11'))).toBe(41)
    expect(ageFrom('1985-12-14', new Date('2026-11-11'))).toBe(40)
    expect(ageFrom('')).toBeNull()
  })
})

describe('הגיש בעבר', () => {
  const rows = [
    { id: 'a', request_no: 982, created_at: '2026-06-03T10:00:00Z', status: 'approved', amount: 4000, applicant_id_number: '012345678' },
    { id: 'b', request_no: 1047, created_at: '2026-11-09T10:00:00Z', status: 'pending', applicant_id_number: '12345678' },
    { id: 'c', request_no: 1048, created_at: '2026-11-10T10:00:00Z', status: 'pending', applicant_id_number: '999999999' },
  ]
  it('מוצא בקשה קודמת לפי ת"ז, גם עם אפס מוביל', () => {
    expect(findPrevious(rows[1], rows)?.id).toBe('a')
    expect(findPrevious(rows[2], rows)).toBeNull()
    expect(findPrevious(rows[0], rows)).toBeNull()
  })
  it('טקסט פנימי', () => {
    expect(prevText(rows[0])).toBe('982 · 3.6.2026 · אושר 4,000 ₪')
    expect(prevText({ ...rows[0], status: 'rejected' })).toContain('לא אושר')
  })
})

describe('עזרים', () => {
  it('רשימות מסמכים מתחילות בת"ז, וממליץ אינו חובה', () => {
    for (const l of Object.values(NEED)) expect(l[0]).toMatch(/תעודת זהות/)
    expect(NEED.econ.filter(isOptionalDoc)).toHaveLength(1)
  })
  it('מיסוך ת"ז ומקור', () => {
    expect(maskId('012345482')).toBe('0•••••482')
    expect(sourceLabel({ source: 'public', beneficiary_id: 'x' })).toBe('נכד החת"ס')
    expect(sourceLabel({ source: 'public' })).toBe('לא נכד החת"ס')
    expect(sourceLabel({ source: 'admin', beneficiary_id: 'x' })).toBe('הוזנה במשרד')
  })
  it('נכד לפי התשובה בטופס, ולא לפי הקישור לכרטיס', async () => {
    const { isGrandchild, needsFamilyApproval } = await import('./aidDepartmentV2')
    // ענה "לא" אבל הת"ז נמצאה במאגר: אינו נכד, ולא צריך אישור משפחה
    expect(isGrandchild({ claimed_descendant: false, beneficiary_id: 'x' })).toBe(false)
    expect(needsFamilyApproval({ claimed_descendant: false, beneficiary_id: 'x' }, { eligibility_status: 'pending' })).toBe(false)
    // נכד שהמשפחה שלו לא אושרה: חוסם
    expect(needsFamilyApproval({ claimed_descendant: true, beneficiary_id: 'x' }, { eligibility_status: 'pending' })).toBe(true)
    expect(needsFamilyApproval({ claimed_descendant: true, beneficiary_id: 'x' }, { eligibility_status: 'approved' })).toBe(false)
    // בקשה ישנה בלי תשובה: לפי הקישור לכרטיס
    expect(needsFamilyApproval({ claimed_descendant: null, beneficiary_id: 'x' }, { eligibility_status: 'pending' })).toBe(true)
    expect(needsFamilyApproval({ claimed_descendant: true, beneficiary_id: null }, null)).toBe(false)
  })
})

describe('מייל למנהל', () => {
  it('בונה שורות משפחה, הכנסה ובקשה קודמת', async () => {
    const { managerMailData } = await import('./aidDepartmentV2')
    const d = managerMailData({
      id: 'x', request_no: 1047, created_at: '2026-11-09T10:00:00Z', status: 'pending', aid_type: 'medical', requested_amount: 8000,
      reason: 'ניתוח', source: 'public', beneficiary_id: 'b', beneficiary: { full_name: 'מרדכי', family_name: 'לנגר', id_number: '012345482', birth_date: '1985-03-14' },
      family: { wife: { name: 'שרה לנגר', birth: '1987-09-02' }, kids: [{ name: 'א', birth: '2017-01-01' }] },
      income: { husband: 3200, husbandJob: 'אברך', rent: 4300 },
      applicant_details: {
        answers: { hechal: 'yes', hechalAmount: '2500', hechalDate: 'אדר תשפ"ו', hechalReason: 'ניתוח', extra: 'no' },
        contacts: { rabbiName: 'הרב דוגמה', rabbiRole: 'מו"ץ', rabbiPhone: '0501234567' },
      },
    }, { id: 'p', request_no: 982, created_at: '2026-06-03T10:00:00Z', status: 'approved', amount: 4000, aid_type: 'medical' }, ['a.pdf'])
    expect(d.name).toBe('מרדכי לנגר')
    // 🔴 15.12.2026: מספר זהות מלא לגורם המאשר
    expect(d.idNumber).toBe('012345482')
    expect(d.pastAid).toEqual({ helped: true, amount: '2,500 ₪', date: 'אדר תשפ"ו', reason: 'ניתוח', extra: false, extraDetails: '' })
    expect(d.referrer).toBe('הרב דוגמה, מו"ץ · טלפון 0501234567')
    expect(d.previous).toBe('בקשה 982 מ-3.6.2026 (סיוע רפואי) · אושרה 4,000 ₪')
    expect(d.kidsLine).toBe('1 ילדים, 1 מהם מתחת לגיל 18')
    expect(d.income.map(i => i.label)).toEqual(['הבעל', 'שכר דירה'])
  })
})

describe('צילומי תעודת זהות לפי מצב משפחתי', () => {
  it('נשואים: הבעל והאישה. ת"ז וספח בנפרד כברירת מחדל, או קובץ אחד במתג', async () => {
    const { idDocsFor, docsForRequest, ID_CARD_DOC, ID_CARD_HUSBAND_DOC, ID_CARD_WIFE_DOC, BANK_STATEMENTS_DOC, CASE_PROOF_DOC } = await import('./aidDepartmentV2')
    expect(idDocsFor('נשואים', true)).toEqual([ID_CARD_HUSBAND_DOC, ID_CARD_WIFE_DOC])
    expect(idDocsFor('נשואים')).toEqual(['צילום תעודת זהות - הבעל', 'צילום ספח - הבעל', 'צילום תעודת זהות - האישה', 'צילום ספח - האישה'])
    for (const m of ['אלמן', 'אלמנה', 'גרוש', 'גרושה', 'גרוש/ה', '']) {
      expect(idDocsFor(m, true)).toEqual([ID_CARD_DOC])
      expect(idDocsFor(m)).toEqual(['צילום תעודת זהות', 'צילום ספח'])
    }
    expect(docsForRequest('other', 'אלמנה', true)).toEqual([ID_CARD_DOC, BANK_STATEMENTS_DOC, CASE_PROOF_DOC])
  })
  it('כל תוויות הזהות מוכרות כצילום זהות', async () => {
    const { isIdCardLabel, idDocsFor } = await import('./aidDepartmentV2')
    for (const l of [...idDocsFor('נשואים'), ...idDocsFor('נשואים', true), ...idDocsFor(''), ...idDocsFor('', true)]) expect(isIdCardLabel(l)).toBe(true)
    expect(isIdCardLabel('דפי חשבון בנק של 3 החודשים האחרונים')).toBe(false)
  })
  it('חסרים: קובץ משולב מספיק, ת"ז בלי ספח ⇒ חסר הספח, כלום ⇒ ת"ז עם ספח', async () => {
    const { idDocsMissing, ID_CARD_HUSBAND_DOC, ID_CARD_WIFE_DOC, ID_CARD_DOC } = await import('./aidDepartmentV2')
    expect(idDocsMissing('נשואים', new Set([ID_CARD_HUSBAND_DOC, 'צילום תעודת זהות - האישה']))).toEqual(['צילום ספח - האישה'])
    expect(idDocsMissing('נשואים', new Set(['צילום תעודת זהות - הבעל', 'צילום ספח - הבעל']))).toEqual([ID_CARD_WIFE_DOC])
    expect(idDocsMissing('רווק', new Set())).toEqual([ID_CARD_DOC])
    expect(idDocsMissing('רווק', new Set(['צילום ספח']))).toEqual(['צילום תעודת זהות'])
  })
})

describe('סיוע קודם מאיתנו', () => {
  it('בקשה ישנה בלי תשובות ⇒ null; "לא" נשמר', async () => {
    const { pastAidOf } = await import('./aidDepartmentV2')
    expect(pastAidOf(null)).toBeNull()
    expect(pastAidOf({ answers: {} })).toBeNull()
    expect(pastAidOf({ answers: { hechal: 'no', extra: 'yes', extraDetails: 'סל חנוכה' } }))
      .toMatchObject({ helped: false, extra: true, extraDetails: 'סל חנוכה' })
  })
})

describe('לשונית כללי', () => {
  it('היא ברירת המחדל ומכילה בקשה חדשה וכל סטטוס אחר', async () => {
    const { DEFAULT_AID_TAB, inAidTab } = await import('./aidDepartmentV2')
    expect(DEFAULT_AID_TAB).toBe('general')
    const חדשה = { status: 'pending' }
    for (const r of [חדשה, { status: 'approved' }, { status: 'awaiting_decision', decision_reply: 'מאושר' }, { status: 'deep_review' }]) {
      expect(inAidTab(r, 'general')).toBe(true)
    }
    expect(inAidTab(חדשה, 'pending')).toBe(true)
    expect(inAidTab(חדשה, 'approved')).toBe(false)
  })
})

describe('מסמכי חובה חסרים (תור הבקשות ודף הבקשה)', () => {
  const doc = (label: string) => ({ label })
  const OLD = '2026-12-10T10:00:00+00:00'
  it('נשואים: חסר צילום האישה (בקשה ישנה)', async () => {
    const { missingDocsOf, ID_CARD_HUSBAND_DOC, ID_CARD_WIFE_DOC } = await import('./aidDepartmentV2')
    expect(missingDocsOf({ aid_type: 'other', created_at: OLD, beneficiary: { marital_status: 'נשואים' }, documents: [doc(ID_CARD_HUSBAND_DOC), doc('מסמך שמסביר את הצורך')] }))
      .toEqual([ID_CARD_WIFE_DOC])
  })
  it('בקשה ישנה עם צילום ת"ז אחד אינה חסרה בצילומי הבעל/האישה; מסמך "לא חובה" לא נספר', async () => {
    const { missingDocsOf, ID_CARD_DOC } = await import('./aidDepartmentV2')
    expect(missingDocsOf({ aid_type: 'widow', applicant_details: { marital_status: 'נשואים' }, documents: [doc(ID_CARD_DOC), doc('תעודת פטירה')] })).toEqual([])
  })
  it('בלי מסמכים מתויגים או בלי סוג ⇒ אין רשימה', async () => {
    const { missingDocsOf } = await import('./aidDepartmentV2')
    expect(missingDocsOf({ aid_type: 'other', documents: [] })).toEqual([])
    expect(missingDocsOf({ aid_type: null, documents: [doc('x')] })).toEqual([])
  })
  it('"אחר" לפני 16.12: רק מסמך הצורך. מ-16.12: דפי בנק ומסמך המקרה', async () => {
    const { missingDocsOf, ID_CARD_DOC, BANK_STATEMENTS_DOC, CASE_PROOF_DOC } = await import('./aidDepartmentV2')
    expect(missingDocsOf({ aid_type: 'other', created_at: OLD, beneficiary: { marital_status: 'רווק' }, documents: [doc(ID_CARD_DOC)] })).toEqual(['מסמך שמסביר את הצורך'])
    const NEW = '2026-12-17T08:00:00+00:00'
    expect(missingDocsOf({ aid_type: 'other', created_at: NEW, beneficiary: { marital_status: 'רווק' }, documents: [doc('צילום תעודת זהות'), doc(BANK_STATEMENTS_DOC)] }))
      .toEqual(['צילום ספח', CASE_PROOF_DOC])
  })
})

describe('בירור: יורד מהמסך וחוזר עם "חזר מבירור" (16.12.2026)', () => {
  it('"כללי" בלי מה שבבירור; לשונית "בבירור" מציגה אותו', async () => {
    const { inAidTab } = await import('./aidDepartmentV2')
    expect(inAidTab({ status: 'inquiry' }, 'general')).toBe(false)
    expect(inAidTab({ status: 'inquiry' }, 'inquiry')).toBe(true)
    expect(inAidTab({ status: 'pending' }, 'general')).toBe(true)
  })
  it('חזר מבירור = שאלנו, וההודעה האחרונה של המבקש', async () => {
    const { inquiryReturnedIds } = await import('./aidDepartmentV2')
    const m = (request_id: string, direction: string, created_at: string) => ({ request_id, direction, created_at })
    const ids = inquiryReturnedIds([
      m('a', 'applicant', '2026-12-16T10:00:00Z'), m('a', 'staff', '2026-12-15T10:00:00Z'),   // שאלנו והוא ענה
      m('b', 'staff', '2026-12-16T10:00:00Z'), m('b', 'applicant', '2026-12-15T10:00:00Z'),   // ענינו שוב — שוב בבירור
      m('c', 'applicant', '2026-12-16T10:00:00Z'),                                            // כתב מעצמו, בלי בירור
    ])
    expect([...ids]).toEqual(['a'])
  })
  it('התגית רק בממתין או במעמיקה', async () => {
    const { isInquiryReturned } = await import('./aidDepartmentV2')
    expect(isInquiryReturned({ status: 'pending', inquiry_returned: true })).toBe(true)
    expect(isInquiryReturned({ status: 'awaiting_decision', inquiry_returned: true })).toBe(false)
    expect(isInquiryReturned({ status: 'pending' })).toBe(false)
  })
  it('חלונית צפה: רק מי שחזר מבירור ותשובתו לא נקראה', async () => {
    const { newRepliesOf } = await import('./aidDepartmentV2')
    let n = 0
    const m = (request_id: string, direction: string, created_at: string, is_read: boolean, body = 'x') =>
      ({ id: `m${++n}`, request_id, direction, created_at, is_read, body })
    const out = newRepliesOf([
      m('a', 'staff', '2026-12-15T10:00:00Z', true),
      m('a', 'applicant', '2026-12-16T09:00:00Z', false, 'שלחתי'),
      m('a', 'applicant', '2026-12-16T10:00:00Z', false, '  הנה   המסמך '),
      m('b', 'applicant', '2026-12-16T11:00:00Z', true),                       // נקרא
      m('c', 'applicant', '2026-12-16T08:00:00Z', false), m('c', 'staff', '2026-12-16T09:00:00Z', true), // ענינו אחריו
      m('d', 'applicant', '2026-12-16T12:00:00Z', false, 'בקשה'),
      m('d', 'staff', '2026-12-16T07:00:00Z', true),
      m('e', 'applicant', '2026-12-16T13:00:00Z', false),             // כתב מעצמו, בלי בירור
    ])
    expect(out.map(r => r.request_id)).toEqual(['d', 'a'])
    expect(out[1]).toMatchObject({ body: 'הנה המסמך', count: 2, msg_id: 'm3' })
  })
})

describe('27.12 — תשובת המבקש אחרי אישור', async () => {
  const { approvedReplies, isAfterApproval } = await import('./aidDepartmentV2')
  const sent = '2026-12-22T00:26:00+00:00'
  const m = (request_id: string, created_at: string, is_read: boolean, direction = 'applicant') => ({ request_id, created_at, is_read, direction })
  it('רק אחרי מייל האישור, ורק בבקשה שאושרה', () => {
    expect(isAfterApproval({ status: 'approved', final_message_sent_at: sent }, '2026-12-22T00:27:00Z')).toBe(true)
    expect(isAfterApproval({ status: 'approved', final_message_sent_at: sent }, '2026-12-22T00:25:00Z')).toBe(false)
    expect(isAfterApproval({ status: 'approved', final_message_sent_at: null }, '2026-12-23T00:00:00Z')).toBe(false)
    expect(isAfterApproval({ status: 'rejected', final_message_sent_at: sent }, '2026-12-23T00:00:00Z')).toBe(false)
  })
  it('לא נקראה → new, הכל נקרא → seen, הודעה שלנו או ישנה → כלום', () => {
    const reqs = ['a', 'b', 'c', 'd'].map(id => ({ id, status: 'approved', final_message_sent_at: sent }))
    const out = approvedReplies(reqs, [
      m('a', '2026-12-24T10:00:00Z', false), m('a', '2026-12-23T10:00:00Z', true),
      m('b', '2026-12-24T10:00:00Z', true),
      m('c', '2026-12-20T10:00:00Z', false),
      m('d', '2026-12-24T10:00:00Z', true, 'staff'),
    ])
    expect([...out]).toEqual([['a', 'new'], ['b', 'seen']])
  })
})

describe('17.12 — מייל הגורם המאשר: בלי תמונת החתימה, שם השולח קבוע', async () => {
  const { isAidSignatureDoc, AID_SIGNATURE_DOC, AID_MANAGER_FROM_NAME } = await import('./aidDepartmentV2')
  it('מסמך החתימה מזוהה לפי התווית או שם הקובץ', () => {
    expect(isAidSignatureDoc({ label: AID_SIGNATURE_DOC, file_name: 'x.png' })).toBe(true)
    expect(isAidSignatureDoc({ label: null, file_name: 'signature.png' })).toBe(true)
    expect(isAidSignatureDoc({ label: 'צילום תעודת זהות', file_name: 'id.jpg' })).toBe(false)
  })
  it('שם השולח', () => {
    expect(AID_MANAGER_FROM_NAME).toBe('אגף סיוע - שירבו זכויותינו')
  })
})
