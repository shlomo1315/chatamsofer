'use client'

// ─────────────────────────────────────────────────────────────────────────────
// רשימת האיחודים של "האישור החכם" — רכיב אחד לכרטסת המשפחה ולעץ הדורות החדש.
//
// 🔗 אוטומטי (רמה A): מסומן ונעול — זה אותו אדם שנרשם פעמיים.
// ⚠️ הצעה (B–D): תיבת סימון; C/D וסתירת בן/חתן — למנהל בלבד.
// ─────────────────────────────────────────────────────────────────────────────

export interface SmartMergeView {
  key: string
  generation: number
  names: string[]
  suggestedName: string
  level: string
  relationConflict: boolean
  adminOnly: boolean
  auto: boolean
  allowed: boolean
  cascaded: number
}

const WHY: Record<string, string> = {
  A: 'אותו שם בדיוק, תחת אותו אב',
  B: 'באחד מהם חסר שם האישה',
  C: 'שם האישה כתוב חלקית באחד מהם',
  D: 'שמות אישה שונים: אולי כתיב, אולי נישואים שניים',
}

export function SmartMergeList({ merges, accept, onToggle, disabled }: {
  merges: SmartMergeView[]
  accept: Set<string>
  onToggle: (key: string) => void
  disabled?: boolean
}) {
  if (!merges.length) return null
  return (
    <div dir="rtl" className="mb-4 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
      <p className="mb-2 text-[12.5px] font-bold text-sky-900">🔗 כפילויות בשרשרת: מתאחדות באישור</p>
      <ul className="space-y-2">
        {merges.map(m => {
          const on = m.auto || accept.has(m.key)
          const locked = m.auto || !m.allowed || disabled
          return (
            <li key={m.key} className={`rounded-lg border bg-white px-3 py-2 text-[12.5px] ${on ? 'border-sky-300' : 'border-amber-300'}`}>
              <label className={`flex items-start gap-2 ${locked ? '' : 'cursor-pointer'}`}>
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-sky-600"
                  checked={on && m.allowed} disabled={locked} onChange={() => onToggle(m.key)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-slate-800">
                    דור {m.generation}: {m.names.length} רשומות של <bdi>{m.suggestedName}</bdi>
                  </span>
                  <span className="block text-[11.5px] text-slate-500">
                    {m.names.map((n, i) => <span key={i}>{i > 0 && ' · '}<bdi>{n}</bdi></span>)}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] text-slate-600">
                    {m.auto ? 'מתאחד אוטומטית: ' : 'הצעה: '}{WHY[m.level] ?? ''}
                    {m.relationConflict && ' · אחד רשום כבן והשני כחתן'}
                    {m.cascaded > 0 && ` · ועוד ${m.cascaded} בנים זהים מתחתיהם יתאחדו`}
                  </span>
                  {!m.allowed && <span className="mt-0.5 block text-[11.5px] font-bold text-amber-700">רק מנהל יכול לאחד את זה. האישור ימשיך בלעדיו.</span>}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-[11px] text-slate-500">המשפחות והדורות שמתחת עוברים לרשומה שנשארת. אפשר לבטל ביומן של עץ הדורות החדש.</p>
    </div>
  )
}
