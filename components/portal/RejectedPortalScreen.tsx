'use client'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (Shlomo) — a rejected family that enters the personal area.
//   • Rejected automatically (too few generations / generations 2–5 outside the
//     approved file): the family fixes its order of generations here, in the same
//     component as in the fix link. After the fix the status changes (saveFamilyChain)
//     and the family goes back to the regular area.
//   • Rejected manually by the office: "שימו לב, הרישום שלכם נדחה במערכת" + the reason. Nothing more.
// Which of the two — from the server (/api/portal/lineage-colors: autoRejected), the same rule
// (lib/familyLineageEdit) that the save enforces. The internal reason is not sent to the family.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { LineageSection } from '@/components/lineage/LineageSection'
import type { FamilyChain } from '@/components/lineage/LineageSection'

export default function RejectedPortalScreen({ rejectionReason, chain, manual, selfName, mailto, mail, onFixed }: {
  rejectionReason?: string | null
  chain: FamilyChain | null | undefined
  manual?: string[] | null
  selfName: string
  mailto: string
  mail: string
  onFixed: () => void
}) {
  const [auto, setAuto] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch('/api/portal/lineage-colors', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { autoRejected?: boolean } | null) => { if (!cancelled) setAuto(!!d?.autoRejected) })
      .catch(() => { if (!cancelled) setAuto(false) })
    return () => { cancelled = true }
  }, [])

  if (auto === null) {
    return <div className="flex justify-center py-10"><Loader2 size={26} className="animate-spin text-slate-400" /></div>
  }

  const reason = (rejectionReason ?? '').trim()

  if (auto) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 px-5 py-4 text-right">
          <p className="text-lg font-bold text-amber-900 mb-1">שימו לב: סדר הדורות שלכם אינו תקין</p>
          <p className="text-[15px] text-amber-900 leading-relaxed">
            יש לתקן כאן את סדר הדורות, דור אחר דור עד לרבינו החתם סופר.
            כל עוד סדר הדורות לא יתוקן, לא ניתן להשתמש במערכת ולקבל הטבות.
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-4">
          <LineageSection
            title="תיקון סדר הדורות"
            subtitle="סדר הדורות הרשום אצלנו. לחצו על תיקון ובחרו את הדורות הנכונים מהרשימה."
            chain={chain}
            manual={manual}
            selfName={selfName}
            openSignal={1}
            onChainUpdated={() => onFixed()}
          />
        </div>
        <p className="text-sm text-slate-500 text-center leading-relaxed">
          לבירורים ניתן לפנות למשרד האיגוד במייל: <a href={mailto} className="font-semibold text-indigo-600">{mail}</a>
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center text-center gap-4 py-4">
      <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center">
        <AlertCircle size={34} className="text-red-600" />
      </div>
      <h2 className="text-xl font-bold text-slate-900">שימו לב, הרישום שלכם נדחה במערכת</h2>
      <div className="w-full rounded-2xl border-2 border-red-200 bg-red-50 px-5 py-4 text-right">
        <p className="text-xs font-semibold text-red-500 mb-1">סיבת הדחייה</p>
        <p className="text-[15px] font-semibold text-red-900 leading-relaxed whitespace-pre-wrap">
          {reason || 'לא צוינה סיבה. לפרטים ניתן לפנות למשרד.'}
        </p>
      </div>
      <p className="text-sm text-slate-500 leading-relaxed">
        לבירורים ניתן לפנות למשרד האיגוד במייל:
        <br />
        <a href={mailto} className="font-semibold text-indigo-600">{mail}</a>
      </p>
    </div>
  )
}
