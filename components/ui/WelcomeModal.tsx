'use client'
import { useState, useEffect } from 'react'

const DURATION_MS = 2500

// מחוון כניסה דק בתחתית המסך: לא חוסם לחיצות ונעלם מעצמו.
// עדיין מזהה כניסה טרייה (sessionStorage או welcome=1 מ-Google) ומנקה את הדגל.
export default function WelcomeModal() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (sessionStorage.getItem('welcomeUser')) {
      sessionStorage.removeItem('welcomeUser')
      // eslint-disable-next-line react-hooks/set-state-in-effect -- הדגל נקרא מ-sessionStorage, שאינו קיים ברינדור בשרת
      setVisible(true)
      return
    }
    // כניסה עם Google — מגיעה דרך callback בשרת (ללא sessionStorage). מזוהה בדגל welcome=1.
    const params = new URLSearchParams(window.location.search)
    if (params.get('welcome') === '1') {
      params.delete('welcome')
      const clean = window.location.pathname + (params.toString() ? `?${params.toString()}` : '')
      window.history.replaceState({}, '', clean)
      setVisible(true)
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    const t = setTimeout(() => setVisible(false), DURATION_MS)
    return () => clearTimeout(t)
  }, [visible])

  if (!visible) return null

  return (
    <div
      role="progressbar"
      aria-label="טוען את המערכת"
      className="pointer-events-none fixed bottom-0 inset-x-0 z-50 h-1 bg-slate-200/60"
    >
      <div
        className="h-full bg-indigo-500"
        style={{ animation: `grow ${DURATION_MS}ms linear forwards` }}
      />
    </div>
  )
}
