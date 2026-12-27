'use client'
import { useMemo, useState } from 'react'
import { Download, Loader2, Search } from 'lucide-react'
import Pagination from '@/components/ui/Pagination'
import { useToast } from '@/components/ui/Toast'
import { useTableColumns, type ColDef } from '@/components/ui/TableColumns'
import { useTablePagination } from '@/lib/useTablePagination'
import { downloadXlsx, todayStamp, type XlsxColumn } from '@/lib/downloadXlsx'
import { dafimText, matchesLearner, sourceLabel, timeAgo } from '@/lib/shas/admin'
import { SourceChip } from './EventBits'
import { fmtDate, hebDate, type AdminLearner } from './types'

type ColKey = 'name' | 'idNumber' | 'phone' | 'city' | 'source' | 'commitments' | 'dafim' | 'last' | 'created'

/** נרשם + מתי הייתה הפעילות האחרונה שלו (מהיומן), לטבלה. */
export type LearnerRow = AdminLearner & { last_at: string }

const commitText = (l: AdminLearner) => l.commitments.map((c) => c.label).join(' · ')
const dafSum = (l: AdminLearner) => l.commitments.reduce((n, c) => n + c.to_daf - c.from_daf + 1, 0)

const COLUMNS: ColDef<ColKey, LearnerRow>[] = [
  { key: 'name', label: 'שם', def: true, weight: 1.3, value: (l) => l.full_name ?? null },
  { key: 'idNumber', label: 'ת״ז', def: true, kind: 'number', value: (l) => l.id_number },
  { key: 'phone', label: 'טלפון', def: true, value: (l) => l.phone ?? null },
  { key: 'city', label: 'עיר', def: true, kind: 'enum', filterable: true, value: (l) => l.city ?? null },
  // ⚠️ הערך הוא התווית ולא הקוד ('nedarim'), כדי שהסינון יציג עברית
  { key: 'source', label: 'מקור', def: true, kind: 'enum', filterable: true, weight: 0.7, value: (l) => sourceLabel(l.source) },
  { key: 'commitments', label: 'מה קיבל על עצמו', def: true, weight: 2.2, value: (l) => commitText(l) || null },
  { key: 'dafim', label: 'דפים', def: true, kind: 'number', weight: 0.5, value: (l) => dafSum(l) },
  { key: 'last', label: 'פעילות אחרונה', def: true, kind: 'date', weight: 0.9, value: (l) => l.last_at },
  { key: 'created', label: 'נרשם ב', def: false, kind: 'date', weight: 0.8, value: (l) => l.created_at },
]

const SELECT = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink'

