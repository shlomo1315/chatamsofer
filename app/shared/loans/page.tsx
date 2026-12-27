'use client'
import { useState, useEffect, useCallback } from 'react'
import { Lock, LogIn, LogOut, CreditCard, CheckCircle2, Clock3, Loader2, Calendar, User, RefreshCw, Download, Send, Search, X, RotateCcw, Upload } from 'lucide-react'
import { useTableColumns, type ColDef } from '@/components/ui/TableColumns'
import { matchesLoanStage, LOAN_STAGES, type LoanStage } from '@/lib/loansPortalFilter'

// ── הגדרת עמודות טבלת ההלוואות ──
// ⚠️ עמודת הסטטוס אינה בבורר: היא נושאת את כפתורי הביצוע/הביטול, והסתרתה
// משאירה את הפורטל בלי הפעולה שהוא קיים בשבילה. לכן extraCols: 1.
type LoanColKey = 'name' | 'id_number' | 'address' | 'phone' | 'email' | 'amount' | 'installments' | 'note'

// 🔴 value() חובה בכל עמודה שמרנדרת JSX — בלעדיה המיון עובד על אובייקט
// React ומחזיר סדר אקראי שנראה בדיוק כמו מיון תקין.
// ⚠️ הכל כאן ערך ייחודי כמעט לכל שורה — מיון בלבד, בלי רשימות ערכים.
// ⚠️ COLUMNS מוגדר לפני PortalLoan ולכן הטיפוס מוחל בקריאת ה-hook.
const LOAN_COLUMNS: ColDef<LoanColKey, PortalLoan>[] = [
  { key: 'name', label: 'שם', def: true, value: l => borrowerName(l.beneficiary) },
  { key: 'id_number', label: 'ת.ז.', def: true, kind: 'number', value: l => l.beneficiary?.id_number ?? null },
  // ⚠️ ממוין לפי הרחוב (מה שמוצג בשורה העליונה בתא), לא לפי העיר.
  { key: 'address', label: 'כתובת', def: true,
    value: l => l.beneficiary?.address || l.beneficiary?.city || null },
  { key: 'phone', label: 'טלפון', def: true, value: l => l.beneficiary?.phone || null },
  { key: 'email', label: 'מייל', def: false, value: l => l.beneficiary?.email || null },
  { key: 'amount', label: 'סכום מאושר', def: true, kind: 'number', value: l => shownAmount(l) || null },
  // 🔴 כמות התשלומים — מוצגת בגדול: זה הנתון שהגורם המבצע צריך מול
  // כל הלוואה, ועד כה הוא היה קיים בנתונים ולא הופיע בשום מקום במסך.
  { key: 'installments', label: 'תשלומים', def: true, kind: 'number', value: l => l.installments || null },
  // הערת פורטל חופשית (למשל "יש לו כבר הלוואה, לא שולחים שטר") — עריכה בתא.
  { key: 'note', label: 'הערה', def: true, value: l => l.portal_note || null },
]

// ── Types ────────────────────────────────────────────────────────────────────
interface PortalLoan {
  id: string
  amount: number
  approved_amount?: number | null
  installments: number
  monthly_payment: number
  purpose?: string
  purpose_details?: string
  notes?: string
  /** הערת הפורטל — נערכת בתא ונשמרת ב-loans.portal_note. */
  portal_note?: string | null
  portal_note_at?: string | null
  /** תשובת המשרד להערה. */
  portal_reply?: string | null
  portal_reply_at?: string | null
  created_at: string
  /** שלב הביניים: השטר נשלח לחתימת המבקש, טרם הופקד. */
  note_sent_at?: string | null
  note_sent_by?: string | null
  disbursed_at?: string | null
  disbursed_by?: string | null
  /** 'approved' = ממתינה לביצוע · 'active' = בוצעה. מוחזר מה-API ומתעדכן בביטול. */
  status?: string
  beneficiary?: {
    full_name?: string
    family_name?: string
    id_number?: string
    address?: string
    city?: string
    phone?: string
    email?: string
    spouse_name?: string
    spouse_id_number?: string
  } | null
}

