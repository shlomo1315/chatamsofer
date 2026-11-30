import type { Metadata } from 'next'
import AidWizard from '@/app/medical/AidWizard'
import { loadPrefill } from '@/app/medical/loadPrefill'
import { isDepartmentAccessible, closedMessageFor } from '@/lib/departmentGates'
import { isSkipLogin } from '@/lib/portalNext'

export const metadata: Metadata = {
  title: 'הגשת בקשה לסיוע לאלמנות ויתומים | איגוד צאצאי החתם סופר',
  description: 'הגשת בקשה לסיוע לאלמנות ויתומים. אין התחייבות למענק, וכל בקשה עוברת בדיקה מעמיקה.',
}

export const dynamic = 'force-dynamic'

// קישור משותף לאלמנות ויתומים. השמירה בתור הסיוע: /api/medical/submit?variant=widows
export default async function Page({ searchParams }: { searchParams: Promise<{ preview?: string; gate?: string }> }) {
  const { preview, gate } = await searchParams
  if (!(await isDepartmentAccessible('financial_aid', preview))) {
    return (
      <main dir="rtl" style={{ maxWidth: 560, margin: '80px auto', padding: '0 20px', textAlign: 'center', lineHeight: 1.8 }}>
        <p role="alert" style={{ color: '#9a3b2a', fontWeight: 600 }}>{await closedMessageFor('financial_aid')}</p>
      </main>
    )
  }
  const r = await loadPrefill()
  return <AidWizard variant="widows" who={r?.who} prefill={r?.prefill} skipLogin={isSkipLogin(gate)} />
}
