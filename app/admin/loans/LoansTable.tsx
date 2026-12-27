'use client'
import { useState, useMemo } from 'react'
import StatStrip from '@/components/admin/system/StatStrip'
import { ListTable, rowActionClass } from '@/components/admin/system/ListTable'
import { SearchBar } from '@/components/admin/system/SearchBar'
import Link from 'next/link'
import { Clock, Check, X, Eye, Layers, CheckCircle2, Minus, MessageSquare, MessageSquareWarning, CalendarClock } from 'lucide-react'
import { usePortalNoteAlerts, PORTAL_NOTES_OPEN } from '@/components/admin/LoanPortalNoteAlert'
import { useRouter } from 'next/navigation'
import { LoanStatusControl, DeleteLoanButton, PILL } from './LoanControls'
import type { Loan } from '@/types'
import { format } from 'date-fns'
import { he } from 'date-fns/locale'
import SortButtons, { SortMode, applySortMode } from '@/components/ui/SortButtons'
import { useTablePagination } from '@/lib/useTablePagination'
import { useTableColumns, type ColDef } from '@/components/ui/TableColumns'
import ApprovalLabelTag from '@/components/ui/ApprovalLabelTag'
import { approvalLabelOf } from '@/lib/approvalLabel'
import {
  isApproved as isApprovedCat, isRejected as isRejectedCat,
  isFreshTodo as isFreshTodoCat, isReturned as isReturnedCat,
  isTodo as isTodoCat, isSentPending as isSentPendingCat,
  type LoanFilter as Filter, type LoanTodoSub as TodoSub,
} from '@/lib/loansListFilter'

const fmtDate = (d?: string) => d ? format(new Date(d), 'dd/MM/yy', { locale: he }) : '—'
// 🔴 ההלוואות נקובות בדולר: הסכום מוקלד בדולרים, וההחזר בשקלים לפי שער
// היום. הצגה ב-₪ הציגה מספר שאינו קיים — לא הסכום שהתבקש ולא זה שיוחזר.
const fmtCur = (n: number) => `$${Math.round(Number(n) || 0).toLocaleString('he-IL')}`

type BenRef = { full_name?: string; family_name?: string; id_number?: string; spouse_name?: string; spouse_id_number?: string }
// שם הלווה — שם הבעל (full_name); אם אין בעל, שם האישה (spouse_name)
const borrowerName = (b?: BenRef) =>
  b ? ([b.family_name, b.full_name || b.spouse_name].filter(Boolean).join(' ') || b.full_name || '—') : '—'

// 🔴 הלשוניות מאורגנות לפי *מי צריך לפעול עכשיו*, לא לפי סטטוס גולמי.
//
// ⚠️ קודם "ממתין לאישור" ו"בתהליך בירור" היו שתי קוביות נפרדות, ובקשה
// שהמבקש כבר ענה עליה נבלעה בתוך "בירור" — כלומר היא דרשה טיפול והמסך
// הציג אותה כאילו ממתינים לו. עכשיו:
//   ממתין לטיפול  = הכדור אצלנו (טרם טופל · חזר מבירור)
//   נשלח לבירור   = הכדור אצל המבקש (נשלח ולא הגיב)
// ⚠️ הקטגוריות מיובאות מ-lib/loansListFilter ולא מוגדרות כאן: אותה לוגיקה
// בדיוק משוכפלת ב-SQL (loans_list_counts) לצורך המונים בצד השרת, ויש טסט
// שנועל אותה. הגדרה כפולה כאן הייתה מחזירה את התקלה שהמונה מציג מספר אחד
// והרשימה מציגה אחר.
const isApproved = (l: Loan) => isApprovedCat({ status: l.status })
const isRejected = (l: Loan) => isRejectedCat({ status: l.status })

