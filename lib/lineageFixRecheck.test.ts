import { describe, it, expect } from 'vitest'
import { docCandidates, emailCandidate, latestLinkSubmission, linkReplyText, planRecheck, fixStatusEmail, type LinkCheck, type LinkSubmission } from './lineageFixRecheck'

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
