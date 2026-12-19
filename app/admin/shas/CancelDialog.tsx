'use client'
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { dafimText } from '@/lib/shas/admin'
import { api, CANCEL_REASONS } from './types'

// ביטול לימוד ממסך הניהול — 🔴 סיבה חובה (החלטת שלמה 18.12). הכפתור לא נלחץ עד שנבחרה סיבה.
// הביטול נרשם ביומן הנרשם עם שם איש הצוות, הסיבה והפירוט.
export default function CancelDialog({ commitment, onClose, onDone }: {
  commitment: { id: string; label: string; learnerName: string | null; dafim: number }
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!reason || busy) return
    setBusy(true)
    try {
      const qs = new URLSearchParams({ id: commitment.id, reason, ...(note.trim() ? { note: note.trim() } : {}) })
      await api(`/api/admin/shas/commitments?${qs}`, { method: 'DELETE' })
      toast.success('הלימוד בוטל והדפים חזרו להיות פנויים')
      onClose()
      await onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הביטול נכשל')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="ביטול לימוד" size="sm" footer={
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={!reason || busy}
          className="inline-flex items-center gap-2 rounded-lg border border-[#EBC7C7] bg-white px-4 py-2 text-sm font-bold text-[#9B2C2C] hover:bg-[#FBEAEA] disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} ביטול הלימוד
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-line-strong bg-white px-4 py-2 text-sm font-bold text-navy hover:bg-sand">חזרה</button>
      </div>
    }>
      <p className="text-sm text-ink-soft"><b className="text-ink">{commitment.label}</b> · {commitment.learnerName ?? 'ללא שם'}</p>
      <p className="mb-3 mt-2 text-sm text-ink">
        {dafimText(commitment.dafim)} יחזרו להיות פנויים בטלפון ובנדרים. הביטול נרשם בהיסטוריה של הנרשם, עם שמך והסיבה.
      </p>
      <label htmlFor="shas-cancel-reason" className="mb-1 block text-xs font-bold text-ink-soft">סיבה (חובה)</label>
      <select id="shas-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)}
        className="w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none">
        <option value="">בחירת סיבה…</option>
        {CANCEL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      <label htmlFor="shas-cancel-note" className="mb-1 mt-3 block text-xs font-bold text-ink-soft">פירוט</label>
      <textarea id="shas-cancel-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="לא חובה"
        className="w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none" />
    </Modal>
  )
}
