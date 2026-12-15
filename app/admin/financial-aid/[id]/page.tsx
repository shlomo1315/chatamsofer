import { guardPage } from '@/lib/pageGuard'
import { notFound } from 'next/navigation'
import { isSupabaseConfigured } from '@/lib/supabase/server'
import { loadAidLineage } from '@/lib/aidLineage'
import { loadAidRequests } from '../loadAidRequests'
import AidWorkspace from './AidWorkspace'

// 🔴 15.12.2026 (שלמה): דף הבקשה לפי מוקאפ "א+ב" שאושר — תור הבקשות בצד, מעבר בין בקשות בלי לחזור לרשימה.
// נטענות כל הבקשות (כמו ברשימה) כדי שהתור, החיפוש והחצים יעבדו מיד; סדר הדורות — רק של הבקשה הפתוחה.
export default async function FinancialAidRequestPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage('financial_aid')
  const { id } = await params
  if (!isSupabaseConfigured()) return <div className="max-w-2xl rounded-xl border bg-white p-8 text-center text-slate-400">הגדר Supabase לצפייה</div>
  const requests = await loadAidRequests()
  const req = requests.find(r => r.id === id)
  if (!req) notFound()
  const ben = req.beneficiary as Parameters<typeof loadAidLineage>[0]
  const lineage = req.beneficiary_id ? await loadAidLineage(ben) : []
  return (
    <div className="aidui ws-page -m-5 lg:-m-6 min-h-screen p-4 pb-16 lg:p-4" dir="rtl">
      <AidWorkspace requests={requests} initialId={req.id} initialLineage={lineage} />
    </div>
  )
}
