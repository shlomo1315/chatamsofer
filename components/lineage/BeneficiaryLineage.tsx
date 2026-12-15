'use client'
import { useEffect, useState } from 'react'
import LineageStairs, { type StairGen } from './LineageStairs'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — סדר הדורות של משפחה, צבוע ומעודכן, בכל מסך בניהול.
// שלמה: "בכל מקום יהיה את סדר הדורות המעודכן והאחיד". הרכיב מושך את השרשרת
// הצבועה מאותו מקור כמו הכרטסת (/api/admin/lineage/chain-colors), ומציג אותה
// באותו רכיב (LineageStairs + סרגל הדורות). עד שהיא נטענת מוצגת השרשרת השמורה.
// ─────────────────────────────────────────────────────────────────────────────
type Fallback = { generation: number; name: string; relation?: string | null }[] | null | undefined

export default function BeneficiaryLineage({ beneficiaryId, fallback }: { beneficiaryId: string | null | undefined; fallback?: Fallback }) {
  const [gens, setGens] = useState<StairGen[] | null>(null)
  useEffect(() => {
    if (!beneficiaryId) return
    let cancelled = false
    fetch(`/api/admin/lineage/chain-colors?ids=${encodeURIComponent(beneficiaryId)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { gens?: Record<string, StairGen[]> } | null) => {
        const g = d?.gens?.[beneficiaryId]
        if (!cancelled && Array.isArray(g) && g.length) setGens(g)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [beneficiaryId])
  const shown = gens ?? (Array.isArray(fallback) ? [...fallback].sort((a, b) => a.generation - b.generation) : [])
  if (!shown.length) return null
  return <LineageStairs gens={shown} />
}
