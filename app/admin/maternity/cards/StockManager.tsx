'use client'
import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { secondsUntil, formatCountdown } from '@/lib/cardRoundTimer'
import { Package, Plus, Minus, Loader2, X, History, AlertTriangle, CheckCircle2, Clock, RefreshCw, ClipboardCheck } from 'lucide-react'
import { useStaffPermissions } from '@/components/StaffPermissions'
import { networkErrorMessage } from '@/lib/networkErrorMessage'
import LoadJournal from './LoadJournal'

type LedgerRow = {
  id: string
  delta: number
  reason: 'restock' | 'birth_approval' | 'manual_out' | 'auto_assign' | 'adjust' | 'baseline'
  note: string | null
  created_at: string
  aid?: { id?: string; beneficiary?: { family_name?: string; spouse_name?: string; full_name?: string; id_number?: string; spouse_id_number?: string } } | null
}

// יולדת שממתינה לכרטיס — עם שם וסיבה, כדי שהמונה יהיה בר-בירור ולא מספר סתום
type AwaitingRow = { id: string; name: string; failed: boolean; reason: string; queued?: boolean }

// ── התאמת המלאי ────────────────────────────────────────────────────────────
// ⚠️ "הכנסתי 300, אישרתי 48, למה נשארו 247?" — שאלה שאין עליה תשובה במסך שמציג
// מספר אחד. הפילוח נגזר מכל היומן ומצביע בשם ובסיבה על כל כרטיס שנוכה ואינו
// מגובה בלידה מאושרת, כך שהפער תמיד מוסבר וגם ניתן לתיקון מכאן.
type StrayRow = { aidId: string; name: string; cards: number; statusLabel: string; reason: string; loaded?: boolean }
// לידות מאושרות מול כרטיסים שיצאו — "יש 48 מאושרות, למה המערכת מפחיתה 46?"
type Coverage = { total: number; withCard: number; missing: { aidId: string; name: string; reason: string }[] }
// תנועה מאז הספירה — עם שם, כדי ש"נוכו 1" יהיה תשובה ולא שאלה
type SinceRow = { id: string; delta: number; reason: string; created_at: string | null; aidId: string | null; name: string | null; note: string | null }
// כרטיס טעון בידי לידה שאינה מאושרת — תקלה לתיקון, לא נתון לחישוב
type UnapprovedLoad = { aidId: string; name: string; statusLabel: string; amount: number | null }

// רכישה מתועדת — מקור האמת ל"נקנו". התאריך חובה: הוא מה שהופך את
// המספר לבר-בירור מול חשבונית.
type Purchase = { id: string; quantity: number; purchased_on: string; note: string | null; created_by: string | null }
type Recon = {
  balance: number; totalIn: number; totalOut: number
  heldOk: number; strayCards: number; expectedBalance: number
  byReason: { reason: string; count: number; total: number }[]
  strays: StrayRow[]
  opening: number; baselineAt: string | null; deletedAidCards: number
}

const REASON_LABEL: Record<LedgerRow['reason'], string> = {
  restock: 'הוספת מלאי',
  birth_approval: 'אישור לידה',
  manual_out: 'הורדה ידנית',
  auto_assign: 'שיוך אוטומטי',
  adjust: 'התאמה',
  baseline: 'ספירת מלאי',
}

