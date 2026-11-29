'use client'

import { useState } from 'react'
import { Link2, Check } from 'lucide-react'

// הקישור הציבורי להגשת בקשה לסיוע לאלמנות ויתומים (נכנס לתור הסיוע)
export default function CopyWidowsLink() {
  const [done, setDone] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}/aid/widows`)
    setDone(true)
    setTimeout(() => setDone(false), 2000)
  }
  return (
    <button onClick={copy} className="inline-flex items-center gap-1.5 text-sm font-medium text-navy-dark border border-slate-200 hover:bg-slate-50 rounded-lg px-3 py-1.5">
      {done ? <Check size={14} /> : <Link2 size={14} />}{done ? 'הועתק' : 'העתק קישור אלמנות ויתומים'}
    </button>
  )
}
