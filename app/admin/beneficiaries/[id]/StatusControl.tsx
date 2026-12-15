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
import { ApproveLineageDialog, approveSummary } from '@/components/lineage/ApproveLineageDialog'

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

export default function StatusControl({ id, status, advance, readOnly, autoRejected }: {
  id: string
  status: EligibilityStatus
  /** 🔴 15.12 — נדחה אוטומטית (lib/familyLineageEdit isAutoRejection): תווית "נדחה אוטומטית". */
  autoRejected?: boolean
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
  const label     = localStatus === 'rejected' && autoRejected ? 'נדחה אוטומטית' : (ELIGIBILITY_LABELS[localStatus] || localStatus)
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
        // 🔴 (15.12, שלמה) דחייה ידנית מוחקת את סיבת המערכת. אחרת סיבה ישנה של
        // "פחות משבעה דורות" הייתה נראית כדחייה אוטומטית ופותחת למשפחה עריכה
        // (lib/familyLineageEdit). נדחה ידנית = נעול, רק המשרד מתקן.
        ...(next === 'rejected' ? { deep_review_reason: null } : {}),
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
      // 🔴 (13.12) אישור: הדורות כבר אושרו בחלונית האחידה לפני השינוי הזה. כאן רק
      // סטטוס אחר — הצומת של הנרשם חוזר לממתין (עם שומר הענף המאושר).
      if (next !== 'approved') {
        void fetch('/api/admin/approve-lineage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ beneficiaryId: id, approved: false }),
        }).catch(() => {})
      }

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
  // 🔴 (13.12) החלונית האחידה: מה יאושר (הנרשם וכל מי שמעליו), כפילויות, דור
  // שנפסל (חוסם) ודורות 2–5 שלא בקובץ המאושר (מנהל בלבד). רק אחרי שהדורות אושרו
  // בהצלחה משתנה סטטוס המשפחה. components/lineage/ApproveLineageDialog.
  const [approveOpen, setApproveOpen] = useState(false)

  const handleOptionClick = async (next: EligibilityStatus) => {
    setOpen(false)
    if (next === 'rejected') { setShowRejectModal(true); return }
    if (next === 'docs_pending') { setShowDocsModal(true); return }
    if (next === 'deep_review') { setDeepReason(''); setShowDeepModal(true); return }

    if (next === 'approved') { setApproveOpen(true); return }
    applyStatus(next)
  }

  const options: { value: EligibilityStatus; label: string; cls: string; icon: typeof Check }[] = [
    { value: 'approved',     label: 'אישור יחוס',       cls: 'text-green-700 hover:bg-green-50',  icon: Check    },
    { value: 'rejected',     label: 'דחה',              cls: 'text-red-600 hover:bg-red-50',      icon: X        },
    // ⚠️ "השלמת מסמכים" הוסר מתפריט הצאצא בכוונה: הבקשה נעשית מהמחלקה שצריכה
    // את המסמכים (כרטסת הלידה / ההלוואה), שם יודעים מה חסר ובשביל מה. התצוגה
    // של הסטטוס נשארה — משפחה שנמצאת במעגל התיקונים עדיין מוצגת כך כאן.
    // המסמכים והפרטים תקינים, רק היחוס צריך בדיקה — עובר לאחראי הבדיקה המעמיקה
    { value: 'deep_review',  label: 'העבר לבדיקה מעמיקה', cls: 'text-orange-700 hover:bg-orange-50', icon: AlertTriangle },
    { value: 'pending',      label: 'החזר לממתין',      cls: 'text-amber-700 hover:bg-amber-50',  icon: Clock    },
  ]

  return (
    <>
      <div className="relative" ref={ref}>
        <button
          onClick={() => { if (!readOnly) setOpen((o) => !o) }}
          disabled={saving || readOnly}
          title={readOnly ? 'סטטוס המשפחה — ניתן לשינוי מכרטסת הצאצא בלבד' : undefined}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            readOnly ? 'cursor-default disabled:opacity-100' : 'disabled:opacity-60'
          } ${STYLES[styleKey]}`}
        >
          {/* ⚠️ הספינר כולל את טעינת התצוגה המקדימה: התפריט נסגר מיד עם
              הלחיצה, ובלי סימן הכפתור נראה תקוע עד שהאזהרה נפתחת. */}
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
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
      {approveOpen && (
        <ApproveLineageDialog
          start={{ beneficiaryId: id }} from="beneficiary" title="אישור יחוס" allowAlready
          onClose={() => setApproveOpen(false)}
          onDone={r => {
            setApproveOpen(false)
            if (!r.already) toast.success(approveSummary(r))
            void applyStatus('approved')
          }}
        />
      )}
    </>
  )
}
