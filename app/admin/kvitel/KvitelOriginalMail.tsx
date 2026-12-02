'use client'

import { useEffect, useState } from 'react'
import { decodeKvitelPayload, type KvitelScrambled } from '@/lib/kvitelPayload'
import type { KvitelRequestMail } from '@/app/api/admin/kvitel/request-mail/route'

// המייל כפי שהגיע (מאת, אל, נושא ותוכן מלא), לצד הפיענוח בפרטי בקשת מייל: להשוואה ולתיקון.
// נטען לפי מזהה הבקשה, בערבול (נטפרי). הטקסט גולל לאורך בלבד: אין גלילה לרוחב.
type State = { requestId: string; mail: KvitelRequestMail | null; error: string | null }
const dateFmt = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })

export default function KvitelOriginalMail({ requestId, fallbackText }: { requestId: string; fallbackText: string | null }) {
  const [state, setState] = useState<State | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/admin/kvitel/request-mail?id=${encodeURIComponent(requestId)}`, { cache: 'no-store', credentials: 'same-origin' })
      .then(async res => {
        const body = await res.json().catch(() => null)
        if (!res.ok) throw new Error(body?.error || 'טעינת המייל נכשלה')
        return decodeKvitelPayload<KvitelRequestMail>(body as KvitelScrambled)
      })
      .then(mail => { if (alive) setState({ requestId, mail, error: null }) })
      .catch((e: Error) => { if (alive) setState({ requestId, mail: null, error: e.message }) })
    return () => { alive = false }
  }, [requestId])

  const cur = state?.requestId === requestId ? state : null
  if (!cur) return <p className="text-sm text-ink-faint">טוען את המייל…</p>
  const m = cur.mail
  if (!m) return (
    <div className="space-y-2 text-sm text-ink-soft">
      <p>{cur.error}</p>
      {fallbackText && <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-ink" dir="auto">{fallbackText}</p>}
    </div>
  )
  const meta: [string, string][] = [['מאת', m.from], ['אל', m.to ? `${m.to} (${m.mailbox})` : m.mailbox], ['נושא', m.subject || '(בלי נושא)'], ['התקבל', dateFmt.format(new Date(m.receivedAt))]]
  return (
    <div className="space-y-3 text-sm" data-original-mail>
      <dl className="space-y-1 text-ink-soft">
        {meta.map(([k, v]) => (
          <div key={k} className="flex gap-2"><dt className="w-14 shrink-0 font-medium">{k}</dt><dd className="min-w-0 break-words text-ink" dir="auto">{v}</dd></div>
        ))}
      </dl>
      <p className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-[#FBFAF7] p-3 text-ink" dir="auto">{m.text || '(המייל ריק)'}</p>
    </div>
  )
}
