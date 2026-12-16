'use client'
import { useState, useMemo, useRef, useCallback, useEffect } from 'react'
import { searchBeneficiariesAction } from './searchAction'
import { announceRecordCount } from './LiveRecordCount'
import { SearchBar } from '@/components/admin/system/SearchBar'
import StatStrip from '@/components/admin/system/StatStrip'
import Link from 'next/link'
import { Eye, Phone, Mail, MapPin, Clock, Check, X, Users, FileText, ClipboardCheck, ShieldAlert } from 'lucide-react'
import DataTable, { Column } from '@/components/ui/DataTable'
import { SORT_COLUMNS } from '@/lib/listParams'
import ApprovalLabelTag from '@/components/ui/ApprovalLabelTag'
import { approvalLabelOf } from '@/lib/approvalLabel'
import SortButtons, { SortMode } from '@/components/ui/SortButtons'
import Pagination from '@/components/ui/Pagination'
import QuickEmailModal from '@/components/QuickEmailModal'
import { useRouter } from 'next/navigation'
import SendLineageLinkButton from './SendLineageLinkButton'
import BulkLineageFaultButton from './BulkLineageFaultButton'
import DeepReviewRecheckButton from './DeepReviewRecheckButton'
import MinGenerationsSweepButton from './MinGenerationsSweepButton'
import LineageFixStatusButton from './LineageFixStatusButton'
import LineageFaultButton from './LineageFaultButton'
import LineageFixBulkSend from './LineageFixBulkSend'
import LineageFixMailHost from './LineageFixMailSent'
import mailStyles from './LineageFixMail.module.css'
import { ROW_ACTION_BTN } from './rowActionStyle'
import { useListParams } from '@/lib/useListParams'
import { type AdvFilters } from '@/lib/listParams'
import AdvancedFilters from './AdvancedFilters'
import { Beneficiary, ELIGIBILITY_LABELS } from '@/types'
import { isAutoRejection } from '@/lib/familyLineageEdit'
import { registrationSourceLabel, registrationSourceOf } from '@/lib/distributionSources'
import LineageInquiryBadge from '@/components/admin/LineageInquiryBadge'

// תווית סטטוס מלאה לטבלה
const STATUS_CHIP: Record<string, string> = {
  pending:      'bg-amber-100 text-amber-800 ring-amber-200',
  review:       'bg-gold-soft text-navy-dark ring-line',
  docs_pending: 'bg-blue-100 text-blue-800 ring-blue-200',
  docs_returned: 'bg-teal-100 text-teal-800 ring-teal-200',
  deep_review:  'bg-orange-100 text-orange-800 ring-orange-300',
  approved:     'bg-green-100 text-green-800 ring-green-200',
  rejected:     'bg-red-100 text-red-800 ring-red-200',
}
// 🔴 15.12 (שלמה): נדחה אוטומטית (חסרים דורות / דור 2–5 מחוץ לקובץ) — המשפחה מתקנת בעצמה.
// נבדל בתווית ובגוון מדחייה ידנית של המשרד, שנעולה.
const statusText = (status: string, reason?: string | null, rejectionReason?: string | null) =>
  isAutoRejection(status, reason, rejectionReason) ? 'נדחה אוטומטית' : (ELIGIBILITY_LABELS[status as keyof typeof ELIGIBILITY_LABELS] ?? status)
const StatusChip = ({ status, reason, rejectionReason }: { status: string; reason?: string | null; rejectionReason?: string | null }) => (
  <span className={`inline-block max-w-full rounded-full px-2.5 py-1 leading-snug text-xs font-medium ring-1 ${isAutoRejection(status, reason, rejectionReason) ? 'bg-rose-50 text-rose-700 ring-rose-300' : (STATUS_CHIP[status] ?? 'bg-slate-100 text-slate-700 ring-slate-200')}`}>
    {statusText(status, reason, rejectionReason)}
  </span>
)

const fullName = (row: Beneficiary) =>
  [row.family_name, row.full_name].filter(Boolean).join(' ') || row.full_name

const initials = (row: Beneficiary) => {
  const name = fullName(row).trim()
  return name ? name.charAt(0) : '?'
}

