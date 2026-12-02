'use client'
import { useId, useRef, useState } from 'react'
import { normalizeBankText } from '@/lib/israelBanks'

// שדה בחירה שאפשר גם להקליד בו: לחיצה פותחת את כל הרשימה, הקלדה מסננת (לפי שם או מספר).
// בחירה בעכבר, באצבע או במקלדת (חצים ו-Enter). ביציאה מהשדה: טקסט שתואם אפשרות אחת בדיוק נבחר,
// טקסט אחר מבטל את הבחירה, אלא אם freeText מקבל אותו (למשל מספר סניף שאינו ברשימה).
export interface ComboOption { key: string; label: string; code?: string }

export default function ComboPick({ options, selected, initialText, onPick, placeholder, disabled, invalid, onBlur, freeText, emptyText = 'לא נמצאה התאמה', ariaLabel }: {
  options: ComboOption[]
  selected: string
  /** הטקסט בשדה כשאין בחירה מהרשימה (ערך חופשי שהוקלד קודם) */
  initialText?: string
  onPick: (key: string, free?: string) => void
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  onBlur?: () => void
  freeText?: (text: string) => boolean
  emptyText?: string
  ariaLabel?: string
}) {
  const sel = options.find(o => o.key === selected)
  const [text, setText] = useState(sel?.label ?? initialText ?? '')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const listId = useId()
  const listRef = useRef<HTMLUListElement>(null)

  const q = normalizeBankText(text)
  // כשהטקסט הוא בדיוק האפשרות שנבחרה מציגים את כל הרשימה, כדי שאפשר יהיה להחליף
  const showAll = !q || (sel && text === sel.label)
  const list = showAll ? options : options.filter(o => (o.code && /^\d+$/.test(q) && o.code.startsWith(q)) || normalizeBankText(o.label).includes(q))

  const choose = (o: ComboOption) => { setText(o.label); onPick(o.key); setOpen(false) }

  function commit() {
    setOpen(false)
    const t = text.trim()
    if (!t) { if (selected) onPick(''); return }
    if (sel && text === sel.label) return
    const nq = normalizeBankText(t)
    const exact = options.find(o => o.code === nq || normalizeBankText(o.label) === nq)
    if (exact) return choose(exact)
    // התאמה יחידה לפי שם נבחרת. לפי מספר לא: "12" אינו סניף 120
    if (list.length === 1 && !/^\d+$/.test(nq)) return choose(list[0])
    if (freeText?.(t)) { onPick('', t); return }
    if (selected) onPick('')
  }

  function key(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      const n = list.length
      if (!n) return
      const next = e.key === 'ArrowDown' ? (hi + 1) % n : (hi - 1 + n) % n
      setHi(next)
      listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      if (open && list[hi]) { e.preventDefault(); choose(list[hi]) }
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="relative">
      <input
        className="inp" type="text" role="combobox" autoComplete="off"
        aria-label={ariaLabel} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        value={text} placeholder={placeholder} disabled={disabled}
        onChange={e => { setText(e.target.value); setOpen(true); setHi(0) }}
        onFocus={e => { setOpen(true); setHi(0); e.target.select() }}
        onClick={() => setOpen(true)}
        onKeyDown={key}
        onBlur={() => { commit(); onBlur?.() }}
      />
      {open && !disabled && (
        list.length ? (
          <ul id={listId} ref={listRef} role="listbox"
            className="absolute z-50 top-full mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-60 overflow-y-auto">
            {list.map((o, i) => (
              <li key={o.key} role="option" aria-selected={o.key === selected}
                className={`px-3 py-2 text-sm text-right cursor-pointer text-slate-900 ${i === hi ? 'bg-indigo-50' : ''} ${o.key === selected ? 'font-semibold' : ''}`}
                onMouseEnter={() => setHi(i)}
                // mousedown ולא click: אחרת ה-blur של השדה סוגר את הרשימה לפני הבחירה
                onMouseDown={e => { e.preventDefault(); choose(o) }}>
                {o.label}
              </li>
            ))}
          </ul>
        ) : (
          <div className="absolute z-50 top-full mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg px-3 py-2 text-sm text-slate-500">
            {freeText?.(text.trim()) ? 'לא ברשימה. אפשר להמשיך עם המספר שהוקלד.' : emptyText}
          </div>
        )
      )}
    </div>
  )
}
