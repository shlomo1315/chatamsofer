import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import { fetchAllRows } from '@/lib/fetchAllRows'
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
  let res = await run(true)
  if (res.error) res = await run(false)
  if (res.error) throw new Error(res.error)
  return res.rows
}
