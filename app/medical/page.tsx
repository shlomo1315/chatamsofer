import type { Metadata } from 'next'
import AidWizard from './AidWizard'
import { loadPrefill } from './loadPrefill'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'בקשת סיוע | איגוד צאצאי החתם סופר',
  description: 'טופס בקשת סיוע ממחלקת הסיוע: סיוע רפואי, אלמנות, יתומים ומצוקה כלכלית. ממלאים פעם אחת ומצרפים מסמכים.',
}

export default async function Page() {
  const r = await loadPrefill()
  return <AidWizard who={r?.who} prefill={r?.prefill} />
}
