'use client'

import { useEffect, useState } from 'react'

/**
 * מונה הרשומות שליד הכותרת — מתעדכן גם בחיפוש החי.
 *
 * ⚠️ הכותרת (page.tsx) והטבלה הן אחיות, והחיפוש החי אינו טוען את הדף
 * מהשרת — לכן המונה שחושב בשרת נשאר על המספר הישן. הטבלה משדרת את
 * המספר העדכני באירוע הזה, והמונה מציג אותו.
 */
export const RECORD_COUNT_EVENT = 'beneficiaries:count'

export function announceRecordCount(n: number) {
  window.dispatchEvent(new CustomEvent<number>(RECORD_COUNT_EVENT, { detail: n }))
}

export default function LiveRecordCount({ initial, suffix = '' }: { initial: number; suffix?: string }) {
  const [live, setLive] = useState<number | null>(null)
  useEffect(() => {
    const on = (e: Event) => setLive((e as CustomEvent<number>).detail)
    window.addEventListener(RECORD_COUNT_EVENT, on)
    return () => window.removeEventListener(RECORD_COUNT_EVENT, on)
  }, [])
  const n = live ?? initial
  return <>{n.toLocaleString('he-IL')} רשומות{suffix}</>
}
