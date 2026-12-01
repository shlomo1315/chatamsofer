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
      className={className ?? 'inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800'}>
      <ArrowRight size={18} />חזרה
    </button>
  )
}
