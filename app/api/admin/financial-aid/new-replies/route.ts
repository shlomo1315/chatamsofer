import { NextResponse } from 'next/server'
import { requirePermission, getServiceClient } from '@/lib/apiAuth'
import { isAfterApproval, newRepliesOf, aidPersonName, REASON_LABEL, type AidReplyMsg } from '@/lib/aidDepartmentV2'

// 🔴 16.12.2026 (שלמה): החלונית הצפה בצד — מי שחזר מבירור ותשובתו עוד לא נקראה.
// 🔴 27.12.2026 (שמרלר): וגם מי שהשיב אחרי מייל האישור ("הכסף התקבל").
// נעלמת מעצמה כשפותחים את ההתכתבות (is_read). רק בקשות סיוע (לא אלמנות).
export const dynamic = 'force-dynamic'

const SRC = 'financial_aid_requests'
type Ben = { full_name?: string | null; family_name?: string | null }
type Req = {
  id: string; request_no: number | null; aid_type: string | null; beneficiary_id: string | null
  applicant_name: string | null; status: string; final_message_sent_at: string | null; beneficiary: Ben | Ben[] | null
}

export async function GET() {
  const ctx = await requirePermission('financial_aid', 'view')
  if (!ctx) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // שלב 1: אילו בקשות יש בהן הודעה שלא נקראה (מעט שורות — אינדקס unread)
  const { data: unread, error: e1 } = await db.from('aid_messages')
    .select('request_id')
    .eq('source_table', SRC).eq('channel', 'applicant').eq('direction', 'applicant').eq('is_read', false)
    .order('created_at', { ascending: false }).limit(500)
  if (e1) return NextResponse.json({ error: 'שגיאה בטעינה' }, { status: 500 })
  const ids = [...new Set((unread ?? []).map(r => r.request_id as string))].slice(0, 100)
  if (!ids.length) return NextResponse.json({ replies: [] })

  // שלב 2: כל ההתכתבות עם המבקש בבקשות האלה — כדי לדעת אם ענינו כבר אחרי התשובה
  const [{ data: msgs, error: e2 }, { data: reqs, error: e3 }] = await Promise.all([
    db.from('aid_messages')
      .select('id, request_id, direction, body, created_at, is_read')
      .eq('source_table', SRC).eq('channel', 'applicant').in('request_id', ids)
      .order('created_at', { ascending: true }).limit(2000),
    db.from(SRC)
      .select('id, request_no, aid_type, beneficiary_id, applicant_name, status, final_message_sent_at, beneficiary:beneficiaries(full_name, family_name)')
      // כמו תגית "חזר מבירור": רק בקשה שחזרה לטיפול (ממתין / בדיקה מעמיקה), או שאושרה
      .in('id', ids).in('status', ['pending', 'deep_review', 'approved']),
  ])
  if (e2 || e3) return NextResponse.json({ error: 'שגיאה בטעינה' }, { status: 500 })

  const byId = new Map(((reqs ?? []) as unknown as Req[]).map(r => [r.id, r]))
  const replies = newRepliesOf((msgs ?? []) as AidReplyMsg[]).flatMap(n => {
    const r = byId.get(n.request_id)
    if (!r) return []
    const approved = r.status === 'approved'
    if (approved && !isAfterApproval(r, n.at)) return []
    // ⚠️ join של Supabase מחזיר לפעמים מערך ולפעמים אובייקט
    const ben = Array.isArray(r.beneficiary) ? r.beneficiary[0] ?? null : r.beneficiary
    return [{
      ...n,
      body: n.body.slice(0, 240),
      name: aidPersonName({ ...r, beneficiary: ben } as unknown as Parameters<typeof aidPersonName>[0]) || 'מבקש',
      approved,
      request_no: r.request_no,
      reason: REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע',
      beneficiary_id: r.beneficiary_id,
    }]
  })
  return NextResponse.json({ replies })
}
