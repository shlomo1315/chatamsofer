'use client'
import { aidMoney } from '@/lib/aidCurrency'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Send, Check, X, Clock, Loader2, AlertTriangle, Trash2 } from 'lucide-react'
import type { FinancialAidRequest } from '@/types'
import { finalMessageDraft } from '@/lib/medicalRequest'
import { needsFamilyApproval } from '@/lib/aidDepartmentV2'
import { FINANCIAL_AID_STATUS_LABELS, FINANCIAL_AID_STATUS_COLORS } from '@/types'
import Card from '@/components/ui/Card'
import { useConfirm } from '@/components/ui/ConfirmDialog'
import { useCan } from '@/components/StaffPermissions'

const fmtDateTime = (d?: string) => d ? new Date(d).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const ELIGIBILITY_LBL: Record<string, string> = {
  pending: 'ממתין לאישור ראשוני', review: 'ממתין לאישור מסמכים', docs_pending: 'השלמת מסמכים', rejected: 'נדחה',
}

export default function FinancialAidDetail({ req }: { req: FinancialAidRequest }) {
  const router = useRouter()
  const { confirm, confirmDialog } = useConfirm()
  const canEdit = useCan('financial_aid', 'edit')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [amountInput, setAmountInput] = useState('')

  // המשפחה חייבת להיות מאושרת במערכת לפני אישור בקשת הסיוע
  // בקשה ציבורית ממי שאינו רשום: אין משפחה לאשר, וההחלטה והסכום מוזנים ידנית
  const hasBen = !!req.beneficiary_id
  const isPublic = req.source === 'public'
  // 🔴 13.12.2026 (החלטת המשתמש): משפחה שטרם אושרה אינה חוסמת שליחה למנהל או אישור — הודעה לידיעה בלבד
  const familyPending = needsFamilyApproval(req as { claimed_descendant?: boolean | null; beneficiary_id?: string | null }, req.beneficiary)
  const applicantName = req.beneficiary ? ([req.beneficiary.family_name, req.beneficiary.full_name].filter(Boolean).join(' ') || req.beneficiary.full_name) : (req.applicant_name || '')
  const draft = finalMessageDraft(applicantName, req.status === 'approved', req.amount ?? null)
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [sentFinal, setSentFinal] = useState(!!req.final_message_sent_at)

  const sendFinal = async () => {
    if (!(await confirm({ title: 'שליחת הודעה סופית', message: 'לשלוח את ההודעה למבקש?', confirmLabel: 'שליחה' }))) return
    setBusy('final'); setErr('')
    try {
      const r = await fetch('/api/admin/financial-aid/final-message', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: req.id, subject, body }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'שגיאה')
      setSentFinal(true); router.refresh()
    } catch (e) { setErr(e instanceof Error ? e.message : 'שגיאת רשת') }
    setBusy(null)
  }
  // עדכון ידני (override)
  const del = async () => {
    if (!(await confirm({ title: 'מחיקת בקשת סיוע', message: 'למחוק בקשת סיוע זו? הפעולה אינה הפיכה.', confirmLabel: 'מחיקה', danger: true }))) return
    setBusy('delete'); setErr('')
    try {
      // דרך השרת: מוחק גם את ההתכתבות בכרטסת, כתובות התשובה וקבצי הטופס, ורושם ביומן
      const r = await fetch('/api/admin/financial-aid/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: req.id }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'שגיאה במחיקה')
      router.push('/admin/financial-aid')
    } catch (e) { setErr(e instanceof Error ? e.message : 'שגיאה'); setBusy(null) }
  }

  const setStatus = async (status: string, amount?: number | null) => {
    setBusy(status); setErr('')
    try {
      const r = await fetch('/api/admin/financial-aid/decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: req.id, status, amount: amount ?? null }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'שגיאה')
      router.refresh()
    } catch (e) { setErr(e instanceof Error ? e.message : 'שגיאה') }
    setBusy(null)
  }

  return (
    <>
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-slate-500 uppercase">החלטה ועדכון ידני</h2>
        <span className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-full ${FINANCIAL_AID_STATUS_COLORS[req.status]}`}>{FINANCIAL_AID_STATUS_LABELS[req.status]}</span>
      </div>

      {familyPending && hasBen && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="text-sm text-amber-800">
            <p className="font-semibold">המשפחה טרם אושרה במערכת ({ELIGIBILITY_LBL[req.beneficiary?.eligibility_status ?? ''] ?? req.beneficiary?.eligibility_status}).</p>
            <p className="mt-0.5">לידיעה בלבד, אפשר להמשיך בטיפול בבקשה. <Link href={`/admin/beneficiaries/${req.beneficiary_id}`} className="font-semibold underline hover:text-amber-900">לכרטיס המשפחה</Link></p>
          </div>
        </div>
      )}

      {req.status === 'approved' && (
        <div className="rounded-xl border border-green-200 bg-green-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 bg-green-100/60">
            <span className="text-sm font-bold text-green-800">✅ הבקשה אושרה</span>
            <span className="text-lg font-extrabold text-green-700 ltr-num">{aidMoney(req.amount, req.amount_currency)}</span>
          </div>
          <dl className="px-4 py-2.5 text-xs text-green-800 divide-y divide-green-100">
            <div className="flex justify-between py-1"><dt className="text-green-600">סכום מאושר</dt><dd className="font-semibold ltr-num">{aidMoney(req.amount, req.amount_currency)}</dd></div>
            <div className="flex justify-between py-1"><dt className="text-green-600">התקבל מהגורם המאשר</dt><dd className="font-semibold ltr-num">{fmtDateTime(req.decision_replied_at)}</dd></div>
            <div className="flex justify-between py-1"><dt className="text-green-600">הודעה למבקש</dt><dd className="font-semibold">{isPublic ? (sentFinal ? 'נשלחה ✓' : 'טרם נשלחה') : 'נשלחה ✓'}</dd></div>
          </dl>
        </div>
      )}
      {req.status === 'rejected' && (
        <div className="rounded-xl border border-red-200 bg-red-50 overflow-hidden">
          <div className="px-4 py-3 bg-red-100/60 text-sm font-bold text-red-800">❌ הבקשה נדחתה</div>
          <dl className="px-4 py-2.5 text-xs text-red-800 divide-y divide-red-100">
            <div className="flex justify-between py-1"><dt className="text-red-500">התקבל מהגורם המאשר</dt><dd className="font-semibold ltr-num">{fmtDateTime(req.decision_replied_at)}</dd></div>
            <div className="flex justify-between py-1"><dt className="text-red-500">הודעה למבקש</dt><dd className="font-semibold">{isPublic ? (sentFinal ? 'נשלחה ✓' : 'טרם נשלחה') : 'נשלחה ✓'}</dd></div>
          </dl>
        </div>
      )}

      {err && <p className="text-sm text-red-600">{err}</p>}

      {/* עדכון ידני */}
      {canEdit && (
        <div className="mt-2 pt-3 border-t border-slate-100">
          <p className="text-xs text-slate-400 mb-2">{isPublic ? 'החלטה וסכום (הזנה ידנית):' : 'עדכון ידני (במידת הצורך):'}</p>
          <div className="flex items-center gap-2 flex-wrap">
            <input type="number" min="0" value={amountInput} onChange={e => setAmountInput(e.target.value)} placeholder="סכום" className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <button onClick={() => setStatus('approved', parseInt(amountInput, 10) || 0)} disabled={!amountInput || busy === 'approved'}
              className="inline-flex items-center gap-1 text-xs font-medium text-green-700 border border-green-200 hover:bg-green-50 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg px-2.5 py-1.5"><Check size={13} /> אשר בסכום</button>
            <button onClick={() => setStatus('rejected')} disabled={busy === 'rejected'}
              className="inline-flex items-center gap-1 text-xs font-medium text-red-600 border border-red-200 hover:bg-red-50 rounded-lg px-2.5 py-1.5"><X size={13} /> דחה</button>
            <button onClick={() => setStatus('pending')} disabled={busy === 'pending'}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 border border-amber-200 hover:bg-amber-50 rounded-lg px-2.5 py-1.5"><Clock size={13} /> החזר לממתין</button>
          </div>
        </div>
      )}

      {/* הודעה סופית למבקש: טיוטה שהמזכיר עורך ושולח ידנית */}
      {canEdit && isPublic && (req.status === 'approved' || req.status === 'rejected') && (
        <div className="mt-2 pt-3 border-t border-slate-100 flex flex-col gap-2">
          <p className="text-xs font-semibold text-slate-600">הודעה סופית למבקש {sentFinal && <span className="text-green-700">· נשלחה ✓</span>}</p>
          <input value={subject} onChange={e => setSubject(e.target.value)} aria-label="נושא" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
          <textarea value={body} onChange={e => setBody(e.target.value)} rows={8} aria-label="תוכן ההודעה" className="rounded-lg border border-slate-300 px-3 py-2 text-sm leading-relaxed" />
          <button onClick={sendFinal} disabled={busy === 'final' || !(req.applicant_email || req.beneficiary?.email)}
            className="self-start inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold rounded-xl px-5 py-2">
            {busy === 'final' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} {sentFinal ? 'שלח שוב' : 'שלח למבקש'}
          </button>
          {!(req.applicant_email || req.beneficiary?.email) && <p className="text-xs text-amber-700">אין כתובת מייל למבקש.</p>}
        </div>
      )}

      {/* מחיקת הבקשה */}
      <div className="mt-1 pt-3 border-t border-slate-100">
        <button onClick={del} disabled={busy === 'delete'}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50">
          {busy === 'delete' ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} מחק בקשה
        </button>
      </div>
    </Card>
    {confirmDialog}
    </>
  )
}
