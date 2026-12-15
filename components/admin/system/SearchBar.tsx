'use client'

import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { stripInvisible } from '@/lib/searchText'

// שדה חיפוש אחיד. בשורת כלים של ListTable משתמשים בו ישירות (inline),
// ובמסכים בלי טבלה עוטפים אותו בכרטיס (card) עם מסננים נוספים כ-children.
export function SearchBar({
  value,
  onChange,
  placeholder = 'חיפוש חופשי…',
  children,
  card = false,
  onBlur,
  busy = false,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  children?: ReactNode
  card?: boolean
  onBlur?: () => void
  /** חיפוש חי בדרך — ספינר קטן בקצה התיבה, בלי לחסום הקלדה. */
  busy?: boolean
}) {
  const field = (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
      {busy && <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-line border-t-navy animate-spin" />}
      <input
        value={value}
        onBlur={onBlur}
        // 🔴 סימני כיווניות נסתרים מהעתקה הכשילו חיפוש ת"ז בשקט — lib/searchText
        onChange={(e) => onChange(stripInvisible(e.target.value))}
        placeholder={placeholder}
        className="w-full rounded-lg border border-line-strong bg-white py-2 pr-9 pl-3 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-gold"
      />
    </div>
  )
  if (!card) return <>{field}{children}</>
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-paper p-3">
      {field}
      {children}
    </div>
  )
}
