'use client'
import { useState, useEffect, useMemo, Fragment } from 'react'
import {
  Building2, Baby, Search, Eye, EyeOff, Check,
  AlertCircle, Lock, X, Phone, MapPin, LogOut, Clock, Plus
} from 'lucide-react'
import { format, differenceInDays } from 'date-fns'
import { recoveryWindowEnd } from '@/lib/maternity'
import { datesInRange } from '@/lib/recoveryRange'
import { babiesOf, babyNameLabel, type AidNameFields } from '@/lib/babyNames'
import RecoveryDatePicker from './RecoveryDatePicker'
import PdfCanvasView from '@/components/ui/PdfCanvasView'
import { DOC_CIPHER_ID, scrambleBytes } from '@/lib/docCipher'
import { extractUrl } from '@/lib/extractUrl'
import { useTableColumns, type ColDef } from '@/components/ui/TableColumns'
import { he } from 'date-fns/locale'
import {
  eligibilityOf, eligibilityState, nightsOutside, ilDay, hebDayMonth, hebDay, daysBetween,
  fmtIsoDay, fmtIsoShort, type Eligibility, type EligibilityState,
} from '@/lib/recoveryEligibility'

// ─── Types ────────────────────────────────────────────────────────────────────
interface Mother {
  id: string
  full_name?: string
  family_name?: string
  spouse_name?: string
  spouse_id_number?: string
  phone?: string
  address?: string
  city?: string
}

interface Aid {
  id: string
  birth_date: string
  baby_name?: string
  baby_gender?: 'male' | 'female'
  is_twins?: boolean
  babies?: { name?: string | null; gender?: 'male' | 'female' | null; id_type?: 'id' | 'passport'; id_number?: string | null }[]
  recovery_eligibility_days?: number | null
  six_weeks_end?: string
  eligibility_extended?: boolean | null
  recovery_end_override?: string | null
  recovery_from?: string
  recovery_to?: string
  card_number?: string
  notes?: string
  recovery_arrived?: boolean | null
  recovery_amount?: number | null
  recovery_amount_status?: string | null
  recovery_nights?: number | null
  recovery_stay_from?: string | null
  recovery_stay_to?: string | null
  /** ימי השהייה כרשימה (גם לא רצופים). NULL = רשומה ישנה, הימים הם from..to. */
  recovery_stay_dates?: string[] | null
  recovery_receipt_number?: string | null
  recovery_receipt_url?: string | null
  recovery_locked?: boolean | null
  recovery_edit_requested_at?: string | null
  recovery_topup_at?: string | null
  /** יום האישור במשרד = תחילת הזכאות (ראו lib/recoveryEligibility). */
  approved_at?: string | null
  receipts?: Receipt[]
  beneficiary?: Mother
}

// קבלה בודדת. רשומה שהוגשה נושאת קבלה ראשונה (is_initial), וכל תשלום משלים
// מוסיף שורה נוספת. הסכום בכרטסת הוא סך כל הקבלות.
interface Receipt {
  id: string
  url: string
  amount: number
  nights?: number | null
  note?: string | null
  is_initial?: boolean
  created_at: string
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const motherName = (m?: Mother) => {
  if (!m) return '—'
  if (m.spouse_name) return [m.family_name, m.spouse_name].filter(Boolean).join(' ')
  return [m.family_name, m.full_name].filter(Boolean).join(' ') || '—'
}

// חלון הזכאות בבית החלמה: 5 שבועות (35 יום) — לא 6, שזה תוקף כרטיס המזון.
const endDate = (a: Aid) => recoveryWindowEnd(a) ?? new Date(a.birth_date)

const daysLeft = (a: Aid) => differenceInDays(endDate(a), new Date())

const fmtDate = (d?: string) => d ? format(new Date(d), 'dd/MM/yyyy') : '—'

// ימי הזכאות של היולדת בבית ההחלמה — הערך שאושר, ובהיעדרו ברירת המחדל לפי סוג הלידה
// (לידה רגילה = 2 · לידת תאומים = 4).
const recoveryDays = (a: Aid) => a.recovery_eligibility_days ?? (a.is_twins ? 4 : 2)

// ⚠️ ממשק לבתי החלמה שמופעל גם מהנייד: ברירת המחדל צומצמה לארבע עמודות
// שנכנסות במסך צר — השם, התינוק, ימי הזכאות והגעה (העמודה שעליה עובדים).
// ת״ז ותאריך לידה זמינים בבורר ובחלונית "פרטים".
//
// 🔴 21.12.2026 (מוקאפ recovery-portal-a-v2, כיוון א): נוספו "תקופת הזכאות"
// (מיום האישור במשרד ועד הסוף) ו"מצב". שם התינוק עבר אל מתחת לשם היולדת.
type ColKey = 'mother' | 'motherId' | 'baby' | 'birthDate' | 'days' | 'window' | 'status' | 'arrival'

// ⚠️ headClassName נושא את הריפוד: <th> נבנה בתוך TableHeadMenu, וריפוד
// שנכתב בצרכן לא היה מגיע אליו.
const HEAD = 'px-4 py-3 text-xs font-semibold text-[#6b7179] text-right'

// ─── פלטת הפורטל (כיוון א) ───────────────────────────────────────────────────
// ניטרלי חם, ירוק כהה אחד לפעולה, וצבעי מצב שקטים.
const P = {
  bg: 'bg-[#f6f4ef]', line: 'border-[#e5e0d5]', line2: 'border-[#efebe3]',
  ink: 'text-[#1a2330]', mut: 'text-[#6b7179]',
}

const today = () => ilDay(new Date()) as string
const elOf = (a: Aid): Eligibility => eligibilityOf(a)
const stateOf = (a: Aid): EligibilityState => eligibilityState(elOf(a), today())

const TONE_PILL: Record<EligibilityState['tone'], string> = {
  ok: 'bg-[#e2f0ec] text-[#0f6e63]',
  soon: 'bg-[#fbeed9] text-[#9a5600]',
  ended: 'bg-[#fbe8e6] text-[#b3261e]',
  new: 'bg-[#e8eefc] text-[#2148b8]',
}

// 🔴 value() חובה בכל עמודה שמרנדרת JSX — בלעדיה המיון עובד על אובייקט
// React ומחזיר סדר אקראי שנראה בדיוק כמו מיון תקין.
// ⚠️ "הגעה" היא הפעולה עצמה (סימון + טופס) ולא תצוגת נתון — ה-value
// שלה נבנה בתוך הרכיב מ-state המקומי. ראו portalColumns למטה.
const COLUMNS: ColDef<ColKey, Aid>[] = [
  { key: 'mother', label: 'יולדת ותינוק', def: true, weight: 1.3, headClassName: HEAD, value: a => motherName(a.beneficiary) },
  { key: 'motherId', label: 'ת.ז.', def: false, kind: 'number', headClassName: HEAD,
    value: a => a.beneficiary?.spouse_id_number ?? null },
  { key: 'baby', label: 'שם התינוק', def: false, headClassName: HEAD,
    value: a => { const nm = babyNameLabel(a as AidNameFields); return nm.missing ? null : nm.text } },
  // ⚠️ ממוין לפי התאריך הגולמי ולא לפי התווית: תאריך מפורמט ממוין
  // אלפביתית ולא כרונולוגית.
  { key: 'birthDate', label: 'תאריך לידה', def: false, kind: 'date', headClassName: HEAD, value: a => a.birth_date ?? null },
  { key: 'days', label: 'ימי זכאות', def: true, weight: 0.55, kind: 'number', headClassName: HEAD, value: a => recoveryDays(a) },
  // ⚠️ ממוין לפי יום הסוף — "מי נגמרת ראשונה". זה גם סדר ברירת המחדל.
  { key: 'window', label: 'תקופת הזכאות', def: true, weight: 1.8, kind: 'date', headClassName: HEAD, value: a => elOf(a).end },
  { key: 'status', label: 'מצב', def: true, weight: 0.95, kind: 'enum', filterable: true, headClassName: HEAD,
    value: a => { const s = stateOf(a); return s.tone === 'ok' ? 'בתוקף' : s.tone === 'soon' ? 'מסתיימת השבוע' : s.label } },
  { key: 'arrival', label: 'הגעה לבית החלמה', def: true, weight: 1.6, kind: 'enum', filterable: true, headClassName: HEAD },
]

// ─── Login Form ───────────────────────────────────────────────────────────────
function LoginForm({ home, onSuccess }: { home: string; onSuccess: () => void }) {
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [logoErr, setLogoErr] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ home, password }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'שגיאה'); setLoading(false); return }
      onSuccess()
    } catch {
      setError('שגיאת רשת — נסה שוב')
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-sky-50 via-white to-indigo-50 flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8 gap-3 text-center">
          <div className="w-20 h-20 rounded-2xl flex items-center justify-center overflow-hidden">
            {logoErr
              ? <Building2 size={36} className="text-indigo-400" />
              : <img src="/logo.png" alt="לוגו" className="w-full h-full object-contain" onError={() => setLogoErr(true)} />}
          </div>
          <div>
            <p className="text-xs text-slate-400 uppercase tracking-widest font-medium">היכל החתם סופר</p>
            <h1 className="text-lg font-bold text-slate-800 flex items-center gap-2 justify-center mt-1">
              <Building2 size={17} className="text-indigo-500" />{home}
            </h1>
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-xl border border-slate-100 p-6">
          <div className="flex items-center gap-3 mb-5 pb-4 border-b border-slate-100">
            <div className="w-9 h-9 bg-indigo-50 rounded-xl flex items-center justify-center">
              <Lock size={16} className="text-indigo-600" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-800">כניסה מאובטחת</p>
              <p className="text-xs text-slate-400">הכנס סיסמה לצפייה ברשימת היולדות</p>
            </div>
          </div>

          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••••"
                required
                dir="ltr"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 pl-11 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all"
              />
              <button type="button" onClick={() => setShowPw(v => !v)}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>

            {error && (
              <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">
                <AlertCircle size={14} className="flex-shrink-0" /> {error}
              </div>
            )}

            <button type="submit" disabled={loading || !password}
              className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white font-semibold py-3 rounded-xl text-sm transition-colors shadow-sm">
              {loading ? 'מאמת...' : 'כניסה'}
            </button>
          </form>
        </div>
        <p className="text-center text-xs text-slate-400 mt-5">מערכת מאובטחת · לשימוש פנימי בלבד</p>
      </div>
    </div>
  )
}