// תאריך ושעה מופרדים — כדי שלא ייווצר פסיק RTL שבור בין התאריך לשעה
const fmtDate = (s: string) => {
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
const fmtTime = (s: string) => {
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
}
const benName = (r: LedgerRow) => {
  const b = r.aid?.beneficiary
  if (!b) return null
  return [b.family_name, b.spouse_name || b.full_name].filter(Boolean).join(' ') || null
}
// ת"ז היולדת (האשה קודם, נפילה-לאחור לראשי)
const benId = (r: LedgerRow) => {
  const b = r.aid?.beneficiary
  return b ? (b.spouse_id_number || b.id_number || null) : null
}

export default function StockManager() {
  const router = useRouter()
  // ניהול המלאי שמור למנהל בלבד — לא למזכירות, גם אם יש לה הרשאת עריכה
  // לכרטיסים. ⚠️ זו שכבת UI; האכיפה האמיתית היא ב-API (requirePermission).
  const { isAdmin } = useStaffPermissions()
  const canEdit = isAdmin
  const [balance, setBalance] = useState<number | null>(null)
  const [awaiting, setAwaiting] = useState(0)
  const [awaitingDetails, setAwaitingDetails] = useState<AwaitingRow[]>([])
  const [showAwaiting, setShowAwaiting] = useState(false)
  // זמן הסבב השעתי הבא (מהשרת) וספירה לאחור חיה
  const [nextRunAt, setNextRunAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [running, setRunning] = useState(false)
  const [ledger, setLedger] = useState<LedgerRow[]>([])
  const [recon, setRecon] = useState<Recon | null>(null)
  const [coverage, setCoverage] = useState<Coverage | null>(null)
  const [since, setSince] = useState<SinceRow[]>([])
  // ⚠️ הכרטיסים שיצאו בפועל נספרים מתיקי הלידות (card_load_status) ולא מהיומן —
  // זו העדות הישירה, וממנה נגזרת ההפחתה בספירה במובן "נקנו בסך הכול".
  const [issuedCards, setIssuedCards] = useState(0)
  // ⚠️ סך הרכישות — מטבלת card_purchases, לא מיומן התנועות. הגזירה מהיומן
  // נכשלה שלוש פעמים (0, 295, 662) כי הוא מערבב רכישות עם החזרות ותיקוני
  // ספירה. עכשיו רכישה היא אירוע מתועד עם תאריך.
  const [purchasedCards, setPurchasedCards] = useState(0)
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [unrecorded, setUnrecorded] = useState<{ cards: number; dates: string[] } | null>(null)
  const [showPurchases, setShowPurchases] = useState(false)
  const [unapproved, setUnapproved] = useState<UnapprovedLoad[]>([])
  const [fixingAll, setFixingAll] = useState(false)
  const [showMissing, setShowMissing] = useState(false)
  const [showRecon, setShowRecon] = useState(false)
  const [returning, setReturning] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState<'add' | 'remove' | 'baseline' | 'purchase' | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [flash, setFlash] = useState('')
  const [reconError, setReconError] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/card-stock', { cache: 'no-store' })
      const d = await r.json()
      setBalance(typeof d.balance === 'number' ? d.balance : 0)
      setNextRunAt(typeof d.nextCardRunAt === 'number' ? d.nextCardRunAt : null)
      setAwaiting(typeof d.awaiting === 'number' ? d.awaiting : 0)
      setAwaitingDetails(Array.isArray(d.awaitingDetails) ? d.awaitingDetails : [])
      setLedger(Array.isArray(d.ledger) ? d.ledger : [])
      setRecon(d.recon && typeof d.recon.totalIn === 'number' ? d.recon as Recon : null)
      setReconError(typeof d.reconError === 'string' ? d.reconError : '')
      setCoverage(d.coverage && typeof d.coverage.total === 'number' ? d.coverage as Coverage : null)
      setSince(Array.isArray(d.sinceCount) ? d.sinceCount as SinceRow[] : [])
      setIssuedCards(typeof d.issuedCards === 'number' ? d.issuedCards : 0)
      setPurchasedCards(typeof d.purchasedCards === 'number' ? d.purchasedCards : 0)
      setPurchases(Array.isArray(d.purchases) ? d.purchases as Purchase[] : [])
      setUnrecorded(d.unrecorded && typeof d.unrecorded.cards === 'number' ? d.unrecorded : null)
      setUnapproved(Array.isArray(d.loadedNotApproved) ? d.loadedNotApproved as UnapprovedLoad[] : [])
    } catch (e) { /* ignore */ }
    setLoading(false)
  }, [])

  // ⚠️ החלוקה לממתינות רצה בשרת ברקע (כ-4 שניות לכרטיס), ולכן אחרי הוספת
  // מלאי המסך מתרענן כמה פעמים בדקות הקרובות כדי להראות את ההתקדמות.
  const followDistribution = useCallback(() => {
    void load()
    for (const sec of [10, 30, 60, 120, 240]) setTimeout(() => { void load() }, sec * 1000)
  }, [load])

  // החזרת כרטיס תלוי למלאי — ניכוי שאינו מגובה בלידה מאושרת.
  const returnCard = useCallback(async (row: StrayRow) => {
    setReturning(row.aidId)
    try {
      const r = await fetch('/api/admin/card-stock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnAid: row.aidId, cards: row.cards, note: `החזרה למלאי — ${row.reason}` }),
      })
      const d = await r.json()
      if (r.ok) {
        setFlash(`${row.cards === 1 ? 'כרטיס' : `${row.cards} כרטיסים`} הוחזרו למלאי · ${row.name}`)
        setTimeout(() => setFlash(''), 4000)
      } else if (d?.error) {
        setFlash(d.error)
        setTimeout(() => setFlash(''), 5000)
      }
    } catch (e) { /* ignore */ }
    setReturning(null)
    followDistribution()
  }, [followDistribution])

  // ביטול טעינה של לידה שאינה מאושרת — פורק את הכסף בנדרים, מנתק את הכרטיס
  // המגנטי, מחזיר את הכרטיס למלאי ושולח מייל תיקון למשפחה.
  // ⚠️ זו הפעולה הנכונה לכרטיס שעדיין טעון: החזרה למלאי לבדה הייתה משאירה את
  // המשפחה עם 600 ₪ שאינם מאושרים, ואת המערכת עם כרטיס שאינו קיים פיזית.
  const cancelLoad = useCallback(async (row: StrayRow) => {
    setReturning(row.aidId)
    try {
      const r = await fetch('/api/nedarim/unload-card', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aidId: row.aidId,
          rejected: row.statusLabel === 'לא מאושר',
          reason: `ביטול טעינה — ${row.reason}`,
        }),
      })
      const d = await r.json()
      if (r.ok && d.ok) {
        setFlash(`הטעינה בוטלה · ${row.name}${d.stockReturned ? ' · הכרטיס חזר למלאי' : ''}${d.mailed ? ' · נשלח מייל תיקון' : ''}`)
      } else {
        setFlash(d?.error || 'ביטול הטעינה נכשל')
      }
      setTimeout(() => setFlash(''), 6000)
    } catch (e) { setFlash(networkErrorMessage(e)) }
    setReturning(null)
    await load()
  }, [load])

  // ביטול כל הטעינות שאינן מאושרות — בלחיצה אחת.
  // ⚠️ הפער הזה נצבר משינויי סטטוס שנעשו לפני שהכלל נאכף, ולכן לא נכון לדרוש
  // מהמנהל לרדוף אחריהן אחת-אחת: זו הפעולה שמיישרת את המלאי בבת אחת.
  const fixAllUnapproved = useCallback(async () => {
    setFixingAll(true)
    try {
      const r = await fetch('/api/admin/maternity/unload-unapproved', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      })
      const d = await r.json()
      if (r.ok) {
        setFlash(`${d.processed} טעינות בוטלו · ${d.processed} כרטיסים חזרו למלאי${d.mailed ? ` · ${d.mailed} מיילי תיקון נשלחו` : ''}`)
      } else {
        setFlash(d?.error || 'הפעולה נכשלה')
      }
      setTimeout(() => setFlash(''), 7000)
    } catch (e) { setFlash(networkErrorMessage(e)) }
    setFixingAll(false)
    await load()
  }, [load])

  // הרצת התור ידנית — משחררת יולדת שנתקעה בלי להוסיף מלאי.
  const runQueue = useCallback(async () => {
    setRunning(true)
    try {
      const r = await fetch('/api/admin/card-stock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runQueue: true }),
      })
      const d = await r.json()
      if (!r.ok) setFlash(d.error || 'שגיאה בהרצת התור')
      // ⚠️ התור רץ ברקע. כשל ליולדת מוצג ליד שמה ברשימת הממתינות.
      else setFlash(d.alreadyRunning ? 'החלוקה כבר רצה ברקע, והרשימה תתעדכן' : 'החלוקה ליולדות הממתינות מתבצעת ברקע, והרשימה תתעדכן')
      followDistribution()
    } catch (e) { setFlash('שגיאה בהרצת התור') }
    setRunning(false)
  }, [followDistribution])
  useEffect(() => { const t = setTimeout(() => { void load() }, 0); return () => clearTimeout(t) }, [load])

  const countdown = secondsUntil(nextRunAt, now)
  const hasQueued = awaitingDetails.some(a => a.queued)
  useEffect(() => {
    if (!hasQueued || nextRunAt == null) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [hasQueued, nextRunAt])
  // כשהספירה הגיעה ל-0 הסבב רץ: טוענים מחדש מהשרת עד שמגיע זמן חדש
  useEffect(() => {
    if (!hasQueued || countdown !== 0) return
    const t = setInterval(() => { void load() }, 10000)
    return () => clearInterval(t)
  }, [hasQueued, countdown, load])

  const low = balance != null && balance <= 5

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Package size={18} className="text-emerald-600" />
        <div>
          <h2 className="font-semibold text-slate-900">מלאי כרטיסים כללי</h2>
          <p className="text-xs text-slate-400">מלאי אחד לכל המערכת — יורד בכל אישור לידה, מתחדש בהוספת מלאי</p>
        </div>
      </div>

      {flash && (
        <div className="flex items-center gap-2 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
          <CheckCircle2 size={15} /> {flash}
        </div>
      )}

      {/* כרטיס מלאי אונליין */}
      <div className={`rounded-2xl border px-6 py-5 flex items-center justify-between gap-4 ${low ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-100'}`}>
        <div>
          <p className={`text-sm font-medium ${low ? 'text-rose-600' : 'text-emerald-700'}`}>כרטיסים פנויים במלאי כרגע</p>
          <div className="flex items-baseline gap-2 mt-1">
            <span className={`text-4xl font-extrabold ${low ? 'text-rose-700' : 'text-emerald-800'}`}>
              {loading ? <Loader2 size={28} className="animate-spin inline" /> : (balance ?? 0)}
            </span>
            <span className={`text-sm ${low ? 'text-rose-500' : 'text-emerald-600'}`}>כרטיסים</span>
          </div>
          {low && !loading && (
            <p className="flex items-center gap-1.5 text-xs text-rose-600 font-medium mt-1.5">
              <AlertTriangle size={13} /> מלאי נמוך — מומלץ להוסיף כרטיסים
            </p>
          )}
          {/* ⚠️ המונה לחיץ: "1 יולדת ממתינה" מול מלאי מלא הוא לא מידע — הוא
              שאלה. הפירוט אומר מי ולמה, ומאפשר לפתוח את הכרטסת או להריץ שוב. */}
          {!loading && awaiting > 0 && (
            <div className="mt-1.5">
              <button type="button" onClick={() => setShowAwaiting(s => !s)}
                className="flex items-center gap-1.5 text-xs text-amber-700 font-semibold hover:text-amber-900 underline decoration-dotted underline-offset-2">
                <Clock size={13} /> {awaiting} יולדות ממתינות למלאי — {showAwaiting ? 'הסתר' : 'למה?'}
              </button>
              {showAwaiting && (
                <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2 flex flex-col gap-1.5 max-w-md">
                  {awaitingDetails.length === 0 ? (
                    <p className="text-xs text-slate-500 px-1 py-1">אין פירוט זמין</p>
                  ) : awaitingDetails.map(a => (
                    <button key={a.id} type="button" onClick={() => router.push(`/admin/maternity/${a.id}`)}
                      className="text-right rounded-lg bg-white border border-amber-200 px-3 py-2 hover:border-amber-400 hover:bg-amber-50 transition-colors">
                      <span className="block text-xs font-bold text-slate-800">{a.name}</span>
                      <span className={`block text-[11px] mt-0.5 ${a.failed ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
                        {a.failed ? '⚠️ ' : ''}{a.reason}
                        {a.queued && countdown != null && countdown > 0 && <>. הזמן שנותר עד לטעינה: <span className="ltr-num">{formatCountdown(countdown)}</span></>}
                      </span>
                    </button>
                  ))}
                  {canEdit && (
                    <button type="button" onClick={() => void runQueue()} disabled={running}
                      className="mt-0.5 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg px-3 py-2 transition-colors">
                      {running ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      {running ? 'מריץ…' : 'נסה להטעין עכשיו'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-col gap-2">
            <button onClick={() => setModal('add')}
              className="inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg px-4 py-2 whitespace-nowrap">
              <Plus size={15} /> הוסף מלאי
            </button>
            <button onClick={() => setModal('remove')}
              className="inline-flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-sm font-semibold rounded-lg px-4 py-2 whitespace-nowrap">
              <Minus size={15} /> הורדת כרטיס
            </button>
          </div>
        )}
      </div>

      {/* ── התאמת מלאי: מאיפה הגיע המספר ── */}
      {/* ⚠️ מוצג תמיד ולא רק בפער: זו הדרך היחידה לאמת את המלאי מול מה שהמנהל
          יודע בוודאות — כמה כרטיסים קנה וכמה לידות אישר. */}
      {!loading && !recon && reconError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-800">
          {reconError}
        </div>
      )}
      {!loading && recon && (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            {/* ── המשוואה, בשפה של המנהל ──
                ⚠️ מסך שמציג "נוכו 436" למנהל שיודע שחילק 49 כרטיסים אינו מדווח
                אלא מבלבל. הכלל היחיד שמוצג כאן הוא זה שהוא עובד לפיו:
                נקנו − נמסרו ללידות מאושרות = במלאי. כל השאר (יומן, תנועות,
                תקופת בדיקות) יושב ב"פילוח מלא" ואינו על הפנים של המסך. */}
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              {/* 🔴 נגזר מהיומן (restock) ולא מ-balance+issued: שני האחרונים
                  סופרים תחומים שונים — היומן כולו מול לידות פעילות בלבד —
                  והמספר יצא קטן מהאמת בכל תיק שהושלם או בוטל. */}
              {/* 🔴 אין יותר נפילה-לאחור ל-balance+issuedCards.
                  היא הייתה מוצגת בכל פעם ש-purchasedCards יצא 0, ואז
                  המסך הראה מספר *שגוי* (295) במקום להודות שאין נתון.
                  מספר שגוי גרוע ממקף: אי אפשר להבחין בו. */}
              <span className="text-slate-500">סך הכרטיסים שנקנו</span>
              <button type="button" onClick={() => setShowPurchases(v => !v)}
                className="ltr-num text-base font-bold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-4 hover:decoration-slate-500"
                title="הצג את פירוט הרכישות">
                {purchasedCards || '—'}
              </button>
              <span className="text-slate-400">−</span>
              <span className="text-slate-500">נמסרו</span>
              <strong className="ltr-num text-base text-slate-900">
                {/* 🔴 מקף כשיש מלאי שלא נרשם כרכישה: "נמסרו" נגזר כאן כהפרש,
                    וכשהרכישות חסרות ההפרש יוצא שגוי ואף שלילי. 10.12: נוספו
                    334 כרטיסים, הרכישה האחרונה שנרשמה הייתה 300 מיולי, והמסך
                    הציג "נקנו 300 − נמסרו -5 = במלאי 305", והמנהל קרא "נשארו 5". */}
                {purchasedCards && !unrecorded && purchasedCards >= recon.balance
                  ? purchasedCards - recon.balance
                  : '—'}
              </strong>
              <span className="text-slate-400">=</span>
              <span className="text-slate-500">במלאי</span>
              <strong className="ltr-num text-base text-emerald-700">{recon.balance}</strong>
            </div>

            {/* ⚠️ "נקנו" נקרא מטבלת הרכישות, והוספת מלאי אינה רושמת רכישה.
                כך 300 הכרטיסים של 10/09 נכנסו למלאי והמסך הציג "נקנו 300,
                נמסרו 76" במקום 600 ו-376. מציגים את הפער ומציעים לרשום. */}
            {unrecorded && (
              <div className="w-full flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5">
                <p className="flex items-center gap-1.5 text-[12px] font-bold text-amber-800">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>
                    <span className="ltr-num">{unrecorded.cards}</span> כרטיסים נכנסו למלאי
                    {' '}(<span className="ltr-num">{unrecorded.dates.map(d => new Date(d).toLocaleDateString('he-IL')).join(', ')}</span>)
                    {' '}ולא נרשמו כרכישה — לכן &quot;נקנו&quot; ו&quot;נמסרו&quot; חסרים אותם.
                  </span>
                </p>
                {canEdit && (
                  <button type="button" onClick={() => setModal('purchase')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-900">
                    <Plus size={12} /> רשום רכישה
                  </button>
                )}
              </div>
            )}

            {/* ── פירוט הרכישות ──────────────────────────────────────────
                ⚠️ המספר "נקנו" נכשל שלוש פעמים כשנגזר מיומן התנועות, ולכן
                הוא מוצג כאן עם המקור שלו: כל רכישה, עם התאריך שלה. מנהל
                שרואה מספר שאינו מסתדר לו יכול לפתוח ולראות ממה הוא מורכב
                במקום לנחש. */}
            {showPurchases && (
              <div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-[13px] font-bold text-slate-700">פירוט הרכישות</p>
                  {canEdit && (
                    <button type="button" onClick={() => setModal('purchase')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-900">
                      <Plus size={12} /> רשום רכישה
                    </button>
                  )}
                </div>
                {purchases.length === 0 ? (
                  <p className="text-[12px] text-slate-500">טרם נרשמו רכישות.</p>
                ) : (
                  <div className="flex flex-col gap-1">
                    {purchases.map(p => (
                      <div key={p.id} className="flex items-baseline justify-between gap-3 text-[12px] border-b border-slate-200 last:border-0 py-1">
                        <span className="ltr-num font-bold text-slate-900 shrink-0">{p.quantity.toLocaleString('he-IL')}</span>
                        <span className="ltr-num text-slate-600 shrink-0">
                          {new Date(p.purchased_on).toLocaleDateString('he-IL')}
                        </span>
                        <span className="text-slate-500 truncate flex-1 text-left">{p.note ?? ''}</span>
                      </div>
                    ))}
                    <div className="flex items-baseline justify-between gap-3 text-[12px] pt-1.5 font-bold text-slate-900">
                      <span className="ltr-num">{purchasedCards.toLocaleString('he-IL')}</span>
                      <span>סך הכול נרכשו</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ⚠️ תקלה, לא נתון: כרטיס טעון בידי לידה שאינה מאושרת פירושו כסף
                שאינו מאושר בידי משפחה *וגם* כרטיס שחסר במלאי. הוא אינו נספר
                כ"נמסר" — הוא מוצג לתיקון, עם פעולה אחת שמסדרת הכול. */}
            {unapproved.length > 0 && (
              <div className="w-full rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[13px] font-bold text-rose-800">
                      <AlertTriangle size={14} className="shrink-0" />
                      {unapproved.length} כרטיסים טעונים בידי לידות שאינן מאושרות
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-rose-700">
                      הכסף עדיין בכרטיס, והכרטיס חסר במלאי. ביטול הטעינה פורק את הכסף בנדרים,
                      מחזיר את הכרטיס למלאי ושולח מייל תיקון למשפחה.
                    </p>
                  </div>
                  {canEdit && (
                    <button type="button" onClick={() => void fixAllUnapproved()} disabled={fixingAll}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60">
                      {fixingAll ? <Loader2 size={13} className="animate-spin" /> : <AlertTriangle size={13} />}
                      ביטול כל הטעינות והחזרה למלאי
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-col gap-1">
                  {unapproved.map(u => (
                    <button key={u.aidId} type="button" onClick={() => router.push(`/admin/maternity/${u.aidId}`)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-right hover:border-rose-400">
                      <span className="text-[12px] font-bold text-slate-800">{u.name}</span>
                      <span className="flex items-center gap-2">
                        {u.amount ? <span className="ltr-num text-[11px] font-bold text-rose-700">{u.amount} ₪</span> : null}
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">{u.statusLabel}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ⚠️ ההפרש בין "מאושרות" ל"קיבלו כרטיס" מוצג בשם ובסיבה: לידה
                שההטענה שלה נכשלה או שממתינה למלאי אינה כרטיס אבוד. */}
            {coverage && coverage.missing.length > 0 && (
              <div className="w-full text-[12px] leading-relaxed text-slate-500">
                <span className="ltr-num font-bold text-slate-700">{coverage.total}</span> לידות מאושרות ביקשו כרטיס,
                <span className="ltr-num font-bold text-slate-700"> {coverage.withCard}</span> קיבלו ·{' '}
                <button type="button" onClick={() => setShowMissing(s => !s)}
                  className="font-bold text-amber-700 underline decoration-dotted underline-offset-2 hover:text-amber-900">
                  {coverage.missing.length} טרם קיבלו — {showMissing ? 'הסתר' : 'מי?'}
                </button>
                {showMissing && (
                  <div className="mt-2 flex flex-col gap-1.5">
                    {coverage.missing.map(m => (
                      <button key={m.aidId} type="button" onClick={() => router.push(`/admin/maternity/${m.aidId}`)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-right hover:border-line-strong">
                        <span className="block text-[12px] font-bold text-slate-800">{m.name}</span>
                        <span className="block text-[11px] text-slate-500">{m.reason}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-3">
              {canEdit && (
                <button type="button" onClick={() => setModal('baseline')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50">
                  <ClipboardCheck size={13} /> ספירת מלאי
                </button>
              )}
              <button type="button" onClick={() => setShowRecon(s => !s)}
                className="text-xs font-semibold text-navy hover:text-navy-dark underline decoration-dotted underline-offset-2">
                {showRecon ? 'הסתר פילוח' : 'פילוח מלא'}
              </button>
            </div>
          </div>

          {recon.strayCards > 0 && (
            <div className="border-t border-amber-200 bg-amber-50/60 px-4 py-3">
              <p className="flex items-start gap-1.5 text-sm font-bold text-amber-800">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  {recon.strayCards} כרטיסים נוכו ואינם מגובים בלידה מאושרת — לכן במלאי{' '}
                  <span className="ltr-num">{recon.balance}</span> ולא{' '}
                  <span className="ltr-num">{recon.expectedBalance}</span>
                </span>
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-amber-700">
                כל אישור לידה מנכה כרטיס. כשהבקשה חוזרת להמתנה, נדחית או שההטענה נכשלת — הניכוי אינו מתבטל
                מעצמו. אלה הכרטיסים שנתקעו, וניתן להחזירם למלאי מכאן.
              </p>
              {/* ⚠️ ניכויים שאיבדו את הקישור לתיק — אין שם להציג ואי אפשר לבדוק
                  את מצב הלידה, ולכן הם מדווחים כשורה מסכמת. בלעדיה המספרים לא
                  היו מסתדרים והפער היה נראה כשגיאת חישוב. */}
              {recon.deletedAidCards > 0 && (
                <p className="mt-2 rounded-xl border border-amber-200 bg-white px-3 py-2 text-[12px] leading-relaxed text-slate-600">
                  מתוכם <strong className="ltr-num">{recon.deletedAidCards}</strong> כרטיסים נוכו בגין לידות
                  ש<strong>נמחקו מהמערכת</strong> — הקישור לתיק אבד עם המחיקה, ולכן אין מה להציג לגביהם.
                  {canEdit && ' הדרך ליישר את המלאי היא "ספירת מלאי" — הזנת המספר הפיזי שנמצא בפועל.'}
                </p>
              )}
              <div className="mt-2.5 flex flex-col gap-1.5">
                {recon.strays.map(s => (
                  <div key={s.aidId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2">
                    <button type="button" onClick={() => router.push(`/admin/maternity/${s.aidId}`)}
                      className="text-right min-w-0 flex-1 group">
                      <span className="flex items-center gap-1.5">
                        <span className="text-[13px] font-bold text-slate-800 group-hover:text-navy-dark">{s.name}</span>
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">{s.statusLabel}</span>
                        {s.cards > 1 && (
                          <span className="ltr-num rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">{s.cards} כרטיסים</span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-500">{s.reason}</span>
                    </button>
                    {/* ⚠️ כרטיס שעדיין טעון אינו במגירה — הכסף בו וייתכן שהוא בידי
                        המשפחה. "החזרה למלאי" כאן הייתה יוצרת כרטיס פנטום, ולכן
                        הפעולה היא ביטול הטעינה בכרטסת, שמחזיר את הכרטיס לבד. */}
                    {canEdit && (s.loaded ? (
                      <button type="button" onClick={() => void cancelLoad(s)} disabled={returning === s.aidId}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-60">
                        {returning === s.aidId ? <Loader2 size={12} className="animate-spin" /> : <AlertTriangle size={12} />}
                        ביטול הטעינה והחזרה למלאי
                      </button>
                    ) : (
                      <button type="button" onClick={() => void returnCard(s)} disabled={returning === s.aidId}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60">
                        {returning === s.aidId ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                        החזרה למלאי
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {showRecon && (
            <div className="border-t border-slate-200 px-4 py-3">
              {/* ⚠️ הטבלה חייבת להסתכם *בדיוק* למלאי, אחרת היא מזיקה: מנהל
                  שמחשבר ומגלה הפרש מפסיק להאמין למסך. לכן מלאי הפתיחה מופיע
                  כשורה ראשונה, וכל תנועה שאחריה מופיעה בשורה משלה. */}
              <table className="w-full text-sm">
                <tbody>
                  {recon.baselineAt && (
                    <tr className="border-b border-slate-100">
                      <td className="py-1.5 text-slate-600">מלאי פתיחה (ספירה)</td>
                      <td className="py-1.5 text-[12px] text-slate-400 ltr-num">{fmtDate(recon.baselineAt)}</td>
                      <td className="py-1.5 text-left font-bold text-slate-700 ltr-num">{recon.opening}</td>
                    </tr>
                  )}
                  {recon.byReason.map(l => (
                    <tr key={l.reason} className="border-b border-slate-100 last:border-0">
                      <td className="py-1.5 text-slate-600">{REASON_LABEL[l.reason as LedgerRow['reason']] ?? l.reason}</td>
                      <td className="py-1.5 text-slate-400 text-[12px] ltr-num">{l.count} תנועות</td>
                      <td className={`py-1.5 text-left font-bold ltr-num ${l.total > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {l.total > 0 ? `+${l.total}` : l.total}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-200">
                    <td className="py-1.5 font-bold text-slate-700">מלאי כרגע</td>
                    <td />
                    <td className="py-1.5 text-left font-extrabold text-slate-900 ltr-num">{recon.balance}</td>
                  </tr>
                </tbody>
              </table>
              {/* ⚠️ "נוכו 1" אינו תשובה — הוא שאלה: איזה כרטיס ושל מי. כשהטווח
                  מתחיל בספירה יש בו תנועות בודדות, ולכן הן מוצגות בשמן. */}
              {since.length > 0 && (
                <div className="mt-3 border-t border-slate-100 pt-2">
                  <p className="mb-1.5 text-[11px] font-bold text-slate-500">
                    {recon.baselineAt ? 'התנועות מאז הספירה' : 'התנועות האחרונות'}
                  </p>
                  <div className="flex flex-col gap-1">
                    {since.map(m => (
                      <div key={m.id}
                        onClick={m.aidId ? () => router.push(`/admin/maternity/${m.aidId}`) : undefined}
                        className={`flex items-baseline justify-between gap-2 rounded-lg px-2 py-1 text-[12px] ${m.aidId ? 'cursor-pointer hover:bg-slate-50' : ''}`}>
                        <span className="min-w-0 text-slate-600">
                          <span className="font-medium text-slate-800">{REASON_LABEL[m.reason as LedgerRow['reason']] ?? m.reason}</span>
                          {m.name && <span className="text-slate-500"> · {m.name}</span>}
                          {!m.name && m.note && <span className="text-slate-400"> · {m.note}</span>}
                        </span>
                        <span className="flex shrink-0 items-baseline gap-2">
                          {m.created_at && <span className="ltr-num text-[11px] text-slate-400">{fmtDate(m.created_at)}</span>}
                          <span className={`ltr-num font-bold ${m.delta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {m.delta > 0 ? `+${m.delta}` : m.delta}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                כרטיסים שנוכו בגין לידות ולא הוחזרו: {recon.heldOk + recon.strayCards} — מהם {recon.heldOk} מגובים
                בלידה מאושרת{recon.strayCards > 0 ? ` ו-${recon.strayCards} תלויים` : ''}.
                יתר הניכויים הם הורדות ידניות. פריקה בתום שישה שבועות אינה פער — הכרטיס נוצל בפועל.
                {recon.baselineAt && ' תנועות שקדמו לספירה מקופלות במלאי הפתיחה ואינן נספרות שוב.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* יומן תנועות */}
      <div>
        <button onClick={() => setShowHistory(h => !h)}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 font-medium">
          <History size={15} /> {showHistory ? 'הסתר' : 'הצג'} יומן תנועות ({ledger.length})
        </button>
        {showHistory && (
          <div className="mt-3 rounded-xl border border-slate-200 overflow-hidden">
            {ledger.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">אין תנועות עדיין</p>
            ) : (
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-sm border-collapse">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr className="text-right text-[13px] font-bold text-slate-500 border-b border-slate-200">
                      <th className="px-4 py-2.5 font-bold">תאריך</th>
                      <th className="px-4 py-2.5 font-bold">פעולה</th>
                      <th className="px-4 py-2.5 font-bold">שינוי</th>
                      <th className="px-4 py-2.5 font-bold">פרטים</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.map(r => {
                      const name = benName(r)
                      const zeout = benId(r)
                      const aidId = r.aid?.id
                      // שורה הקשורה ליולדת → לחיצה פותחת את כרטסת הלידה
                      const clickable = !!aidId
                      return (
                        <tr key={r.id}
                          onClick={clickable ? () => router.push(`/admin/maternity/${aidId}`) : undefined}
                          className={`border-b border-slate-100 ${clickable ? 'cursor-pointer hover:bg-emerald-50/40' : ''}`}>
                          <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                            <span className="ltr-num">{fmtDate(r.created_at)}</span>
                            <span className="text-slate-300 mx-1.5">·</span>
                            <span className="ltr-num">{fmtTime(r.created_at)}</span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">{REASON_LABEL[r.reason]}</td>
                          <td className={`px-4 py-2.5 font-bold ${r.delta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            <span className="ltr-num">{r.delta > 0 ? `+${r.delta}` : r.delta}</span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {name ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="text-slate-700 font-medium">{name}</span>
                                {zeout && <span className="ltr-num text-xs text-slate-400">{zeout}</span>}
                              </span>
                            ) : (r.note || '—')}
                            {name && r.note ? <span className="text-slate-400"> · {r.note}</span> : null}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      <LoadJournal />

      {modal === 'purchase' && (
        <PurchaseModal
          onClose={() => setModal(null)}
          onDone={(msg) => { setModal(null); setFlash(msg); setTimeout(() => setFlash(''), 4000); load() }}
        />
      )}

      {modal === 'baseline' && (
        <BaselineModal
          currentBalance={balance ?? 0}
          // ⚠️ "יצאו מהמגירה" = כרטיסים שנטענו בפועל, נספרים מתיקי הלידות ולא
          // מהיומן: קישור היומן עלול להיעדר (תיק שנמחק ונוצר מחדש), וספירה לפיו
          // החזירה 49 במקום 51 — כלומר שני כרטיסים עודפים בספירת המלאי.
          issued={issuedCards}
          unapprovedCount={unapproved.length}
          onClose={() => setModal(null)}
          onDone={(msg) => { setModal(null); setFlash(msg); setTimeout(() => setFlash(''), 8000); followDistribution() }}
        />
      )}

      {(modal === 'add' || modal === 'remove') && (
        <StockMovementModal
          mode={modal}
          currentBalance={balance ?? 0}
          awaiting={awaiting}
          onClose={() => setModal(null)}
          onDone={(msg) => { setModal(null); setFlash(msg); setTimeout(() => setFlash(''), 8000); followDistribution() }}
        />
      )}
    </div>
  )
}

// ─── מודאל ספירת מלאי ───────────────────────────────────────────────────────
// ⚠️ אין כאן "כתיבת מלאי": המלאי נשאר סכום היומן, והספירה נרשמת כתנועת התאמה
// מפורשת (baseline). מכאן והלאה ההתאמה נמדדת מנקודת הספירה — כך שיומן שצבר
// תנועות בדיקה אינו מזהם את ההסבר, ומצד שני שום תנועה אמיתית לא נמחקת.
// ⚠️ שני מובנים שונים למספר אחד, וזה מקור לטעות יקרה: "300" יכול להיות מה
// שנמצא במגירה עכשיו, או מה שנקנה בסך הכול. אם הוזן מספר הרכישה כאילו הוא
// המלאי הפנוי, המערכת תחשוב שיש לה כרטיסים שכבר נמסרו ליולדות — ותנפיק יותר
// ממה שקיים. לכן המובן נבחר במפורש, והחישוב מוצג לפני האישור.
type CountMode = 'drawer' | 'purchased'

function BaselineModal({ currentBalance, issued, unapprovedCount, onClose, onDone }: {
  currentBalance: number
  /** כרטיסים שנמסרו ללידות מאושרות — אינם במגירה */
  issued: number
  /** כרטיסים טעונים בידי לידות שאינן מאושרות — תקלה שכדאי לתקן לפני הספירה */
  unapprovedCount: number
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const [mode, setMode] = useState<CountMode>('drawer')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const entered = qty.trim() === '' ? null : Math.trunc(Number(qty.replace(/[^\d]/g, '')))
  // במובן "נקנו בסך הכול" — הכרטיסים שכבר נטענו ונמסרו יורדים מהמספר
  const target = entered == null ? null : mode === 'drawer' ? entered : Math.max(0, entered - issued)
  const diff = target == null ? 0 : target - currentBalance
  const shortfall = mode === 'purchased' && entered != null && entered < issued

  const submit = async () => {
    if (target == null || !Number.isFinite(target) || target < 0) { setErr('יש להזין את מספר הכרטיסים שנמצאו בספירה'); return }
    if (shortfall) { setErr(`נטענו כבר ${issued} כרטיסים — מספר הרכישה אינו יכול להיות קטן מהם`); return }
    setBusy(true); setErr('')
    try {
      const modeNote = mode === 'purchased'
        ? `ספירה: ${entered} נקנו בסך הכול, ${issued} נטענו ליולדות → ${target} במלאי`
        : `ספירה פיזית: ${target} כרטיסים במגירה`
      const r = await fetch('/api/admin/card-stock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setBaseline: target, note: note.trim() ? `${note.trim()} · ${modeNote}` : modeNote }),
      })
      const d = await r.json()
      if (!r.ok) { setErr(d.error || 'שגיאה'); setBusy(false); return }
      const extra = d.queued ? ' · החלוקה ליולדות הממתינות מתבצעת ברקע, והרשימה תתעדכן' : ''
      onDone(`המלאי נקבע ל-${target} כרטיסים${extra}`)
    } catch (e) { setErr(networkErrorMessage(e)); setBusy(false) }
  }

  return (
    <div className="dlg-backdrop " onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-bold text-slate-900">
            <ClipboardCheck size={17} className="text-slate-500" /> ספירת מלאי
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>

        <p className="mb-3 text-[12px] leading-relaxed text-slate-500">
          הספירה קובעת <strong>כמה כרטיסים פיזיים זמינים להנפקה</strong>. ההתאמה במסך תימדד
          מנקודה זו והלאה, כך שתנועות מתקופת הבדיקות לא ימשיכו להשפיע על החישוב, ויומן התנועות
          נשמר במלואו.
        </p>
        {/* ⚠️ החשש הראשון של מי שלוחץ כאן הוא "מה יקרה לטעינות שכבר בוצעו".
            התשובה חייבת להופיע לפני הכפתור, לא אחריו. */}
        <p className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] leading-relaxed text-emerald-800">
          הספירה <strong>אינה נוגעת בטעינות שבוצעו</strong>: אף ארנק בנדרים אינו נפרק, אף משפחה
          אינה מאבדת את הטעינה שקיבלה, ולא נשלחת שום הודעה. זו רשומת מלאי בלבד.
        </p>

        <label className="mb-1.5 block text-xs font-bold text-slate-600">המספר שאני מזין הוא…</label>
        <div className="mb-3 flex gap-2">
          {([
            { key: 'drawer' as CountMode, label: 'הכרטיסים שיש במגירה', hint: 'ספירה פיזית של מה שזמין להנפקה עכשיו' },
            { key: 'purchased' as CountMode, label: 'סך הכרטיסים שנקנו', hint: `המערכת תפחית ${issued} שנמסרו ללידות מאושרות` },
          ]).map(o => (
            <button key={o.key} type="button" onClick={() => setMode(o.key)}
              className={`flex-1 rounded-xl border px-3 py-2 text-right transition-colors ${
                mode === o.key ? 'border-gold bg-sand ring-2 ring-gold-soft' : 'border-slate-200 hover:border-slate-300'}`}>
              <span className="block text-[12px] font-bold text-slate-800">{o.label}</span>
              <span className="mt-0.5 block text-[10px] leading-snug text-slate-500">{o.hint}</span>
            </button>
          ))}
        </div>

        <label className="mb-1.5 block text-xs font-bold text-slate-600">
          {mode === 'drawer' ? 'מספר הכרטיסים שנמצאו בספירה' : 'סך הכרטיסים שנקנו'}
        </label>
        <input value={qty} onChange={e => setQty(e.target.value)} inputMode="numeric" dir="ltr" placeholder="300"
          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-left text-sm focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold-soft" />

        <label className="mb-1.5 mt-3 block text-xs font-bold text-slate-600">הערה (לא חובה)</label>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="למשל: ספירה לאחר סיום הבדיקות"
          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold-soft" />

        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-600">
          <div className="flex justify-between"><span>מלאי מחושב כרגע</span><span className="ltr-num font-bold">{currentBalance}</span></div>
          {mode === 'purchased' && (
            <>
              <div className="flex justify-between"><span>נקנו בסך הכול</span><span className="ltr-num font-bold">{entered ?? '—'}</span></div>
              <div className="flex justify-between">
                <span>נמסרו ללידות מאושרות</span>
                <span className="ltr-num font-bold text-rose-600">{issued > 0 ? `−${issued}` : 0}</span>
              </div>
            </>
          )}
          <div className="flex justify-between"><span>מלאי לאחר הספירה</span><span className="ltr-num font-bold">{target ?? '—'}</span></div>
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-1">
            <span>תנועת ההתאמה שתירשם</span>
            <span className={`ltr-num font-bold ${diff > 0 ? 'text-emerald-600' : diff < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
              {target == null ? '—' : diff > 0 ? `+${diff}` : diff}
            </span>
          </div>
        </div>

        {/* ⚠️ כרטיס טעון בידי לידה שאינה מאושרת אינו במגירה — אבל גם אינו
            "נמסר". אם סופרים לפניו, הוא נכנס למלאי כאילו הוא בפנים. */}
        {unapprovedCount > 0 && (
          <p className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] leading-relaxed text-rose-800">
            <strong>{unapprovedCount} כרטיסים טעונים בידי לידות שאינן מאושרות.</strong> מומלץ לבטל את הטעינות
            שלהן לפני הספירה (כפתור אחד במסך) — אז הכרטיסים יחזרו למלאי, והמספרים יסתדרו מעצמם.
          </p>
        )}

        {shortfall && (
          <p className="mt-2.5 flex items-start gap-1.5 text-[12px] font-bold text-rose-600">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            נטענו כבר {issued} כרטיסים — מספר הרכישה אינו יכול להיות קטן מהם.
          </p>
        )}

        {err && <p className="mt-2.5 text-sm font-bold text-red-600">{err}</p>}

        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => void submit()} disabled={busy}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-60">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <ClipboardCheck size={15} />} קביעת המלאי
          </button>
          <button type="button" onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">
            ביטול
          </button>
        </div>
      </div>
    </div>
  )
}

// מודאל הוספת / הורדת מלאי
function StockMovementModal({ mode, currentBalance, awaiting, onClose, onDone }: {
  mode: 'add' | 'remove'; currentBalance: number; awaiting: number
  onClose: () => void; onDone: (msg: string) => void
}) {
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const isAdd = mode === 'add'
  // 🔴 הוספת מלאי נרשמת גם כרכישה כברירת מחדל. עד 10.12 זו הייתה פעולה
  // נפרדת שאיש לא ביצע, ו"נקנו" נתקע על 300 מיולי. מסירים את הסימון רק
  // כשהכרטיסים אינם קנייה חדשה (למשל כרטיסים שחזרו ממוקד).
  // ⚠️ ברירת המחדל של התאריך היא היום, וניתנת לשינוי: רוב ההוספות נעשות
  // ביום שהכרטיסים מגיעים.
  const today = new Date().toLocaleDateString('en-CA')
  const [isPurchase, setIsPurchase] = useState(true)
  const [purchasedOn, setPurchasedOn] = useState(today)

  // ── חישוב הסיכום ──
  // ⚠️ המלאי אחרי הוספה אינו balance+qty: הכרטיסים מחולקים תחילה ליולדות
  // הממתינות (processAwaitingStock, FIFO), ורק מה שנשאר יושב במלאי.
  const qtyNum = Math.max(0, Math.trunc(Number(qty) || 0))
  const poolAfterAdd = currentBalance + qtyNum          // המלאי הזמין לחלוקה
  const toWaiting = isAdd ? Math.min(awaiting, poolAfterAdd) : 0
  const stillWaiting = isAdd ? Math.max(0, awaiting - toWaiting) : 0
  const finalBalance = isAdd
    ? poolAfterAdd - toWaiting
    : Math.max(0, currentBalance - qtyNum)

  const submit = async () => {
    const n = Math.trunc(Number(qty))
    if (!n || n <= 0) { setErr('יש להזין כמות חיובית'); return }
    if (!isAdd && n > currentBalance) { setErr(`במלאי יש רק ${currentBalance} כרטיסים`); return }
    if (isAdd && isPurchase && (!purchasedOn || purchasedOn > today)) { setErr('יש לבחור תאריך רכישה שאינו עתידי'); return }
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/admin/card-stock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          delta: isAdd ? n : -n, note: note.trim() || undefined,
          purchasedOn: isAdd && isPurchase ? purchasedOn : undefined,
        }),
      })
      const d = await r.json()
      if (!r.ok) { setErr(d.error || 'שגיאה'); setBusy(false); return }

      // ⚠️ השיוך לממתינות רץ ברקע ולא בתוך הבקשה (נקטע בפסק זמן כשהיו הרבה).
      // כשל ליולדת מוצג ליד שמה ברשימת הממתינות.
      const processedMsg = isAdd && d.queued ? ' · החלוקה ליולדות הממתינות מתבצעת ברקע, והרשימה תתעדכן' : ''
      const purchaseMsg = d.purchaseError ? ` · ${d.purchaseError}` : d.purchaseRecorded ? ' · נרשם גם כרכישה' : ''
      onDone(isAdd ? `נוספו ${n} כרטיסים למלאי${purchaseMsg}${processedMsg}` : `הורדו ${n} כרטיסים מהמלאי`)
    } catch (e) { setErr(networkErrorMessage(e)); setBusy(false) }
  }

  return (
    <div className="dlg-backdrop " dir="rtl" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            {isAdd ? <Plus size={17} className="text-emerald-600" /> : <Minus size={17} className="text-rose-600" />}
            {isAdd ? 'הוספת מלאי כרטיסים' : 'הורדת כרטיסים מהמלאי'}
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>
        <div className="p-5 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-slate-700">כמות כרטיסים <span className="text-red-500">*</span></label>
            <input value={qty} onChange={e => setQty(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" dir="ltr" autoFocus
              className="rounded-lg border border-slate-300 px-3 py-2.5 text-lg font-semibold text-center focus:outline-none focus:ring-2 focus:ring-emerald-400" placeholder="0" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-slate-700">הערה (לא חובה)</label>
            <input value={note} onChange={e => setNote(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              placeholder={isAdd ? 'לדוגמה: קבלת 50 כרטיסים חדשים' : 'לדוגמה: נשלח ידנית ליולדת פלונית'} />
          </div>
          {isAdd && (
            <div className="rounded-lg border border-slate-200 px-3 py-2.5 flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
                <input type="checkbox" checked={isPurchase} onChange={e => setIsPurchase(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600" />
                אלה כרטיסים שנקנו — לרשום גם ב&quot;סך הכרטיסים שנקנו&quot;
              </label>
              {isPurchase ? (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm text-slate-500">תאריך הרכישה</span>
                  <input type="date" value={purchasedOn} max={today} onChange={e => setPurchasedOn(e.target.value)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400" />
                </div>
              ) : (
                <p className="text-xs text-slate-500">למשל כרטיסים שחזרו למגירה. המלאי יעלה, ו&quot;נקנו&quot; לא ישתנה.</p>
              )}
            </div>
          )}
          {/* סיכום חי — מה קורה למלאי אחרי העדכון.
              בהוספה: הכרטיסים מחולקים קודם לממתינות (FIFO), והיתרה נשארת במלאי. */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 flex flex-col gap-1.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">כמות המלאי הקיימת במערכת</span>
              <span className="font-semibold text-slate-800 ltr-num">{currentBalance}</span>
            </div>

            {/* מוצג תמיד — גם 0. שורה חסרה נראתה כתקלה ולא כמידע. */}
            {isAdd && (
              <div className="flex items-center justify-between">
                <span className={awaiting > 0 ? 'text-amber-700' : 'text-slate-500'}>יולדות הממתינות למלאי</span>
                <span className={`font-semibold ltr-num ${awaiting > 0 ? 'text-amber-700' : 'text-slate-500'}`}>{awaiting}</span>
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-slate-500">{isAdd ? 'כמות הכרטיסים שהינך מוסיף כעת' : 'כמות הכרטיסים שהינך מוריד כעת'}</span>
              <span className={`font-semibold ltr-num ${isAdd ? 'text-emerald-600' : 'text-rose-600'}`}>
                {qtyNum > 0 ? (isAdd ? `+${qtyNum}` : `-${qtyNum}`) : '—'}
              </span>
            </div>

            {isAdd && qtyNum > 0 && toWaiting > 0 && (
              <div className="flex items-center justify-between text-amber-700">
                <span>מתוכם יחולקו מיד לממתינות</span>
                <span className="font-semibold ltr-num">{toWaiting}</span>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 mt-0.5">
              <span className="font-medium text-slate-700">סך הכל יהיה במלאי אחרי העדכון</span>
              {/* dir=rtl על העטיפה — אחרת ltr-num מציב את המילה לפני המספר
                  ("כרטיסים 10"). המספר עצמו נשאר LTR. */}
              <span className="font-bold text-slate-900" dir="rtl">
                <span className="ltr-num">{finalBalance}</span> כרטיסים
              </span>
            </div>

            {isAdd && qtyNum > 0 && stillWaiting > 0 && (
              <p className="text-xs text-amber-700 pt-0.5">
                {stillWaiting} יולדות עדיין יישארו בהמתנה — אין מספיק כרטיסים לכולן.
              </p>
            )}
          </div>

          {isAdd && (
            <p className="text-xs text-slate-500 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
              יולדות שממתינות למלאי ישויכו אוטומטית לפי סדר הוותק ויקבלו שובר במייל.
            </p>
          )}
          {err && <p className="text-sm text-red-600">{err}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900">ביטול</button>
            <button onClick={submit} disabled={busy || !qty}
              className={`inline-flex items-center gap-1.5 text-white text-sm font-semibold rounded-lg px-5 py-2 disabled:opacity-50 ${isAdd ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : isAdd ? <Plus size={15} /> : <Minus size={15} />}
              {isAdd ? 'הוסף למלאי' : 'הורד מהמלאי'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// רישום רכישת כרטיסים.
//
// ⚠️ נפרד מ"הוסף מלאי" בכוונה. שתי פעולות שונות: רכישה עונה על "כמה נקנו
// בסך הכול" (מול חשבונית), והוספת מלאי על "כמה נכנסו למגירה עכשיו".
// ערבובן הוא מה שהחזיר מספרים שגויים שוב ושוב — יומן התנועות כולל גם
// החזרות של כרטיסים שנכשלו ותיקוני ספירה, שאינם רכישות.
//
// ⚠️ התאריך חובה ואין לו ברירת מחדל של "היום": רכישה מוזנת לרוב אחרי
// שהגיעה החשבונית, והתיעוד צריך לשקף את יום הרכישה בפועל.
// ─────────────────────────────────────────────────────────────────────────────
function PurchaseModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [qty, setQty] = useState('')
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const today = new Date().toISOString().slice(0, 10)
  const n = Number(qty)
  const valid = Number.isInteger(n) && n > 0 && !!date && date <= today

  const submit = async () => {
    if (!valid) { setErr('נדרשים כמות ותאריך רכישה תקינים'); return }
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/admin/card-stock', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: n, purchasedOn: date, note: note.trim() || undefined }),
      })
      const d = await r.json()
      if (!r.ok) { setErr(d.error || 'שגיאה'); setBusy(false); return }
      onDone(`נרשמה רכישה של ${n.toLocaleString('he-IL')} כרטיסים`)
    } catch (e) { setErr(networkErrorMessage(e)); setBusy(false) }
  }

  return (
    <div className="dlg-backdrop " dir="rtl" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <Plus size={16} className="text-slate-700" /> רישום רכישת כרטיסים
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>

        <div className="px-5 py-4 flex flex-col gap-3">
          <p className="text-[11px] leading-relaxed text-slate-500">
            רישום הרכישה מתעד <strong>כמה כרטיסים נרכשו ומתי</strong>. הוא אינו משנה את
            המלאי — להכנסת הכרטיסים למגירה יש להשתמש ב״הוסף מלאי״.
          </p>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">כמות כרטיסים</span>
            <input type="number" min={1} value={qty} onChange={e => setQty(e.target.value)} autoFocus
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm ltr-num focus:border-slate-500 focus:outline-none" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">
              תאריך הרכישה <span className="text-rose-600">*</span>
            </span>
            <input type="date" value={date} max={today} onChange={e => setDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm ltr-num focus:border-slate-500 focus:outline-none" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">הערה (רשות)</span>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="מספר חשבונית, ספק…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none" />
          </label>

          {err && (
            <p className="flex items-center gap-1.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              <AlertTriangle size={13} className="shrink-0" /> {err}
            </p>
          )}
        </div>

        <div className="flex gap-2 px-5 py-3.5 border-t border-slate-100">
          <button onClick={submit} disabled={busy || !valid}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold text-white hover:bg-slate-900 disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} שמור רכישה
          </button>
          <button onClick={onClose} disabled={busy}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            ביטול
          </button>
        </div>
      </div>
    </div>
  )
}
