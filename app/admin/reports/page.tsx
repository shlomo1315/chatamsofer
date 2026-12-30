import { fmtLoanAmount } from '@/lib/loanCurrency'
import Card from '@/components/ui/Card'
import PageHeader from '@/components/ui/PageHeader'
import { unstable_cache } from 'next/cache'
import ReportsCharts from './ReportsChartsLazy'
import ReportBuilder from './ReportBuilder'
import MaternityMonthly from './MaternityMonthly'
import BeneficiaryReport from './BeneficiaryReport'
import StaffActivityReport from './StaffActivityReport'
import { requireStaff, getServiceClient } from '@/lib/apiAuth'
import Tabs from '@/components/ui/Tabs'
import { FileSpreadsheet, BarChart3, Baby, UserCog } from 'lucide-react'

// נתוני הסיכום (ספירות/סכומים) הם ארגון-רחבים ואינם דורשים דיוק של שנייה — ממטמנים ל-5 דק'
// כדי לא לסרוק את הטבלאות בכל טעינת עמוד. משתמשים ב-service client (בלי cookies) כדי לאפשר מטמון.
const getReportData = unstable_cache(
  async () => {
    const supabase = getServiceClient()
    if (!supabase) return { beneficiaries: [], loans: [], maternity: [] }
    try {
      // רק העמודות שהגרפים/הסיכומים למטה משתמשים בהן
      const [b, l, m] = await Promise.all([
        supabase.from('beneficiaries').select('eligibility_status, city'),
        // ⚠️ טיוטות ממתינות לטופס אינן נספרות: הן אינן בקשות שהוגשו,
        // וספירתן הייתה מנפחת את הדוחות בבקשות שלא קיימות.
        supabase.from('loans').select('status, amount').neq('status', 'awaiting_rabbi_form'),
        supabase.from('maternity_aids').select('status, card_balance'),
      ])
      return {
        beneficiaries: b.data ?? [],
        loans: l.data ?? [],
        maternity: m.data ?? [],
      }
    } catch {
      return { beneficiaries: [], loans: [], maternity: [] }
    }
  },
  ['reports-summary-data'],
  { revalidate: 300 },
)

