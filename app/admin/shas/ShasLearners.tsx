'use client'
import { useMemo, useState } from 'react'
import { Download, Loader2, Search, UserPlus } from 'lucide-react'
import Pagination from '@/components/ui/Pagination'
import { useToast } from '@/components/ui/Toast'
import { useTableColumns, type ColDef } from '@/components/ui/TableColumns'
import { useTablePagination } from '@/lib/useTablePagination'
import { downloadXlsx, todayStamp, type XlsxColumn } from '@/lib/downloadXlsx'
import { matchesLearner, sourceLabel } from '@/lib/shas/admin'
import AddLearnerModal from './AddLearnerModal'
import { fmtDate, type AdminLearner } from './types'

type ColKey = 'name' | 'idNumber' | 'phone' | 'city' | 'source' | 'commitments' | 'created'

const commitText = (l: AdminLearner) => l.commitments.map((c) => c.label).join(' · ')

const COLUMNS: ColDef<ColKey, AdminLearner>[] = [
  { key: 'name', label: 'שם', def: true, weight: 1.3, value: (l) => l.full_name ?? null },
  { key: 'idNumber', label: 'ת״ז', def: true, kind: 'number', value: (l) => l.id_number },
  { key: 'phone', label: 'טלפון', def: true, value: (l) => l.phone ?? null },
  { key: 'city', label: 'עיר', def: true, kind: 'enum', filterable: true, value: (l) => l.city ?? null },
  // ⚠️ הערך הוא התווית ולא הקוד ('nedarim'), כדי שהסינון יציג עברית
  { key: 'source', label: 'מקור', def: true, kind: 'enum', filterable: true, weight: 0.7, value: (l) => sourceLabel(l.source) },
  { key: 'commitments', label: 'מה קיבל על עצמו', def: true, weight: 2.2, value: (l) => commitText(l) || null },
  { key: 'created', label: 'נרשם ב', def: true, kind: 'date', weight: 0.8, value: (l) => l.created_at },
]

const SELECT = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink'

// לשונית "לומדים": כל הלומדים בזיכרון (נשלפו בדפים בשרת), ולכן חיפוש, סינון ומיון רצים על כל הרשימה.
// הסדר קבוע: סינון → מיון (tc.rows) → חיתוך לעמוד (pg.rows). הייצוא יוצא מ-tc.rows — בדיוק מה שעל המסך, בכל העמודים.
export default function ShasLearners({ learners, canEdit, onChanged, onOpenLearner }: {
  learners: AdminLearner[]
  canEdit: boolean
  onChanged: () => Promise<void>
  onOpenLearner: (id: string) => void
}) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [source, setSource] = useState('')
  const [test, setTest] = useState<'' | 'only' | 'without'>('')
  const [adding, setAdding] = useState(false)
  const [exporting, setExporting] = useState(false)

  const filtered = useMemo(() => learners.filter((l) =>
    (!source || l.source === source) &&
    (!test || (test === 'only' ? l.is_test : !l.is_test)) &&
    matchesLearner(l, q)), [learners, source, test, q])

  const tc = useTableColumns<ColKey, AdminLearner>('shas-learners', COLUMNS, { sortFilter: { mode: 'client', rows: filtered } })
  const pg = useTablePagination(tc.rows, { resetKey: `${tc.viewKey}|${q}|${source}|${test}` })

  const cell = (key: ColKey, l: AdminLearner) => {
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
      case 'source': return <span className="text-ink-soft">{sourceLabel(l.source)}</span>
      case 'commitments': return l.commitments.length
        ? <span className="text-ink">{l.commitments.map((c) => c.label).join(' · ')}</span>
        : <span className="text-ink-soft">—</span>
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
        { header: 'נרשם ב', kind: 'date', width: 12 }, { header: 'הערות', width: 30 },
      ]
      const rows = tc.rows.map((l) => [
        l.full_name ?? '', l.id_number, l.phone ?? '', l.city ?? '', sourceLabel(l.source), l.is_test ? 'כן' : '',
        commitText(l), l.commitments.reduce((n, c) => n + c.to_daf - c.from_daf + 1, 0) || '', l.created_at, l.notes ?? '',
      ])
      await downloadXlsx({ filename: `חלוקת הש"ס - לומדים ${todayStamp()}`, sheetName: 'לומדים', columns, rows })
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
        {canEdit && (
          <button type="button" onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-2 text-sm font-bold text-white hover:bg-navy/90">
            <UserPlus className="h-4 w-4" aria-hidden /> הוספת לומד
          </button>
        )}
      </div>

      <div className="rounded-xl border border-line bg-white">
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
                {learners.length === 0 ? 'עדיין אין לומדים רשומים' : 'לא נמצאו לומדים התואמים לחיפוש'}
              </td></tr>
            )}
          </tbody>
        </table>
        <div className="border-t border-slate-100 px-4 py-3">
          <Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} />
        </div>
      </div>

      {adding && (
        <AddLearnerModal onClose={() => setAdding(false)}
          onCreated={async (id) => { setAdding(false); await onChanged(); onOpenLearner(id) }}
          onOpenExisting={(id) => { setAdding(false); onOpenLearner(id) }} />
      )}
    </div>
  )
}
