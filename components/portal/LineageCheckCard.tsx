'use client'
// ─────────────────────────────────────────────────────────────────────────────
// בדיקת סדר הדורות בטופס בקשה (לידה, הלוואה).
//
// הודעה חד-משמעית, ומתחתיה סדר הדורות עם כפתור התיקון — דרך LineageSection, אותו
// רכיב בדיוק כמו באזור האישי ובקישור התיקון (תצוגה בעיצוב הכרטסת, תיקון בבורר
// מהרשימה המאושרת, שליחה ל-/api/portal/lineage-fix). השרת דוחה בפועל בקשה עם
// סדר דורות שגוי (lib/lineageGate), ולכן ההודעה כאן אינה הבטחה ריקה.
// ─────────────────────────────────────────────────────────────────────────────
import { AlertTriangle } from 'lucide-react'
import { LineageSection } from '@/components/lineage/LineageSection'
import { useFailedGeneration } from '@/components/portal/useFailedGeneration'
import { registrantGeneration, tooFewGenerations, tooFewMessage } from '@/lib/minGenerations'
import { displayChain } from '@/lib/lineageDisplayChain'

export type PortalChain = { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[]

export function LineageCheckCard({ chain, selfName, onChainUpdated }: {
  chain: PortalChain | null | undefined
  selfName: string
  onChainUpdated: (chain: PortalChain) => void
}) {
  const names = displayChain(chain, null)
  // רק הדור שהבדיקה קבעה כשגוי מסומן באדום, כל השאר בלי צבע
  const failedGen = useFailedGeneration(true, names.map(c => c.name).join('|'))
  const generation = registrantGeneration(chain)
  const tooFew = tooFewGenerations(generation)

  return (
    <div className="mb-4">
      <div className={`rounded-2xl border p-4 sm:p-5 mb-3 ${tooFew ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}>
        <div className="flex items-start gap-3">
          <AlertTriangle size={22} className={`flex-shrink-0 mt-0.5 ${tooFew ? 'text-red-600' : 'text-amber-600'}`} />
          <div className="min-w-0">
            <p className="font-bold text-slate-900 mb-1">בדיקת סדר הדורות: חובה לפני ההגשה</p>
            <p className="text-sm text-slate-700 leading-relaxed">
              חובה לבדוק ולוודא שסדר הדורות שלכם מעודכן ותקין. הבקשה לא תיקלט אם יש טעות במערכת.
              אם סדר הדורות שלכם שגוי, הבקשה שלכם תידחה אוטומטית.
            </p>
            {tooFew && <p className="mt-2 text-sm font-semibold text-red-700">{tooFewMessage(generation as number)}</p>}
          </div>
        </div>
      </div>
      <LineageSection
        chain={chain}
        selfName={selfName}
        failedGen={failedGen}
        subtitle="סדר הדורות הרשום אצלנו. אם יש בו טעות, תקנו אותו לפני ההגשה."
        onChainUpdated={c => onChainUpdated(c as PortalChain)}
      />
    </div>
  )
}
