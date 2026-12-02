'use client'
import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Check, X, Clock, ChevronDown, Loader2, FileText, AlertTriangle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { goToNextPending } from '@/lib/nextPending'
import { EligibilityStatus, ELIGIBILITY_LABELS } from '@/types'
import { approvalEmail, docsPendingEmail } from '@/lib/emailTemplates'
import { useDocTypes } from '@/lib/useDocTypes'
import { useToast } from '@/components/ui/Toast'
import { NOTES_CHANGED_EVENT } from './BeneficiaryNotesChat'
import { SmartMergeList, type SmartMergeView } from '@/components/lineage/SmartMergeList'

const PENDING_SET: EligibilityStatus[] = ['pending']

const STYLES: Record<string, string> = {
  pending:      'bg-amber-100 text-amber-800 hover:bg-amber-200 border-amber-200',
  approved:     'bg-green-100 text-green-800 hover:bg-green-200 border-green-200',
  rejected:     'bg-red-100 text-red-800 hover:bg-red-200 border-red-200',
  docs_pending: 'bg-blue-100 text-blue-800 hover:bg-blue-200 border-blue-200',
  docs_returned: 'bg-teal-100 text-teal-800 hover:bg-teal-200 border-teal-200',
  review:       'bg-gold-soft text-navy-dark hover:bg-line border-line',
  deep_review:  'bg-orange-100 text-orange-800 hover:bg-orange-200 border-orange-300',
}