export default async function ReportsPage() {
  const data = await getReportData()
  const staff = await requireStaff()
  const isAdmin = staff?.role === 'admin'

  const byEligibility = ['pending', 'approved', 'rejected', 'review'].map((s) => ({
    name: s === 'pending' ? 'ממתין' : s === 'approved' ? 'מאושר' : s === 'rejected' ? 'נדחה' : 'בבדיקה',
    value: data.beneficiaries.filter((b: { eligibility_status: string }) => b.eligibility_status === s).length,
  }))

  const byCity = Object.entries(
    data.beneficiaries.reduce((acc: Record<string, number>, b: { city?: string }) => {
      const city = b.city ?? 'לא ידוע'
      acc[city] = (acc[city] ?? 0) + 1
      return acc
    }, {})
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, value]) => ({ name, value }))

  const totalLoanAmount = data.loans.reduce((s: number, l: { amount: number }) => s + l.amount, 0)
  const activeLoanAmount = data.loans
    .filter((l: { status: string }) => l.status === 'active')
    .reduce((s: number, l: { amount: number }) => s + l.amount, 0)

  // סמל השקל אחרי המספר ("12,500 ₪") — Intl עם style currency מציב אותו לפני
  // ⚠️ ליולדות בלבד: יתרות כרטיסי המזון באמת נקובות בשקלים. סכומי
  // ההלוואות משתמשים ב-fmtLoanAmount (דולר) — ראו lib/loanCurrency.
  const fmtCur = (n: number) =>
    `${new Intl.NumberFormat('he-IL', { maximumFractionDigits: 0 }).format(n)} ₪`

  // ⚠️ הדף חולק ללשוניות: ארבעה דוחות שונים לגמרי נערמו זה מתחת לזה,
  // והמשתמש היה גולל דרך דוח היולדות כדי להגיע לגרפים. הלשונית הפעילה
  // נשמרת ב-URL (?tab=) כדי שחזרה אחורה תחזיר לאותו מקום.
  const overviewTab = (
    <div className="flex flex-col gap-6">
      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'סה״כ צאצאים', value: data.beneficiaries.length, color: 'text-navy', bg: 'bg-sand', border: 'border-gold-soft' },
          { label: 'צאצאים מאושרים', value: data.beneficiaries.filter((b: { eligibility_status: string }) => b.eligibility_status === 'approved').length, color: 'text-green-600', bg: 'bg-green-50', border: 'border-green-100' },
          { label: 'סכום הלוואות כולל', value: fmtLoanAmount(totalLoanAmount), color: 'text-blue-600', bg: 'bg-blue-50', border: 'border-blue-100' },
          { label: 'הלוואות פעילות', value: fmtLoanAmount(activeLoanAmount), color: 'text-navy', bg: 'bg-sand', border: 'border-gold-soft' },
        ].map(({ label, value, color, bg, border }) => (
          <div key={label} className={`${bg} rounded-xl p-5 text-center border ${border} shadow-sm`}>
            <p className={`text-xl font-bold ltr-num ${color}`}>{value}</p>
            <p className="text-sm text-slate-600 mt-1">{label}</p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <ReportsCharts byEligibility={byEligibility} byCity={byCity} />

      {/* Summary tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <h2 className="text-sm font-semibold text-slate-700 mb-4 pb-3 border-b border-slate-100">סיכום הלוואות</h2>
          <div className="space-y-2">
            {['pending', 'approved', 'active', 'completed', 'rejected', 'defaulted'].map((s) => {
              const count = data.loans.filter((l: { status: string }) => l.status === s).length
              const labels: Record<string, string> = {
                pending: 'ממתינות', approved: 'מאושרות', active: 'פעילות',
                completed: 'הושלמו', rejected: 'נדחו', defaulted: 'בפיגור',
              }
              const colors: Record<string, string> = {
                pending: 'bg-amber-400', approved: 'bg-blue-400', active: 'bg-green-400',
                completed: 'bg-slate-400', rejected: 'bg-red-400', defaulted: 'bg-orange-400',
              }
              return (
                <div key={s} className="flex items-center justify-between py-2 rounded-lg px-2 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${colors[s]}`} />
                    <span className="text-sm text-slate-700">{labels[s]}</span>
                  </div>
                  <span className="text-sm font-semibold text-slate-900 tabular-nums">{count}</span>
                </div>
              )
            })}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold text-slate-700 mb-4 pb-3 border-b border-slate-100">נתוני יולדות</h2>
          <div className="space-y-2">
            {['pending', 'active', 'completed', 'cancelled'].map((s) => {
              const count = data.maternity.filter((m: { status: string }) => m.status === s).length
              const labels: Record<string, string> = {
                pending: 'ממתינות', active: 'פעילות', completed: 'הושלמו', cancelled: 'בוטלו',
              }
              const colors: Record<string, string> = {
                pending: 'bg-amber-400', active: 'bg-green-400', completed: 'bg-slate-400', cancelled: 'bg-red-400',
              }
              return (
                <div key={s} className="flex items-center justify-between py-2 rounded-lg px-2 hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${colors[s]}`} />
                    <span className="text-sm text-slate-700">{labels[s]}</span>
                  </div>
                  <span className="text-sm font-semibold text-slate-900 tabular-nums">{count}</span>
                </div>
              )
            })}
            <div className="pt-3 mt-1 border-t border-slate-100">
              <div className="flex items-center justify-between px-2">
                <span className="text-sm text-slate-500">יתרה כוללת בכרטיסים</span>
                <span className="text-sm font-semibold text-slate-900 ltr-num">
                  {fmtCur(data.maternity.reduce((s: number, m: { card_balance: number }) => s + (m.card_balance ?? 0), 0))}
                </span>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )

  const tabs = [
    {
      key: 'overview',
      label: 'סקירה כללית',
      accent: 'indigo' as const,
      icon: <BarChart3 size={15} />,
      content: overviewTab,
    },
    {
      key: 'beneficiaries',
      label: 'דוח צאצאים',
      accent: 'emerald' as const,
      icon: <FileSpreadsheet size={15} />,
      content: <BeneficiaryReport />,
    },
    {
      key: 'maternity',
      label: 'דוח יולדות',
      accent: 'rose' as const,
      icon: <Baby size={15} />,
      content: <div className="flex flex-col gap-5"><MaternityMonthly /><ReportBuilder /></div>,
    },
    // דוח המזכירים חושף מי טיפל במה — למנהל בלבד.
    ...(isAdmin ? [{
      key: 'staff',
      label: 'פעילות מזכירים',
      accent: 'violet' as const,
      icon: <UserCog size={15} />,
      content: <StaffActivityReport />,
    }] : []),
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="דוחות וניתוח נתונים" subtitle="סטטיסטיקות, מגמות ובונה דוחות להורדה" />
      <Tabs tabs={tabs} />
    </div>
  )
}