const AVATAR_COLORS = [
  'bg-gold-soft text-navy-dark',
  'bg-sky-100 text-sky-700',
  'bg-emerald-100 text-emerald-700',
  'bg-amber-100 text-amber-700',
  'bg-rose-100 text-rose-700',
  'bg-gold-soft text-navy-dark',
  'bg-teal-100 text-teal-700',
]
const avatarColor = (id: string) => {
  let sum = 0
  for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i)
  return AVATAR_COLORS[sum % AVATAR_COLORS.length]
}

const MARITAL_TINT: Record<string, string> = {
  'נישואים': 'bg-emerald-50 text-emerald-700',
  'גרוש': 'bg-slate-100 text-slate-600',
  'גרושה': 'bg-slate-100 text-slate-600',
  'אלמן': 'bg-amber-50 text-amber-700',
  'אלמנה': 'bg-amber-50 text-amber-700',
}

export const buildColumns = (onEmail: (row: Beneficiary) => void, sentIds?: ReadonlySet<string>): Column<Beneficiary>[] => [
  {
    key: 'full_name',
    weight: 2,
    width: 210,
    // ⚠️ מתחת לזה תווית "חזר מבירור - בדיקה מעמיקה" (שאינה נשברת) לא נכנסת.
    minWidth: 200,
    kind: 'text',
    value: (row) => fullName(row),
    header: 'שם מלא',
    sortable: true,
    // 🔴 התווית בשורה נפרדת מתחת לשם: באותה שורה היא (flex-none) דחקה את
    // השם לאות אחת בשורה. והשם נשבר רק בין מילים — התא מגדיר overflow-wrap
    // anywhere, שמאפשר לכווץ את השם עד אות אחת.
    render: (row) => (
      <div className="flex flex-col items-start gap-1.5 group/name">
      <div className="flex w-full items-center gap-2.5">
        <div className="relative flex-shrink-0">
          <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${avatarColor(row.id)}`}>
            {initials(row)}
          </span>
          {row.is_active !== false && (
            <span className="absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full bg-green-400 border-2 border-white" />
          )}
        </div>
        <span className="min-w-0 [overflow-wrap:break-word] font-medium text-slate-800 group-hover/name:text-navy">
          {fullName(row)}
        </span>
      </div>
        <LineageInquiryBadge row={row} />
        {sentIds?.has(row.id) && <span className={mailStyles.sentChip}>נשלח · עכשיו</span>}
      </div>
    ),
  },
  {
    key: 'id_number',
    weight: 1.15,
    width: 112,
    kind: 'number',
    value: (row) => row.id_number ?? null,
    header: 'מספר ת.ז.',
    sortable: true,
    render: (row) =>
      row.id_number ? (
        <span dir="ltr" className="font-mono text-xs text-slate-600 tabular-nums">{row.id_number}</span>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'spouse_name',
    def: false,
    weight: 1.35,
    width: 150,
    kind: 'text',
    value: (row) => row.spouse_name ?? null,
    header: 'בן/בת זוג',
    sortable: true,
    render: (row) =>
      row.spouse_name ? (
        <div className="flex flex-col gap-0.5">
          <span className="text-xs text-slate-700 font-medium">{row.spouse_name}</span>
          {row.spouse_id_number && (
            <span dir="ltr" className="font-mono text-[11px] text-slate-400 tabular-nums">{row.spouse_id_number}</span>
          )}
        </div>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'phone',
    weight: 1.2,
    width: 128,
    kind: 'text',
    value: (row) => row.phone ?? null,
    header: 'טלפון',
    sortable: false,
    render: (row) =>
      row.phone ? (
        <div dir="ltr" className="flex items-center gap-1.5 text-xs text-slate-600 tabular-nums w-fit">
          <Phone size={11} className="text-slate-400 flex-shrink-0" />
          <span>{row.phone}</span>
        </div>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'email',
    weight: 1.9,
    width: 222,
    kind: 'text',
    value: (row) => row.email ?? null,
    header: 'מייל',
    sortable: false,
    render: (row) =>
      row.email ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); e.preventDefault(); onEmail(row) }}
          dir="ltr"
          title="שליחת מייל מתוך המערכת"
          className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-navy hover:underline text-left max-w-full"
        >
          <Mail size={11} className="text-slate-400 flex-shrink-0" />
          <span className="min-w-0 break-all">{row.email}</span>
        </button>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'city',
    weight: 1,
    width: 124,
    kind: 'text',
    filterable: true,
    value: (row) => row.city ?? null,
    header: 'עיר',
    sortable: true,
    render: (row) =>
      row.city ? (
        <span className="inline-flex items-center gap-1 text-xs text-slate-600">
          <MapPin size={11} className="text-slate-400 flex-shrink-0" />
          <span className="min-w-0">{row.city}</span>
        </span>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'marital_status',
    def: false,
    weight: 1.05,
    width: 130,
    kind: 'enum',
    filterable: true,
    value: (row) => row.marital_status ?? null,
    header: 'מצב משפחתי',
    sortable: true,
    render: (row) =>
      row.marital_status ? (
        <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${
          MARITAL_TINT[row.marital_status] ?? 'bg-slate-100 text-slate-600'
        }`}>
          {row.marital_status}
        </span>
      ) : (
        <span className="text-slate-300">—</span>
      ),
  },
  {
    key: 'children_count',
    weight: 0.5,
    width: 88,
    minWidth: 88,
    kind: 'number',
    value: (row) => row.children_count ?? 0,
    header: 'ילדים',
    sortable: true,
    render: (row) => (
      <span className="inline-flex items-center justify-center min-w-[1.5rem] h-6 px-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-medium tabular-nums">
        {row.children_count ?? 0}
      </span>
    ),
  },
  {
    key: 'eligibility_status',
    weight: 1.5,
    width: 182,
    kind: 'enum',
    filterable: true,
    value: (row) => row.eligibility_status ?? null,
    // ⚠️ במסד שמורים קודים ("pending", "deep_review"). בלי התרגום
    // התפריט מציג אנגלית בממשק עברי.
    formatValue: (v) => ELIGIBILITY_LABELS[v as keyof typeof ELIGIBILITY_LABELS] ?? v,
    header: 'סטטוס',
    sortable: true,
    render: (row) => <StatusChip status={row.eligibility_status} reason={row.deep_review_reason} rejectionReason={row.rejection_reason} />,
  },
  {
    key: 'registration_source',
    def: false,
    weight: 1.15,
    width: 140,
    kind: 'enum',
    filterable: true,
    value: (row) => row.registration_source ?? null,
    formatValue: (v) => registrationSourceLabel(v),
    header: 'אופן הרישום',
    sortable: true,
    // ⚠️ צבע לפי הערוץ — כדי שאפשר יהיה לסרוק את העמודה במבט: נדרים=סגול,
    // אתר=אינדיגו, טלפון=טורקיז, מייל=כחול, הזנה ידנית=אפור. "לא תועד"=אפור בהיר.
    render: (row) => {
      const src = registrationSourceOf(row.registration_source)
      const tint =
        src === 'nedarim' ? 'bg-sand text-navy-dark'
        : src === 'portal' ? 'bg-sand text-navy-dark'
        : src === 'phone' ? 'bg-teal-50 text-teal-700'
        : src === 'email' ? 'bg-sky-50 text-sky-700'
        : src === 'admin' ? 'bg-slate-100 text-slate-600'
        : 'bg-slate-50 text-slate-400'
      return (
        <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${tint}`}>
          {registrationSourceLabel(row.registration_source)}
        </span>
      )
    },
  },
]

// Status filter buckets
type Filter = 'all' | 'pending' | 'review' | 'approved' | 'rejected' | 'docs_pending' | 'docs_returned' | 'deep_review'
const matchesFilter = (row: Beneficiary, f: Filter) => {
  if (f === 'all') return true
  return row.eligibility_status === f
}

interface CardDef {
  key: Filter
  label: string
  icon: typeof Users
  base: string
  active: string
  iconCls: string
}
const CARD_DEFS: CardDef[] = [
  { key: 'all', label: 'הכל', icon: Users, base: 'border-slate-200 hover:border-slate-300', active: 'border-slate-400 ring-2 ring-slate-200 bg-slate-50', iconCls: 'bg-slate-100 text-slate-600' },
  { key: 'pending', label: 'ממתין לאישור ראשוני', icon: Clock, base: 'border-amber-200 hover:border-amber-300', active: 'border-amber-400 ring-2 ring-amber-200 bg-amber-50', iconCls: 'bg-amber-100 text-amber-700' },
  { key: 'deep_review', label: 'בדיקה מעמיקה', icon: ShieldAlert, base: 'border-orange-200 hover:border-orange-300', active: 'border-orange-400 ring-2 ring-orange-200 bg-orange-50', iconCls: 'bg-orange-100 text-orange-700' },
  { key: 'docs_pending', label: 'השלמת מסמכים', icon: FileText, base: 'border-blue-200 hover:border-blue-300', active: 'border-blue-400 ring-2 ring-blue-200 bg-blue-50', iconCls: 'bg-blue-100 text-blue-700' },
  { key: 'docs_returned', label: 'הוחזרו תיקונים', icon: ClipboardCheck, base: 'border-teal-200 hover:border-teal-300', active: 'border-teal-400 ring-2 ring-teal-200 bg-teal-50', iconCls: 'bg-teal-100 text-teal-700' },
  { key: 'approved', label: 'מאושר', icon: Check, base: 'border-green-200 hover:border-green-300', active: 'border-green-400 ring-2 ring-green-200 bg-green-50', iconCls: 'bg-green-100 text-green-700' },
  { key: 'rejected', label: 'לא מאושר', icon: X, base: 'border-red-200 hover:border-red-300', active: 'border-red-400 ring-2 ring-red-200 bg-red-50', iconCls: 'bg-red-100 text-red-700' },
]

interface Props {
  data: Beneficiary[]
  counts: Record<string, number>
  total: number
  page: number
  size: number
  status: string
  sort: string
  marital: string
  email?: string
  // ── מיון וסינון מהכותרת. ⚠️ מגיעים מה-URL ומיושמים במסד. ──
  col?: string
  dir?: 'asc' | 'desc'
  colFilters?: Record<string, string[]>
  /** אפשרויות הסינון — מכל המאגר, לא מהדף. ראו getFilterOptions. */
  filterOptions?: Record<string, { value: string; count: number }[]>
  /** הסינון המתקדם (גיל/קהילה/ילדים/תאריך/מין/עץ). ⚠️ מיושם במסד. */
  adv?: AdvFilters
  /** הקהילות הנפוצות לצ'יפס בסינון המתקדם. */
  communities?: { value: string; count: number }[]
  // אילו כרטיסי סינון סטטוס להציג (ברירת מחדל: כולם). דף החריגים מצמצם ל-3.
  cardKeys?: Filter[]
  // כפתור פעולה בראש הטבלה (למשל "רישום אדם חריג חדש" בדף החריגים)
  headerAction?: React.ReactNode
  /** דף האישורים החריגים — החיפוש החי מחפש שם (is_special=true). */
  special?: boolean
}

// אפשרויות סינון מצב משפחתי — 'all' = הכל (ברירת מחדל). הערכים תואמים
// למה שנשמר בפועל בעמודה marital_status.
// אפשרויות המצב המשפחתי לצ'יפס. "הכל" מרונדר כפתור נפרד (בלי סימון = הכל),
// לכן אינו ברשימה כאן — כדי למנוע כפילות.
const MARITAL_OPTIONS: { value: string; label: string }[] = [
  { value: 'נשואים', label: 'נשואים' },
  { value: 'אלמן', label: 'אלמן' },
  { value: 'אלמנה', label: 'אלמנה' },
  { value: 'גרוש', label: 'גרוש' },
  { value: 'גרושה', label: 'גרושה' },
]

export default function BeneficiariesTable({ data: serverData, counts: serverCounts, total: serverTotal, page: serverPage, size, status, sort, marital, email = 'all', col = '', dir = 'asc', colFilters = {}, filterOptions = {}, adv = {}, communities = [], cardKeys, headerAction, special = false }: Props) {
  const [emailTarget, setEmailTarget] = useState<{ email: string; name: string } | null>(null)
  const router = useRouter()

  // ── 🔴 חיפוש חי — בלי ניווט ובלי טעינת הדף מחדש ──
  // התוצאה נשמרת יחד עם ה-data שממנו יצאה (base). כשהשרת שולח נתונים
  // חדשים (שינוי סטטוס/עמוד/מיון — שכבר כוללים את החיפוש), base אינו
  // תואם יותר והטבלה חוזרת לנתוני השרת. תשובה ישנה נזרקת לפי מונה.
  const [live, setLive] = useState<{ base: Beneficiary[]; rows: Beneficiary[]; total: number; counts: Record<string, number> } | null>(null)
  const [searching, setSearching] = useState(false)
  const reqId = useRef(0)
  // ⚠️ דרך ref: החיפוש רץ מתוך setTimeout, וסגירה ישנה הייתה מצמידה את
  // התוצאה ל-data שכבר הוחלף — והטבלה הייתה מתעלמת ממנה.
  const serverDataRef = useRef(serverData)
  useEffect(() => { serverDataRef.current = serverData }, [serverData])
  const liveSearch = useCallback((q: string) => {
    const id = ++reqId.current
    const sp = new URLSearchParams(window.location.search)
    if (q) sp.set('q', q); else sp.delete('q')
    sp.delete('page')
    setSearching(true)
    searchBeneficiariesAction(sp.toString(), special)
      .then(res => {
        if (id !== reqId.current || !res) return
        setLive({ base: serverDataRef.current, rows: res.rows, total: res.total, counts: res.counts })
      })
      .catch(err => console.error('[beneficiaries] חיפוש חי נכשל:', err))
      .finally(() => { if (id === reqId.current) setSearching(false) })
  }, [special])
  const liveOn = live !== null && live.base === serverData
  const data = liveOn ? live.rows : serverData
  const counts = liveOn ? live.counts : serverCounts
  const total = liveOn ? live.total : serverTotal
  const page = liveOn ? 1 : serverPage
  // המונה שליד הכותרת — אותו מספר שבכרטיס "הכל", גם בחיפוש החי.
  const recordCount = counts.all ?? total
  useEffect(() => { announceRecordCount(recordCount) }, [recordCount])

  const { qInput, setSearch, commitSearch, setStatus, setSort, setMarital, setEmail, setSize, setPage, setColSort, setColFilters, setAdv, clearAdv } =
    useListParams({ sortCols: special ? undefined : SORT_COLUMNS, liveSearch })

  // מי שקיבל מייל תיקון בביקור הזה: "נשלח · עכשיו" בשורה, והבהוב כשחלונית ההצלחה נסגרת
  const [sentIds, setSentIds] = useState<ReadonlySet<string>>(new Set())
  const [flashIds, setFlashIds] = useState<ReadonlySet<string>>(new Set())
  const markSent = (ids: string[]) => setSentIds(p => new Set([...p, ...ids]))
  const flash = (ids: string[]) => {
    setFlashIds(new Set(ids))
    window.setTimeout(() => setFlashIds(new Set()), 2600)
  }
  const columns = useMemo(
    () => buildColumns((row) => setEmailTarget({ email: row.email!, name: fullName(row) }), sentIds),
    [sentIds]
  )

  // מספר הסינונים המתקדמים הפעילים — לתג על הכפתור.
  // ⚠️ טווח (מ-/עד) נספר כשניים כי הם שני שדות נפרדים שהמשתמש מנקה בנפרד.
  const advCount = Object.values(adv).filter(v => v !== undefined && v !== '').length

  const activeFilter = (status || 'all') as Filter
  // כרטיסי הסינון להצגה — כברירת מחדל כולם; דף החריגים מעביר קבוצה מצומצמת.
  const cards = cardKeys ? CARD_DEFS.filter(c => cardKeys.includes(c.key)) : CARD_DEFS

  return (
    <div className="flex flex-col gap-5">
      <LineageFixMailHost onSent={id => markSent([id])} onClosed={id => flash([id])} />
      {/* כפתור פעולה (למשל רישום אדם חריג) — בראש הטבלה, מיושר לסוף */}
      {headerAction && <div className="flex justify-end">{headerAction}</div>}
      {activeFilter === 'deep_review' && (
        <div className="flex flex-wrap justify-end gap-2"><LineageFixStatusButton /><LineageFixBulkSend onSent={ids => { markSent(ids); flash(ids) }} /><DeepReviewRecheckButton /><MinGenerationsSweepButton /><BulkLineageFaultButton /></div>
      )}
      {/* Status filter cards — ה-counts מגיעים מ-DB (מדויקים על כל הרשומות) */}
      <StatStrip active={activeFilter}
        items={cards.map(c => ({ key: c.key, label: c.label, icon: c.icon, count: counts[c.key] ?? 0 }))}
        total={counts.all}
        onSelect={k => setStatus(activeFilter === k && k !== 'all' ? 'all' : k)} />

      {/* ── חיפוש ── */}
      {/* 🔴 שורה משלו. קודם הוא חלק משורת flex-wrap אחת יחד עם מצב משפחתי,
          מייל ומיון — ארבע קבוצות שנשברו זו לתוך זו לפי רוחב המסך, בלי
          תוויות מיושרות. אי אפשר היה לסרוק את האזור במבט. */}
      <SearchBar card value={qInput} onChange={setSearch} onBlur={commitSearch} busy={searching} placeholder="חיפוש חופשי בכל הרשומות..." />

      {/* ── סינון בסיסי — שורה לכל קריטריון, תווית ברוחב אחיד ──
          ⚠️ אותו מבנה בדיוק שבפאנל המתקדם (ראו Row ב-AdvancedFilters):
          שני אזורים שנראים אותו דבר נקראים כמערכת אחת. */}
      <div className="rounded-xl border border-line bg-paper px-4 py-1">
        {/* מצב משפחתי — בחירה מרובה (צ'יפס). אפשר לסמן כמה יחד;
            בלי סימון כלל = כל המצבים. הערך נשמר כרשימה מופרדת בפסיקים. */}
        <div className="flex items-start gap-3 py-2.5 border-b border-slate-100">
          <span className="w-24 shrink-0 pt-1.5 text-xs font-semibold text-slate-600">מצב משפחתי</span>
          <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
          {(() => {
            const selected = marital && marital !== 'all' ? marital.split(',').filter(Boolean) : []
            const toggle = (v: string) => {
              const next = selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]
              setMarital(next.length ? next.join(',') : 'all')
            }
            return (
              <>
                {/* "הכל" — פעיל כשאין שום סימון */}
                <button type="button" onClick={() => setMarital('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    selected.length === 0
                      ? 'bg-navy border-navy text-white shadow-sm'
                      : 'bg-white border-line text-slate-500 hover:border-gold hover:text-navy'
                  }`}>הכל</button>
                {MARITAL_OPTIONS.map((o) => {
                  const active = selected.includes(o.value)
                  return (
                    <button key={o.value} type="button" onClick={() => toggle(o.value)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                        active
                          ? 'bg-gold-soft border-line-strong text-navy-dark shadow-sm'
                          : 'bg-white border-line text-slate-500 hover:border-gold hover:text-navy'
                      }`}>
                      {active && <Check size={11} className="inline -mt-0.5 ml-1" />}
                      {o.label}
                    </button>
                  )
                })}
              </>
            )
          })()}
          </div>
          {marital && marital !== 'all' && (
            <button type="button" onClick={() => setMarital('all')} title="ניקוי מצב משפחתי"
              className="shrink-0 mt-1 text-slate-300 hover:text-red-600 transition-colors"><X size={13} /></button>
          )}
        </div>

        {/* ── מצב המייל ── */}
        {/* הרקע: נרשמים רבים הקלידו כתובת שגויה, וכל מייל אליהם נופל —
            כולל שובר החלוקה. הסינון מאתר אותם לטיפול. */}
        <div className="flex items-start gap-3 py-2.5 border-b border-slate-100">
          <span className="w-24 shrink-0 pt-1.5 text-xs font-semibold text-slate-600">מייל</span>
          <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
            {([
              { v: 'all', l: 'הכל', dot: null },
              { v: 'verified', l: 'מאומת', dot: '#3D8A4F' },
              { v: 'unverified', l: 'לא מאומת', dot: '#C0912F' },
              { v: 'invalid', l: 'פגום', dot: '#B3412E' },
              { v: 'no_email', l: 'ללא מייל', dot: '#B9B09B' },
            ] as const).map(o => (
              <button key={o.v} type="button" onClick={() => setEmail(o.v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                  email === o.v
                    ? 'bg-navy border-navy text-white shadow-sm'
                    : 'bg-white border-line text-slate-500 hover:border-gold hover:text-navy'
                }`}>
                {o.dot && <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: o.dot }} />}
                {o.l}
              </button>
            ))}
          </div>
        </div>

        {/* ── מיון ── */}
        <div className="flex items-start gap-3 py-2.5">
          <span className="w-24 shrink-0 pt-1.5 text-xs font-semibold text-slate-600">מיון</span>
          <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
            <SortButtons value={sort as SortMode} onChange={(m) => setSort(m)} />
          </div>
        </div>
      </div>

      {/* ── סינון מתקדם — גיל/קהילה/ילדים/תאריך הרשמה/מין/עץ הדורות ── */}
      {/* ⚠️ רץ במסד, וה"ייצוא לאקסל" גורר את אותם פרמטרים מה-URL. */}
      <AdvancedFilters
        value={adv}
        communities={communities}
        cities={filterOptions.city ?? []}
        activeCount={advCount}
        onChange={setAdv}
        onClear={clearAdv}
      />

      <DataTable
        data={data}
        columns={columns}
        tableId="beneficiaries"
        actionsWeight={1.7}
        arrangeable
        actionsWidth={180}
        onRowClick={(row) => router.push(`/admin/beneficiaries/${row.id}`)}
        rowClassName={(row) => (flashIds.has(row.id) ? mailStyles.flash : '')}
        serverMode
        // 🔴 serverMode + sortFilter = המיון והסינון רצים במסד. סינון
        // בצד הלקוח היה מסנן 50 שורות מתוך 7,066 ומציג תוצאה שנראית
        // תקינה לחלוטין ואינה.
        sortFilter={{
          sort: { key: col || null, dir },
          onSortChange: (s) => setColSort(s.key ?? '', s.dir),
          filters: colFilters,
          onFiltersChange: setColFilters,
          options: filterOptions,
        }}
        emptyMessage={qInput ? 'לא נמצאו תוצאות לחיפוש.' : "לא נמצאו צאצאים. לחץ על 'רישום צאצא חדש' להוספה."}
        actions={(row) => (
          // שני כפתורים בשורה; כפתור שלישי יורד לשורה מתחת ונשאר בתוך העמודה
          <div className="flex max-w-[11rem] flex-wrap items-center gap-1.5">
            <button type="button" title="פתיחת כרטסת הצאצא" onClick={() => router.push(`/admin/beneficiaries/${row.id}`)} className={ROW_ACTION_BTN}>
              <Eye size={14} />
              כרטסת
            </button>
            {/* שליחת קישור תיקון סדר הדורות ישירות מהשורה — בלי להיכנס לכרטסת.
                🔴 16.12 (שלמה): לא בדף החריגים — לחריגים אין שום קשר לסדר הדורות. */}
            {!special && <SendLineageLinkButton beneficiaryId={row.id} name={row.full_name ?? row.family_name ?? ''} email={row.email} variant="icon" />}
            {/* למשפחה שעונה "הכול תקין": מה המערכת רואה עכשיו ובאיזה דור */}
            {!special && row.eligibility_status === 'deep_review' && <LineageFaultButton beneficiaryId={row.id} variant="icon" />}
          </div>
        )}
      />

      <Pagination page={page} size={size} total={total} onPage={setPage} onSize={setSize} />

      {emailTarget && (
        <QuickEmailModal
          to={emailTarget.email}
          toName={emailTarget.name}
          onClose={() => setEmailTarget(null)}
        />
      )}
    </div>
  )
}
