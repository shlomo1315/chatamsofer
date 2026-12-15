import { describe, it, expect } from 'vitest'
import { aidBankLine } from './aidDepartmentV2'
import { financialAidManagerEmail, aidManagerFollowupEmail, aidApplicantMessageEmail, AID_FROM } from './emailTemplates'
import { isAidMailbox } from './aidInquiry'
import { defaultAutoReplyMap, normalizeConfig, AID_FORM_URL } from './autoReplyConfig'
import { AID_DEPT_EMAIL, departmentByEmail } from './departments'

// 🔴 13.12.2026: שני שרשורי מייל בכרטסת סיוע, help@ ומענה ראשון.

const base = {
  requestNo: 1005, name: 'יעקב לוי', sourceLabel: 'נכד החת"ס', idNumber: '123456782', age: 41, requested: 8000,
  reasonLabel: 'הוצאות רפואיות', story: 'סיפור', docNames: ['תעודת זהות'],
}

describe('המכתב לגורם המאשר', () => {
  it('פרטי הבנק בשורה אחת', () => {
    expect(aidBankLine({ bankCode: '12', bankName: 'הפועלים', branchCode: '655', branchName: 'בני ברק', account: '123456' }))
      .toBe('בנק הפועלים (12), סניף 655 בני ברק, חשבון 123456')
    expect(aidBankLine({ bankCode: '12' })).toBeNull()
    expect(aidBankLine(null)).toBeNull()
  })

  it('המכתב כולל את פרטי הבנק ואת השורה האישית מתחת לקו', () => {
    const { html } = financialAidManagerEmail({ ...base, bankLine: 'בנק הפועלים (12), סניף 655, חשבון 123456', personalNote: 'משפחה מוכרת לנו' })
    // 🔴 14.12 (שמרלר): הבנק אחרי החתימה והת"ז
    // 🔴 15.12.2026: מספר זהות מלא
    expect(html).toContain('ת.ז. <span dir="ltr">123456782</span><br>\nפרטי חשבון הבנק: בנק הפועלים (12), סניף 655, חשבון 123456')
    const [, after] = html.split('<br>\n--<br>\n')
    expect(after).toContain('משפחה מוכרת לנו')
    expect(html).not.toMatch(/<table|<img|style=/)
  })

  it('הסיוע שקיבל מאיתנו בעבר מופיע מסודר במכתב', () => {
    const { html } = financialAidManagerEmail({ ...base, pastAid: { helped: true, amount: '2,500 ₪', date: 'אדר תשפ"ו', reason: 'ניתוח', extra: true, extraDetails: 'סל חנוכה' } })
    expect(html).toContain('<b>סיוע שקיבלתי מכם בעבר:</b><br>\nסכום: 2,500 ₪<br>\nתאריך: אדר תשפ&quot;ו<br>\nסיבה: ניתוח')
    expect(html).toContain('<b>סיוע נוסף שקיבלתי דרככם:</b> סל חנוכה')
    expect(financialAidManagerEmail({ ...base, pastAid: { helped: false, amount: '', date: '', reason: '', extra: false, extraDetails: '' } }).html)
      .toContain('<b>לא קיבלתי מכם סיוע בעבר.</b>')
  })

  it('🔴 14.12: בלי שורת ההוראות "לתשובה משיבים" ובלי קו ריק', () => {
    const { html } = financialAidManagerEmail({ ...base, bankLine: 'x' })
    expect(html).not.toContain('לתשובה משיבים')
    expect(html).not.toContain('--')
  })

  it('🔴 14.12: נכד — מודגש, עם סדר הדורות ממוספר', () => {
    const { html } = financialAidManagerEmail({ ...base, grandchild: true, lineage: ['החתם סופר', 'רבי אברהם שמואל בנימין', 'רבי משה'] })
    expect(html).toContain('<b>אני נכד החתם סופר.</b><br>\nלהלן סדר הדורות שלנו עד החתם סופר:<br>\n1. החתם סופר<br>\n2. רבי אברהם שמואל בנימין<br>\n3. רבי משה')
  })

  it('🔴 14.12: לא נכד — הדגשה מפורשת, בלי סדר דורות', () => {
    const { html } = financialAidManagerEmail({ ...base, sourceLabel: 'לא נכד החת"ס', grandchild: false, lineage: ['החתם סופר', 'x'] })
    expect(html).toContain('<b>הננו להדגיש: אנחנו לא צאצאים של החתם סופר.</b>')
    expect(html).not.toContain('סדר הדורות')
    expect(html).not.toContain('אני נכד')
  })

  it('הודעת המשך למנהל: טקסט רגיל בשם "מחלקת סיוע", מוגן מ-HTML', () => {
    const html = aidManagerFollowupEmail('שורה <b>1</b>\nשורה 2')
    expect(html).toContain('שורה &lt;b&gt;1&lt;/b&gt;<br>\nשורה 2')
    expect(html).toContain('מחלקת סיוע</div>')
    expect(html).not.toContain('style=')
  })
})

describe('המייל למבקש', () => {
  it('מעוצב ובשם "מחלקת סיוע - היכל החתם סופר"', () => {
    expect(AID_FROM).toBe('מחלקת סיוע - היכל החתם סופר')
    const html = aidApplicantMessageEmail({ greeting: 'שלום', text: 'חסר מסמך' })
    expect(html).toContain(AID_FROM)
    expect(html).toContain('חסר מסמך')
  })
})

describe('help@ היא תיבת מחלקת סיוע', () => {
  it('הכתובת והזיהוי', () => {
    expect(AID_DEPT_EMAIL).toBe('help@chasamsofer.info')
    expect(departmentByEmail('help@chasamsofer.info')?.key).toBe('aid')
    expect(departmentByEmail('h@chasamsofer.info')?.key).not.toBe('aid')
    expect(isAidMailbox('Help@chasamsofer.info')).toBe(true)
    expect(isAidMailbox('help+aXYZ12345@chasamsofer.info')).toBe(true)
    expect(isAidMailbox('h@chasamsofer.info')).toBe(false)
    expect(isAidMailbox('office@chasamsofer.info')).toBe(false)
  })
})

describe('מענה אוטומטי ב-help@', () => {
  it('פעיל, רק בפנייה ראשונה, עם כפתור לטופס ו"אך ורק דרך המערכת"', () => {
    const aid = defaultAutoReplyMap().aid!
    expect(aid.enabled).toBe(true)
    expect(aid.firstContactOnly).toBe(true)
    expect(aid.message).toContain('אך ורק בבקשות עבור אלמנות ויתומים או עבור הוצאות רפואה חריגות')
    expect(aid.sections[0].title).toContain('שימו לב! ניתן להגיש בקשה אך ורק דרך המערכת')
    expect(aid.sections[0].buttons[0].url).toBe(AID_FORM_URL)
    expect(aid.noReplyNotice).toBe(' ')
  })

  it('הגדרות סיוע ישנות (לפני help@) מוחלפות בנוסח החדש; שמורות אחרי עריכה נשמרות', () => {
    const old = normalizeConfig({ aid: { enabled: false, mode: 'full', subject: 'ישן', message: 'נוסח ישן' } })
    expect(old.aid!.subject).toBe('הגעתם למחלקת סיוע - היכל החתם סופר')
    expect(old.aid!.enabled).toBe(true)
    const edited = normalizeConfig({ aid: { enabled: false, mode: 'full', subject: 'ערוך', message: 'נוסח ערוך', firstContactOnly: true } })
    expect(edited.aid!.subject).toBe('ערוך')
    expect(edited.aid!.enabled).toBe(false)
  })
})
