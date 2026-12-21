// קישור קצר ומותאם לרישום לכינוס ההורים של הגפן: https://chasamsofer.co.il/kenes
// (בכוונה מחוץ ל-/matchmakers, כדי שיעבוד בדומיין הראשי גם אם יוגדר MATCHMAKER_HOST לפורטל המלגות)
// 14.12: הכינוס של "הגפן" (לא של בית החתם סופר), להורים בתקופת השידוכים ולא לשדכנים, והנאומים באידיש.
import type { Metadata } from 'next'
import ConferenceForm from './ConferenceForm'
import { GEFEN_LOGO_SRC, GEFEN_LOGO_W, GEFEN_LOGO_H } from './gefenLogo'
import { CLOSED_TEXT, conferenceWeb } from '@/lib/matchmaker/conferenceWeb'
import '../matchmakers/portal.css'
import './kenes.css'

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
  if (!conferenceWeb.closed) return <ConferenceForm />
  return (
    <main className="mm kenes">
      {/* eslint-disable-next-line @next/next/no-img-element -- מוטמע בדף בכוונה, ראו gefenLogo.ts */}
      <img className="kenes-logo" src={GEFEN_LOGO_SRC} width={GEFEN_LOGO_W} height={GEFEN_LOGO_H}
        alt="הגפן, הקמת בתים בישראל: המרכז לענייני שידוכים" />
      <section className="mm-card mm-done" role="status">
        <p className="kenes-bsd-in">בס״ד</p>
        <h1>{CLOSED_TEXT}</h1>
      </section>
    </main>
  )
}
