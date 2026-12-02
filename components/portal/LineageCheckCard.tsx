'use client'
// ─────────────────────────────────────────────────────────────────────────────
// בדיקת סדר הדורות בטופס בקשה (לידה, הלוואה).
//
// מציג את סדר הדורות הרשום, הודעה חד-משמעית, וכפתור "תיקון סדר הדורות" שפותח
// את אותו עורך של הפורטל (LineageBuilder) ושולח ל-/api/portal/lineage-fix —
// הקליטה האוטומטית הקיימת (lib/lineageAutoFix). השרת דוחה בפועל בקשה עם סדר
// דורות שגוי (lib/lineageGate), ולכן ההודעה כאן אינה הבטחה ריקה.
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from 'react'
import { AlertTriangle, ChevronLeft, GitBranch, Loader2 } from 'lucide-react'
import { LineageBuilder, type LineageResult } from '@/components/lineage/LineageBuilder'
import { useFailedGeneration } from '@/components/portal/useFailedGeneration'
import { registrantGeneration, tooFewGenerations, tooFewMessage } from '@/lib/minGenerations'
import { displayChain } from '@/lib/lineageDisplayChain'
import { prefillForBuilder } from '@/lib/lineageBuilderChain'
import { rel } from '@/lib/lineageChainEdit'

export type PortalChain = { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[]

export function LineageCheckCard({ chain, selfName, onChainUpdated }: {
  chain: PortalChain | null | undefined
  selfName: string
  onChainUpdated: (chain: PortalChain) => void
}) {
  const [editing, setEditing] = useState(false)
  const [result, setResult] = useState<LineageResult | null>(null)
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)

  // 🔴 אותה שרשרת כמו בכל המסכים (displayChain): ממוינת, בלי שמות ריקים ובלי מספרי דור כפולים
  const names = displayChain(chain, null)
  // ⚠️ לבורר נטענים רק האבות, בלי הנרשם (האחרון): אחרת הוא נטען כ"אב" ומוסיף את עצמו שוב
  const prefill = prefillForBuilder(names).map(c => ({ name: c.name, relation: rel(c.relation) }))
  // רק הדור שהבדיקה קבעה כשגוי מסומן באדום, כל השאר בלי צבע
  const failedGen = useFailedGeneration(true, names.map(c => c.name).join('|'))
  const generation = registrantGeneration(chain)
  const tooFew = tooFewGenerations(generation)

  const send = async () => {
    setErr('')
    setSending(true)
    try {
      const anc = (result?.ancestors ?? []).filter(a => a.name?.trim())
      const selfRel = result?.selfRelation ?? null
      // ⚠️ כשהנרשם סימן "זה אני" הדור האחרון באבות הוא הוא, ולכן לא מוסיפים אותו שוב
      // (כמו בהרשמה). הוספה כפולה הזיזה אותו דור אחד למטה ושיבשה את כל הספירה.
      const selfExisting = !!result?.selfIsExisting
      const next = [
        { generation: 1, name: 'רבינו החתם סופר', relation: null as 'son' | 'son_in_law' | null },
        ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation })),
        ...(!selfExisting && selfRel && selfName.trim() ? [{ generation: anc.length + 2, name: selfName, relation: selfRel }] : []),
      ]
      if (anc.length === 0) { setErr('יש להשלים את שרשרת הדורות לפני השליחה'); return }
      const res = await fetch('/api/portal/lineage-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain: next }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(d.error ?? 'שליחת התיקון נכשלה'); return }
      if (Array.isArray(d.lineage_chain)) onChainUpdated(d.lineage_chain)
      if (d.tooFew) { setErr(d.message ?? tooFewMessage(generation ?? 0)); return }
      setSent(true)
      setEditing(false)
    } catch {
      setErr('שגיאת רשת, נסו שוב')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={`rounded-2xl border p-4 sm:p-5 mb-4 ${tooFew ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex items-start gap-3">
        <AlertTriangle size={22} className={`flex-shrink-0 mt-0.5 ${tooFew ? 'text-red-600' : 'text-amber-600'}`} />
        <div className="min-w-0">
          <p className="font-bold text-slate-900 mb-1">בדיקת סדר הדורות: חובה לפני ההגשה</p>
          <p className="text-sm text-slate-700 leading-relaxed">
            חובה לבדוק ולוודא שסדר הדורות שלכם מעודכן ותקין. הבקשה לא תיקלט אם יש טעות במערכת.
            אם סדר הדורות שלכם שגוי, הבקשה שלכם תידחה אוטומטית.
          </p>
        </div>
      </div>

      <div className="mt-3">
        <p className="text-xs font-semibold text-slate-500 mb-1.5">סדר הדורות הרשום אצלנו:</p>
        {names.length ? (
          <div className="flex items-center gap-1 flex-wrap">
            {names.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <ChevronLeft size={11} className="text-slate-400" />}
                <span className={`text-xs px-2 py-0.5 rounded-full border ${failedGen != null && c.generation === failedGen ? 'bg-red-100 text-red-700 border-red-400 font-semibold' : 'bg-white text-slate-700 border-slate-300'}`}>{c.name}</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-600">לא נמצא סדר דורות רשום. יש להשלים אותו בכפתור התיקון.</p>
        )}
      </div>

      {tooFew && (
        <p className="mt-3 text-sm font-semibold text-red-700">{tooFewMessage(generation as number)}</p>
      )}
      {sent && (
        <p className="mt-3 text-sm text-green-700 bg-green-50 border border-green-200 rounded-xl px-3 py-2">
          התיקון נשלח ונקלט. אפשר להמשיך להגשת הבקשה.
        </p>
      )}

      {!editing ? (
        <button type="button" onClick={() => { setEditing(true); setSent(false) }}
          className="mt-4 inline-flex items-center gap-2 bg-violet-600 hover:bg-violet-700 text-white font-semibold text-sm py-2.5 px-4 rounded-xl">
          <GitBranch size={16} />
          תיקון סדר הדורות
        </button>
      ) : (
        <div className="mt-4 bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-sm font-semibold text-slate-800 mb-2">בנו מחדש את שרשרת הדורות המתוקנת:</p>
          <LineageBuilder selfName={selfName} onChange={setResult} prefillChain={prefill.length ? prefill : null} />
          {err && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{err}</div>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={send} disabled={sending}
              className="flex-1 inline-flex items-center justify-center gap-2 bg-violet-600 hover:bg-violet-700 disabled:bg-violet-300 text-white font-semibold text-sm py-2.5 px-4 rounded-xl">
              {sending ? <Loader2 size={16} className="animate-spin" /> : <GitBranch size={16} />}
              שליחת תיקון הדורות
            </button>
            <button type="button" onClick={() => setEditing(false)}
              className="px-4 text-sm text-slate-600 border border-slate-300 rounded-xl">ביטול</button>
          </div>
        </div>
      )}
    </div>
  )
}
