'use client'
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { cleanIdNumber, cleanPhone, isValidPhone } from '@/lib/shas/data'
import { api } from './types'

const INPUT = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15'
const LABEL = 'mb-1 block text-xs font-bold text-ink-soft'

// הוספת לומד ידנית (מקור "ידני"). ת"ז נבדקת עם ספרת ביקורת כבר כאן, והשרת בודק שוב.
export default function AddLearnerModal({ onClose, onCreated, onOpenExisting }: {
  onClose: () => void
  onCreated: (id: string) => void | Promise<void>
  onOpenExisting: (id: string) => void
}) {
  const toast = useToast()
  const [idNumber, setIdNumber] = useState('')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [city, setCity] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; existingId?: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!cleanIdNumber(idNumber)) { setError({ text: 'מספר תעודת זהות לא תקין (ספרת הביקורת שגויה)' }); return }
    if (!fullName.trim()) { setError({ text: 'יש למלא שם מלא' }); return }
    if (phone.trim() && !isValidPhone(cleanPhone(phone))) { setError({ text: 'מספר טלפון לא תקין' }); return }
    setBusy(true)
    try {
      const r = await api<{ learnerId: string }>('/api/admin/shas/learners', {
        method: 'POST', body: JSON.stringify({ idNumber, fullName, phone, city }),
      })
      toast.success('הלומד נוסף')
      await onCreated(r.learnerId)
    } catch (err) {
      const data = (err as { data?: { learnerId?: string } }).data
      setError({ text: err instanceof Error ? err.message : 'השמירה נכשלה', existingId: data?.learnerId })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="הוספת לומד" size="md">
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className={LABEL} htmlFor="shas-new-id">תעודת זהות</label>
          <input id="shas-new-id" className={`${INPUT} ltr-num`} inputMode="numeric" maxLength={9} value={idNumber}
            onChange={(e) => setIdNumber(e.target.value.replace(/\D/g, ''))} required autoFocus />
        </div>
        <div>
          <label className={LABEL} htmlFor="shas-new-name">שם מלא</label>
          <input id="shas-new-name" className={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} required />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="shas-new-phone">טלפון</label>
            <input id="shas-new-phone" className={`${INPUT} ltr-num`} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} />
          </div>
          <div>
            <label className={LABEL} htmlFor="shas-new-city">עיר</label>
            <input id="shas-new-city" className={INPUT} value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} />
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {error.text}
            {error.existingId && (
              <button type="button" onClick={() => onOpenExisting(error.existingId!)} className="mr-2 font-bold underline">פתיחת הכרטיס</button>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink-soft hover:bg-sand">ביטול</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy/90 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} הוספה
          </button>
        </div>
      </form>
    </Modal>
  )
}
