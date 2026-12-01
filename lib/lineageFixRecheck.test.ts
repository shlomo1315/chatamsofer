import { describe, it, expect } from 'vitest'
import { checkLinkChain, docCandidates, emailCandidate, latestLinkSubmission, linkReplyText, planRecheck, fixStatusEmail, type LinkCheck, type LinkSubmission } from './lineageFixRecheck'
import { buildApprovedRefTree } from './lineageApprovedRef'

describe('emailCandidate', () => {
  it('מייל תקין: בלי רווחים ובאותיות קטנות', () => {
    expect(emailCandidate('  Demo.User@Example.COM ')).toBe('demo.user@example.com')
  })
  it('ת.ז., דרכון, ריק וקלט שבור — לא מייל', () => {
    for (const bad of ['012345678', 'AB123', '', 'a@b', 'a b@c.com', '@x.com', 'a@@x.com']) expect(emailCandidate(bad)).toBeNull()
  })
})

describe('docCandidates', () => {
  it('ת.ז.: כמו שהוקלד, עם השלמה ל-9 ספרות ובלי אפסים מובילים', () => {
    expect(docCandidates(' 012-345678 ')).toEqual(['012345678', '12345678'])
    expect(docCandidates('12345678')).toEqual(['12345678', '012345678'])
  })
  it('דרכון: כמו שהוקלד וגם באותיות גדולות', () => {
    expect(docCandidates('ab123')).toEqual(['ab123', 'AB123'])
  })
  it('קלט שיכול לשבור את החיפוש — ריק', () => {
    expect(docCandidates('1),id.eq.(x')).toEqual([])
    expect(docCandidates('12')).toEqual([])
    expect(docCandidates('')).toEqual([])
  })
})

describe('latestLinkSubmission', () => {
  it('לוקח את התיקון האחרון מהקישור ומתעלם מהערות צוות', () => {
    const s = latestLinkSubmission([
      { created_at: '2026-11-27', payload: { source: 'lineage_link_editor', chain: [{ generation: 2, name: 'ב' }, { generation: 1, name: 'א' }] } },
      { created_at: '2026-11-29', payload: { source: 'staff', chain: [{ generation: 1, name: 'x' }] } },
      { created_at: '2026-11-28', payload: { source: 'lineage_link_editor', chain: [{ generation: 1, name: 'חדש' }] } },
    ])
    expect(s?.at).toBe('2026-11-28')
    expect(latestLinkSubmission([{ created_at: '1', payload: { source: 'lineage_link_editor', chain: [] } }])).toBeNull()
  })
})

const sub: LinkSubmission = { at: '2026-11-29', token: 't', root_node_id: 'r', reviewer_name: null, chain: [{ generation: 1, name: 'חתם סופר' }, { generation: 2, name: 'שמעון' }, { generation: 3, name: 'יוסי' }] }
const bad: LinkCheck = { ok: false, failedGeneration: 3, reason: 'בדור 3 נכתב "יוסי", והשם הזה לא נמצא בקובץ המאושר', rows: [{ generation: 3, name: 'יוסי', ok: false, expected: ['יוסף'] }] }