// ⚠️ דולר ולא שקל: סכומי ההלוואות נשמרים ומוצגים בדולרים לכל אורך
// המערכת (תקרת הבקשה היא $10,000, וטופס הבקשה מציג "סכום מבוקש ($)").
// הפורטל הציג ₪ על אותם מספרים — כלומר הצהיר סכום שגוי פי כמה למי
// שמבצע את ההפקדה בפועל.
const fmtCur = (n: number) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const fmtDate = (d?: string | null) => {
  if (!d) return ''
  return new Date(d).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
const borrowerName = (b?: PortalLoan['beneficiary']) =>
  b ? ([b.family_name, b.full_name].filter(Boolean).join(' ') || b.full_name || '—') : '—'

// בפורטל מציגים את הסכום שאושר בפועל (נפילה לסכום המבוקש אם לא הוזן)
const shownAmount = (l: PortalLoan) => Number(l.approved_amount ?? l.amount) || 0

/**
 * מחרוזת החיפוש של כל בקשה — שם, ת"ז, טלפון, כתובת, מטרה וסכום.
 *
 * ⚠️ כולל גם את פרטי האשה: מי שמחפש לפי השם שהוא מכיר לא בהכרח יודע
 * על שם מי רשומה הבקשה, וחיפוש שמחזיר "לא נמצא" על משפחה שקיימת גרוע
 * מחיפוש איטי.
 *
 * ⚠️ ת"ז וטלפון מנוקים מתווי הפרדה: מי שמקליד "05-1234567" או
 * "051234567" מתכוון לאותו מספר.
 */
const haystack = (l: PortalLoan): string => {
  const b = l.beneficiary
  const digits = (s?: string) => String(s ?? '').replace(/\D/g, '')
  return [
    b?.family_name, b?.full_name, b?.spouse_name,
    b?.id_number, digits(b?.id_number),
    b?.spouse_id_number, digits(b?.spouse_id_number),
    b?.phone, digits(b?.phone),
    b?.city, b?.address, b?.email,
    l.purpose, l.purpose_details, l.notes, l.portal_note,
    String(shownAmount(l)),
  ].filter(Boolean).join(' ').toLowerCase()
}

const matchesSearch = (l: PortalLoan, q: string): boolean => {
  const term = q.trim().toLowerCase()
  if (!term) return true
  const hay = haystack(l)
  // ⚠️ כל מילה בנפרד: "כהן 0512" מוצא גם כשהשם והטלפון אינם צמודים.
  return term.split(/\s+/).every(w => hay.includes(w) || hay.includes(w.replace(/\D/g, '')))
}

/** המשרד השיב, ומאז לא נכתבה הערה חדשה: הכדור אצל הגורם המבצע. */
const hasReply = (l: PortalLoan) => !!l.portal_reply && !!l.portal_note
  && (!l.portal_note_at || !l.portal_reply_at || l.portal_reply_at >= l.portal_note_at)

// ── הערת פורטל בתא: שמירה ביציאה מהשדה, רק אם הטקסט השתנה ──
function PortalNoteCell({ loan, onSaved }: { loan: PortalLoan; onSaved: (id: string, note: string | null) => void }) {
  const [value, setValue] = useState(loan.portal_note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const last = loan.portal_note ?? ''

  const save = async () => {
    const next = value.trim()
    if (next === last.trim()) return
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/shared/loans/${loan.id}/portal-note`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: next }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setError(d.error ?? 'השמירה נכשלה')
        return
      }
      onSaved(loan.id, next || null)
    } catch {
      setError('שגיאת תקשורת — ההערה לא נשמרה')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <textarea
        value={value}
        onChange={e => setValue(e.target.value)}
        onBlur={save}
        rows={2}
        maxLength={500}
        placeholder="הוסף הערה..."
        aria-label="הערה להלוואה"
        className="w-full min-w-[140px] resize-y rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
      />
      {loan.portal_reply && loan.portal_note && (
        <div className={`rounded-lg border px-2 py-1.5 text-xs ${hasReply(loan) ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
          <span className="block text-[11px] font-bold">
            {hasReply(loan) ? 'תשובת המשרד' : 'תשובה להערה קודמת'}{loan.portal_reply_at ? ` · ${fmtDate(loan.portal_reply_at)}` : ''}
          </span>
          <span className="whitespace-pre-wrap">{loan.portal_reply}</span>
        </div>
      )}
      {saving && <span className="text-[10px] text-slate-400">שומר…</span>}
      {error && <span className="text-[10px] font-medium text-red-600">{error}</span>}
    </div>
  )
}

// ── Password Screen ───────────────────────────────────────────────────────────
function PasswordScreen({ onAuth }: { onAuth: () => void }) {
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch('/api/shared/loans/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      if (!res.ok) {
        const d = await res.json()
        setError(d.error ?? 'סיסמה שגויה')
      } else {
        onAuth()
      }
    } catch {
      setError('שגיאת תקשורת, נסה שוב')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-indigo-50 flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-sm">
        <div className="bg-white rounded-2xl shadow-xl border border-slate-200/80 overflow-hidden">
          <div className="bg-gradient-to-l from-indigo-600 to-violet-600 px-8 py-8 text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-white/20 mb-4">
              <Lock size={28} className="text-white" />
            </div>
            <h1 className="text-xl font-bold text-white">פורטל הלוואות</h1>
            <p className="text-indigo-200 text-sm mt-1">היכל החתם סופר</p>
          </div>

          <form onSubmit={submit} className="px-8 py-7 flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-slate-700">סיסמת כניסה</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="הזן סיסמה..."
                autoFocus
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-400 transition-shadow"
              />
              {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
            </div>

            <button
              type="submit"
              disabled={loading || !password}
              className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-indigo-600 to-violet-600 text-white font-semibold py-3 text-sm shadow-md shadow-indigo-200 hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />}
              כניסה
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}

// ── Disburse Modal ────────────────────────────────────────────────────────────
function DisburseModal({ loan, onClose, onDone }: {
  loan: PortalLoan
  onClose: () => void
  onDone: (loanId: string, disbursedAt: string, disbursedBy: string) => void
}) {
  const today = new Date().toISOString().slice(0, 10)
  const [date, setDate] = useState(today)
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`/api/shared/loans/${loan.id}/disburse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disbursed_at: date, disbursed_by: name }),
      })
      if (!res.ok) {
        const d = await res.json()
        setError(d.error ?? 'שגיאה')
      } else {
        onDone(loan.id, date, name)
        onClose()
      }
    } catch {
      setError('שגיאת תקשורת')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-gradient-to-l from-emerald-500 to-teal-500 px-6 py-5">
          <h2 className="text-white font-bold text-lg">סימון ביצוע הלוואה</h2>
          <p className="text-emerald-100 text-sm mt-0.5">{borrowerName(loan.beneficiary)} — {fmtCur(shownAmount(loan))}</p>
        </div>

        <form onSubmit={submit} className="px-6 py-6 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
              <Calendar size={14} className="text-slate-400" />
              תאריך ביצוע
            </label>
            <input
              type="date"
              value={date}
              onChange={e => setDate(e.target.value)}
              max={today}
              required
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-400 transition-shadow"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
              <User size={14} className="text-slate-400" />
              שם המבצע <span className="text-slate-400 font-normal text-xs">(אופציונלי)</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="שם האחראי על הביצוע..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-400 transition-shadow"
            />
          </div>

          {error && <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

          <div className="flex gap-3 mt-1">
            <button
              type="submit"
              disabled={loading || !date}
              className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-emerald-500 to-teal-500 text-white font-semibold py-2.5 text-sm shadow-md shadow-emerald-200 hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
              אשר ביצוע
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-5 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
            >
              ביטול
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Import Modal ──────────────────────────────────────────────────────────────
// ייבוא הלוואות שכבר בוצעו: הדבקת תעודות זהות, וההלוואות מסומנות כבוצעו
// (בלי שטר ובלי שלב המתנה).
function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const today = new Date().toISOString().slice(0, 10)
  const [text, setText] = useState('')
  const [date, setDate] = useState(today)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ imported: number; notFound: string[]; ambiguous: string[] } | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch('/api/shared/loans/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids_text: text, disbursed_at: date }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) setError(d.error ?? 'שגיאה')
      else { setResult(d); onDone() }
    } catch {
      setError('שגיאת תקשורת')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-gradient-to-l from-indigo-500 to-violet-600 px-6 py-5">
          <h2 className="text-white font-bold text-lg">ייבוא הלוואות שבוצעו</h2>
          <p className="text-indigo-100 text-sm mt-0.5">ההלוואות יסומנו כבוצעו, בלי שטר ובלי המתנה</p>
        </div>
        {result ? (
          <div className="px-6 py-6 flex flex-col gap-3 text-sm">
            <p className="font-semibold text-emerald-700">סומנו כבוצעו: {result.imported}</p>
            {result.notFound.length > 0 && (
              <p className="text-slate-600">לא נמצאה הלוואה ממתינה ({result.notFound.length}): <span dir="ltr">{result.notFound.join(', ')}</span></p>
            )}
            {result.ambiguous.length > 0 && (
              <p className="text-amber-700">יותר מהלוואה אחת ממתינה, לא סומנו ({result.ambiguous.length}): <span dir="ltr">{result.ambiguous.join(', ')}</span></p>
            )}
            <button onClick={onClose} className="mt-1 rounded-xl border border-slate-200 text-slate-600 py-2.5 font-medium hover:bg-slate-50">סגור</button>
          </div>
        ) : (
          <form onSubmit={submit} className="px-6 py-6 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-slate-700">תעודות זהות של הלווים (אחת בכל שורה)</label>
              <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={8}
                dir="ltr"
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-slate-700">תאריך ביצוע</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} max={today} required
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-800" />
            </div>
            {error && <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex gap-3">
              <button type="submit" disabled={loading || !text.trim() || !date}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-indigo-600 text-white font-semibold py-2.5 text-sm hover:opacity-90 disabled:opacity-50">
                {loading ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
                סמן כבוצעו
              </button>
              <button type="button" onClick={onClose}
                className="px-5 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50">ביטול</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

// 🔴 שלבי ההלוואה — מקור אמת ב-lib/loansPortalFilter (עם טסטים).
type FilterMode = LoanStage

// ── Portal Screen ─────────────────────────────────────────────────────────────
function PortalScreen({ onLogout }: { onLogout: () => void }) {
  const [loans, setLoans] = useState<PortalLoan[]>([])
  const [loading, setLoading] = useState(true)
  const [activeModal, setActiveModal] = useState<PortalLoan | null>(null)
  const [filter, setFilter] = useState<FilterMode>('pending')
  const [search, setSearch] = useState('')
  const [repliesOnly, setRepliesOnly] = useState(false)
  const [noteSaving, setNoteSaving] = useState<string | null>(null)
  const [undoing, setUndoing] = useState<string | null>(null)
  const [showImport, setShowImport] = useState(false)

  const loadLoans = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/shared/loans')
      if (res.ok) {
        const d = await res.json()
        setLoans(d.loans ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadLoans() }, [loadLoans])

  const handleNoteSaved = (loanId: string, note: string | null) => {
    setLoans(prev => prev.map(l => l.id === loanId ? { ...l, portal_note: note, portal_note_at: new Date().toISOString() } : l))
  }

  const handleDone = (loanId: string, disbursedAt: string, disbursedBy: string) => {
    setLoans(prev => prev.map(l =>
      l.id === loanId ? { ...l, disbursed_at: disbursedAt, disbursed_by: disbursedBy } : l,
    ))
  }

  /**
   * ביטול סימון הביצוע — ההלוואה חוזרת לרשימת הממתינות.
   *
   * ⚠️ אישור לפני הפעולה: היא מחזירה הלוואה לתור ומוחקת את מועד הביצוע,
   * ואינה נראית ככזו מהכפתור הקטן שמפעיל אותה.
   *
   * ⚠️ עדכון אופטימי עם גלגול-לאחור בכשל, כמו ב-toggleNoteSent: בלי
   * הגלגול המסך היה מציג "ממתינה" על הלוואה שהשרת לא שינה.
   */
  const undoDisburse = async (loan: PortalLoan) => {
    if (!window.confirm('לבטל את הפעולה? ההלוואה תחזור לרשימת הממתינות לביצוע.')) return
    const prev = { at: loan.disbursed_at ?? null, by: loan.disbursed_by ?? null, status: loan.status }
    setUndoing(loan.id)
    // ⚠️ גם status ולא רק disbursed_at: השרת מחזיר את שניהם, ו-state
    // שמעדכן רק אחד מהם יוצא מסונכרן מול השרת עד לרענון הבא.
    setLoans(ls => ls.map(l =>
      l.id === loan.id ? { ...l, disbursed_at: null, disbursed_by: null, status: 'approved' } : l))
    const rollback = () => setLoans(ls => ls.map(l =>
      l.id === loan.id ? { ...l, disbursed_at: prev.at, disbursed_by: prev.by, status: prev.status } : l))
    try {
      const res = await fetch(`/api/shared/loans/${loan.id}/disburse`, { method: 'DELETE' })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        rollback()
        // ⚠️ הודעה למשתמש ולא כשל שקט: קודם הכפתור פשוט "לא עשה כלום",
        // ולא היה שום רמז לסיבה.
        alert(d.error ?? 'ביטול הפעולה נכשל. נסו שוב.')
      }
    } catch {
      rollback()
      alert('שגיאת רשת — ביטול הפעולה נכשל.')
    } finally {
      setUndoing(null)
    }
  }

  // סימון "נשלח שטר" — שלב הביניים שלפני ההפקדה.
  // ⚠️ עדכון אופטימי עם גלגול-לאחור בכשל: בלי הגלגול המסך היה מציג
  // "נשלח" על בקשה שהשרת דחה, והמשתמש היה בטוח שהפעולה הצליחה.
  const toggleNoteSent = async (loan: PortalLoan) => {
    const sending = !loan.note_sent_at
    const prev = loan.note_sent_at ?? null
    setNoteSaving(loan.id)
    setLoans(ls => ls.map(l =>
      l.id === loan.id ? { ...l, note_sent_at: sending ? new Date().toISOString() : null } : l))
    try {
      const res = await fetch(`/api/shared/loans/${loan.id}/note-sent`, {
        method: sending ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: sending ? JSON.stringify({}) : undefined,
      })
      if (!res.ok) {
        setLoans(ls => ls.map(l => l.id === loan.id ? { ...l, note_sent_at: prev } : l))
      }
    } catch {
      setLoans(ls => ls.map(l => l.id === loan.id ? { ...l, note_sent_at: prev } : l))
    } finally {
      setNoteSaving(null)
    }
  }

  // 🔴 הסינון עובר דרך matchesLoanStage — אותה הכרעה שנבדקת בטסטים.
  // ⚠️ "נשלח שטר" הוא שלב ביניים ולא קטגוריה נפרדת מ"ממתינות": הלוואה
  // שנשלח לה שטר עדיין ממתינה לביצוע, ולכן נספרת בשתיהן במכוון.
  const pending = loans.filter(l => matchesLoanStage(l, 'pending'))
  const done = loans.filter(l => matchesLoanStage(l, 'done'))
  const noNote = loans.filter(l => matchesLoanStage(l, 'no_note'))
  const noteSent = loans.filter(l => matchesLoanStage(l, 'note_sent'))
  const replied = pending.filter(hasReply)
  const byFilter = repliesOnly && replied.length ? replied : loans.filter(l => matchesLoanStage(l, filter))
  const visibleLoans = byFilter.filter(l => matchesSearch(l, search))

  const filterLabel = Object.fromEntries(
    LOAN_STAGES.map(s => [s.key, s.label]),
  ) as Record<FilterMode, string>

  // בורר עמודות + גרירת רוחב — רכיב מערכתי משותף.
  //
  // 🔴 ה-hook מקבל את visibleLoans (אחרי בורר הסטטוס והחיפוש) ולא את
  // כל ההלוואות: הסינון בכותרת חל *על* מה שכבר סוננו.
  // ⚠️ mode:'client' — כל ההלוואות נטענות בבת אחת, אין דפדוף בשרת.
  const tc = useTableColumns<LoanColKey, PortalLoan>('shared-loans', LOAN_COLUMNS, {
    extraCols: 1,
    sortFilter: { mode: 'client', rows: visibleLoans },
  })

  const cell = (c: ColDef<LoanColKey>, l: PortalLoan) => {
    const b = l.beneficiary
    switch (c.key) {
      case 'name':
        return <span className="font-semibold text-slate-900">{borrowerName(b)}</span>
      case 'id_number':
        return <span className="tabular-nums text-slate-500" dir="ltr">{b?.id_number ?? '—'}</span>
      // כתובת — רחוב ועיר בתא אחד, זה מעל זה.
      case 'address':
        return b?.address || b?.city ? (
          <span className="block text-slate-600">
            <span className="block">{b?.address || '—'}</span>
            {b?.city && <span className="block text-xs text-slate-400">{b.city}</span>}
          </span>
        ) : <span className="text-slate-300">—</span>
      case 'phone':
        return b?.phone
          ? <a href={`tel:${b.phone}`} dir="ltr" className="text-slate-700 hover:text-indigo-600 tabular-nums">{b.phone}</a>
          : <span className="text-slate-300">—</span>
      case 'email':
        return b?.email
          ? <a href={`mailto:${b.email}`} dir="ltr" className="block text-right text-slate-700 hover:text-indigo-600">{b.email}</a>
          : <span className="text-slate-300">—</span>
      case 'amount':
        return <span className="font-bold text-emerald-700 tabular-nums">{fmtCur(shownAmount(l))}</span>
      // 🔴 בולט ולא מספר בשורה: זה הנתון שנבדק מול כל הלוואה בזמן הביצוע,
      // ומספר קטן בין שאר העמודות נקרא לא נכון בסריקה מהירה.
      case 'installments':
        return l.installments
          ? (
            <span className="inline-flex items-baseline gap-1 rounded-lg bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">
              <span className="text-base tabular-nums">{l.installments}</span>
              <span className="text-[10px] font-semibold opacity-70">תשלומים</span>
            </span>
          )
          : <span className="text-slate-300">—</span>
      case 'note':
        return <PortalNoteCell key={`${l.id}:${l.portal_note ?? ''}`} loan={l} onSaved={handleNoteSaved} />
    }
  }

  // ייצוא ההלוואות המסוננות לקובץ אקסל אמיתי (.xlsx) — מעוצב, RTL, כותרת קפואה.
  //
  // ⚠️ הקובץ נבנה בשרת ולא כאן. הגרסה הקודמת בנתה CSV בדפדפן, ומכאן שתי תקלות
  // שנעלמות עכשיו: (א) הטלפון נאלץ להיעטף ב-="05..." כדי שאקסל לא יבלע את
  // האפס המוביל; (ב) המערך שנבנה החזיק 10 ערכים מול 11 כותרות — עמודת "רחוב"
  // קיבלה את העיר, "עיר" את הטלפון, וכל השאר הוזז. השרת בונה את שתי הרשימות
  // מאותו מקום ולכן אינן יכולות להיפרד שוב.
  const exportExcel = () => {
    // קישור הורדה רגיל: הדפדפן מטפל בו בעצמו ואין צורך ב-blob זמני.
    window.location.href = `/api/shared/loans/xlsx?filter=${filter}`
  }

  const statCards: { key: FilterMode; label: string; value: number; numCls: string; dotCls: string; activeCls: string }[] = [
    { key: 'pending', label: 'ממתינות לביצוע', value: pending.length, numCls: 'text-amber-600', dotCls: 'bg-amber-400', activeCls: 'bg-amber-50 border-amber-300 ring-2 ring-amber-200' },
    // 🔴 שני שלבי הביניים — בלעדיהם אי אפשר לדעת למי כבר נשלח שטר,
    // והשטרות נשלחו פעמיים לאותם אנשים.
    { key: 'no_note', label: 'טרם נשלח שטר', value: noNote.length, numCls: 'text-slate-600', dotCls: 'bg-slate-400', activeCls: 'bg-slate-50 border-slate-300 ring-2 ring-slate-200' },
    { key: 'note_sent', label: 'נשלח שטר — ממתין', value: noteSent.length, numCls: 'text-sky-600', dotCls: 'bg-sky-400', activeCls: 'bg-sky-50 border-sky-300 ring-2 ring-sky-200' },
    { key: 'all', label: 'סה״כ הלוואות', value: loans.length, numCls: 'text-indigo-600', dotCls: 'bg-indigo-400', activeCls: 'bg-indigo-50 border-indigo-300 ring-2 ring-indigo-200' },
    { key: 'done', label: 'בוצעו', value: done.length, numCls: 'text-emerald-600', dotCls: 'bg-emerald-400', activeCls: 'bg-emerald-50 border-emerald-300 ring-2 ring-emerald-200' },
  ]

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-indigo-50" dir="rtl">
      {showImport && <ImportModal onClose={() => setShowImport(false)} onDone={loadLoans} />}
      {/* Header */}
      <header className="bg-white border-b border-slate-200 shadow-sm">
        <div className="max-w-[1800px] mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center">
              <CreditCard size={20} className="text-white" />
            </div>
            <div>
              <h1 className="font-bold text-slate-900">פורטל הלוואות</h1>
              <p className="text-xs text-slate-500">היכל החתם סופר</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowImport(true)}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-indigo-600 border border-slate-200 hover:border-indigo-300 rounded-lg px-3 py-1.5 transition-colors"
            >
              <Upload size={13} />
              ייבוא שבוצעו
            </button>
            <button
              onClick={loadLoans}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-indigo-600 border border-slate-200 hover:border-indigo-300 rounded-lg px-3 py-1.5 transition-colors"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              רענן
            </button>
            <button
              onClick={onLogout}
              className="flex items-center gap-1.5 text-xs text-red-600 hover:text-white hover:bg-red-600 border border-red-200 hover:border-red-600 rounded-lg px-3 py-1.5 transition-colors"
            >
              <LogOut size={13} />
              התנתקות
            </button>
          </div>
        </div>
      </header>

      {/* ⚠️ 1800px ולא 1280: הטבלה נושאת שבע עמודות, ובמסך רחב היא נדחסה
          לשליש מהרוחב בעוד הצדדים ריקים. כתובות ומיילים נשברו לשתי שורות
          בלי סיבה. */}
      <main className="max-w-[1800px] mx-auto px-4 py-6 flex flex-col gap-6">
        {/* Filter Cards */}
        {/* ⚠️ 5 כרטיסים: 2 בשורה בנייד, 3 בטאבלט, 5 במסך מלא. grid-cols-3
            קבוע היה משאיר שני כרטיסים בודדים בשורה שנייה. */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {statCards.map(s => {
            const isActive = !(repliesOnly && replied.length) && filter === s.key
            return (
              <button
                key={s.key}
                onClick={() => { setRepliesOnly(false); setFilter(s.key) }}
                className={`rounded-2xl border p-4 text-center transition-all cursor-pointer ${
                  isActive
                    ? `${s.activeCls} shadow-sm`
                    : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-sm'
                }`}
              >
                <div className="flex items-center justify-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${s.dotCls} ${isActive ? '' : 'opacity-60'}`} />
                  <p className={`text-2xl font-bold tabular-nums ${s.numCls}`}>{s.value}</p>
                </div>
                <p className={`text-xs mt-1.5 font-medium ${isActive ? 'text-slate-700' : 'text-slate-500'}`}>{s.label}</p>
              </button>
            )
          })}
        </div>

        {/* תשובות שהמשרד כתב להערות, על הלוואות שעוד לא בוצעו */}
        {replied.length > 0 && (
          <button type="button" aria-pressed={repliesOnly} onClick={() => setRepliesOnly(v => !v)}
            className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900 hover:bg-emerald-100">
            {replied.length === 1 ? 'המשרד השיב להערה אחת' : `המשרד השיב ל-${replied.length} הערות`} · {repliesOnly ? 'חזרה לכל הרשימה' : 'להצגת התשובות'}
          </button>
        )}

        {/* חיפוש חופשי — שם, ת"ז, טלפון, כתובת, מטרה או סכום.
            ⚠️ בצד ימין ומעל הרשימה, כמו בשאר המחלקות. */}
        <div className="relative mb-4">
          <Search size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="חיפוש לפי שם, תעודת זהות, טלפון, כתובת או סכום..."
            className="w-full rounded-xl border border-slate-200 bg-white pr-10 pl-10 py-3 text-sm text-slate-800 shadow-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              title="ניקוי החיפוש"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {loading ? (
          <div className="flex flex-col items-center gap-3 py-16 text-slate-400">
            <Loader2 size={32} className="animate-spin" />
            <p className="text-sm">טוען הלוואות...</p>
          </div>
        ) : (
          <>
            {visibleLoans.length > 0 ? (
              <section>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                    {filter === 'pending' && <Clock3 size={15} className="text-amber-500" />}
                    {filter === 'done' && <CheckCircle2 size={15} className="text-emerald-500" />}
                    {filter === 'all' && <CreditCard size={15} className="text-slate-400" />}
                    {filterLabel[filter]} ({visibleLoans.length})
                  </h2>
                  <button
                    onClick={exportExcel}
                    title="הורד את הרשימה המסוננת כקובץ אקסל"
                    className="flex items-center gap-2 text-sm font-bold text-white bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-600 hover:to-emerald-800 rounded-xl px-5 py-2.5 shadow-[0_6px_16px_-6px_rgba(5,150,105,0.6)] hover:shadow-[0_10px_22px_-8px_rgba(5,150,105,0.7)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] transition-all duration-150"
                  >
                    <Download size={17} />
                    הורד אקסל
                  </button>
                </div>
                {/* ── בורר העמודות ── */}
                <div className="mb-3 flex flex-col gap-2">{tc.picker}{tc.activeFilters}</div>

                {/* ⚠️ בלי overflow-x — הכלל: אין גלילה לרוחב בשום טבלה. */}
                <div className="w-full rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <table className="w-full text-sm text-right border-collapse" style={tc.rt.tableStyle}>
                    <colgroup>{tc.rt.cols}</colgroup>
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500
                                     [&>th]:px-3 [&>th]:py-3.5 [&>th]:font-semibold [&>th]:text-right
                                     [&>th]:border-l [&>th]:border-slate-100 [&>th:last-child]:border-l-0">
                        {/* כותרת אחידה לכל המערכת — מיון, סינון וגרירת רוחב.
                            ⚠️ הריפוד מגיע מ-[&>th] שעל ה-<tr>. */}
                        {tc.shown.map((c, i) => tc.th(c, i))}
                        {/* ⚠️ עמודת הסטטוס אחרונה — האינדקס שלה הוא מספר העמודות הנראות. */}
                        <th className="relative">סטטוס{tc.rt.handle(tc.shown.length)}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* 🔴 tc.rows ולא visibleLoans — אחרת המיון והסינון
                          בכותרת לא היו משפיעים על מה שמוצג בפועל. */}
                      {tc.rows.map((l, i) => {
                        const isDone = !!l.disbursed_at
                        return (
                          <tr key={l.id} className={`border-b border-slate-100 last:border-0 transition-colors
                            [&>td]:px-3 [&>td]:py-3.5 [&>td]:border-l [&>td]:border-slate-100 [&>td:last-child]:border-l-0
                            ${isDone ? 'bg-emerald-50/40 hover:bg-emerald-50/70' : `${i % 2 ? 'bg-slate-50/40' : 'bg-white'} hover:bg-indigo-50/40`}`}>
                            {tc.shown.map(c => (
                              <td key={c.key} className={tc.cellClass(c)}>{cell(c, l)}</td>
                            ))}
                            {/* שני שלבי הביצוע: שליחת השטר, ואז ההפקדה.
                                ⚠️ "נשלח שטר" הוא מתג ולא פעולה חד-כיוונית —
                                אפשר לבטלו אם סומן בטעות, כל עוד לא הופקד. */}
                            <td className={tc.rt.cellClass}>
                              {isDone ? (
                                /* ⚠️ ביטול הסימון אפשרי: הרשימה מוצגת כטבלה
                                   והשורות דומות זו לזו, וסימון של השורה הלא
                                   נכונה הוא תרחיש אמיתי. עד כה לא הייתה שום
                                   דרך לתקן — ההלוואה נותרה מסומנת כמבוצעת,
                                   וההפקדה האמיתית נעלמה מהתור. */
                                <div className="flex flex-col items-start gap-1.5">
                                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
                                    <CheckCircle2 size={13} /> בוצעה {fmtDate(l.disbursed_at)}
                                  </span>
                                  {/* ⚠️ כפתור מלא ולא קישור-טקסט: הפעולה מחזירה
                                      הלוואה לתור ומוחקת את מועד הביצוע, וקישור
                                      דקיק לא נקרא כפעולה שאפשר לסמוך עליה. */}
                                  <button
                                    onClick={() => undoDisburse(l)}
                                    disabled={undoing === l.id}
                                    title="סומן בטעות? החזרת ההלוואה לרשימת הממתינות לביצוע"
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 transition-colors disabled:opacity-50"
                                  >
                                    {undoing === l.id
                                      ? <Loader2 size={13} className="animate-spin" />
                                      : <RotateCcw size={13} />}
                                    {undoing === l.id ? 'מבטל…' : 'ביטול הפעולה'}
                                  </button>
                                </div>
                              ) : (
                                <div className="flex flex-col gap-1.5">
                                  <button
                                    onClick={() => toggleNoteSent(l)}
                                    disabled={noteSaving === l.id}
                                    title={l.note_sent_at ? `נשלח ${fmtDate(l.note_sent_at)} — לחצו לביטול` : 'סמנו לאחר שליחת השטר לחתימה'}
                                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium px-2.5 py-1.5 transition-colors disabled:opacity-50 ${
                                      l.note_sent_at
                                        ? 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100'
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                    }`}
                                  >
                                    {noteSaving === l.id
                                      ? <Loader2 size={13} className="animate-spin" />
                                      : l.note_sent_at ? <CheckCircle2 size={13} /> : <Send size={13} />}
                                    נשלח שטר
                                  </button>
                                  <button
                                    onClick={() => setActiveModal(l)}
                                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-medium px-2.5 py-1.5 hover:bg-indigo-100 transition-colors"
                                  >
                                    <CreditCard size={13} /> בוצע הפקדה
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <div className="flex flex-col items-center gap-3 py-16 text-slate-400">
                <CreditCard size={36} strokeWidth={1.5} />
                {/* ⚠️ הבחנה בין "אין תוצאות לחיפוש" ל"אין הלוואות": בלעדיה
                    מי שהקליד חיפוש שגוי מסיק שהרשימה ריקה. */}
                <p className="text-sm">
                  {search
                    ? `לא נמצאו תוצאות עבור "${search}"`
                    : filter === 'pending' ? 'אין הלוואות הממתינות לביצוע'
                    : filter === 'done' ? 'אין הלוואות שבוצעו' : 'אין הלוואות'}
                </p>
                {search && (
                  <button onClick={() => setSearch('')} className="text-xs text-indigo-600 hover:text-indigo-800 underline">
                    ניקוי החיפוש
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {activeModal && (
        <DisburseModal
          loan={activeModal}
          onClose={() => setActiveModal(null)}
          onDone={handleDone}
        />
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function LoansPortalPage() {
  const [state, setState] = useState<'checking' | 'locked' | 'unlocked'>('checking')

  useEffect(() => {
    // בדיקה אם יש כבר פגישה תקפה
    fetch('/api/shared/loans').then(r => {
      setState(r.status === 401 ? 'locked' : 'unlocked')
    }).catch(() => setState('locked'))
  }, [])

  if (state === 'checking') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center" dir="rtl">
        <Loader2 size={28} className="animate-spin text-indigo-400" />
      </div>
    )
  }

  if (state === 'locked') {
    return <PasswordScreen onAuth={() => setState('unlocked')} />
  }

  const logout = async () => {
    await fetch('/api/shared/loans/logout', { method: 'POST' }).catch(() => {})
    setState('locked')
  }

  return <PortalScreen onLogout={logout} />
}
