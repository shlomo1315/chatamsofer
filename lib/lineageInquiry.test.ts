import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/sendMail', () => ({ deliverMail: vi.fn() }))
vi.mock('@/lib/activityLog', () => ({ logActivity: vi.fn() }))
vi.mock('@/lib/emailTextsStore', () => ({ ensureEmailTexts: vi.fn() }))

import { lineageInquiryTag, linkSentRecently } from './lineageInquiryTag'
import { autoSendSkipReason, sendLineageFixLink } from './lineageInquiry'
import type { SupabaseClient } from '@supabase/supabase-js'

// מסד מדומה: עץ קבוע + תיעוד של ההזמנה שנכתבה
function fakeDb(nodes: { id: string; name: string; generation: number; parent_id: string | null }[]) {
  const inserted: Record<string, unknown>[] = []
  const db = {
    from: (table: string) => ({
      select: () => ({ range: async () => ({ data: table === 'lineage_nodes' ? nodes : [], error: null }) }),
      insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null } },
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }
  return { db: db as unknown as SupabaseClient, inserted }
}

describe('sendLineageFixLink בלי שיוך לעץ', () => {
  const nodes = [
    { id: 'a', name: 'רבי אברהם כהן', generation: 4, parent_id: null },
    { id: 'b', name: 'רבי משה לוי', generation: 5, parent_id: 'a' },
    { id: 'c', name: 'רבי דוד פרידמן', generation: 4, parent_id: null },
    { id: 'd', name: 'רבי דוד פרידמן', generation: 5, parent_id: 'a' },
  ]
  const ben = { id: 'x', full_name: 'יוסי', email: 'a@b.co', lineage_node_id: null as string | null }

  it('שולח לפי השרשרת שהוזנה כשההתאמה חד-משמעית', async () => {
    const { db, inserted } = fakeDb(nodes)
    const res = await sendLineageFixLink(db, { ...ben, lineage_chain: [{ generation: 4, name: 'רבי אברהם כהן' }, { generation: 5, name: 'רבי משה לוי' }] })
    expect(res.ok).toBe(true)
    expect(inserted[0].root_node_id).toBe('b')
  })
  it('דו-משמעי, שרשרת שלא נמצאה או בלי שרשרת — נשלח עם שורש העץ ולא נכשל', async () => {
    const { db, inserted } = fakeDb(nodes)
    const amb = await sendLineageFixLink(db, { ...ben, lineage_chain: [{ generation: 4, name: 'רבי דוד פרידמן' }] })
    const missing = await sendLineageFixLink(db, { ...ben, lineage_chain: [{ generation: 4, name: 'רבי לא קיים' }] })
    const none = await sendLineageFixLink(db, { ...ben, lineage_chain: null })
    expect([amb.ok, missing.ok, none.ok]).toEqual([true, true, true])
    expect(inserted.map(i => i.root_node_id)).toEqual(['a', 'a', 'a'])
    expect(inserted.every(i => i.mode === 'order' && i.beneficiary_id === 'x')).toBe(true)
  })
})
import { GAP_KIND_LABEL } from './deepReviewGaps'

const NOW = Date.parse('2026-11-25T12:00:00Z')
const daysAgo = (d: number) => new Date(NOW - d * 86400_000).toISOString()

describe('lineageInquiryTag', () => {
  it('אין תווית כשלא נשלח קישור', () => {
    expect(lineageInquiryTag({ eligibility_status: 'deep_review' })).toBeNull()
  })
  it('אין תווית מחוץ לבדיקה מעמיקה (מי שתיקן ועבר לממתין)', () => {
    expect(lineageInquiryTag({ eligibility_status: 'pending', lineage_link_sent_at: daysAgo(3) })).toBeNull()
  })
  it('"נשלח לבירור" כשנשלח ולא חזר', () => {
    expect(lineageInquiryTag({ eligibility_status: 'deep_review', lineage_link_sent_at: daysAgo(3) })?.kind).toBe('sent')
  })
  it('"חזר מבירור" כשהשיב אחרי הקישור', () => {
    const tag = lineageInquiryTag({ eligibility_status: 'deep_review', lineage_link_sent_at: daysAgo(3), lineage_inquiry_returned_at: daysAgo(1) })
    expect(tag).toEqual({ kind: 'returned', label: 'חזר מבירור - בדיקה מעמיקה' })
  })
  it('תשובה ישנה לפני קישור חדש לא נחשבת', () => {
    expect(lineageInquiryTag({ eligibility_status: 'deep_review', lineage_link_sent_at: daysAgo(1), lineage_inquiry_returned_at: daysAgo(5) })?.kind).toBe('sent')
  })
})

describe('linkSentRecently', () => {
  it('בתוך 30 יום', () => expect(linkSentRecently(daysAgo(29), NOW)).toBe(true))
  it('אחרי 30 יום', () => expect(linkSentRecently(daysAgo(31), NOW)).toBe(false))
  it('ריק', () => expect(linkSentRecently(null, NOW)).toBe(false))
})

describe('autoSendSkipReason', () => {
  const base = {
    eligibility_status: 'deep_review', deep_review_reason: `${Object.values(GAP_KIND_LABEL)[0]} (דור 3)`,
    lineage_node_id: 'n1', email: 'a@b.co',
  }
  it('שולח כשהשער קבע אי-התאמה ויש מייל ושיוך', () => {
    expect(autoSendSkipReason(base, NOW)).toBeNull()
  })
  it('לא שולח לסיבה שהוקלדה ידנית', () => {
    expect(autoSendSkipReason({ ...base, deep_review_reason: 'הערת מזכירות' }, NOW)).not.toBeNull()
  })
  it('לא שולח בלי שיוך לעץ או בלי מייל', () => {
    expect(autoSendSkipReason({ ...base, lineage_node_id: null }, NOW)).toBe('אין שיוך לעץ')
    expect(autoSendSkipReason({ ...base, email: 'xx' }, NOW)).toBe('אין מייל תקין')
  })
  it('לא שולח שוב כשיש קישור בתוקף', () => {
    expect(autoSendSkipReason({ ...base, lineage_link_sent_at: daysAgo(2) }, NOW)).toBe('כבר נשלח קישור בתוקף')
  })
  it('לא שולח למי שלא בבדיקה מעמיקה', () => {
    expect(autoSendSkipReason({ ...base, eligibility_status: 'pending' }, NOW)).toBe('לא בבדיקה מעמיקה')
  })
})

// 🔴 16.12 (שלמה): לחריג אין שום קשר לסדר הדורות — לא שולחים לו קישור תיקון.
describe('sendLineageFixLink לחריג', () => {
  it('נחסם, ולא נוצרת הזמנה', async () => {
    const { db, inserted } = fakeDb([{ id: 'a', name: 'רבי אברהם כהן', generation: 4, parent_id: null }])
    const res = await sendLineageFixLink(db, { id: 'x', full_name: 'יוסי', email: 'a@b.co', lineage_node_id: 'a', is_special: true })
    expect(res.ok).toBe(false)
    expect(inserted).toHaveLength(0)
  })
})