describe('planRecheck ו-linkReplyText', () => {
  it('לא תואם: סיבה עם הדור, ונוסח עם השם המצופה', () => {
    expect(planRecheck('deep_review', sub, bad)).toEqual({ kind: 'reason', reason: expect.stringContaining('בדור 3') })
    const t = linkReplyText(sub, bad)
    expect(t).toContain('בדור 3 אחרי שמעון: יוסף')
  })
  it('תואם: מחילים; לא בבדיקה מעמיקה או בלי תיקון: לא עושים כלום', () => {
    const ok = { ...bad, ok: true, failedGeneration: null, reason: null }
    expect(planRecheck('deep_review', sub, ok)).toEqual({ kind: 'apply' })
    expect(planRecheck('pending', sub, ok).kind).toBe('none')
    expect(planRecheck('deep_review', null, null).kind).toBe('none')
    expect(linkReplyText(sub, ok)).toContain('מועבר לאישור ראשוני')
  })
  it('המייל מנקה HTML מהשם ומהנוסח', () => {
    const m = fixStatusEmail({ recipientName: '<b>x</b>', text: linkReplyText(sub, bad), link: 'https://x/lineage-review/abc' })
    expect(m.html).not.toContain('<b>x</b>')
    expect(m.html).toContain('https://x/lineage-review/abc')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (1.12) המשפחה שלחה את הכתב סופר עם שם האישה ("ומרת חוה לאה"), ובקובץ הוא
// "בעל הכתב סופר". הכינוי בלי מירכאות נקרא כחלק מהשם, הבדיקה נעצרה בדור 2,
// והנוסח התלונן על דור תקין במקום על דור 5 (אולמן), שבו באמת הפער.
// ─────────────────────────────────────────────────────────────────────────────
describe('checkLinkChain — הדור הראשון שבאמת לא תואם', () => {
  const ref = [
    { key: 'ח', name: 'החתם סופר', generation: 1, parent_key: null },
    { key: 'כ', name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', generation: 2, parent_key: 'ח' },
    { key: 'ש', name: 'רבי שמעון סופר "בעל מכתב סופר"', generation: 2, parent_key: 'ח' },
    { key: 'מ', name: 'רבי יצחק לייב סופר בעל "סופר מהיר"', generation: 3, parent_key: 'כ' },
    { key: 'צ', name: 'רבי אברהם חיים דוד וצארטעל סופר', generation: 4, parent_key: 'מ' },
    { key: 'ז', name: 'רבי שלמה זלמן וחיה גיטל אולמן', generation: 4, parent_key: 'מ' },
    { key: 'א', name: 'רבי ישראל ומרת גיטל אולמן', generation: 5, parent_key: 'ז' },
    { key: 'ד', name: 'רבי משה ומרת רחל דמה', generation: 5, parent_key: 'צ' },
  ]
  const approved = buildApprovedRefTree(ref)
  const chain = [
    { generation: 1, name: 'רבינו החתם סופר' },
    { generation: 2, name: 'רבי אברהם שמואל בנימין ומרת חוה לאה סופר', relation: 'son' as const },
    { generation: 3, name: 'רבי יצחק לייב ומרת שפרינצא סופר', relation: 'son' as const },
    { generation: 4, name: 'רבי אברהם חיים דוד ומרת צארטעל סופר', relation: 'son' as const },
    { generation: 5, name: 'רבי ישראל ומרת גיטל אולמן', relation: 'son_in_law' as const },
    { generation: 6, name: 'רבי שלום ומרת אביגיל אולמן', relation: 'son' as const },
    { generation: 7, name: 'רבי יואב ומרת צפורה מאורי', relation: 'son_in_law' as const },
  ]

  it('דורות 2–4 תואמים, הנוסח מצביע על דור 5 ומציג את הרשימה המאושרת שלו', () => {
    const check = checkLinkChain(chain, ref, approved)
    expect(check.failedGeneration).toBe(5)
    expect(check.rows.map(r => r.ok)).toEqual([null, true, true, true, false, null])
    const t = linkReplyText({ ...sub, chain }, check)
    expect(t).toContain('דור 5 ("רבי ישראל ומרת גיטל אולמן") אינו תואם')
    expect(t).toContain('בדור 5 אחרי רבי אברהם חיים דוד ומרת צארטעל סופר: רבי משה ומרת רחל דמה.')
    expect(t).not.toContain('דור 2 (')
  })

  it('גם בלי שם האישה, ובכתיב "בעל הכתב סופר" עצמו — אותו דור 2', () => {
    for (const name of ['רבי אברהם שמואל בנימין סופר', 'רבי אברהם שמואל בנימין בעל הכתב סופר']) {
      const c = chain.map(x => (x.generation === 2 ? { ...x, name } : x))
      expect(checkLinkChain(c, ref, approved).failedGeneration).toBe(5)
    }
  })

  it('אדם אחר באמת בדור 2 — עדיין נכשל בדור 2', () => {
    const c = chain.map(x => (x.generation === 2 ? { ...x, name: 'רבי אברהם שמואל בנימין ומרת חוה לאה שפיצר' } : x))
    expect(checkLinkChain(c, ref, approved).failedGeneration).toBe(2)
  })
})
