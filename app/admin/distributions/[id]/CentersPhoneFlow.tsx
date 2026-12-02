'use client'
import { useEffect, useState } from 'react'
import { Phone, Loader2, ExternalLink } from 'lucide-react'
import { PHONE_MAP } from '@/lib/telephony/phoneMap'

// ─────────────────────────────────────────────────────────────────────────────
// מה המתקשר שומע בבחירת המוקד בטלפון — לקריאה בלבד, בסדר ההשמעה האמיתי.
// 🔴 הסדר נלקח מ-PHONE_MAP (אותה מפה של לשונית "המערכת הטלפונית"), כדי שלא
// יהיו שתי רשימות שמתפצלות. העריכה במקום אחד בלבד: הלשונית בטכנוליין.
// ─────────────────────────────────────────────────────────────────────────────

type Meta = { key: string; label: string; defaultText: string }
type Msgs = Record<string, { text: string; audio?: string | null }>

const EDIT_HREF = '/admin/technoline#pm-main-holidays'
const STAGES = (PHONE_MAP.find(e => e.id === 'main/holidays')?.stages ?? [])
  .filter(st => st.title.startsWith('פתיחת השלוחה: עכשיו') || st.title.startsWith('מקש 1 ·'))

export default function CentersPhoneFlow() {
  const [meta, setMeta] = useState<Meta[] | null>(null)
  const [msgs, setMsgs] = useState<Msgs>({})
  const [err, setErr] = useState(false)

  useEffect(() => {
    fetch('/api/admin/phone/holiday/messages')
      .then(r => r.json())
      .then(j => { setMeta(j.meta ?? []); setMsgs(j.messages ?? {}) })
      .catch(() => setErr(true))
  }, [])

  let n = 0
  return (
    <section className="bg-[#fffdf8] border border-[#e3dbcc] rounded-[14px] p-5 flex flex-col gap-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Phone size={18} className="text-[#1e3d73]" />
        <h3 className="font-extrabold text-[#132a52]">מה שומעים בטלפון בבחירת המוקד</h3>
        <a href={EDIT_HREF} target="_blank" rel="noopener"
          className="ms-auto inline-flex items-center gap-1.5 rounded-xl bg-[#132a52] px-3 py-1.5 text-sm font-bold text-white">
          <ExternalLink size={14} /> עריכה בלשונית &quot;המערכת הטלפונית&quot;
        </a>
      </div>
      <p className="text-sm text-[#6b6352]">
        תפריט ראשי מקש 1, ואז מקש 1. המספור הוא סדר ההשמעה. רשימת הערים מוקראת אוטומטית לפי מספר העיר במסך המוקדים.
      </p>
      {!meta ? (
        <p className="text-sm text-[#6b6352] inline-flex items-center gap-2">
          {err ? 'שגיאה בטעינת הנוסחים' : <><Loader2 size={14} className="animate-spin" /> טוען…</>}
        </p>
      ) : STAGES.map(st => (
        <div key={st.title} className="flex flex-col gap-2">
          <h4 className="text-sm font-extrabold text-[#132a52]">{st.title}</h4>
          <p className="text-xs text-[#6b6352]">{st.when}</p>
          <ol className="flex flex-col gap-2">
            {st.keys.map(key => {
              const m = meta.find(x => x.key === key)
              if (!m) return null
              const cur = msgs[key]
              const text = cur?.text ?? m.defaultText
              return (
                <li key={key} className="flex gap-3">
                  <span className="w-7 h-7 shrink-0 rounded-full grid place-items-center text-[13px] font-bold border border-[#cbbfa8] text-[#465068]">{++n}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap text-sm font-bold text-[#132a52]">
                      {m.label}
                      <span className={`text-xs font-bold ${cur?.audio ? 'text-green-700' : 'text-[#6b6352]'}`}>
                        {cur?.audio ? 'מושמעת מהקלטה' : 'קול ממוחשב'}
                      </span>
                      {text.includes('תשרי') && <span className="text-xs font-bold text-red-700">נוסח של תשרי, לעדכן</span>}
                    </div>
                    <p className="text-sm leading-relaxed text-[#465068] whitespace-pre-wrap">{text}</p>
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      ))}
    </section>
  )
}
