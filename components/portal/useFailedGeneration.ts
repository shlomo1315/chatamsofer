'use client'
import { useEffect, useState } from 'react'

// הדור שהבדיקה קבעה כשגוי (null = לא ידוע / תקין, ואז לא מסמנים כלום).
// נטען מ-/api/portal/lineage-fault, ונטען מחדש כשהשרשרת משתנה (אחרי תיקון).
export function useFailedGeneration(enabled: boolean, chainKey: string): number | null {
  const [gen, setGen] = useState<number | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const t = setTimeout(() => {
      fetch('/api/portal/lineage-fault')
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (live) setGen(Number.isInteger(d?.failedGeneration) ? d.failedGeneration : null) })
        .catch(() => { if (live) setGen(null) })
    }, 0)
    return () => { live = false; clearTimeout(t) }
  }, [enabled, chainKey])
  return gen
}