export default function StatusControl({ id, status, advance, readOnly }: {
  id: string
  status: EligibilityStatus
  advance?: boolean
  /** תצוגה בלבד — מציג את הסטטוס בלי אפשרות לשנות אותו.
      משמש בכרטסת הלידה: הסטטוס של המשפחה נערך רק מכרטסת הצאצא. */
  readOnly?: boolean
}) {
  const router  = useRouter()
  const supabase = createClient()
  const toast = useToast()

  const { docTypes } = useDocTypes()
  const [open, setOpen]       = useState(false)
  const [saving, setSaving]   = useState(false)

  // סטטוס אופטימי מקומי — מתעדכן מיד בלחיצה כדי שהכפתור יגיב מיידית, בלי להמתין
  // ל-router.refresh() שטוען מחדש את כל הכרטיס מה-DB. מסונכרן חזרה כשה-prop משתנה.
  const [localStatus, setLocalStatus] = useState<EligibilityStatus>(status)
  useEffect(() => { setLocalStatus(status) }, [status])

  // Rejection modal
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [rejectionReason, setRejectionReason] = useState('')

  // חלונית "בדיקה מעמיקה" — שורת הסבר למה היחוס דורש בדיקה (נשמרת ומוצגת למנהל)
  const [showDeepModal, setShowDeepModal] = useState(false)
  const [deepReason, setDeepReason] = useState('')

  // docs_pending modal
  const [showDocsModal, setShowDocsModal] = useState(false)
  const [docsNotes, setDocsNotes]         = useState('')
  const [docsChecklist, setDocsChecklist] = useState<string[]>([])
  // בקשת תיקון עץ דורות — חלק ממעגל התיקונים
  const [lineageFix, setLineageFix]         = useState(false)
  const [lineageFixNote, setLineageFixNote] = useState('')
  const toggleDoc = (key: string) =>
    setDocsChecklist(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])

  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const isPending = PENDING_SET.includes(localStatus)
  const styleKey  = isPending ? 'pending' : (STYLES[localStatus] ? localStatus : 'pending')
  const label     = ELIGIBILITY_LABELS[localStatus] || localStatus
  const Icon      = isPending ? Clock : localStatus === 'approved' ? Check : localStatus === 'rejected' ? X : FileText

  const applyStatus = async (next: EligibilityStatus, extra?: { rejection_reason?: string; docs_notes?: string; required_docs?: string; lineage_fix_required?: boolean; lineage_fix_note?: string; deep_review_reason?: string }) => {
    setSaving(true)
    try {
      // כשעוברים לסטטוס שאינו "השלמת מסמכים" — מנקים את רשימת המסמכים הנדרשים.
      // יציאה ממעגל התיקונים (אישור/דחייה/החזרה לממתין) מנקה גם את שדות המעגל,
      // כדי שסבב עתידי יתחיל נקי; כניסה לסבב חדש מאפסת את חותמות ההחזרה.
      const update: Record<string, unknown> = {
        eligibility_status: next,
        updated_at: new Date().toISOString(),
        ...(next === 'docs_pending'
          // סבב תיקון חדש: מאפסים גם את ה-snapshot כדי שהתיקון הבא יצלם כבסיס
          // את השרשרת הנוכחית (תוצאת הסבב הקודם), ולא את המקור מלפני סבב 1 —
          // אחרת הבאנר משווה מול גרסה ישנה מדי ומציג הבדלים שכבר טופלו.
          ? { lineage_fixed_at: null, docs_returned_at: null, lineage_chain_before_fix: null, docs_sent_at: new Date().toISOString() }
          : next === 'docs_returned'
            ? {}
            : {
                required_docs: '',
                lineage_fix_required: false, lineage_fix_note: '',
                lineage_fixed_at: null, lineage_chain_before_fix: null,
                docs_sent_at: null, docs_returned_at: null,
              }),
        ...extra,
      }
      const { error } = await supabase.from('beneficiaries').update(update).eq('id', id)
      if (error) throw error

      // עדכון אופטימי מיידי — הכפתור משתקף כבר עכשיו, בלי להמתין ל-refresh.
      setLocalStatus(next)
      setOpen(false)
      setSaving(false)

      // פעולות הלוואי (מייל, סנכרון נדרים, צביעת עץ הדורות) רצות ברקע ולא חוסמות את ה-UI.
      void fetch('/api/admin/send-status-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: next, reason: extra?.rejection_reason, docsNotes: extra?.docs_notes }),
      }).catch(() => {})
      // שמירת רשומת היסטוריה של בקשת התיקון — כדי שתמיד נדע מה ביקשנו מהצאצא.
      if (next === 'docs_pending') {
        void fetch('/api/admin/docs-fix-request', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            beneficiaryId: id,
            required_docs: extra?.required_docs,
            docs_notes: extra?.docs_notes,
            lineage_fix_required: extra?.lineage_fix_required,
            lineage_fix_note: extra?.lineage_fix_note,
          }),
        })
          // הבקשה כותבת גם לתיעוד המשפחה — מרעננים את התיבה כדי שההערה
          // תופיע מיד ולא רק אחרי רענון ידני של הדף.
          .then(() => window.dispatchEvent(new CustomEvent(NOTES_CHANGED_EVENT)))
          .catch(() => {})
      }
      // ⚠️ אותו היגיון גם בדחייה: הסיבה נשלחה במייל לצאצא ונשמרה בעמודה,
      // אך לא הופיעה בתיעוד — ולכן "למה דחינו אותו" לא היה ניתן לאחזור.
      if (next === 'rejected' && extra?.rejection_reason?.trim()) {
        void fetch('/api/admin/beneficiary-notes', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            beneficiaryId: id,
            body: `הבקשה נדחתה\nהסיבה שנשלחה לצאצא: ${extra.rejection_reason.trim()}`,
          }),
        })
          .then(() => window.dispatchEvent(new CustomEvent(NOTES_CHANGED_EVENT)))
          .catch(() => {})
      }
      void fetch(next === 'approved' ? '/api/nedarim/save-client' : '/api/nedarim/delete-client', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ beneficiaryId: id }),
      }).catch(() => {})
      void fetch('/api/admin/approve-lineage', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiaryId: id, approved: next === 'approved', acceptMerges: [...acceptRef.current] }),
      }).catch(() => {})

      // טיפול בצאצא ממתין מתוך הכרטסת → קפיצה לצאצא הממתין הבא.
      // אחרת מרעננים את שאר הכרטיס ברקע (הבאנר, נתונים נגזרים) — לא חוסם את המשוב.
      if (advance && next !== 'pending') {
        await goToNextPending(supabase, router, { table: 'beneficiaries', statusColumn: 'eligibility_status', pendingValues: ['pending'], currentId: id, detailBase: '/admin/beneficiaries', listPath: '/admin/beneficiaries' })
      } else {
        router.refresh()
      }
    } catch (err: unknown) {
      setLocalStatus(status) // גלגול אחורה במקרה כשל
      toast.error(`שגיאה בעדכון הסטטוס: ${err instanceof Error ? err.message : String(err)}`)
      setSaving(false)
    }
  }

  // ── אישור יחוס: מה עוד יאושר בדרך ──────────────────────────────────────────
  //
  // ⚠️ אישור נרשם מאמת גם את *כל אבותיו הממתינים* עד הצומת המאושר הראשון —
  // פעולה רחבה בהרבה ממה שהכפתור "אישור יחוס" מרמז. עד כה זה קרה בשקט, ומנהל
  // גילה בדיעבד שצבע חצי ענף. כאן מציגים לו את הרשימה המלאה, לפי סדר הדורות,
  // *לפני* שמשהו קורה.
  //
  // ⚠️ הרשימה מגיעה מהשרת ולא מחושבת כאן: אותה planApproveChain שתבצע בפועל.
  // חישוב מקביל בצד הלקוח היה נפרד ממנה בתיקון הראשון, והאזהרה הייתה מבטיחה
  // דבר אחד בזמן שהשרת עושה אחר.
  const [chainWarn, setChainWarn] = useState<{ id: string; name: string; generation: number; isSelf: boolean }[] | null>(null)
  const [loadingChain, setLoadingChain] = useState(false)
  // 🔗 האישור החכם: כפילויות על השרשרת שיתאחדו (auto) או שמחכות לסימון.
  const [merges, setMerges] = useState<SmartMergeView[]>([])
  const [accept, setAccept] = useState<Set<string>>(new Set())
  const acceptRef = useRef<Set<string>>(new Set())
  const toggleAccept = (key: string) => setAccept(prev => {
    const nx = new Set(prev)
    if (nx.has(key)) nx.delete(key); else nx.add(key)
    acceptRef.current = nx
    return nx
  })

  const handleOptionClick = async (next: EligibilityStatus) => {
    setOpen(false)
    if (next === 'rejected') { setShowRejectModal(true); return }
    if (next === 'docs_pending') { setShowDocsModal(true); return }
    if (next === 'deep_review') { setDeepReason(''); setShowDeepModal(true); return }

    if (next === 'approved') {
      setLoadingChain(true)
      try {
        const res = await fetch(`/api/admin/approve-lineage?beneficiaryId=${encodeURIComponent(id)}`, { cache: 'no-store' })
        const d = await res.json()
        setLoadingChain(false)
        // ⚠️ רק כשיש *אבות* שיושפעו. אישור שנוגע בנרשם בלבד אינו מפתיע איש,
        // ואזהרה עליו הייתה הופכת לרעש שלומדים ללחוץ עליו בלי לקרוא.
        // 🔗 ונפתחת גם כשיש כפילות בשרשרת — האיחוד הוא פעולה שהמנהל צריך לראות.
        const ms = (res.ok && Array.isArray(d.merges) ? d.merges : []) as SmartMergeView[]
        acceptRef.current = new Set(); setAccept(new Set()); setMerges(ms)
        if (res.ok && ((d.ancestors ?? 0) > 0 || ms.length > 0)) { setChainWarn(d.chain ?? []); return }
      } catch {
        setLoadingChain(false)
        // ⚠️ כשל בתצוגה המקדימה אינו חוסם אישור — הוא רק מוותר על האזהרה.
      }
    }
    applyStatus(next)
  }

  const options: { value: EligibilityStatus; label: string; cls: string; icon: typeof Check }[] = [
    { value: 'approved',     label: 'אישור יחוס',       cls: 'text-green-700 hover:bg-green-50',  icon: Check    },
    { value: 'rejected',     label: 'דחה',              cls: 'text-red-600 hover:bg-red-50',      icon: X        },
    // ⚠️ "השלמת מסמכים" הוסר מתפריט הצאצא בכוונה: הבקשה נעשית מהמחלקה שצריכה
    // את המסמכים (כרטסת הלידה / ההלוואה), שם יודעים מה חסר ובשביל מה. התצוגה
    // של הסטטוס נשארה — משפחה שנמצאת במעגל התיקונים עדיין מוצגת כך כאן.
    // המסמכים והפרטים תקינים, רק היחוס צריך בדיקה — עובר לאחראי הבדיקה המעמיקה
    { value: 'deep_review',  label: 'העבר לאישור מנהל לאחר בדיקת מסמכים', cls: 'text-orange-700 hover:bg-orange-50', icon: AlertTriangle },
    { value: 'pending',      label: 'החזר לממתין',      cls: 'text-amber-700 hover:bg-amber-50',  icon: Clock    },
  ]

  return (
    <>
      <div className="relative" ref={ref}>
        <button
          onClick={() => { if (!readOnly) setOpen((o) => !o) }}
          disabled={saving || loadingChain || readOnly}
          title={readOnly ? 'סטטוס המשפחה — ניתן לשינוי מכרטסת הצאצא בלבד' : undefined}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            readOnly ? 'cursor-default disabled:opacity-100' : 'disabled:opacity-60'
          } ${STYLES[styleKey]}`}
        >
          {/* ⚠️ הספינר כולל את טעינת התצוגה המקדימה: התפריט נסגר מיד עם
              הלחיצה, ובלי סימן הכפתור נראה תקוע עד שהאזהרה נפתחת. */}
          {(saving || loadingChain) ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
          {label}
          {!readOnly && <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />}
        </button>

        {open && (
          <div className="absolute z-20 mt-1 left-0 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1">
            {options
              .filter((o) => o.value !== status && !(o.value === 'pending' && isPending))
              .map((o) => {
                const OIcon = o.icon
                return (
                  <button
                    key={o.value}
                    onClick={() => handleOptionClick(o.value)}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-right transition-colors ${o.cls}`}
                  >
                    <OIcon size={15} />
                    {o.label}
                  </button>
                )
              })}
          </div>
        )}
      </div>

      {/* Rejection modal */}
      {showRejectModal && (
        <div className="dlg-backdrop " dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-red-100 flex items-center justify-center">
                <AlertTriangle size={18} className="text-red-600" />
              </div>
              <h2 className="text-base font-bold text-slate-900">אשר דחייה</h2>
            </div>
            <p className="text-sm text-slate-500 mb-3">סיבת הדחייה תופיע במייל שישלח לצאצא.</p>
            <textarea
              value={rejectionReason}
              onChange={e => setRejectionReason(e.target.value)}
              placeholder="הזן סיבת דחייה (אופציונלי)..."
              rows={3}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400 resize-none"
            />
            <div className="flex gap-2 mt-4 justify-end">
              <button onClick={() => { setShowRejectModal(false); setRejectionReason('') }}
                className="px-4 py-2 text-sm rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                ביטול
              </button>
              <button
                disabled={saving}
                onClick={() => {
                  setShowRejectModal(false)
                  applyStatus('rejected', { rejection_reason: rejectionReason })
                }}
                className="px-4 py-2 text-sm rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving && <Loader2 size={13} className="animate-spin" />}
                אשר דחייה
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deep review modal — הסבר למה היחוס דורש בדיקה מעמיקה (למנהל) */}
      {showDeepModal && (
        <div className="dlg-backdrop " dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-orange-100 flex items-center justify-center">
                <AlertTriangle size={18} className="text-orange-600" />
              </div>
              <h2 className="text-base font-bold text-slate-900">העברה לבדיקת יחוס מעמיקה</h2>
            </div>
            <div className="mb-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-bold text-red-700">
              חובה לבדוק את כל המסמכים לפני שליחה לבדיקה מעמיקה!
            </div>
            <p className="text-sm text-slate-500 mb-3 leading-relaxed">
              המסמכים והפרטים תקינים — רק סדר היחוס דורש בדיקה. פרטו מה לא ברור ביחוס,
              וההסבר יוצג למנהל האחראי על הבדיקה.
            </p>
            <textarea
              value={deepReason}
              onChange={e => setDeepReason(e.target.value)}
              placeholder="למה היחוס דורש בדיקה מעמיקה? (למשל: הוסיף דור שאינו במאגר בין דור 3 ל-4)"
              rows={3}
              autoFocus
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400 resize-none"
            />
            <div className="flex gap-2 mt-4 justify-end">
              <button onClick={() => { setShowDeepModal(false); setDeepReason('') }}
                className="px-4 py-2 text-sm rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                ביטול
              </button>
              <button
                disabled={saving || !deepReason.trim()}
                onClick={() => { setShowDeepModal(false); applyStatus('deep_review', { deep_review_reason: deepReason.trim() }) }}
                className="px-4 py-2 text-sm rounded-lg bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving && <Loader2 size={13} className="animate-spin" />}
                העבר לבדיקה מעמיקה
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Docs pending modal */}
      {showDocsModal && (
        <div className="dlg-backdrop " dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-blue-100 flex items-center justify-center">
                <FileText size={18} className="text-blue-600" />
              </div>
              <h2 className="text-base font-bold text-slate-900">השלמת מסמכים</h2>
            </div>
            <p className="text-sm text-slate-500 mb-2">סמן אילו מסמכים חסרים. הצאצא יקבל מייל עם קישור להעלאתם.</p>
            <p className="text-xs font-bold text-red-600 mb-3">⚠️ ת&quot;ז והספח הם שני מסמכים נפרדים — יש לסמן את שניהם.</p>
            <div className="flex flex-col gap-1.5 mb-3">
              {docTypes.map(opt => {
                const checked = docsChecklist.includes(opt.value)
                return (
                  <label key={opt.value}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-colors text-sm
                      ${checked ? 'border-blue-300 bg-blue-50 text-blue-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggleDoc(opt.value)}
                      className="w-4 h-4 accent-blue-600" />
                    {opt.label}
                  </label>
                )
              })}
            </div>
            {/* תיקון עץ הדורות — חלק ממעגל התיקונים: הצאצא יידרש לבנות מחדש את השרשרת בפורטל */}
            <div className={`rounded-lg border mb-3 transition-colors ${lineageFix ? 'border-line-strong bg-sand' : 'border-slate-200'}`}>
              <label className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer text-sm ${lineageFix ? 'text-navy-dark font-medium' : 'text-slate-600 hover:bg-slate-50'}`}>
                <input type="checkbox" checked={lineageFix} onChange={() => setLineageFix(v => !v)}
                  className="w-4 h-4 accent-navy" />
                עץ הדורות דרוש תיקון
              </label>
              {lineageFix && (
                <div className="px-3 pb-3">
                  <textarea
                    value={lineageFixNote}
                    onChange={e => setLineageFixNote(e.target.value)}
                    placeholder="מה לא תקין בדורות? (חובה — יוצג לצאצא במייל ובפורטל)..."
                    rows={2}
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold resize-none"
                  />
                  <p className="text-[11px] text-navy mt-1">הצאצא יתבקש לבנות מחדש את שרשרת הדורות שלו באזור האישי.</p>
                </div>
              )}
            </div>
            <textarea
              value={docsNotes}
              onChange={e => setDocsNotes(e.target.value)}
              placeholder="הערה נוספת לצאצא (לא חובה)..."
              rows={2}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 resize-none"
            />
            <div className="flex gap-2 mt-4 justify-end">
              <button onClick={() => { setShowDocsModal(false); setDocsNotes(''); setDocsChecklist([]); setLineageFix(false); setLineageFixNote('') }}
                className="px-4 py-2 text-sm rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">
                ביטול
              </button>
              <button
                disabled={saving || (docsChecklist.length === 0 && !lineageFix) || (lineageFix && !lineageFixNote.trim())}
                onClick={() => {
                  setShowDocsModal(false)
                  applyStatus('docs_pending', {
                    docs_notes: docsNotes, required_docs: docsChecklist.join(','),
                    lineage_fix_required: lineageFix, lineage_fix_note: lineageFix ? lineageFixNote.trim() : '',
                  })
                  setDocsChecklist([]); setDocsNotes(''); setLineageFix(false); setLineageFixNote('')
                }}
                className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving && <Loader2 size={13} className="animate-spin" />}
                שלח ועדכן סטטוס
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── אזהרת מפל האישור ─────────────────────────────────────────────────
          נפתחת רק כשיש אבות שיושפעו, ומציגה את כולם לפי סדר הדורות — מהקדום
          לחדש, כפי שקוראים שרשרת יוחסין. */}
      {chainWarn && (
        <div className="dlg-backdrop " dir="rtl"
          onClick={() => !saving && setChainWarn(null)}>
          <div className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="mb-3 flex items-start gap-2.5">
              <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-500" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">{chainWarn.some(s => !s.isSelf) ? 'שים לב — האישור לא נעצר בו' : 'אישור יחוס'}</h2>
                <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
                  יחוס אינו מוכח אם חוליה אחת בשרשרת אינה מאומתת. לכן אישור הצאצא הזה יאשר
                  גם את <strong>{chainWarn.filter(s => !s.isSelf).length} הדורות שמעליו</strong> שעדיין ממתינים לאימות.
                </p>
              </div>
            </div>

            <SmartMergeList merges={merges} accept={accept} onToggle={toggleAccept} disabled={saving} />

            <p className="mb-1.5 text-[11px] font-bold text-slate-500">כל מי שיאושר, לפי הסדר:</p>
            <ol className="mb-4 overflow-hidden rounded-xl border border-slate-200">
              {chainWarn.map((s, i) => (
                <li key={s.id}
                  className={`flex items-center gap-2 px-3 py-2 text-[12.5px] ${i % 2 ? 'bg-slate-50/60' : 'bg-white'} ${s.isSelf ? 'font-bold text-navy-dark' : 'text-slate-700'}`}>
                  <span className="w-14 shrink-0 text-[11px] text-slate-400">דור {s.generation}</span>
                  <span className="min-w-0 flex-1 truncate">{s.name}</span>
                  {s.isSelf && <span className="shrink-0 rounded-full bg-gold-soft px-2 py-0.5 text-[10px] font-bold text-navy-dark">הצאצא הזה</span>}
                </li>
              ))}
            </ol>

            <div className="flex justify-end gap-2">
              <button onClick={() => setChainWarn(null)} disabled={saving}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50">
                ביטול
              </button>
              <button
                onClick={() => { const n = chainWarn.length; setChainWarn(null); void applyStatus('approved'); void n }}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-green-700 disabled:opacity-50">
                {saving && <Loader2 size={13} className="animate-spin" />}
                {chainWarn.length > 1 ? `אשר את כל ${chainWarn.length} הדורות` : 'אשר'}
                {merges.some(m => m.allowed && (m.auto || accept.has(m.key))) && ' ואחד כפילויות'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
