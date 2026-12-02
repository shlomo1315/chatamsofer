'use client'
import { useMemo } from 'react'
import { MapPin, RefreshCw } from 'lucide-react'
import { centerCountsFromRows, type CenterCounts } from '@/lib/centerLiveCounts'

// ─────────────────────────────────────────────────────────────────────────────
// פילוח חי — כמה משפחות בחרו בכל מוקד.
//
// 🔴 למה זה קיים: בשלב בחירת המוקדים זו השאלה היחידה שנשאלת — לאן
// המשפחות הולכות, ואיפה צפוי עומס. עד כה המספרים היו קבורים בטאב
// "מוקדי חלוקה" שנפתח רק בלחיצה, והמנהל היה צריך לדעת לחפש שם.
//
// 🔴 המקור הראשי הוא הספירה מהשרת (holiday_center_counts), ולא השורות
// שעל המסך. השורות נטענות בהדרגה — 250 מיד והשאר ברקע — ופילוח שנגזר
// מהן הציג בכניסה מספרים חלקיים ("167 בחרו · 5,880 טרם בחרו") שנראו
// סופיים, ורק אחרי כמה שניות קפצו לנתון האמיתי.
//
// ⚠️ נפילה-לאחור לשורות רק כשהן כבר *כולן* כאן; לפני כן מוצג מצב טעינה
// מפורש, ולא מספר חלקי.
//
// ⚠️ מוצגים רק מוקדים שנבחרו: רשימה של 26 מוקדים שרובם באפס היא רעש,
// והיא מסתירה בדיוק את מה שהפילוח בא להראות.
// ─────────────────────────────────────────────────────────────────────────────

export default function CenterLiveBreakdown({
  counts, rows, complete, total, onRefresh, refreshing = false,
}: {
  /** הספירה מהשרת, לפי שם מוקד. null = טרם הגיעה או לא זמינה. */
  counts: CenterCounts | null
  rows: { center_id?: string | null; center_name?: string | null }[]
  /** האם כל השורות כבר נטענו — רק אז מותר לגזור מהן. */
  complete: boolean
  /** סך הנרשמים — לחישוב כמה טרם בחרו. */
  total: number
  onRefresh?: () => void
  refreshing?: boolean
}) {
  const fromRows = useMemo(
    () => (counts || !complete ? null : centerCountsFromRows(rows)),
    [counts, complete, rows],
  )

  const data = counts ?? fromRows
  const list = data?.list ?? []
  const chosen = data?.chosen ?? 0
  const max = list[0]?.[1] ?? 1
  const pending = Math.max(0, total - chosen)

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5" aria-busy={!data || refreshing}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
          <MapPin size={15} className="text-teal-600" /> בחירת מוקדים — מצב חי
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <p className="text-[12px] text-slate-500">
              <span className="font-extrabold text-teal-700 ltr-num">{chosen.toLocaleString('he-IL')}</span> בחרו
              {pending > 0 && <> · <span className="ltr-num">{pending.toLocaleString('he-IL')}</span> טרם בחרו</>}
              {' · '}<span className="ltr-num">{list.length}</span> מוקדים פעילים
            </p>
          )}
          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60">
              <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
              {refreshing ? 'מרענן…' : 'רענון נתונים'}
            </button>
          )}
        </div>
      </div>

      {!data ? (
        // ⚠️ שלד ולא מספרים: מספר חלקי שנראה סופי הוא בדיוק התקלה שתוקנה כאן.
        <div className="flex flex-col gap-2" role="status">
          <p className="text-[12px] text-slate-500">טוען את הנתון המלא…</p>
          {[0, 1, 2].map(i => (
            <div key={i} className="flex items-center gap-2.5">
              <span className="h-3 w-40 shrink-0 animate-pulse rounded bg-slate-100" />
              <span className="h-2 flex-1 animate-pulse rounded-full bg-slate-100" />
            </div>
          ))}
        </div>
      ) : !chosen ? (
        <p className="text-[12.5px] text-slate-500">עדיין אף משפחה לא בחרה מוקד.</p>
      ) : (
        // ⚠️ פסים אופקיים בגוון אחד — אותו דפוס כמו פילוח הערים, כדי
        // ששני הפילוחים באותו מסך לא ייראו כשתי מערכות שונות.
        <div className="flex flex-col gap-1">
          {list.map(([name, n]) => (
            <div key={name} className="flex items-center gap-2.5">
              <span className="w-40 shrink-0 truncate text-[12.5px] text-slate-700" title={name}>
                {name}
              </span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                <span className="block h-full rounded-full bg-teal-500"
                  style={{ width: `${Math.max(3, (n / max) * 100)}%` }} />
              </span>
              <span className="w-10 shrink-0 text-left text-[12.5px] font-extrabold text-slate-800 ltr-num">
                {n.toLocaleString('he-IL')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
