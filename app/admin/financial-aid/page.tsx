import { guardPage } from '@/lib/pageGuard'
import FinancialAidClient from './FinancialAidClient'
import { loadAidRequests } from './loadAidRequests'

export default async function FinancialAidPage() {
  await guardPage('financial_aid')
  const requests = await loadAidRequests()
  return (
    <div className="aidui -m-5 lg:-m-6 p-5 lg:p-6 pb-16 min-h-screen" dir="rtl">
      <FinancialAidClient requests={requests} />
    </div>
  )
}