// לשונית "נרשמים": כל הנרשמים בזיכרון (נשלפו בדפים בשרת), ולכן חיפוש, סינון ומיון רצים על כל הרשימה.
// 🔴 אין כאן "הוספת לומד": הרישום רק בטלפון ובנדרים (החלטת שלמה 18.12). לחיצה על שורה פותחת את כרטיס הנרשם.
// הסדר קבוע: סינון → מיון (tc.rows) → חיתוך לעמוד (pg.rows). הייצוא יוצא מ-tc.rows — בדיוק מה שעל המסך, בכל העמודים.
export default function ShasLearners({ learners, onOpenLearner }: {
  learners: LearnerRow[]
  onOpenLearner: (id: string) => void
}) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [source, setSource] = useState('')
  const [onlyNone, setOnlyNone] = useState(false)
  const [test, setTest] = useState<'' | 'only' | 'without'>('')
  const [exporting, setExporting] = useState(false)

  const filtered = useMemo(() => learners.filter((l) =>
    (!source || l.source === source) &&
    (!test || (test === 'only' ? l.is_test : !l.is_test)) &&
    l.complete !== onlyNone &&
    matchesLearner(l, q)), [learners, source, test, onlyNone, q])

  const tc = useTableColumns<ColKey, LearnerRow>('shas-learners', COLUMNS, { sortFilter: { mode: 'client', rows: filtered } })
  const pg = useTablePagination(tc.rows, { resetKey: `${tc.viewKey}|${q}|${source}|${test}|${onlyNone}` })

  const cell = (key: ColKey, l: LearnerRow) => {
    switch (key) {
      case 'name': return (
        <span className="font-bold text-ink">
          {l.full_name ?? <span className="font-normal text-ink-soft">ללא שם</span>}
          {l.is_test && <span className="mr-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">ניסיון</span>}
        </span>
      )
      case 'idNumber': return <span className="text-ink-soft ltr-num">{l.id_number}</span>
      case 'phone': return <span className="text-ink-soft ltr-num">{l.phone ?? '—'}</span>
      case 'city': return <span className="text-ink-soft">{l.city ?? '—'}</span>
      case 'source': return <SourceChip source={l.source} />
      case 'commitments': return l.commitments.length
        ? <span className="text-ink">{l.commitments.map((c) => c.label).join(' · ')}</span>
        : <span className="text-ink-faint">עוד לא בחר</span>
      case 'dafim': return <b className="tabular-nums text-ink">{dafSum(l) || '—'}</b>
      case 'last': return <span className="text-ink-soft">{timeAgo(l.last_at)}<span className="block text-xs text-ink-faint">נרשם {hebDate(l.created_at)}</span></span>
      case 'created': return <span className="text-ink-soft">{fmtDate(l.created_at)}</span>
    }
  }

  async function exportXlsx() {
    setExporting(true)
    try {
      const columns: XlsxColumn[] = [
        { header: 'שם', width: 22 }, { header: 'ת"ז', kind: 'id', width: 12 }, { header: 'טלפון', kind: 'id', width: 13 },
        { header: 'עיר', width: 14 }, { header: 'מקור', width: 9 }, { header: 'ניסיון', width: 8 },
        { header: 'מה קיבל על עצמו', width: 50 }, { header: 'דפים', kind: 'number', width: 8 },
        { header: 'פעילות אחרונה', kind: 'date', width: 14 }, { header: 'נרשם ב', kind: 'date', width: 12 }, { header: 'הערות', width: 30 },
      ]
      const rows = tc.rows.map((l) => [
        l.full_name ?? '', l.id_number, l.phone ?? '', l.city ?? '', sourceLabel(l.source), l.is_test ? 'כן' : '',
        commitText(l), dafSum(l) || '', l.last_at, l.created_at, l.notes ?? '',
      ])
      await downloadXlsx({ filename: `חלוקת הש"ס - ${onlyNone ? 'לא השלימו רישום' : 'נרשמים'} ${todayStamp()}`, sheetName: onlyNone ? 'לא השלימו רישום' : 'נרשמים', columns, rows })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הייצוא נכשל')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] flex-1">
          <span className="sr-only">חיפוש</span>
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-soft" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש לפי שם, ת״ז, טלפון או עיר"
            className="w-full rounded-lg border border-line bg-white py-2 pl-3 pr-9 text-sm text-ink focus:border-navy focus:outline-none" />
        </label>
        <select aria-label="מקור" className={SELECT} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">כל המקורות</option>
          <option value="phone">טלפון</option>
          <option value="nedarim">נדרים</option>
          <option value="admin">ידני</option>
        </select>
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">
          <input type="checkbox" checked={onlyNone} onChange={(e) => setOnlyNone(e.target.checked)} /> לא השלימו רישום ({learners.filter((l) => !l.complete).length.toLocaleString('he-IL')})
        </label>
        <select aria-label="ניסיון" className={SELECT} value={test} onChange={(e) => setTest(e.target.value as typeof test)}>
          <option value="">כולל ניסיון</option>
          <option value="without">בלי ניסיון</option>
          <option value="only">ניסיון בלבד</option>
        </select>
        <button type="button" onClick={exportXlsx} disabled={exporting || tc.rows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium text-navy hover:bg-sand disabled:opacity-50">
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
          ייצוא לאקסל ({tc.rows.length.toLocaleString('he-IL')})
        </button>
      </div>

      <ul className="space-y-2 md:hidden">
        {pg.rows.map((l) => (
          <li key={l.id}>
            <button type="button" onClick={() => onOpenLearner(l.id)} className="block w-full rounded-xl border border-line bg-white px-3.5 py-3 text-right">
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-extrabold text-ink">{l.full_name ?? 'ללא שם'}</span>
                <SourceChip source={l.source} />
              </span>
              <span className="mt-0.5 block text-xs text-ink-soft">
                <span className="ltr-num">{l.id_number}</span>{l.city ? ` · ${l.city}` : ''} · {dafimText(dafSum(l))}
              </span>
              <span className="mt-1.5 block text-sm text-ink">{commitText(l) || <span className="text-ink-faint">עוד לא בחר</span>}</span>
            </button>
          </li>
        ))}
        {tc.rows.length === 0 && <li className="rounded-xl border border-line bg-white px-4 py-8 text-center text-sm text-ink-soft">לא נמצאו נרשמים</li>}
      </ul>
      {pg.total > 0 && (
        <div className="md:hidden"><Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} /></div>
      )}

      <div className="hidden rounded-xl border border-line bg-white md:block">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3">{tc.picker}{tc.activeFilters}</div>
        <table className="w-full border-collapse text-[13px]" style={tc.rt.tableStyle}>
          <colgroup>{tc.rt.cols}</colgroup>
          <thead className="bg-slate-50 text-slate-500">
            <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:text-right [&>th]:font-bold">
              {tc.shown.map((c, i) => tc.th(c, i))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {pg.rows.map((l) => (
              <tr key={l.id} onClick={() => onOpenLearner(l.id)} className="cursor-pointer hover:bg-slate-50 [&>td]:px-3 [&>td]:py-2.5 [&>td]:align-top">
                {tc.shown.map((c) => <td key={c.key} className={tc.cellClass(c)}>{cell(c.key, l)}</td>)}
              </tr>
            ))}
            {tc.rows.length === 0 && (
              <tr><td colSpan={tc.shown.length} className="px-3 py-10 text-center text-ink-soft">
                {!onlyNone && !learners.some((l) => l.complete) ? 'עדיין אין נרשמים' : 'לא נמצאו נרשמים התואמים לחיפוש'}
              </td></tr>
            )}
          </tbody>
        </table>
        <div className="border-t border-slate-100 px-4 py-3">
          <Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} />
        </div>
      </div>
    </div>
  )
}
