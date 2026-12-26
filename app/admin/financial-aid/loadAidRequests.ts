import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { approvedReplies, inquiryReturnedIds } from '@/lib/aidDepartmentV2'
import type { AidRow } from './FinancialAidClient'

// כל בקשות הסיוע עם כרטיס הצאצא והמסמכים — לרשימה ולדף הבקשה (התור בצד).
// בדפים: תקרת השורות של Supabase חותכת בשקט מעל 1,000. בלי המסמכים אם הקשר לטבלה חסר.
export async function loadAidRequests(): Promise<AidRow[]> {
  if (!isSupabaseConfigured()) return []
  const supabase = await createClient()
  const run = (docs: boolean) => fetchAllRows<AidRow>((from, to) => supabase
    .from('financial_aid_requests')
    .select(`*, beneficiary:beneficiaries(*)${docs ? ', documents:financial_aid_documents(*)' : ''}`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to) as unknown as PromiseLike<{ data: AidRow[] | null; error: { message: string } | null }>)
  type Msg = { request_id: string; direction: string; created_at: string; is_read: boolean | null }
  const msgs = () => fetchAllRows<Msg>((from, to) => supabase
    .from('aid_messages')
    .select('request_id, direction, created_at, is_read')
    .eq('source_table', 'financial_aid_requests').eq('channel', 'applicant')
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, to) as unknown as PromiseLike<{ data: Msg[] | null; error: { message: string } | null }>)
  const [first, m] = await Promise.all([run(true), msgs()])
  let res = first
  if (res.error) res = await run(false)
  if (res.error) throw new Error(res.error)
  // "חזר מבירור": בלי ההודעות (שגיאה) — פשוט בלי תגית
  const returned = m.error ? new Set<string>() : inquiryReturnedIds(m.rows)
  const afterApproval = approvedReplies(res.rows, m.error ? [] : m.rows)
  return res.rows.map(r => {
    const reply = afterApproval.get(r.id)
    if (!returned.has(r.id) && !reply) return r
    return { ...r, ...(returned.has(r.id) ? { inquiry_returned: true } : {}), ...(reply ? { approved_reply: reply } : {}) }
  })
}
