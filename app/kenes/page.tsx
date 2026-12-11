// קישור קצר ומותאם לרישום לכנס השדכנים: https://chasamsofer.co.il/kenes
// (בכוונה מחוץ ל-/matchmakers, כדי שיעבוד בדומיין הראשי גם אם יוגדר MATCHMAKER_HOST לפורטל המלגות)
import type { Metadata } from 'next'
import ConferenceForm from './ConferenceForm'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'רישום לכנס השדכנים',
  description: 'הרשמה לכנס השדכנים',
  robots: { index: false, follow: false },
}

export default function Page() {
  return <ConferenceForm />
}
