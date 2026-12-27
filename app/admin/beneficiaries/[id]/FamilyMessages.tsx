'use client'

import { useEffect, useState } from 'react'
import { Loader2, Mail, Phone } from 'lucide-react'
import Card from '@/components/ui/Card'
import type { FamilyMessage, MsgResult } from '@/lib/familyMessages'

type Data = { messages: FamilyMessage[]; callsMissing: boolean; phones: string[]; email: string | null; mailHidden: boolean }

const RESULT: Record<MsgResult, { call: string; email: string; cls: string }> = {
  sent: { call: 'השיחה יצאה', email: 'נשלח', cls: 'bg-slate-100 text-slate-700' },
  delivered: { call: '', email: 'הגיע לתיבה', cls: 'bg-green-50 text-green-800' },
  opened: { call: '', email: 'נפתח', cls: 'bg-green-50 text-green-800' },
  scheduled: { call: '', email: 'מתוזמן', cls: 'bg-amber-50 text-amber-800' },
  bounced: { call: '', email: 'חזר, לא הגיע', cls: 'bg-red-50 text-red-700' },
  failed: { call: 'נכשלה', email: 'לא נשלח', cls: 'bg-red-50 text-red-700' },
}

const when = (iso: string) => new Date(iso).toLocaleString('he-IL', {
  timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
})

const FILTERS = [['all', 'הכול'], ['call', 'שיחות'], ['email', 'מיילים']] as const

export default function FamilyMessages({ beneficiaryId }: { beneficiaryId: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<'all' | 'call' | 'email'>('all')

  useEffect(() => {
    let alive = true
    fetch(`/api/admin/beneficiaries/${beneficiaryId}/messages`)
      .then(r => r.json())
      .then(d => { if (alive) { if (d.error) setError(d.error); else setData(d) } })
      .catch(() => { if (alive) setError('טעינת ההודעות נכשלה. רעננו את הדף.') })
    return () => { alive = false }
  }, [beneficiaryId])

  if (error) return <Card><p role="alert" className="py-6 text-center text-sm text-red-700">{error}</p></Card>
  if (!data) return <Card><p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> טוען…</p></Card>

  const rows = data.messages.filter(m => filter === 'all' || m.channel === filter)
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-bold text-slate-800">הודעות שנשלחו למשפחה</h2>
        <div className="flex gap-1" role="group" aria-label="סינון הודעות">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === k ? 'bg-navy text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {label} ({k === 'all' ? data.messages.length : data.messages.filter(m => m.channel === k).length})
            </button>
          ))}
        </div>
      </div>
      <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs leading-relaxed text-slate-600">
        {data.callsMissing
          ? 'רישום השיחות לא נטען, ולכן מוצגים כאן רק מיילים.'
          : 'שיחות נרשמות מ-27.12.2026. "השיחה יצאה" פירושו שהמרכזיה קיבלה אותה, ולא שענו.'}
        {data.mailHidden && ' אין לך הרשאה לתיבות הדואר, ולכן המיילים אינם מוצגים.'}
      </p>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">לא נמצאו הודעות למספרים ולכתובת שבכרטיס</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map(m => {
            const Icon = m.channel === 'call' ? Phone : Mail
            const r = RESULT[m.result]
            return (
              <li key={m.id} className="flex items-start gap-3 px-4 py-3">
                <Icon size={17} className="mt-0.5 flex-shrink-0 text-navy" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-slate-900">{m.title}</p>
                  {m.body && <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-600">{m.body}</p>}
                  {m.error && <p className="mt-0.5 break-words text-xs text-red-700">{m.error}</p>}
                  <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                    <span className="ltr-num">{when(m.at)}</span>
                    <span dir="ltr" className="break-all">{m.to}</span>
                  </p>
                </div>
                <span className={`flex-shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.cls}`}>{m.channel === 'call' ? r.call : r.email}</span>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
