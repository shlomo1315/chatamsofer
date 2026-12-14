// קישור קצר ומותאם לרישום לכינוס ההורים של הגפן: https://chasamsofer.co.il/kenes
// (בכוונה מחוץ ל-/matchmakers, כדי שיעבוד בדומיין הראשי גם אם יוגדר MATCHMAKER_HOST לפורטל המלגות)
// 14.12: הכינוס של "הגפן" (לא של בית החתם סופר), להורים בתקופת השידוכים ולא לשדכנים, והנאומים באידיש.
import type { Metadata } from 'next'
import ConferenceForm from './ConferenceForm'

export const dynamic = 'force-dynamic'

const TITLE = 'רישום לכינוס הורים בתקופת השידוכים'
const DESCRIPTION = 'הגפן, המרכז לענייני שידוכים: כינוס להורים בתקופת השידוכים. הנאומים באידיש.'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  // התצוגה המקדימה של הקישור בוואטסאפ ובמייל: לוגו הגפן
  openGraph: {
    title: TITLE, description: DESCRIPTION, url: 'https://chasamsofer.co.il/kenes', type: 'website', locale: 'he_IL',
    images: [{ url: 'https://chasamsofer.co.il/og-gefen.jpg', width: 1200, height: 632, alt: 'הגפן, המרכז לענייני שידוכים' }],
  },
}

export default function Page() {
  return <ConferenceForm />
}
