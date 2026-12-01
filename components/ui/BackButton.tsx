'use client'
import { useRouter } from 'next/navigation'
import { ArrowRight } from 'lucide-react'

// כפתור חזרה — חוזר אחורה בהיסטוריה (למקום שממנו הגעת, כולל הלשונית והסינון), עם נפילה לכתובת ברירת מחדל
export default function BackButton({ fallback, className }: { fallback: string; className?: string }) {
  const router = useRouter()
  const onClick = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) router.back()
    else router.push(fallback)
  }
  return (
    <button onClick={onClick} aria-label="חזרה"
      className={className ?? 'inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-navy-dark bg-navy px-3.5 py-2 text-sm font-bold text-white shadow-sm transition-colors hover:bg-navy-dark active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold'}>
      <ArrowRight size={16} />חזרה
    </button>
  )
}
