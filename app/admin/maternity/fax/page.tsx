import { guardPage } from '@/lib/pageGuard'
import PageHeader from '@/components/ui/PageHeader'
import FaxRequestsPanel from '@/app/admin/distributions/[id]/FaxRequestsPanel'
import { MATERNITY_FAX_SCOPE } from '@/lib/maternityVouchersFor'

export const dynamic = 'force-dynamic'

// בקשות שובר בפקס משלוחת היולדות (מקש 3) — אותו מסך ואותו מנגנון של חלוקות החגים.
export default async function MaternityFaxPage() {
  await guardPage('maternity')
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="שוברים בפקס" subtitle="בקשות שוברים שהתקבלו בשלוחת היולדות, ומצב השליחה שלהן" />
      <FaxRequestsPanel distributionId={MATERNITY_FAX_SCOPE} />
    </div>
  )
}