interface CardDef { key: Filter; label: string; icon: typeof Clock; base: string; active: string; iconCls: string }
const CARD_DEFS: CardDef[] = [
  { key: 'all', label: 'הכל', icon: Layers, base: 'border-slate-200 hover:border-slate-300', active: 'border-slate-400 ring-2 ring-slate-200 bg-slate-50', iconCls: 'bg-slate-100 text-slate-600' },
  { key: 'todo', label: 'ממתין לטיפול', icon: Clock, base: 'border-amber-200 hover:border-amber-300', active: 'border-amber-400 ring-2 ring-amber-200 bg-amber-50', iconCls: 'bg-amber-100 text-amber-700' },
  { key: 'sent', label: 'נשלח לבירור', icon: MessageSquare, base: 'border-sky-200 hover:border-sky-300', active: 'border-sky-400 ring-2 ring-sky-200 bg-sky-50', iconCls: 'bg-sky-100 text-sky-700' },
  { key: 'approved', label: 'מאושרות', icon: Check, base: 'border-green-200 hover:border-green-300', active: 'border-green-400 ring-2 ring-green-200 bg-green-50', iconCls: 'bg-green-100 text-green-700' },
  { key: 'rejected', label: 'לא מאושרות', icon: X, base: 'border-red-200 hover:border-red-300', active: 'border-red-400 ring-2 ring-red-200 bg-red-50', iconCls: 'bg-red-100 text-red-700' },
]

// ── הגדרת העמודות ──
// ⚠️ "פעולות" אינה בבורר: היא הדרך היחידה למחוק ולצפות, והסתרתה משאירה
// את השורה בלי מוצא. לכן extraCols: 1 והידיות מוסטות באחד.
type ColKey =
  | 'borrower' | 'id_number' | 'approval_label' | 'amount' | 'approved_amount'
  | 'installments' | 'purpose' | 'created_at' | 'note_sent' | 'disbursed' | 'status'

// 🔴 value() חובה בכל עמודה שמרנדרת JSX — בלעדיה המיון עובד על אובייקט
// React ומחזיר סדר אקראי שנראה בדיוק כמו מיון תקין.
// ⚠️ שם/ת.ז./מטרה — מיון בלבד (ערך ייחודי לכל שורה). סיבת אישור, ביצוע
// וסטטוס הם קבוצות ערכים סגורות ← גם סינון.
const COLUMNS: ColDef<ColKey, Loan>[] = [
  { key: 'borrower', label: 'שם הלווה', def: true,
    value: l => borrowerName(l.beneficiary as BenRef | undefined) },
  { key: 'id_number', label: 'ת.ז.', def: true, kind: 'number',
    value: l => (l.beneficiary as BenRef | undefined)?.id_number ?? null },
  // ⚠️ עמודה משלה ולא רק תג ליד השם: כך אפשר למיין/לסרוק את הרשימה לפי
  // סיבת האישור. ריקה אצל הרוב המוחלט — זו בדיוק הכוונה.
  { key: 'approval_label', label: 'סיבת אישור', def: true, kind: 'enum', filterable: true,
    value: l => approvalLabelOf(l.beneficiary as BenRef | undefined) || null },
  { key: 'amount', label: 'סכום מבוקש', def: true, kind: 'number', value: l => l.amount },
  // ⚠️ null (ולא 0) כשטרם אושר סכום — אחרת "טרם" היה ממוין כאפס שקלים.
  { key: 'approved_amount', label: 'סכום מאושר', def: true, kind: 'number', value: l => l.approved_amount ?? null },
  { key: 'installments', label: 'תשלומים', def: false, align: 'center', kind: 'number', value: l => l.installments },
  { key: 'purpose', label: 'מטרה', def: false, value: l => l.purpose ?? null },
  // ⚠️ ממוין לפי התאריך הגולמי ולא לפי התווית: תאריך מפורמט ממוין
  // אלפביתית ולא כרונולוגית.
  { key: 'created_at', label: 'תאריך הגשה', def: true, kind: 'date', value: l => l.created_at },
  // ⚠️ שטר וביצוע הם שני שלבים ולא אחד — בדיוק כפי שפורטל הביצוע מציג
  // אותם בשני כפתורים נפרדים. השטר יוצא לחתימה, ורק אחר כך מופקד הכסף;
  // הפער ביניהם הוא עבודה פתוחה, ועמודה משותפת הייתה מסתירה אותו.
  { key: 'note_sent', label: 'שטר', def: true, kind: 'enum', filterable: true,
    value: l => l.note_sent_at ? 'נשלח שטר' : 'טרם נשלח' },
  { key: 'disbursed', label: 'ביצוע', def: true, kind: 'enum', filterable: true,
    value: l => l.disbursed_at ? 'בוצע' : 'טרם בוצע' },
  { key: 'status', label: 'סטטוס', def: true, kind: 'enum', filterable: true,
    // 🔴 התווית מ-PILL ולא ה-status הגולמי: approved/active/completed הם
    // שלושה קודים ותווית אחת ("מאושר"). סינון לפי הקוד היה מפצל את
    // "מאושר" לשלוש שורות בתפריט — ראו lib/loansListFilter.
    value: l => PILL[l.status]?.label ?? null },
]

