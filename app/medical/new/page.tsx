import type { Metadata } from 'next'
import AidWizard from '../AidWizard'
import { isDepartmentAccessible, closedMessageFor } from '@/lib/departmentGates'
import { requirePermission } from '@/lib/apiAuth'

export const metadata: Metadata = {
  title: 'בקשת סיוע | איגוד צאצאי החתם סופר',
  description: 'טופס בקשת סיוע ממחלקת הסיוע, בלי הרשמה ובלי סיסמה: פרטים אישיים, משפחה, סיבת הבקשה ומסמכים.',
}

export const dynamic = 'force-dynamic'

const msg = (text: string) => (
  <main dir="rtl" style={{ maxWidth: 560, margin: '80px auto', padding: '0 20px', textAlign: 'center', lineHeight: 1.8 }}>
    <p role="alert" style={{ color: '#9a3b2a', fontWeight: 600 }}>{text}</p>
  </main>
)

// קישור משותף להגשה, בלי כניסה. השמירה: /api/medical/submit.
// כשהמחלקה סגורה מציגים הודעה במקום הטופס, כדי שלא ימלאו הכול לחינם.
// 🔴 14.12.2026: ?office=1 — הזנת בקשה במשרד בשם המבקש. רק איש צוות עם הרשאת הוספה בסיוע;
// השרת בודק שוב (app/api/medical/submit).
export default async function Page({ searchParams }: { searchParams: Promise<{ preview?: string; office?: string }> }) {
  const { preview, office } = await searchParams
  if (office === '1') {
    if (!(await requirePermission('financial_aid', 'add'))) return msg('הזנת בקשה במשרד זמינה רק לצוות המחובר למערכת הניהול עם הרשאה למחלקת הסיוע.')
    return <AidWizard office />
  }
  if (!(await isDepartmentAccessible('financial_aid', preview))) return msg(await closedMessageFor('financial_aid'))
  return <AidWizard />
}