// ─── Eligibility visuals ──────────────────────────────────────────────────────
const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']
const isoAdd = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  const x = new Date(Date.UTC(y, m - 1, d + n))
  return x.toISOString().slice(0, 10)
}
const dow = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }

/** "י׳ בטבת" + "20/12/2026" — תאריך לועזי ועברי יחד. */
function DateStack({ label, iso, align = 'start', accent }: { label: string; iso: string | null; align?: 'start' | 'end'; accent?: boolean }) {
  return (
    <div className={`leading-tight ${align === 'end' ? 'text-left' : 'text-right'}`}>
      <span className={`block text-[11px] font-semibold ${accent ? 'text-[#5b3fc4]' : P.mut}`}>{label}</span>
      <span className={`block text-sm font-bold ltr-num ${P.ink}`}>{fmtIsoDay(iso)}</span>
      {iso && <span className={`block text-[11.5px] ${P.mut}`}>{hebDayMonth(iso)}</span>}
    </div>
  )
}

/**
 * פס הזכאות: מימין יום האישור, משמאל יום הסוף. אפור = ימים שעברו, ירוק = ימים
 * שנותרו, קו שחור = היום, סימון קצר = לילה שנרשם (אדום אם מחוץ לזכאות).
 * ⚠️ מיקום פיזי (right/left) ולא inline-start: הציר מתקדם מימין לשמאל.
 */
function EligTrack({ el, nights, tone }: { el: Eligibility; nights: string[]; tone: EligibilityState['tone'] }) {
  if (!el.start || !el.end) return <div className="h-2 rounded bg-[#efebe3]" />
  const tot = Math.max(1, daysBetween(el.start, el.end))
  const P_ = (iso: string) => Math.min(100, Math.max(0, (daysBetween(el.start!, iso) / tot) * 100))
  const pos = P_(today())
  return (
    <div className="relative h-2 rounded bg-[#efebe3] mt-1.5" aria-hidden>
      <span className="absolute inset-y-0 right-0 rounded bg-[#d9d3c6]" style={{ width: `${pos}%` }} />
      <span className={`absolute inset-y-0 left-0 rounded ${tone === 'soon' ? 'bg-[#e09a3e]' : tone === 'ended' ? 'bg-transparent' : 'bg-[#0f6e63]'}`} style={{ width: `${100 - pos}%` }} />
      {nights.map(n => (
        <span key={n} className={`absolute -top-[3px] h-3.5 w-1 -mr-0.5 rounded-sm ${n < el.start! || n > el.end! ? 'bg-[#b3261e]' : 'bg-[#1a2330]'}`} style={{ right: `${P_(n)}%` }} />
      ))}
      <span className="absolute -top-1.5 -bottom-1.5 w-0.5 -mr-px bg-[#1a2330]" style={{ right: `${pos}%` }} />
    </div>
  )
}

/** לוח חודשי של הזכאות — ירוק = זכאית, מקווקו = מהלידה עד האישור. */
function EligCalendar({ el, birth, nights }: { el: Eligibility; birth: string | null; nights: string[] }) {
  if (!el.end) return null
  const first = [birth, el.start, ...nights].filter(Boolean).sort()[0] as string
  let start = isoAdd(first, -dow(first))
  let last = isoAdd(el.end, 6 - dow(el.end))
  if (daysBetween(start, last) > 41) last = isoAdd(start, 41)
  const t = today()
  const nset = new Set(nights)
  const cells: string[] = []
  for (let d = start; d <= last; d = isoAdd(d, 1)) cells.push(d)
  start = cells[0]
  return (
    <div>
      <div className="grid grid-cols-7 gap-1">
        {WD.map(w => <div key={w} className={`text-center text-[11px] font-bold ${P.mut}`}>{w}</div>)}
        {cells.map(d => {
          const inWin = (!el.start || d >= el.start) && d <= el.end!
          const pre = !!(el.start && birth && d >= birth && d < el.start)
          const sel = nset.has(d)
          const out = sel && !inWin
          const cls = sel ? (out ? 'bg-[#b3261e] text-white' : 'bg-[#1a2330] text-white')
            : inWin ? 'bg-[#e2f0ec] text-[#0b564d]'
            : pre ? 'text-[#8b8f96] [background:repeating-linear-gradient(-45deg,#f1eee7_0_4px,#fbfaf7_4px_8px)]'
            : 'text-[#a3a7ad]'
          return (
            <div key={d} title={fmtIsoDay(d)}
              className={`aspect-[1.15] rounded-md flex flex-col items-center justify-center leading-none ${cls} ${d === t ? 'ring-2 ring-inset ring-[#1a2330]' : ''}`}>
              <span className="text-[13px] font-bold ltr-num">{Number(d.slice(8))}</span>
              <span className="text-[9.5px] opacity-80 mt-0.5">{hebDay(d)}</span>
            </div>
          )
        })}
      </div>
      <div className={`flex flex-wrap gap-x-3.5 gap-y-1 mt-2.5 text-[11.5px] ${P.mut}`}>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-sm bg-[#e2f0ec]" />בתוך הזכאות</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-sm [background:repeating-linear-gradient(-45deg,#e6e2d8_0_3px,#fbfaf7_3px_6px)]" />לפני האישור</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-sm bg-[#1a2330]" />לילה שנרשם</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-sm bg-[#b3261e]" />לילה מחוץ לזכאות</span>
      </div>
    </div>
  )
}

/** אזהרה על לילות מחוץ לזכאות. ⚠️ אזהרה בלבד — לא חוסמת ולא מורידה מהחיוב. */
function OutsideWarning({ el, dates }: { el: Eligibility; dates: string[] }) {
  const { before, after } = nightsOutside(dates, el)
  if (!before.length && !after.length) return null
  const list = (xs: string[]) => xs.map(fmtIsoShort).join(' ו־')
  return (
    <div className="flex gap-2.5 rounded-xl border border-[#f0c7c2] bg-[#fdf3f2] px-3.5 py-3 text-[13px] text-[#3b4450] text-right">
      <span className="flex-shrink-0 w-[22px] h-[22px] rounded-full bg-[#b3261e] text-white font-black text-[13px] flex items-center justify-center">!</span>
      <div className="leading-relaxed">
        {before.length > 0 && (
          <p>
            <b className="block text-sm text-[#b3261e]">{before.length === 1 ? 'לילה אחד נבחר לפני אישור הזכאות' : `${before.length} לילות נבחרו לפני אישור הזכאות`}</b>
            {before.length === 1 ? 'הלילה' : 'הלילות'} <span className="ltr-num">{list(before)}</span> {before.length === 1 ? 'קודם' : 'קודמים'} ליום האישור (<span className="ltr-num">{fmtIsoShort(el.start!)}</span>, {hebDayMonth(el.start)}). לפי הסיכום, לילה שלפני האישור אינו לחיוב.
          </p>
        )}
        {after.length > 0 && (
          <p className={before.length ? 'mt-2' : ''}>
            <b className="block text-sm text-[#b3261e]">{after.length === 1 ? 'לילה אחד נבחר אחרי סוף הזכאות' : `${after.length} לילות נבחרו אחרי סוף הזכאות`}</b>
            הזכאות הסתיימה ב־<span className="ltr-num">{fmtIsoShort(el.end!)}</span> ({hebDayMonth(el.end)}).
          </p>
        )}
      </div>
    </div>
  )
}

// ─── Detail Modal ─────────────────────────────────────────────────────────────
function DetailModal({ aid, nights, onClose }: { aid: Aid; nights: string[]; onClose: () => void }) {
  const m = aid.beneficiary
  const el = elOf(aid)
  const st = stateOf(aid)
  const babies = babiesOf(aid as AidNameFields)
  const fallback = babyNameLabel(aid as AidNameFields)
  const babyLine = babies.map((b, i) => (b.name && String(b.name).trim()) || (i === 0 ? fallback.text : '—')).join(' ו')

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0f141c]/40 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={motherName(m)}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-[540px] max-h-[92vh] overflow-y-auto"
        style={{ animation: 'pop-in 0.2s ease-out' }} onClick={e => e.stopPropagation()}>
        <div className={`px-5 py-4 border-b ${P.line2} flex items-start gap-3`}>
          <div className="flex-1 min-w-0">
            <p className={`font-extrabold text-xl leading-tight ${P.ink}`}>{motherName(m)}</p>
            <p className={`text-[13px] mt-0.5 ${P.mut}`}>
              {aid.is_twins ? 'תאומים: ' : ''}{babyLine} · לידה <span className="ltr-num">{fmtDate(aid.birth_date)}</span>
              {m?.spouse_id_number && <> · ת״ז <span className="ltr-num">{m.spouse_id_number}</span></>}
            </p>
          </div>
          <button onClick={onClose} aria-label="סגירה" className={`w-10 h-10 rounded-lg flex items-center justify-center ${P.mut} hover:bg-[#f3f1ec]`}>
            <X size={20} />
          </button>
        </div>

        <div className="p-5 grid gap-4">
          <div className={`grid grid-cols-2 border ${P.line} rounded-xl overflow-hidden`}>
            <div className="p-4">
              <span className={`block text-xs font-bold ${P.mut}`}>תחילת הזכאות</span>
              <span className={`block text-[26px] max-sm:text-[21px] font-black leading-tight ltr-num ${P.ink}`}>{fmtIsoDay(el.start)}</span>
              {el.start && <span className="block text-sm font-bold text-[#3b4450]">{hebDayMonth(el.start)}</span>}
              <span className={`block text-xs mt-0.5 ${P.mut}`}>{el.start ? `יום ${WD[dow(el.start)]} · אושרה במשרד` : 'לא נרשם יום אישור'}</span>
            </div>
            <div className={`p-4 border-r ${P.line}`}>
              <span className={`block text-xs font-bold ${P.mut}`}>סוף הזכאות</span>
              <span className={`block text-[26px] max-sm:text-[21px] font-black leading-tight ltr-num ${P.ink}`}>{fmtIsoDay(el.end)}</span>
              {el.end && <span className="block text-sm font-bold text-[#3b4450]">{hebDayMonth(el.end)}</span>}
              <span className={`block text-xs mt-0.5 ${P.mut}`}>{el.end ? `יום ${WD[dow(el.end)]} · ${el.extended ? 'הוארכה ע״י המשרד' : '35 יום מהלידה'}` : ''}</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              ['לילות מאושרים', String(recoveryDays(aid))],
              ['נותרו', st.left !== null && st.left >= 0 ? `${st.left} ימים` : '—'],
              ['מצב', st.tone === 'ok' ? 'בתוקף' : st.label],
            ].map(([k, v]) => (
              <div key={k} className="bg-[#fbfaf7] rounded-lg px-3 py-2">
                <span className={`block text-[11px] font-semibold ${P.mut}`}>{k}</span>
                <span className={`text-[15px] font-extrabold ${P.ink}`}>{v}</span>
              </div>
            ))}
          </div>

          <div>
            <div className="flex justify-between items-baseline mb-2">
              <span className={`text-[13px] font-extrabold ${P.ink}`}>לוח הזכאות</span>
              <span className={`text-xs ${P.mut}`}>ירוק = זכאית · מקווקו = לפני האישור</span>
            </div>
            <EligCalendar el={el} birth={ilDay(aid.birth_date)} nights={nights} />
          </div>

          <OutsideWarning el={el} dates={nights} />

          {/* פרטי האם — טלפון וכתובת, כמו קודם */}
          {(m?.phone || m?.address || m?.city) && (
            <div className="bg-[#fbfaf7] rounded-xl p-3.5 space-y-1.5">
              {m?.phone && <Row icon={<Phone size={14} />} label="טלפון" value={m.phone} ltr />}
              {(m?.address || m?.city) && <Row icon={<MapPin size={14} />} label="כתובת" value={[m.address, m.city].filter(Boolean).join(', ')} />}
            </div>
          )}

          {/* הערות (aid.notes) — פנימיות למשרד/ליולדת בלבד. הוסתרו מפורטל בית
              ההחלמה: הן אינן מיועדות לעיני בית ההחלמה. */}
        </div>
        <div className={`px-5 py-3.5 border-t ${P.line2}`}>
          <button onClick={onClose} className={`w-full min-h-11 rounded-xl border ${P.line} font-bold text-sm text-[#3b4450] hover:bg-[#fbfaf7]`}>סגירה</button>
        </div>
      </div>
    </div>
  )
}