const haystack = (l: Loan) => {
  const b = l.beneficiary as BenRef | undefined
  return [borrowerName(b), b?.id_number, b?.spouse_id_number, l.purpose, fmtCur(l.amount), String(l.installments)]
    .filter(Boolean).join(' ').toLowerCase()
}

export default function LoansTable({ data, repliedIds = [] }: { data: Loan[]; repliedIds?: string[] }) {
  // ⚠️ נפתח על "ממתין לטיפול" ולא על "הכל": זו העבודה שממתינה, ורשימת
  // הכל דורשת סינון ידני בכל כניסה כדי להגיע אליה.
  const [filter, setFilter] = useState<Filter>('todo')
  const [sub, setSub] = useState<TodoSub>('all')
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortMode>('newest')

  // 🔴 הערות מפורטל הביצוע שממתינות לטיפול — מהבהבות בשורה ובבאנר.
  const noteAlerts = usePortalNoteAlerts()
  const noteAlertById = useMemo(() => new Map(noteAlerts.map(a => [a.id, a])), [noteAlerts])
  const dueNotes = noteAlerts.filter(a => a.due).length

  const replied = useMemo(() => new Set(repliedIds), [repliedIds])
  // הערה מהפורטל מחזירה את ההלוואה לממתינות, ובראש הרשימה, עד תשובה / "טופל" / דחייה.
  const hasDueNote = (l: Loan) => !!noteAlertById.get(String(l.id))?.due
  const hasReplied = (l: Loan) => replied.has(String(l.id))

  // ── שתי הקטגוריות שהלשוניות נשענות עליהן ──
  // ⚠️ ההבחנה היא *אצל מי הכדור*, ולא מה הסטטוס הגולמי:
  //   ראשוני   — הוגש וטרם טופל (pending)
  //   חזר מבירור — נשלח בירור והמבקש ענה. הסטטוס נשאר 'inquiry', אבל
  //                מבחינת העבודה זו בקשה שממתינה *לנו*.
  //
  // ⚠️ הכללים עצמם ב-lib/loansListFilter (מקור אמת יחיד, משוכפל ל-SQL עם
  // טסט שנועל). כאן רק הגישור: repliedIds → lastDir, כי בצד הלקוח "מי השיב"
  // מגיע כרשימת מזהים ולא ככיוון ההודעה האחרונה.
  const asCat = (l: Loan) => ({ status: l.status, lastDir: hasReplied(l) ? 'applicant' : 'staff', portalNoteDue: hasDueNote(l) })
  const isFreshTodo = (l: Loan) => isFreshTodoCat(asCat(l))
  const isReturned = (l: Loan) => isReturnedCat(asCat(l))
  const isTodo = (l: Loan) => isTodoCat(asCat(l))
  // 🔴 "נשלח לבירור" = נשלח ועדיין לא הגיב. בקשה שהמבקש ענה עליה יוצאת
  // מכאן ועוברת ל"ממתין לטיפול" — אחרת היא נראית כאילו ממתינים לו, בזמן
  // שהיא בעצם דורשת טיפול מיידי.
  const isSentPending = (l: Loan) => isSentPendingCat(asCat(l))

  const matchesFilter = (l: Loan, f: Filter) => {
    if (f === 'all') return true
    if (f === 'todo') return isTodo(l)
    if (f === 'sent') return isSentPending(l)
    if (f === 'approved') return isApproved(l)
    return isRejected(l)
  }

  const counts = useMemo(() => ({
    all: data.length,
    todo: data.filter(isTodo).length,
    sent: data.filter(isSentPending).length,
    approved: data.filter(isApproved).length,
    rejected: data.filter(isRejected).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, replied, noteAlertById])

  const todoCounts = useMemo(() => ({
    all: data.filter(isTodo).length,
    fresh: data.filter(isFreshTodo).length,
    returned: data.filter(isReturned).length,
    portal: data.filter(hasDueNote).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, replied, noteAlertById])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return data.filter(l => {
      if (!matchesFilter(l, filter)) return false
      if (filter === 'todo' && sub === 'fresh' && !isFreshTodo(l)) return false
      if (filter === 'todo' && sub === 'returned' && !isReturned(l)) return false
      if (filter === 'todo' && sub === 'portal' && !hasDueNote(l)) return false
      return q === '' || haystack(l).includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, filter, sub, query, replied, noteAlertById])

  const visible = useMemo(() => {
    const rows = applySortMode(filtered, sort,
      l => borrowerName(l.beneficiary as BenRef | undefined),
      l => l.created_at,
    )
    return [...rows.filter(hasDueNote), ...rows.filter(l => !hasDueNote(l))]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, noteAlertById])

  // ⚡ גלילה אינסופית — הטבלה רינדרה את *כל* ההלוואות המסוננות בבת אחת (10
  // עמודות לשורה, כולל LoanStatusControl שהוא קומפוננטת state מלאה לכל שורה),
  // וכל הקלדה בחיפוש/מיון בנתה הכל מחדש. שום שורה לא נעלמת — היא רק נטענת
  // כשמגיעים אליה בגלילה, והמונה למטה מראה כמה מוצגות מתוך הכל.
  // בורר עמודות + גרירת רוחב — רכיב מערכתי משותף.
  // ⚠️ המזהה נשאר 'loans' כדי לא לאבד כיוונון רוחב קיים; ה-hook מוסיף לו
  // את מספר העמודות הנראות בעצמו.
  //
  // 🔴 סדר השרשרת: visible (חיפוש וסינון המסך) → tc.rows (מיון וסינון
  // מהכותרת) → pg.rows (חיתוך לעמוד). אילו ה-hook היה מקבל את pg.rows,
  // הסינון מהכותרת היה חל על 50 השורות שכבר על המסך בלבד.
  // ⚠️ mode:'client' — כל ההלוואות מגיעות כ-prop, אין דפדוף בשרת.
  const tc = useTableColumns<ColKey, Loan>('loans', COLUMNS, {
    extraCols: 1,
    sortFilter: { mode: 'client', rows: visible },
  })

  // דפדוף אחיד: 50 בברירת מחדל, בורר עד 200. החיפוש רץ על כל הרשימה
  // (visible כבר מסונן) ורק אז נחתך לעמוד — ראו lib/useTablePagination.
  // ⚠️ החיתוך אחרון — אחרי המיון והסינון מהכותרת.
  const pg = useTablePagination(tc.rows)
  const visibleRows = pg.rows

  // ── תוכן התא לפי עמודה ──
  // ⚠️ מקור אמת יחיד: הכותרת, התא וברירת המחדל יושבים יחד ב-COLUMNS.
  const cell = (c: ColDef<ColKey>, loan: Loan) => {
    const b = loan.beneficiary as BenRef | undefined
    switch (c.key) {
      case 'borrower':
        return (
          <div className="flex items-center gap-2 flex-wrap font-medium text-slate-800">
            <span>{borrowerName(b)}</span>
            {/* 🔴 הבקשה חזרה אלינו: נשלח בירור והמבקש ענה. הסטטוס נשאר
                'inquiry' (במכוון — ראה lib/loanInquiry), ולכן בלי הסימון
                הזה השורה נראית ברשימה בדיוק כמו בקשה שממתינים *לו*,
                בזמן שהיא דורשת טיפול מיידי. */}
            {isReturned(loan) && (
              <span title="המבקש השיב לבירור — הבקשה ממתינה לטיפולכם"
                className="animate-returned-pulse inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                <MessageSquare size={10} className="flex-shrink-0" />
                חזר מבירור
              </span>
            )}
            {/* הערה מפורטל הביצוע: מהבהבת עד "טופל"; אחרי "לטיפול בהמשך"
                נשאר תג שקט עם תאריך התזכורת. */}
            {(() => {
              const na = noteAlertById.get(String(loan.id))
              if (!na) return null
              return na.due ? (
                <span title={`הערה מפורטל הביצוע: ${na.note}`}
                  className="animate-portal-note-flash inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold">
                  <MessageSquareWarning size={10} className="flex-shrink-0" />
                  הערה מהפורטל
                </span>
              ) : (
                <span title={`הערה מפורטל הביצוע: ${na.note}`}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                  <CalendarClock size={10} className="flex-shrink-0" />
                  תזכורת {na.remind_at ? format(new Date(na.remind_at), 'dd/MM', { locale: he }) : ''}
                </span>
              )
            })()}
            {/* ⚠️ גם ליד השם וגם בעמודה משלה: מי שכיבה את העמודה עדיין
                צריך לדעת שהמבקש אינו צאצא רגיל. */}
            <ApprovalLabelTag label={approvalLabelOf(b)} size="xs" />
          </div>
        )
      case 'id_number':
        return <span className="ltr-num text-xs font-mono text-slate-500">{b?.id_number ?? '—'}</span>
      case 'approval_label': {
        const lbl = approvalLabelOf(b)
        return lbl ? <ApprovalLabelTag label={lbl} size="xs" /> : <span className="text-slate-300">—</span>
      }
      case 'amount':
        return <span className="ltr-num font-semibold text-slate-900">{fmtCur(loan.amount)}</span>
      case 'approved_amount':
        return loan.approved_amount != null
          ? <span className="ltr-num font-semibold text-green-700">{fmtCur(loan.approved_amount)}</span>
          : <span className="text-slate-300">—</span>
      case 'installments':
        return <span className="text-slate-600">{loan.installments}</span>
      case 'purpose':
        return <span className="text-slate-600">{loan.purpose ?? '—'}</span>
      case 'created_at':
        return <span className="ltr-num text-slate-500 text-xs">{fmtDate(loan.created_at)}</span>
      case 'note_sent':
        // ⚠️ כחול ולא ירוק — אותו צבע שהכפתור מקבל בפורטל הביצוע, ומבדיל
        // במבט אחד בין "השטר יצא" (שלב ביניים) לבין "הכסף הופקד" (סיום).
        return loan.note_sent_at ? (
          <div className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
              <CheckCircle2 size={13} className="flex-shrink-0" />
              נשלח שטר
            </span>
            <span className="text-[11px] text-slate-400 ltr-num">{fmtDate(loan.note_sent_at)}</span>
            {loan.note_sent_by && <span className="text-[11px] text-slate-400">{loan.note_sent_by}</span>}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-slate-400">
            <Minus size={13} />
            טרם נשלח
          </span>
        )
      case 'disbursed':
        return loan.disbursed_at ? (
          <div className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 size={13} className="flex-shrink-0" />
              בוצע
            </span>
            <span className="text-[11px] text-slate-400 ltr-num">{fmtDate(loan.disbursed_at)}</span>
            {loan.disbursed_by && <span className="text-[11px] text-slate-400">{loan.disbursed_by}</span>}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-slate-400">
            <Minus size={13} />
            טרם בוצע
          </span>
        )
      case 'status':
        // ⚠️ familyApproved מועבר גם כאן ולא רק בכרטסת: בלעדיו הוא
        // undefined, ובורר "היקף האישור" היה ממשיך להופיע ברשימה
        // למשפחה מאושרת.
        return (
          <LoanStatusControl loan={loan}
            familyApproved={(loan.beneficiary as { eligibility_status?: string } | undefined)?.eligibility_status === 'approved'} />
        )
    }
  }

  // עמודות שהלחיצה בהן פותחת בורר/כפתור ולא אמורה לנווט לכרטיס ההלוואה.
  const stopsNavigation = (k: ColKey) => k === 'status'

  return (
    <div className="flex flex-col gap-5">
      {/* 🔴 באנר מהבהב: יש הערות מפורטל הביצוע שממתינות לטיפול. לחיצה
          פותחת את החלונית מחדש — גם אם נסגרה ב"לא עכשיו". */}
      {dueNotes > 0 && (
        <button type="button" onClick={() => window.dispatchEvent(new Event(PORTAL_NOTES_OPEN))}
          className="animate-portal-note-flash flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold">
          <MessageSquareWarning size={17} />
          {dueNotes === 1 ? 'הערה חדשה מפורטל הביצוע' : `${dueNotes} הערות חדשות מפורטל הביצוע`} — לחצו לצפייה
        </button>
      )}
      {/* Filter cards */}
      <StatStrip active={filter}
        items={CARD_DEFS.map(c => ({ key: c.key, label: c.label, icon: c.icon, count: counts[c.key] }))}
        onSelect={k => { setSub('all'); setFilter(filter === k && k !== 'all' ? 'all' : k) }} />

      {/* Table */}
      <ListTable tc={tc} rows={visibleRows} pg={pg} empty="לא נמצאו הלוואות בסינון זה"
        onOpen={loan => router.push(`/admin/loans/${loan.id}`)} stopCell={c => stopsNavigation(c.key)}
        renderCell={(c, loan) => cell(c, loan)}
        actions={loan => (
          <div className="flex items-center gap-2 flex-wrap">
            <Link href={`/admin/loans/${loan.id}`} className={rowActionClass}><Eye size={14} /> צפייה</Link>
            <DeleteLoanButton loanId={loan.id} />
          </div>
        )}
        toolbar={<>
          <SearchBar value={query} onChange={setQuery} />
          <SortButtons value={sort} onChange={setSort} />

            {/* ⚠️ צ'יפים בסגנון דף הצאצאים בדיוק — rounded-full, אינדיגו,
                וסימון ✓ על הפעיל. מוצגים רק בלשונית "ממתין לטיפול", כי שם
                בלבד ההבחנה רלוונטית: בקשה ראשונית נבדקת מאפס ובקשה שחזרה
                מבירור דורשת קריאת התשובה בלבד. */}
            {filter === 'todo' && todoCounts.all > 0 && (
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <button type="button" onClick={() => setSub('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    sub === 'all'
                      ? 'bg-navy border-navy text-white'
                      : 'bg-white border-line-strong text-ink-soft hover:border-gold hover:text-navy'
                  }`}>הכל</button>
                {([
                  { key: 'fresh', label: 'ממתין לטיפול ראשוני', n: todoCounts.fresh },
                  { key: 'returned', label: 'חזר מבירור', n: todoCounts.returned },
                  { key: 'portal', label: 'הערה מהפורטל', n: todoCounts.portal },
                ] as { key: TodoSub; label: string; n: number }[]).map(o => {
                  const active = sub === o.key
                  return (
                    <button key={o.key} type="button" onClick={() => setSub(o.key)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                        active
                          ? 'bg-sand border-gold text-navy'
                          : 'bg-white border-line-strong text-ink-soft hover:border-gold hover:text-navy'
                      }`}>
                      {active && <Check size={11} className="inline -mt-0.5 ml-1" />}
                      {o.label}
                      <span className={`mr-1.5 tabular-nums ${active ? 'text-gold' : 'text-ink-faint'}`}>{o.n}</span>
                    </button>
                  )
                })}
              </div>
            )}
        </>} />
    </div>
  )
}
