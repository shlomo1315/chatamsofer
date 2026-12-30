'use client'
import { useEffect, useState } from 'react'
import { CalendarRange, Download, Loader2 } from 'lucide-react'
import { downloadXlsx, todayStamp } from '@/lib/downloadXlsx'
import { DEFAULT_MONTHS, MONTHLY_CHOICES, type MonthFigures, type MonthlySummary } from '@/lib/maternityMonthly'

const n = (v: number) => v.toLocaleString('he-IL', { maximumFractionDigits: 1 })
const ils = (v: number) => `${Math.round(v).toLocaleString('he-IL')} ₪`
const label = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`

const COLS: { key: keyof MonthFigures; label: string; money?: boolean; wide?: boolean }[] = [
  { key: 'requests', label: 'בקשות', wide: true },
  { key: 'askedRecovery', label: 'ביקשו בית החלמה' },
  { key: 'askedCard', label: 'ביקשו כרטיס מזון' },
  { key: 'cardsLoaded', label: 'כרטיסים שנטענו' },
  { key: 'cardsAmount', label: 'סכום הטעינות', money: true, wide: true },
  { key: 'recoveryBilled', label: 'חיובי בתי החלמה', wide: true },
  { key: 'recoveryAmount', label: 'סכום החיובים', money: true, wide: true },
]
// בנייד מוצגות עמודות הכמות בלבד; הסכומים בכרטיסים שמעל ובאקסל.
const vis = (c: (typeof COLS)[number]) => (c.wide ? 'hidden md:table-cell' : '')
const fmt = (c: (typeof COLS)[number], f: MonthFigures) => (c.money ? ils(f[c.key]) : n(f[c.key]))

export default function MaternityMonthly() {
  const [months, setMonths] = useState<number>(DEFAULT_MONTHS)
  const [data, setData] = useState<MonthlySummary | null>(null)
  const [err, setErr] = useState('')
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    let live = true
    fetch(`/api/admin/reports/maternity-monthly?months=${months}`)
      .then(r => r.json())
      .then(d => { if (!live) return; if (d.months) { setData(d); setErr('') } else setErr(d.error || 'שגיאה') })
      .catch(() => { if (live) setErr('שגיאת רשת') })
    return () => { live = false }
  }, [months])

  async function exportExcel() {
    if (!data) return
    setExporting(true)
    try {
      const line = (name: string, f: MonthFigures) => [name, ...COLS.map(c => f[c.key])]
      await downloadXlsx({
        filename: `פילוח-חודשי-יולדות-${todayStamp()}`,
        sheetName: 'פילוח חודשי',
        columns: [{ header: 'חודש' }, ...COLS.map(c => ({ header: c.label, kind: 'number' as const }))],
        rows: [
          ...data.months.map(m => line(label(m.month), m)),
          line('ממוצע לחודש', data.average),
          line('סה"כ', data.total),
          line(`${label(data.current.month)} (חלקי)`, data.current),
        ],
      })
    } catch (e) { setErr(e instanceof Error ? e.message : 'הייצוא נכשל') }
    setExporting(false)
  }

  const td = 'px-3 py-2.5 text-center tabular-nums'
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden" dir="rtl">
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <CalendarRange size={18} className="text-navy" />
          <h2 className="font-semibold text-slate-900">פילוח חודשי: בתי החלמה וכרטיסי מזון</h2>
        </div>
        <div className="flex items-center gap-2">
          <select value={months} onChange={e => setMonths(Number(e.target.value))} aria-label="מספר חודשים"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
            {MONTHLY_CHOICES.map(c => <option key={c} value={c}>{c} חודשים מלאים אחרונים</option>)}
          </select>
          <button onClick={() => void exportExcel()} disabled={!data || exporting}
            className="inline-flex items-center gap-2 bg-navy hover:bg-navy-dark disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg">
            {exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} אקסל
          </button>
        </div>
      </div>

      {err && <p className="px-5 py-3 text-sm text-red-600">{err}</p>}
      {!data && !err && <p className="px-5 py-6 text-sm text-slate-500">טוען…</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4">
            {COLS.filter(c => ['askedRecovery', 'askedCard', 'cardsLoaded', 'cardsAmount'].includes(c.key)).map(c => (
              <div key={c.key} className="rounded-xl border border-gold-soft bg-sand px-4 py-3">
                <p className="text-xs text-slate-600 mb-1">{c.label}, ממוצע לחודש</p>
                <p className="text-xl font-bold text-navy">{fmt(c, data.average)}</p>
              </div>
            ))}
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 text-right font-medium">חודש</th>
                {COLS.map(c => <th key={c.key} className={`px-3 py-2.5 text-center font-medium ${vis(c)}`}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.months.map(m => (
                <tr key={m.month}>
                  <td className="px-3 py-2.5 tabular-nums">{label(m.month)}</td>
                  {COLS.map(c => <td key={c.key} className={`${td} ${vis(c)}`}>{fmt(c, m)}</td>)}
                </tr>
              ))}
              <tr className="bg-sand font-bold text-navy">
                <td className="px-3 py-2.5">ממוצע לחודש</td>
                {COLS.map(c => <td key={c.key} className={`${td} ${vis(c)}`}>{fmt(c, data.average)}</td>)}
              </tr>
              <tr className="text-slate-500">
                <td className="px-3 py-2.5">{label(data.current.month)} (חלקי, לא בממוצע)</td>
                {COLS.map(c => <td key={c.key} className={`${td} ${vis(c)}`}>{fmt(c, data.current)}</td>)}
              </tr>
            </tbody>
          </table>
          <p className="px-5 py-3 text-xs text-slate-500 border-t border-slate-100">
            &quot;ביקשו&quot; נספר לפי חודש הבקשה, בלי בקשות שבוטלו. &quot;נטענו&quot; נספר לפי חודש הטעינה בנדרים, ו&quot;חיובים&quot; לפי מועד עדכון החיוב.
          </p>
        </>
      )}
    </div>
  )
}