function Row({ icon, label, value, ltr }: { icon: React.ReactNode; label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-slate-400 flex-shrink-0">{icon}</span>
      <span className="text-slate-500 flex-shrink-0">{label}:</span>
      <span className={`text-slate-800 font-medium ${ltr ? 'ltr-num' : ''}`}>{value}</span>
    </div>
  )
}

// ─── Data Table ───────────────────────────────────────────────────────────────
function DataView({ home, aids, onLogout }: { home: string; aids: Aid[]; onLogout: () => void }) {
  const [query, setQuery] = useState('')
  // ברירת מחדל: "טרם סומן" — אלה שעדיין מחכים לטיפול (הפוקוס של בית ההחלמה)
  const [arrivedFilter, setArrivedFilter] = useState<'all' | 'arrived' | 'not' | 'pending'>('pending')
  // accordion — כל לידה סגורה כברירת מחדל, נפתחת רק בלחיצה (מונע גלילה אינסופית)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Aid | null>(null)
  // סינון מהפס "דורש תשומת לב". גובר על קוביות ההגעה עד שמבטלים אותו.
  const [attn, setAttn] = useState<null | 'soon' | 'outside' | 'today'>(null)
  const [logoErr, setLogoErr] = useState(false)
  const [hebrewInfo, setHebrewInfo] = useState<{ hebrewDate: string; parasha: string; hebrewYear: string } | null>(null)
  const today = new Date()

  // סימון הגעת היולדת — נשמר במערכת המרכזית
  const [arrived, setArrived] = useState<Record<string, boolean | null>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_arrived ?? null])),
  )
  const [savingId, setSavingId] = useState<string | null>(null)
  // סכום שמומש עבור הלידה — מוזן רק כשסומן "הגיעה" ונשלח לאישור
  const [amountInput, setAmountInput] = useState<Record<string, string>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_amount != null ? String(a.recovery_amount) : ''])),
  )
  const [amountStatus, setAmountStatus] = useState<Record<string, string | null>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_amount_status ?? null])),
  )
  // ברירת מחדל למספר הלילות = ימי הזכאות של היולדת (רגילה=2 · תאומים=4).
  // ניתן לסמן פחות, אך לא יותר מהמקסימום.
  const [nightsInput, setNightsInput] = useState<Record<string, string>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_nights != null ? String(a.recovery_nights) : String(recoveryDays(a))])),
  )
  // ימי השהייה בבית ההחלמה (נבחרו בלוח) — רשימה, כי הימים אינם בהכרח רצופים.
  // ⚠️ רשומה ישנה נשמרה כ-from/to בלבד, ונפרשת כאן לרשימת הימים שבטווח.
  const [stayDates, setStayDates] = useState<Record<string, string[]>>(
    () => Object.fromEntries(aids.map(a => [a.id,
      a.recovery_stay_dates?.length ? [...a.recovery_stay_dates].sort() : datesInRange(a.recovery_stay_from, a.recovery_stay_to)])),
  )
  const [savingAmt, setSavingAmt] = useState<string | null>(null)
  const [editingAmt, setEditingAmt] = useState<Record<string, boolean>>({})
  // קובץ הקבלה + מצב נעילה של הרשומה
  const [receiptFile, setReceiptFile] = useState<Record<string, File | null>>({})
  // קישור ישיר לקובץ הקבלה — חלופה להעלאה פיזית (די באחד מהם)
  const [receiptLinkInput, setReceiptLinkInput] = useState<Record<string, string>>({})
  // ── מספר הקבלה ──
  // ⚠️ מזוהה אוטומטית מהקובץ (lib/receiptOcr) וממולא כהצעה בלבד. הנציג
  // רואה, מתקן אם צריך, ורק אז הוא נשמר — זיהוי אינו ודאי, ומספר שגוי
  // שנשמר בשקט גרוע ממספר חסר.
  const [receiptInput, setReceiptInput] = useState<Record<string, string>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_receipt_number ?? ''])),
  )
  /** סומן כזיהוי אוטומטי — כדי להציג לנציג שהמספר לא הוקלד בידיו. */
  const [receiptAuto, setReceiptAuto] = useState<Record<string, 'high' | 'low' | null>>({})
  const [receiptUrl, setReceiptUrl] = useState<Record<string, string | null>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.recovery_receipt_url ?? null])),
  )
  const [locked, setLocked] = useState<Record<string, boolean>>(
    () => Object.fromEntries(aids.map(a => [a.id, !!a.recovery_locked])),
  )
  const [editRequested, setEditRequested] = useState<Record<string, boolean>>(
    () => Object.fromEntries(aids.map(a => [a.id, !!a.recovery_edit_requested_at])),
  )
  const [uploadingReceipt, setUploadingReceipt] = useState<string | null>(null)
  const [uploadErr, setUploadErr] = useState<Record<string, string>>({})
  const [confirmAid, setConfirmAid] = useState<string | null>(null)
  const [missingModal, setMissingModal] = useState<{ id: string; fields: string[] } | null>(null)
  const [requesting, setRequesting] = useState<string | null>(null)
  // ─── תשלום משלים ───────────────────────────────────────────────────────────
  // המקרה: יולדת תכננה לילה אחד, נגבו 1,220₪, ובפועל נשארה שני לילות. עד כה
  // הרשומה הייתה נעולה והקבלה נדרסת, ולכן לא הייתה דרך לגבות את ההפרש.
  const [topupAid, setTopupAid] = useState<string | null>(null)
  const [topupAmount, setTopupAmount] = useState('')
  const [topupNights, setTopupNights] = useState('')
  const [topupNote, setTopupNote] = useState('')
  const [topupFileUrl, setTopupFileUrl] = useState<string | null>(null)
  const [topupLink, setTopupLink] = useState('')
  const [topupBusy, setTopupBusy] = useState(false)
  const [topupErr, setTopupErr] = useState('')
  const [receipts, setReceipts] = useState<Record<string, Receipt[]>>(
    () => Object.fromEntries(aids.map(a => [a.id, a.receipts ?? []])),
  )

  const uploadReceipt = async (aidId: string, file: File) => {
    setUploadingReceipt(aidId)
    setUploadErr(m => ({ ...m, [aidId]: '' }))
    try {
      const fd = new FormData()
      fd.append('home', home); fd.append('aidId', aidId); fd.append('file', file)
      const r = await fetch('/api/portal/recovery-receipt', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({}))
      if (r.ok && d.url) {
        setReceiptUrl(m => ({ ...m, [aidId]: d.url }))
        setReceiptFile(m => ({ ...m, [aidId]: file }))
        // ⚠️ המספר שזוהה ממלא את השדה **אם הוא ריק**. הקלדה ידנית קודמת
        // גוברת תמיד — הזיהוי אינו ודאי, ואסור לו לדרוס מה שאדם הזין.
        if (d.receiptNumber) {
          setReceiptInput(m => (m[aidId] ? m : { ...m, [aidId]: String(d.receiptNumber) }))
          setReceiptAuto(m => ({ ...m, [aidId]: d.receiptConfidence ?? 'low' }))
        }
      } else {
        // כשל העלאה — מציגים סיבה במקום להשאיר את הנציג תקוע בלי משוב
        setUploadErr(m => ({ ...m, [aidId]: d.error || 'העלאת הקובץ נכשלה — נסו שוב' }))
      }
    } catch {
      setUploadErr(m => ({ ...m, [aidId]: 'שגיאת רשת בהעלאת הקובץ — נסו שוב' }))
    } finally {
      setUploadingReceipt(null)
    }
  }

  // ייבוא קבלה מקישור: השרת מוריד את הקובץ ושומר אותו אצלנו, ומחזיר את
  // הכתובת הפנימית. כך הקבלה נמצאת בכרטסת הלידה ולא תלויה בשרת חיצוני.
  const importReceiptLink = async (aidId: string, link: string): Promise<string | null> => {
    setUploadingReceipt(aidId)
    setUploadErr(m => ({ ...m, [aidId]: '' }))
    try {
      const fd = new FormData()
      fd.append('home', home); fd.append('aidId', aidId); fd.append('link', link)
      const r = await fetch('/api/portal/recovery-receipt', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({}))
      if (r.ok && d.url) {
        setReceiptUrl(m => ({ ...m, [aidId]: d.url }))
        // ⚠️ אותו טיפול כמו בהעלאה — הזיהוי חל גם על קובץ שהגיע מקישור.
        if (d.receiptNumber) {
          setReceiptInput(m => (m[aidId] ? m : { ...m, [aidId]: String(d.receiptNumber) }))
          setReceiptAuto(m => ({ ...m, [aidId]: d.receiptConfidence ?? 'low' }))
        }
        return d.url as string
      }
      setUploadErr(m => ({ ...m, [aidId]: d.error || 'לא ניתן להוריד את הקובץ מהקישור' }))
      return null
    } catch {
      setUploadErr(m => ({ ...m, [aidId]: 'שגיאת רשת בהורדת הקובץ מהקישור' }))
      return null
    } finally {
      setUploadingReceipt(null)
    }
  }

  // רשימת השדות החסרים — להצגה בחלונית התראה כשלוחצים "אישור ושליחה" והטופס לא מלא
  const missingFields = (aidId: string) => {
    const missing: string[] = []
    const amt = Number(amountInput[aidId])
    if (!(Number.isFinite(amt) && amt > 0)) missing.push('סכום שמומש')
    if (!(stayDates[aidId]?.length)) missing.push('תאריכי השהייה בלוח')
    // מספר הקבלה אינו נדרש עוד — הקבלה עצמה מצורפת והמספר מופיע עליה
    // ⚠️ קישור שהוקלד ועדיין לא יובא נחשב תקין. קודם נבדק receiptUrl בלבד,
    // והוא מתעדכן ב-onBlur של שדה הקישור — אך React מחיל את העדכון *אחרי*
    // שמטפל הלחיצה כבר רץ. לכן נציג שהדביק קישור ולחץ מיד "אישור ושליחה"
    // קיבל "חסרים פרטים: קובץ קבלה" למרות שמילא הכל, ולא יכול היה להתקדם.
    // ⚠️ דרך extractUrl ולא בדיקת "כל המחרוזת היא כתובת": הנציג מדביק את
    // ההודעה המלאה, ובדיקה נוקשה סימנה "חסר קובץ קבלה" למרות שהקישור בפנים.
    const typedLink = extractUrl(receiptLinkInput[aidId] ?? '')
    const hasReceipt = !!receiptUrl[aidId] || /^https?:\/\//i.test(typedLink)
    if (!hasReceipt) missing.push('קובץ קבלה')
    return missing
  }
  // כל השדות חובה: סכום חיובי, טווח שהייה, וקובץ קבלה שהועלה
  const canSubmit = (aidId: string) => missingFields(aidId).length === 0

  const sendAmount = async (aidId: string) => {
    if (!canSubmit(aidId)) return
    setSavingAmt(aidId)
    try {
      const r = await fetch('/api/portal/recovery-amount', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          home, aidId,
          amount: Number(amountInput[aidId]),
          // מספר הימים = מספר הימים שסומנו בלוח (לא בהכרח רצופים)
          nights: stayDates[aidId]?.length ? String(stayDates[aidId].length) : nightsInput[aidId],
          stayDates: stayDates[aidId] ?? [],
          stayFrom: stayDates[aidId]?.[0] ?? null,
          stayTo: stayDates[aidId]?.[stayDates[aidId].length - 1] ?? null,
          // קישור ישיר לקבלה (אם הוזן במקום העלאת קובץ) — ה-backend ישמור אותו
          receiptUrl: receiptUrl[aidId] ?? null,
          // מספר הקבלה — מזוהה אוטומטית ונערך ידנית. ⚠️ אינו חובה: הקובץ
          // הוא הראיה, והמספר הוא נוחות לאיתור בהנהלת החשבונות.
          receiptNumber: receiptInput[aidId]?.trim() || undefined,
        }),
      })
      if (r.ok) {
        setAmountStatus(m => ({ ...m, [aidId]: 'executed' }))
        setLocked(m => ({ ...m, [aidId]: true }))
        setEditingAmt(m => ({ ...m, [aidId]: false }))
        setConfirmAid(null)
      }
    } catch { /* נסיון חוזר אפשרי */ }
    setSavingAmt(null)
  }

  const requestEdit = async (aidId: string) => {
    setRequesting(aidId)
    try {
      const r = await fetch('/api/portal/recovery-request-edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ home, aidId }),
      })
      if (r.ok) setEditRequested(m => ({ ...m, [aidId]: true }))
    } catch { /* התעלם */ }
    setRequesting(null)
  }

  // פתיחת חלונית התשלום המשלים — מאפסת את השדות מהפעם הקודמת
  const openTopup = (aidId: string) => {
    setTopupAid(aidId); setTopupAmount(''); setTopupNights(''); setTopupNote('')
    setTopupFileUrl(null); setTopupLink(''); setTopupErr('')
  }

  // העלאת הקבלה המשלימה. topup=1 מונע מהשרת לדרוס את הקבלה המקורית.
  const uploadTopupReceipt = async (aidId: string, source: File | string) => {
    setTopupBusy(true); setTopupErr('')
    try {
      const fd = new FormData()
      fd.append('home', home); fd.append('aidId', aidId); fd.append('topup', '1')
      if (typeof source === 'string') fd.append('link', source); else fd.append('file', source)
      const r = await fetch('/api/portal/recovery-receipt', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({}))
      if (r.ok && d.url) { setTopupFileUrl(d.url); return d.url as string }
      setTopupErr(d.error || 'העלאת הקבלה נכשלה — נסו שוב')
      return null
    } catch {
      setTopupErr('שגיאת רשת בהעלאת הקבלה')
      return null
    } finally { setTopupBusy(false) }
  }

  const sendTopup = async (aidId: string) => {
    const amt = Number(topupAmount)
    if (!Number.isFinite(amt) || amt <= 0) { setTopupErr('יש להזין את סכום ההפרש'); return }
    // קישור שהודבק ועדיין לא יובא — מייבאים כאן, לפני השליחה
    let url = topupFileUrl
    if (!url) {
      const typed = extractUrl(topupLink)
      if (/^https?:\/\//i.test(typed)) url = await uploadTopupReceipt(aidId, typed)
    }
    if (!url) { setTopupErr('יש לצרף קובץ קבלה עבור התשלום המשלים'); return }

    setTopupBusy(true); setTopupErr('')
    try {
      const r = await fetch('/api/portal/recovery-topup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          home, aidId, amount: amt,
          nights: topupNights === '' ? null : Number(topupNights),
          note: topupNote, receiptUrl: url,
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setTopupErr(d.error || 'שמירת התשלום המשלים נכשלה'); return }
      // עדכון מיידי בממשק — הסכום המצטבר שהשרת החזיר
      setAmountInput(m => ({ ...m, [aidId]: String(d.total) }))
      if (d.nights) setNightsInput(m => ({ ...m, [aidId]: String(d.nights) }))
      setReceipts(m => ({
        ...m,
        [aidId]: [...(m[aidId] ?? []), {
          id: `tmp-${Date.now()}`, url: url!, amount: amt,
          nights: topupNights === '' ? null : Number(topupNights),
          note: topupNote || null, created_at: new Date().toISOString(),
        }],
      }))
      setTopupAid(null)
    } catch {
      setTopupErr('שגיאת רשת — נסו שוב')
    } finally { setTopupBusy(false) }
  }
  const markArrived = async (aidId: string, value: boolean | null) => {
    const prev = arrived[aidId] ?? null
    // סימון "הגיעה" פותח אוטומטית את הטופס (סכום/לוח/קבלה) — כדי שאפשר למלא מיד
    if (value === true) setExpandedId(aidId)
    setArrived(m => ({ ...m, [aidId]: value })); setSavingId(aidId)
    try {
      const r = await fetch('/api/portal/arrived', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ home, aidId, arrived: value }),
      })
      if (!r.ok) setArrived(m => ({ ...m, [aidId]: prev }))
    } catch { setArrived(m => ({ ...m, [aidId]: prev })) }
    setSavingId(null)
  }

  useEffect(() => {
    fetch('/api/portal/hebrewdate')
      .then(r => r.json())
      .then(d => setHebrewInfo(d))
      .catch(() => {})
  }, [])

  const matchArrived = (id: string) => {
    if (arrivedFilter === 'all') return true
    const a = arrived[id] ?? null
    const completed = (amountStatus[id] ?? null) === 'executed'
    if (arrivedFilter === 'arrived') return completed          // "הגיעו" = הושלמו ואושרו
    if (arrivedFilter === 'not') return a === false
    return !completed && a !== false                            // ממתין = טרם הושלם (כולל שסומן "הגיעה" אך לא מולא)
  }
  // "הגיעה" נספרת ומסומנת כגמורה רק אחרי השלמת הפרטים ואישור (executed).
  // סימון "הגיעה" לבדו, בלי מילוי, אינו נחשב עדיין — הוא במצב ממתין.
  // ⚠️ מוגדר לפני filtered: ה-useMemo רץ מיד ומשתמש בו דרך attnMatch.
  const isCompleted = (id: string) => (amountStatus[id] ?? null) === 'executed'

  // ── "דורש תשומת לב" ──
  // מסתיימות השבוע (וטרם הושלמו) · נרשמו להן לילות מחוץ לזכאות · אושרו היום.
  const hasOutside = (a: Aid) => {
    const o = nightsOutside(stayDates[a.id] ?? [], elOf(a))
    return o.before.length + o.after.length > 0
  }
  const attnMatch = (a: Aid, k: NonNullable<typeof attn>) => {
    if (k === 'soon') return stateOf(a).tone === 'soon' && !isCompleted(a.id) && (arrived[a.id] ?? null) !== false
    if (k === 'outside') return hasOutside(a)
    return stateOf(a).tone === 'new'
  }
  const attnList = (k: NonNullable<typeof attn>) => aids.filter(a => attnMatch(a, k))

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    // 🔴 סדר ברירת המחדל: מי שהזכאות שלה נגמרת ראשונה — למעלה. מיון בכותרת גובר.
    const byEnd = (a: Aid, b: Aid) => (elOf(a).end ?? '9999').localeCompare(elOf(b).end ?? '9999')
    return [...aids].sort(byEnd).filter(a => {
      if (attn) return attnMatch(a, attn)
      if (!matchArrived(a.id)) return false
      if (!q) return true
      const m = a.beneficiary
      return [
        motherName(m), m?.spouse_id_number, babyNameLabel(a as AidNameFields).text,
        fmtDate(a.birth_date), a.card_number,
      ].filter(Boolean).join(' ').toLowerCase().includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aids, query, arrivedFilter, arrived, amountStatus, attn, stayDates])

  const counts = {
    all: aids.length,
    arrived: aids.filter(a => isCompleted(a.id)).length,
    not: aids.filter(a => (arrived[a.id] ?? null) === false).length,
    pending: aids.filter(a => !isCompleted(a.id) && (arrived[a.id] ?? null) !== false).length,
  }

  // תא "הגעה" — הפעולה עצמה: סימון ההגעה, המצב הנעול וטופס המילוי.
  // ⚠️ נשאר כאן ולא הועבר לרכיב נפרד: הוא נשען על עשרות פריטי state מקומיים.
  const arrivalCell = (aid: Aid) => {
    const a = arrived[aid.id] ?? null
    const saving = savingId === aid.id
    const status = amountStatus[aid.id] ?? null
    const editing = editingAmt[aid.id] ?? false
    const amountVal = Number(amountInput[aid.id])
    return (
      <>
    {status && !editing ? (
      <div className="flex flex-col items-start gap-1.5">
        <div className="inline-flex items-start gap-2 bg-[#e2f0ec] border border-[#bfe0d9] rounded-lg px-3 py-2">
          <Check size={15} className="text-[#0f6e63] flex-shrink-0 mt-0.5" />
          <span className="text-[13px] font-semibold text-[#0b564d] text-right leading-relaxed">
            היולדת מימשה את הזכאות בסכום {Number.isFinite(amountVal) ? `₪${amountVal.toLocaleString('he-IL')}` : ''}{nightsInput[aid.id] ? ` · ${nightsInput[aid.id]} לילות` : ''}
          </span>
        </div>
        {/* פירוט הקבלות — מוצג רק כשיש יותר מאחת, כלומר אחרי
            תשלום משלים. אחרת זה רעש על רשומה רגילה. */}
        {(receipts[aid.id]?.length ?? 0) > 1 && (
          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 max-w-xs">
            {receipts[aid.id].map((r, i) => (
              <a key={r.id} href={r.url} target="_blank" rel="noopener noreferrer"
                className="hover:text-indigo-600 underline decoration-dotted">
                קבלה {i + 1}: ₪{Number(r.amount).toLocaleString('he-IL')}
              </a>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          {status === 'rejected'
            ? <span className="text-xs font-medium text-red-600">נדחה</span>
            : <span className="text-xs font-medium text-green-600">בוצע ✓</span>}
          {/* ⚠️ הפעולה הראשית על רשומה נעולה היא "תיקון / תשלום
              משלים" — הוספת קבלה שמצטברת לחשבון. זה מחליף את
              "בקש תיקון", שרק שלח מייל והשאיר את בית ההחלמה נעול
              בלי דרך לגבות הפרש (המקרה: לילה שני שלא נגבה). */}
          {locked[aid.id]
            ? <button type="button" onClick={() => openTopup(aid.id)}
                className="inline-flex items-center gap-1 text-xs font-bold text-cyan-700 hover:text-cyan-900 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-lg px-2.5 py-1 transition-colors">
                <Plus size={12} /> תיקון / תשלום משלים
              </button>
            : <button type="button" onClick={() => setEditingAmt(mm => ({ ...mm, [aid.id]: true }))}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-800 underline">ערוך</button>}
        </div>
        {/* בקשת תיקון מלאה (שינוי הנתונים עצמם, לא הוספת סכום) —
            נשארת כמסלול משני למקרים שדורשים התערבות המשרד. */}
        {locked[aid.id] && (
          editRequested[aid.id] || requesting === aid.id
            ? <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600"><Lock size={11} /> בקשת תיקון נשלחה למשרד</span>
            : <button type="button" onClick={() => requestEdit(aid.id)}
                className="text-[11px] text-slate-400 hover:text-slate-600 underline">צריך לתקן פרטים אחרים?</button>
        )}
      </div>
    ) : (
      <div className={`flex flex-col items-stretch gap-1.5 ${saving ? 'opacity-50 pointer-events-none' : ''}`}>
       <div className="flex items-center gap-1.5">
        {/* "הגיעה" — כשמסומן אך טרם הושלם המילוי, הכפתור בצבע
            אמבר ("להשלמה"), לא ירוק. הירוק המלא ("בוצע ✓")
            מופיע רק אחרי מילוי כל הפרטים ואישור השליחה.
            ⚠️ במצב "להשלמה" הלחיצה פותחת/סוגרת את הטופס, וביטול הסימון
            עבר לקישור שמתחת — כדי שלחיצה לפתיחת הטופס לא תמחק את הסימון. */}
        <button type="button"
          onClick={() => a === true ? setExpandedId(prev => prev === aid.id ? null : aid.id) : markArrived(aid.id, true)}
          className={`flex-1 flex items-center justify-center gap-1.5 text-[13px] font-semibold px-2.5 min-h-10 whitespace-nowrap rounded-lg border transition-all active:scale-[.98] ${a === true ? 'bg-[#fff6e6] text-[#9a5600] border-[#efd3a2]' : 'bg-white text-[#3b4450] border-[#e5e0d5] hover:border-[#0f6e63] hover:text-[#0f6e63]'}`}>
          {a === true ? <><Clock size={14} /> להשלמה {expandedId === aid.id ? '▴' : '▾'}</> : <><Check size={14} /> הגיעה</>}
        </button>
        <button type="button" onClick={() => markArrived(aid.id, a === false ? null : false)}
          className={`flex-1 flex items-center justify-center gap-1.5 text-[13px] font-semibold px-2.5 min-h-10 whitespace-nowrap rounded-lg border transition-all active:scale-[.98] ${a === false ? 'bg-[#fbe8e6] text-[#b3261e] border-[#f1c9c5]' : 'bg-white text-[#3b4450] border-[#e5e0d5] hover:border-[#f1c9c5] hover:text-[#b3261e]'}`}>
          <X size={14} /> לא הגיעה
        </button>
       </div>
       {a === true && (
         <button type="button" onClick={() => markArrived(aid.id, null)}
           className="self-start text-[11px] text-[#6b7179] hover:text-[#b3261e] underline">ביטול סימון ההגעה</button>
       )}
      </div>
    )}
      </>
    )
  }
  // 🔴 "הגעה" נגזרת מ-state מקומי (arrived) ולא מהשורה, ולכן ה-value
  // שלה נבנה כאן. זו העמודה שעליה בית ההחלמה עובד — סינון "טרם סומנה"
  // הוא בדיוק רשימת העבודה שלו.
  const portalColumns = useMemo(
    () => COLUMNS.map(c => c.key === 'arrival'
      ? { ...c, value: (a: Aid) => (arrived[a.id] ?? null) ? 'סומנה הגעה' : 'טרם סומנה' }
      : c),
    [arrived],
  )

  // ⚠️ mode:'client' — כל היולדות נטענות בבת אחת, אין דפדוף בשרת.
  // 🔴 ה-hook מקבל את filtered (אחרי החיפוש) ולא את כל הרשימה.
  // ⚠️ מזהה חדש (v2): בעיצוב החדש שם התינוק עבר מתחת לשם היולדת ונוספו
  // עמודות. בחירה שמורה מהעיצוב הקודם הייתה מציגה את התינוק פעמיים.
  // עמודת "פרטים" הוסרה — לחיצה על השורה פותחת את חלון הפרטים.
  const tc = useTableColumns<ColKey, Aid>('portal-maternity-v2', portalColumns, {
    sortFilter: { mode: 'client', rows: filtered },
  })

  // התא של כל עמודה. "הגעה" נשאר כאן ולא הוצא החוצה כי הוא הפעולה עצמה —
  // סימון, טופס המילוי והמצב הנעול — ולא תצוגת נתון.
  const cell = (c: ColDef<ColKey>, aid: Aid) => {
    const m = aid.beneficiary
    switch (c.key) {
      case 'mother': {
        const nm = babyNameLabel(aid as AidNameFields)
        return (
          <span className="block text-right leading-snug">
            <b className={`block font-bold text-[15px] ${P.ink}`}>{motherName(m)}</b>
            <span className={`text-xs ${P.mut}`}>
              {nm.pending ? <span className="font-semibold text-amber-700">⏳ {nm.text}</span> : nm.text}
              {aid.is_twins && <span className="inline-block text-[11px] font-bold px-1.5 py-px rounded-full bg-[#e8eefc] text-[#2148b8] mr-1.5">תאומים</span>}
            </span>
          </span>
        )
      }
      case 'window': {
        const el = elOf(aid)
        return (
          <span className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
            <DateStack label="אושרה" iso={el.start} />
            <EligTrack el={el} nights={stayDates[aid.id] ?? []} tone={stateOf(aid).tone} />
            <DateStack label={el.extended ? 'הוארכה עד' : 'עד'} iso={el.end} align="end" accent={el.extended} />
          </span>
        )
      }
      case 'status': {
        const s = stateOf(aid)
        const o = nightsOutside(stayDates[aid.id] ?? [], elOf(aid))
        const out = o.before.length + o.after.length
        return (
          <span className="block text-right">
            <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${TONE_PILL[s.tone]}`}>
              <i className="w-1.5 h-1.5 rounded-full bg-current" />{s.label}
            </span>
            {out > 0
              ? <span className="block text-xs font-semibold text-[#b3261e] mt-1">{out === 1 ? 'לילה אחד' : `${out} לילות`} מחוץ לזכאות</span>
              : s.tone === 'soon' ? <span className={`block text-xs mt-1 ${P.mut}`}>מסתיימת השבוע</span>
              : s.left !== null && s.left >= 0 ? <span className={`block text-xs mt-1 ${P.mut}`}>עוד {s.left} ימים</span> : null}
          </span>
        )
      }
      case 'motherId': return <span className="font-mono text-slate-500 ltr-num">{m?.spouse_id_number ?? '—'}</span>
      case 'baby': {
        const nm = babyNameLabel(aid as AidNameFields)
        return (
          <span className="inline-flex flex-wrap items-center justify-center gap-1.5 text-slate-700">
            {nm.pending ? <span className="font-semibold text-amber-700">⏳ {nm.text}</span> : <span>{nm.text}</span>}
            {aid.is_twins && <span className="inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700"><Baby size={12} /> תאומים</span>}
          </span>
        )
      }
      case 'birthDate': return <span className="text-slate-600 ltr-num">{fmtDate(aid.birth_date)}</span>
      case 'days': return <span className="block text-right" title="ימי זכאות שאושרו לבית ההחלמה"><b className={`text-lg font-extrabold ltr-num ${P.ink}`}>{recoveryDays(aid)}</b> <span className={`text-xs ${P.mut}`}>ימים</span></span>
      case 'arrival': return arrivalCell(aid)
    }
  }

  // ── טופס ההגעה ──
  // הטופס פתוח רק כשסומן "הגיעה", השורה נפתחה, והרשומה טרם הוגשה (או בעריכה).
  const formOpen = (aid: Aid) => {
    const st = amountStatus[aid.id] ?? null
    return expandedId === aid.id && (arrived[aid.id] ?? null) === true && !(st && !(editingAmt[aid.id] ?? false))
  }
  // לחיצה על שורה פותחת את חלון הפרטים (תקופת הזכאות ולוח). הטופס נפתח
  // מכפתור "הגיעה · להשלמה" בעמודת ההגעה.
  const onRowClick = (aid: Aid) => setSelected(aid)
  // פס צבעוני בצד השורה: אדום = לילה מחוץ לזכאות, כתום = מסתיימת השבוע.
  const stripe = (aid: Aid) => hasOutside(aid) ? 'shadow-[inset_-3px_0_0_#b3261e]'
    : stateOf(aid).tone === 'soon' && !isCompleted(aid.id) ? 'shadow-[inset_-3px_0_0_#e3a24a]' : ''
  // ⚠️ אותו טופס בטבלה (מחשב) ובכרטיס (טלפון). מימין הלילות, משמאל הסכום והקבלה.
  const formPanel = (aid: Aid) => (
    <div className="grid md:grid-cols-[1.35fr_1fr] bg-white border border-[#e5e0d5] rounded-xl overflow-hidden text-right">
      <div className="p-4 md:border-l border-[#efebe3] flex flex-col gap-3">
        <div>
          <h4 className="text-[15px] font-extrabold text-[#1a2330]">באילו לילות היא שהתה?</h4>
          <p className="text-[12.5px] text-[#6b7179]">הימים הירוקים בלוח הם בתוך הזכאות, המקווקווים לפני יום האישור.</p>
        </div>
                              <div className="flex flex-col gap-1.5 text-right sm:col-span-2">
                                <span className="text-sm font-semibold text-slate-600">ימי השהייה בבית ההחלמה <span className="font-normal text-slate-400">(עד {recoveryDays(aid)} לילות)</span></span>
                                <RecoveryDatePicker
                                  maxDays={recoveryDays(aid)}
                                  eligStart={elOf(aid).start}
                                  eligEnd={elOf(aid).end}
                                  birth={ilDay(aid.birth_date)}
                                  dates={stayDates[aid.id] ?? []}
                                  lastDay={(() => { const e = recoveryWindowEnd(aid); return e ? e.toISOString().slice(0, 10) : null })()}
                                  onChange={ds => {
                                    setStayDates(mm => ({ ...mm, [aid.id]: ds }))
                                    setNightsInput(mm => ({ ...mm, [aid.id]: ds.length ? String(ds.length) : '' }))
                                  }}
                                />
                                <OutsideWarning el={elOf(aid)} dates={stayDates[aid.id] ?? []} />
                              </div>
                              
      </div>
      <div className="p-4 flex flex-col gap-3">
                              
                              <label className="flex flex-col gap-1.5 text-right">
                                <span className="text-sm font-semibold text-slate-600">סכום שמומש (₪)</span>
                                <div className="relative">
                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">₪</span>
                                  <input
                                    value={amountInput[aid.id] ?? ''}
                                    onChange={e => setAmountInput(mm => ({ ...mm, [aid.id]: e.target.value.replace(/[^\d.]/g, '') }))}
                                    inputMode="decimal" placeholder="0"
                                    className="w-full pr-8 pl-3 py-3 text-base text-center rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                                  />
                                </div>
                              </label>
                              
                              {/* ── מספר הקבלה ──
                                  ⚠️ מזוהה אוטומטית מהקובץ שהועלה וממולא כהצעה.
                                  מוצג לעריכה ולא נשמר בשקט: הזיהוי אינו ודאי,
                                  ומספר שגוי שנשמר בלי שאיש ראה אותו גרוע ממספר
                                  חסר. הקלדה ידנית גוברת תמיד. */}
                              <label className="flex flex-col gap-1.5 text-right">
                                <span className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                                  מספר קבלה
                                  {receiptAuto[aid.id] && (
                                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                      receiptAuto[aid.id] === 'high'
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}>
                                      {receiptAuto[aid.id] === 'high' ? 'זוהה מהקבלה' : 'זוהה — כדאי לוודא'}
                                    </span>
                                  )}
                                </span>
                                <input
                                  type="text" inputMode="numeric"
                                  value={receiptInput[aid.id] ?? ''}
                                  onChange={e => {
                                    setReceiptInput(m => ({ ...m, [aid.id]: e.target.value }))
                                    // עריכה ידנית מסירה את התווית — המספר כבר אינו "מזוהה".
                                    setReceiptAuto(m => ({ ...m, [aid.id]: null }))
                                  }}
                                  placeholder="יתמלא אוטומטית מהקבלה"
                                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                                />
                              </label>
                              <label className="flex flex-col gap-1.5 text-right">
                                <span className="text-sm font-semibold text-slate-600">קובץ קבלה (תמונה/PDF)</span>
                                <input
                                  type="file" accept="image/*,application/pdf"
                                  onChange={e => { const f = e.target.files?.[0]; if (f) uploadReceipt(aid.id, f); e.target.value = '' }}
                                  className="w-full text-sm file:ml-3 file:rounded-lg file:border-0 file:bg-emerald-100 file:px-4 file:py-2 file:text-emerald-700 file:font-semibold file:cursor-pointer"
                                />
                                {uploadingReceipt === aid.id
                                  ? <span className="text-xs text-slate-400">מעלה…</span>
                                  : receiptUrl[aid.id] && <span className="inline-flex items-center gap-1 text-xs text-emerald-600"><Check size={13} /> קובץ צורף</span>}
                                {uploadErr[aid.id] && (
                                  <span className="inline-flex items-center gap-1 text-xs text-rose-600"><AlertCircle size={13} /> {uploadErr[aid.id]}</span>
                                )}
                                {/* אפשרות חלופית — קישור ישיר לקובץ, במקום העלאה פיזית.
                                    די באחד מהשניים (העלאה או קישור) כדי להתקדם. */}
                                <div className="flex items-center gap-2 my-0.5">
                                  <span className="h-px flex-1 bg-slate-200" />
                                  <span className="text-[11px] text-slate-400">או הדביקו כאן את ההודעה עם הקישור</span>
                                  <span className="h-px flex-1 bg-slate-200" />
                                </div>
                                {/* ⚠️ textarea ו-type טקסט, לא input[type=url]: הנציגים מדביקים את
                                    ההודעה המלאה שקיבלו ("...מצורפת חשבונית מס קבלה בקישור https://…"),
                                    ושדה url דחה את זה כלא-תקין. הקישור נשלף מהטקסט. */}
                                <textarea
                                  rows={2}
                                  value={receiptLinkInput[aid.id] ?? ''}
                                  onChange={e => setReceiptLinkInput(mm => ({ ...mm, [aid.id]: e.target.value }))}
                                  placeholder="הדביקו את ההודעה כולה — נשלוף ממנה את הקישור אוטומטית"
                                  className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400 resize-none"
                                />
                                {/* מה בדיוק יימשך — כדי שלא יהיה צריך לנחש אם הזיהוי הצליח */}
                                {(() => {
                                  const pasted = receiptLinkInput[aid.id] ?? ''
                                  const found = extractUrl(pasted)
                                  const isLink = /^https?:\/\//i.test(found)
                                  if (!pasted.trim()) return null
                                  return (
                                    <>
                                      {isLink ? (
                                        <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 mt-1.5 break-all" dir="ltr">
                                          <span dir="rtl" className="font-semibold">הקישור שזוהה: </span>{found}
                                        </p>
                                      ) : (
                                        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1.5">
                                          לא זוהה קישור בטקסט שהודבק — ודאו שההודעה כוללת כתובת שמתחילה ב-http
                                        </p>
                                      )}
                                      {/* כפתור מפורש: מוריד את הקובץ מהקישור, שומר אותו אצלנו,
                                          ומציג תצוגה מקדימה כדי שהנציג יראה מה בדיוק צורף. */}
                                      <button type="button"
                                        onClick={() => { void importReceiptLink(aid.id, found) }}
                                        disabled={uploadingReceipt === aid.id || !isLink}
                                        className="w-full flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-40 rounded-xl py-2.5 mt-2">
                                        {uploadingReceipt === aid.id ? 'מוריד את הקובץ…' : 'עדכן קבלה'}
                                      </button>
                                    </>
                                  )
                                })()}
                                {/* תצוגה מקדימה של הקבלה ששמורה אצלנו */}
                                {receiptUrl[aid.id] && (
                                  <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/40 overflow-hidden">
                                    <p className="text-[11px] font-semibold text-emerald-700 px-3 py-1.5 flex items-center gap-1">
                                      <Check size={13} /> הקבלה נשמרה במערכת
                                    </p>
                                    <ReceiptPreview home={home} aidId={aid.id} url={receiptUrl[aid.id] as string} />
                                  </div>
                                )}
                              </label>
                              <button type="button"
                                onClick={async () => {
                                  // קישור שהוקלד וטרם יובא — מייבאים אותו עכשיו (הורדה ושמירה
                                  // אצלנו) לפני הבדיקה, כדי שהקבלה תגיע לכרטסת ולא תישאר חיצונית.
                                  const typedLink = extractUrl(receiptLinkInput[aid.id] ?? '')
                                  if (!receiptUrl[aid.id] && /^https?:\/\//i.test(typedLink)) {
                                    const stored = await importReceiptLink(aid.id, typedLink)
                                    if (!stored) return   // השגיאה כבר מוצגת ליד השדה
                                  }
                                  const missing = missingFields(aid.id)
                                  if (missing.length) setMissingModal({ id: aid.id, fields: missing })
                                  else setConfirmAid(aid.id)
                                }}
                                disabled={savingAmt === aid.id || uploadingReceipt === aid.id}
                                className="w-full flex items-center justify-center gap-1.5 text-base font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-xl py-3 mt-1">
                                אישור ושליחה
                              </button>
                            
      </div>
    </div>
  )

  return (
    <div className={`portal16 min-h-screen ${P.bg} ${P.ink}`} dir="rtl">
      {/* טיפוגרפיה נעימה וריווח נדיב — בלי font-size גלובלי שמנפח את הטבלה וגורם לגלישה */}
      <style>{`
        .portal16 { font-size: 15px; line-height: 1.55; }
        .portal16 table { font-size: 14px; }
        .portal16 thead th { padding-top: 11px; padding-bottom: 11px; background: #fbfaf7; border-bottom: 1px solid #e5e0d5; }
        .portal16 tbody td { padding-top: 15px; padding-bottom: 15px; vertical-align: middle; }
        .portal16 input, .portal16 textarea, .portal16 select { font-size: 16px; }
      `}</style>
      {selected && <DetailModal aid={selected} nights={stayDates[selected.id] ?? []} onClose={() => setSelected(null)} />}

      {/* חלונית התראה — מה חסר להשלמה לפני שליחה */}
      {missingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
          onClick={() => setMissingModal(null)}>
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden"
            style={{ animation: 'pop-in 0.2s ease-out' }} onClick={e => e.stopPropagation()}>
            <div className="bg-rose-500 px-5 py-4 text-white flex items-start gap-3">
              <AlertCircle size={22} className="flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-base">חסרים פרטים להשלמה</p>
                <p className="text-rose-50 text-xs mt-1">יש למלא את כל השדות הבאים לפני השליחה:</p>
              </div>
            </div>
            <ul className="p-5 space-y-2">
              {missingModal.fields.map(f => (
                <li key={f} className="flex items-center gap-2 text-sm text-slate-700">
                  <X size={15} className="text-rose-500 flex-shrink-0" /> {f}
                </li>
              ))}
            </ul>
            <div className="p-4 border-t border-slate-100">
              <button onClick={() => setMissingModal(null)}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-sm">הבנתי, אשלים</button>
            </div>
          </div>
        </div>
      )}

      {/* חלונית תשלום משלים — הוספת קבלה לרשומה שכבר הוגשה ונעולה.
          הסכום מצטבר לחשבון היולדת מיד, והמשרד מקבל התראה. */}
      {topupAid && (() => {
        const a = aids.find(x => x.id === topupAid); if (!a) return null
        const current = Number(amountInput[a.id]) || 0
        const add = Number(topupAmount) || 0
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => !topupBusy && setTopupAid(null)}>
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden max-h-[90vh] overflow-y-auto"
              style={{ animation: 'pop-in 0.2s ease-out' }} onClick={e => e.stopPropagation()}>
              <div className="bg-cyan-600 px-5 py-4 text-white flex items-start gap-3">
                <Plus size={22} className="flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-base">תשלום משלים</p>
                  <p className="text-cyan-50 text-xs mt-1 leading-relaxed">
                    השהייה התארכה או נגבה סכום חסר? הוסיפו כאן את ההפרש בצירוף קבלה. הסכום יצטבר לחשבון היולדת.
                  </p>
                </div>
              </div>
              <div className="p-5 space-y-4">
                <div className="bg-slate-50 rounded-xl p-3 text-sm space-y-1.5">
                  <div className="flex justify-between"><span className="text-slate-500">יולדת</span><span className="font-semibold text-slate-800">{motherName(a.beneficiary)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">נגבה עד כה</span><span className="font-semibold text-slate-800">₪{current.toLocaleString('he-IL')}</span></div>
                  {add > 0 && (
                    <div className="flex justify-between border-t border-slate-200 pt-1.5 mt-1.5">
                      <span className="text-cyan-700 font-semibold">סה״כ אחרי התוספת</span>
                      <span className="font-bold text-cyan-700">₪{(current + add).toLocaleString('he-IL')}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">סכום ההפרש לגבייה <span className="text-rose-500">*</span></label>
                  <input type="text" inputMode="decimal" value={topupAmount}
                    onChange={e => setTopupAmount(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder="לדוגמה: 220"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-300" />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">לילות נוספים <span className="text-slate-400 font-normal">(אם התווספו)</span></label>
                  <input type="text" inputMode="numeric" value={topupNights}
                    onChange={e => setTopupNights(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="לדוגמה: 1"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-300" />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">קובץ קבלה <span className="text-rose-500">*</span></label>
                  {topupFileUrl ? (
                    <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2.5">
                      <Check size={16} className="text-emerald-600" />
                      <span className="text-sm text-emerald-800 font-medium flex-1">הקבלה צורפה</span>
                      <button type="button" onClick={() => { setTopupFileUrl(null); setTopupLink('') }}
                        className="text-xs text-slate-500 hover:text-rose-600 underline">החלף</button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <input type="file" accept="image/*,application/pdf" disabled={topupBusy}
                        onChange={e => { const f = e.target.files?.[0]; if (f) uploadTopupReceipt(a.id, f) }}
                        className="w-full text-sm file:ml-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-cyan-50 file:text-cyan-700 file:font-semibold file:text-xs" />
                      <p className="text-[11px] text-slate-400 text-center">או הדביקו קישור ישיר לקבלה</p>
                      <textarea value={topupLink} onChange={e => setTopupLink(e.target.value)} rows={2}
                        placeholder="הדביקו כאן קישור..." disabled={topupBusy}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-300" />
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">הערה למשרד <span className="text-slate-400 font-normal">(לא חובה)</span></label>
                  <textarea value={topupNote} onChange={e => setTopupNote(e.target.value)} rows={2}
                    placeholder="לדוגמה: היולדת האריכה את השהייה ללילה נוסף"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-300" />
                </div>

                {topupErr && (
                  <p className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{topupErr}</p>
                )}
              </div>
              <div className="flex gap-2 p-4 border-t border-slate-100 sticky bottom-0 bg-white">
                <button onClick={() => setTopupAid(null)} disabled={topupBusy}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 disabled:opacity-40">ביטול</button>
                <button onClick={() => sendTopup(a.id)} disabled={topupBusy}
                  className="flex-1 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-sm disabled:opacity-40">
                  {topupBusy ? '...' : 'שליחת התשלום המשלים'}</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* חלונית אימות סופי — "בדוק פעמיים לפני שליחה". לאחר אישור הרשומה ננעלת. */}
      {confirmAid && (() => {
        const a = filtered.find(x => x.id === confirmAid); if (!a) return null
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => setConfirmAid(null)}>
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden"
              style={{ animation: 'pop-in 0.2s ease-out' }} onClick={e => e.stopPropagation()}>
              <div className="bg-amber-500 px-5 py-4 text-white flex items-start gap-3">
                <AlertCircle size={22} className="flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-base">אישור סופי — נא לוודא את נכונות הפרטים</p>
                  <p className="text-amber-50 text-xs mt-1 leading-relaxed">נא לעבור בעיון על כל הפרטים ולוודא את נכונותם. לאחר האישור לא ניתן יהיה לערוך את הנתונים.</p>
                </div>
              </div>
              <div className="p-5 space-y-2.5 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">יולדת</span><span className="font-semibold text-slate-800">{motherName(a.beneficiary)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">סכום שמומש</span><span className="font-semibold text-slate-800">₪{Number(amountInput[a.id]).toLocaleString('he-IL')}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">מספר לילות</span><span className="font-semibold text-slate-800">{nightsInput[a.id]}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">קובץ קבלה</span><span className="font-semibold text-emerald-600">{receiptUrl[a.id] ? 'צורף ✓' : '—'}</span></div>
                {/* ⚠️ אזהרה בלבד: השליחה לא נחסמת והסכום לא משתנה (החלטת שלמה 21.12). */}
                <div className="pt-1"><OutsideWarning el={elOf(a)} dates={stayDates[a.id] ?? []} /></div>
              </div>
              <div className="flex gap-2 p-4 border-t border-slate-100">
                <button onClick={() => setConfirmAid(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50">חזור לתיקון</button>
                <button onClick={() => sendAmount(a.id)} disabled={savingAmt === a.id}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-40">
                  {savingAmt === a.id ? '...' : 'אני מאשר/ת ושולח/ת'}</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Top bar */}
      <div className={`bg-white border-b ${P.line} sticky top-0 z-10`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-7 py-3 flex items-center gap-3.5">
          <div className="w-10 h-10 overflow-hidden flex-shrink-0 flex items-center justify-center">
            {logoErr
              ? <Building2 size={22} className="text-[#0f6e63]" />
              : <img src="/logo.png" alt="לוגו" className="w-full h-full object-contain" onError={() => setLogoErr(true)} />}
          </div>
          <div className="flex-1 min-w-0">
            <p className={`text-xs leading-none ${P.mut}`}>היכל החתם סופר · עזר יולדות</p>
            <h1 className="text-lg font-extrabold truncate mt-0.5">{home}</h1>
          </div>
          <div className="text-left flex-shrink-0 hidden sm:block leading-snug">
            <p className="text-[15px] font-bold">
              {format(today, 'EEEE', { locale: he })}{hebrewInfo?.hebrewDate ? `, ${hebrewInfo.hebrewDate}` : ''}
            </p>
            <p className={`text-xs ${P.mut}`}>
              <span className="ltr-num">{format(today, 'dd/MM/yyyy')}</span>
              {hebrewInfo?.parasha && <> · {hebrewInfo.parasha}</>}
            </p>
          </div>
          <button onClick={onLogout}
            className={`flex-shrink-0 inline-flex items-center gap-1.5 text-[13px] font-semibold ${P.mut} hover:text-[#b3261e] border ${P.line} hover:border-[#f0c4c0] rounded-lg px-3 min-h-10 transition-colors`}>
            <LogOut size={14} /> <span className="max-sm:hidden">התנתקות</span>
          </button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-3.5 sm:px-7 py-5 space-y-3.5">
        {/* ── דורש תשומת לב ── לחיצה מסננת; לחיצה נוספת מבטלת. */}
        {(() => {
          const items = [
            { k: 'soon' as const, label: 'מסתיימות השבוע', tone: 'text-[#9a5600]',
              list: attnList('soon'), line: (xs: Aid[]) => xs.slice(0, 3).map(x => `${x.beneficiary?.family_name ?? motherName(x.beneficiary)} (${fmtIsoShort(elOf(x).end!)})`).join(' · ') },
            { k: 'outside' as const, label: 'לילות מחוץ לזכאות', tone: 'text-[#b3261e]',
              list: attnList('outside'), line: (xs: Aid[]) => xs.slice(0, 3).map(x => x.beneficiary?.family_name ?? motherName(x.beneficiary)).join(' · ') },
            { k: 'today' as const, label: 'אושרו היום', tone: 'text-[#2148b8]',
              list: attnList('today'), line: (xs: Aid[]) => xs.slice(0, 3).map(x => `${motherName(x.beneficiary)} · עד ${fmtIsoShort(elOf(x).end!)}`).join(' · ') },
          ]
          return (
            <div className={`grid grid-cols-3 sm:grid-cols-[auto_1fr_1fr_1fr] bg-white border ${P.line} rounded-xl overflow-hidden`}>
              <div className="col-span-3 sm:col-span-1 bg-[#1a2330] text-white px-4 py-2.5 sm:py-3 flex sm:flex-col sm:justify-center items-baseline sm:items-start gap-2 sm:gap-0 sm:min-w-[150px]">
                <b className="text-base font-extrabold leading-tight">דורש תשומת לב</b>
                <span className="text-xs text-[#b9c1cb]">{attn ? 'לחצו שוב לביטול הסינון' : 'לחיצה מסננת את הרשימה'}</span>
              </div>
              {items.map(it => {
                const on = attn === it.k
                return (
                  <button key={it.k} type="button" onClick={() => setAttn(on ? null : it.k)} aria-pressed={on}
                    className={`text-right px-3 sm:px-4 py-2.5 sm:py-3 min-h-16 flex flex-col sm:flex-row items-start sm:items-center gap-1 sm:gap-3 border-t sm:border-t-0 sm:border-r ${P.line2} transition-colors ${on ? 'bg-[#f3f0e8] shadow-[inset_0_-3px_0_#1a2330]' : 'hover:bg-[#fbfaf7]'}`}>
                    <span className={`text-[26px] sm:text-[28px] font-black leading-none ltr-num ${it.list.length ? it.tone : 'text-[#c3c0b8]'}`}>{it.list.length}</span>
                    <span className="min-w-0">
                      <span className={`block text-xs font-bold ${it.list.length ? it.tone : P.mut}`}>{it.label}</span>
                      {it.list.length > 0 && <span className="hidden sm:block text-[13px] text-[#3b4450] truncate">{it.line(it.list)}</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          )
        })()}

        {/* חיפוש + סינון לפי הגעה */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 basis-64">
            <Search size={15} className={`absolute top-1/2 -translate-y-1/2 right-3.5 ${P.mut} pointer-events-none`} />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="חיפוש לפי שם, ת״ז או שם התינוק"
              className={`w-full pr-10 pl-4 min-h-11 text-sm rounded-xl border ${P.line} bg-white focus:outline-none focus:ring-2 focus:ring-[#0f6e63]/30 focus:border-[#0f6e63] transition-all`}
            />
          </div>
          <div className={`flex w-full sm:w-auto bg-white border ${P.line} rounded-xl p-[3px]`}>
            {([
              { key: 'all', label: 'הכול', count: counts.all },
              // "טרם סומנו" מיד אחרי "הכול" — אלה שמחכים לטיפול (ברירת המחדל בכניסה)
              { key: 'pending', label: 'טרם סומנו', count: counts.pending },
              { key: 'arrived', label: 'הגיעו', count: counts.arrived },
              { key: 'not', label: 'לא הגיעו', count: counts.not },
            ] as const).map(c => {
              const active = !attn && arrivedFilter === c.key
              return (
                <button key={c.key} type="button" onClick={() => { setAttn(null); setArrivedFilter(c.key) }} aria-pressed={active}
                  className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-2 sm:px-3.5 min-h-[38px] rounded-lg text-[13px] font-semibold whitespace-nowrap transition-colors ${active ? 'bg-[#1a2330] text-white' : `${P.mut} hover:text-[#1a2330]`}`}>
                  {c.label} <span className={`font-extrabold ${active ? 'text-white' : P.ink}`}>{c.count}</span>
                </button>
              )
            })}
          </div>
        </div>
        {attn && (
          <p className={`text-[13px] ${P.mut}`}>
            מוצגות רק {attn === 'soon' ? 'יולדות שהזכאות שלהן מסתיימת השבוע' : attn === 'outside' ? 'יולדות שנרשמו להן לילות מחוץ לזכאות' : 'יולדות שאושרו היום'}.{' '}
            <button type="button" onClick={() => setAttn(null)} className="font-semibold text-[#0f6e63] underline">הצגת כל הרשימה</button>
          </p>
        )}

        {/* Table / empty */}
        {filtered.length === 0 ? (
          <div className={`bg-white rounded-xl border ${P.line} p-12 text-center`}>
            <Baby size={40} className="mx-auto text-[#c3c0b8] mb-3" />
            <p className={`${P.mut} font-medium`}>{query ? 'לא נמצאו תוצאות לחיפוש' : attn ? 'אין יולדות במצב הזה כרגע' : 'אין יולדות פעילות כרגע'}</p>
          </div>
        ) : (
          <>
          {/* ── מחשב: טבלה ── */}
          <div className={`hidden md:block bg-white rounded-xl border ${P.line} overflow-hidden`}>
            <div className="flex flex-col gap-2 px-4 py-2.5">{tc.picker}{tc.activeFilters}</div>
            {/* ⚠️ בלי overflow-x — הכלל: אין גלילה לרוחב בשום טבלה. בנייד
                מוצגים כרטיסים במקום הטבלה. */}
            <div className="w-full">
              <table className="w-full text-sm text-right" style={tc.rt.tableStyle}>
                <colgroup>{tc.rt.cols}</colgroup>
                <thead>
                  <tr>
                    {/* כותרת אחידה לכל המערכת — מיון, סינון וגרירת רוחב. */}
                    {tc.shown.map((c, i) => tc.th(c, i))}
                  </tr>
                </thead>
                <tbody>
                  {/* 🔴 tc.rows ולא filtered — אחרת המיון והסינון בכותרת
                      לא היו משפיעים על מה שמוצג בפועל. */}
                  {tc.rows.map(aid => {
                    const showForm = formOpen(aid)
                    return (
                      <Fragment key={aid.id}>
                      <tr className={`cursor-pointer transition-colors hover:bg-[#fcfbf8] ${showForm ? 'bg-[#fbfaf6]' : ''} [&>td]:border-b [&>td]:border-[#efebe3] ${showForm ? '[&>td]:border-transparent' : ''}`}
                        onClick={() => onRowClick(aid)}>
                        {tc.shown.map((c, i) => (
                          <td key={c.key} className={`px-4 ${tc.cellClass(c)} ${i === 0 ? stripe(aid) : ''}`}
                            // ⚠️ עצירת ההתפשטות רק על עמודת ההגעה: לחיצה על שורה
                            // פותחת את הפרטים, אך הכפתורים בעמודה הזו הם הפעולה עצמה.
                            onClick={c.key === 'arrival' ? (e => e.stopPropagation()) : undefined}>
                            {cell(c, aid)}
                          </td>
                        ))}
                      </tr>

                      {/* שורת טופס מלאה-רוחב — כך עמודות הנתונים נשארות מיושרות וקצרות */}
                      {showForm && (
                        <tr className="bg-[#fbfaf6]" onClick={e => e.stopPropagation()}>
                          <td colSpan={tc.shown.length} className="px-4 pb-5 pt-0 border-b border-[#e5e0d5]">
                            {formPanel(aid)}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── טלפון: כרטיסים ── אותם תאים ואותו טופס, בלי טבלה רחבה. */}
          <div className="md:hidden space-y-2.5">
            {tc.rows.map(aid => {
              const showForm = formOpen(aid)
              const colOf = (k: ColKey) => COLUMNS.find(c => c.key === k)!
              return (
                <div key={aid.id} className={`bg-white border ${P.line} rounded-xl overflow-hidden ${stripe(aid)}`}>
                  <div className="p-3.5 grid grid-cols-[1fr_auto] gap-3 cursor-pointer" onClick={() => onRowClick(aid)}>
                    <div>{cell(colOf('mother'), aid)}</div>
                    <div>{cell(colOf('days'), aid)}</div>
                    <div className="col-span-2">{cell(colOf('window'), aid)}</div>
                    <div className="col-span-2">{cell(colOf('status'), aid)}</div>
                    <div className="col-span-2" onClick={e => e.stopPropagation()}>{arrivalCell(aid)}</div>
                  </div>
                  {showForm && <div className={`border-t ${P.line2} bg-[#fbfaf6] p-2.5`}>{formPanel(aid)}</div>}
                </div>
              )
            })}
          </div>
          </>
        )}

        <p className="text-center text-xs text-slate-400 pb-4">
          מערכת ניהול היכל החתם סופר · לשימוש פנימי בלבד
        </p>
      </div>
    </div>
  )
}

// ─── Main App ─────────────────────────────────────────────────────────────────
// הדלי פרטי, ולכן הקבלה נטענת דרך השרת (אימות פורטל) ולא מהכתובת הציבורית.
function ReceiptPreview({ home, aidId, url }: { home: string; aidId: string; url: string }) {
  const api = `/api/portal/recovery-receipt?home=${encodeURIComponent(home)}&aidId=${encodeURIComponent(aidId)}&u=${encodeURIComponent(url)}`
  const isPdf = /\.pdf(\?|#|$)/i.test(url)
  const [img, setImg] = useState<{ key: string; src: string; err: boolean } | null>(null)
  useEffect(() => {
    if (isPdf) return
    let alive = true
    ;(async () => {
      try {
        const r = await fetch(api, { credentials: 'same-origin' })
        const d = await r.json()
        if (!r.ok || !d.data) throw new Error()
        const bin = atob(d.data)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        if (d.enc === DOC_CIPHER_ID) scrambleBytes(bytes)
        if (alive) setImg({ key: api, src: URL.createObjectURL(new Blob([bytes], { type: d.contentType })), err: false })
      } catch {
        if (alive) setImg({ key: api, src: '', err: true })
      }
    })()
    return () => { alive = false }
  }, [api, isPdf])
  if (isPdf) return <PdfCanvasView url={api} asData maxPages={1} className="w-full max-h-64 overflow-hidden bg-white" />
  if (!img || img.key !== api) return <p className="text-xs text-slate-400 p-4 text-center">טוען את הקבלה...</p>
  if (img.err) return <p className="text-xs text-slate-500 p-4 text-center">לא ניתן להציג את הקבלה כאן, אך היא נשמרה</p>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={img.src} alt="קבלה" className="w-full max-h-64 object-contain bg-white" />
}

export default function PortalApp({ home }: { home: string }) {
  const [state, setState] = useState<'loading' | 'login' | 'data'>('loading')
  const [aids, setAids] = useState<Aid[]>([])

  const fetchData = async () => {
    try {
      const res = await fetch(`/api/portal/data?home=${encodeURIComponent(home)}`)
      if (res.status === 401) { setState('login'); return }
      if (!res.ok) { setState('login'); return }
      const json = await res.json()
      setAids(json.aids ?? [])
      setState('data')
    } catch {
      setState('login')
    }
  }

  useEffect(() => { fetchData() }, [])

  if (state === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-sky-50 to-indigo-50">
        <div className="text-center text-slate-400">
          <div className="w-8 h-8 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm">טוען...</p>
        </div>
      </div>
    )
  }

  if (state === 'login') {
    return <LoginForm home={home} onSuccess={fetchData} />
  }

  const logout = async () => {
    await fetch('/api/portal/logout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ home }),
    }).catch(() => {})
    setState('login')
  }

  return <DataView home={home} aids={aids} onLogout={logout} />
}
