'use client'
import { useMemo, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { downloadXlsx, todayStamp, type XlsxColumn } from '@/lib/downloadXlsx'
import { EVENT_GROUPS, EVENT_SOURCE_LABEL, eventText } from '@/lib/shas/eventText'
import { EventIcon, SourceChip } from './EventBits'
import { dayKey, hebDate, hhmm, shortDate, type AdminLearner, type ShasEvent } from './types'

// לשונית "פעילות": כל מה שקרה בכל הערוצים, מקובץ לפי ימים, עם סינון לפי סוג ולפי ערוץ.
// הייצוא יוצא בדיוק ממה שמסונן על המסך.

type Group = '' | (typeof EVENT_GROUPS)[number]['key']
type Src = '' | 'phone' | 'nedarim' | 'admin'

const SEG = 'inline-flex flex-wrap overflow-hidden rounded-lg border border-line-strong bg-white'
const segBtn = (on: boolean) =>
  `border-s border-line px-3 py-2 text-[13px] first:border-s-0 ${on ? 'bg-navy font-bold text-white' : 'font-medium text-ink hover:bg-sand'}`
const PAGE = 300

export default function ShasActivity({ events, days, now, learners, onOpenLearner }: {
  events: ShasEvent[]
  days: number
  /** זמן הטעינה האחרונה (לא Date.now בזמן רינדור) */
  now: number
  learners: Map<string, AdminLearner>
  onOpenLearner: (id: string) => void
}) {
  const toast = useToast()
  const [group, setGroup] = useState<Group>('')
  const [src, setSrc] = useState<Src>('')
  const [limit, setLimit] = useState(PAGE)
  const [exporting, setExporting] = useState(false)

  const rows = useMemo(() => {
    const kinds = group ? (EVENT_GROUPS.find((g) => g.key === group)?.kinds as readonly string[]) : null
    return events.filter((e) => (!kinds || kinds.includes(e.kind)) && (!src || e.source === src))
  }, [events, group, src])

  const days_ = useMemo(() => {
    const g = new Map<string, ShasEvent[]>()
    for (const e of rows.slice(0, limit)) {
      const k = dayKey(e.created_at)
      g.set(k, [...(g.get(k) ?? []), e])
    }
    return [...g]
  }, [rows, limit])

  const todayKey = new Date(now).toDateString()
  const yesterdayKey = new Date(now - 86_400_000).toDateString()
  const dayTitle = (k: string, iso: string) =>
    k === todayKey ? 'היום' : k === yesterdayKey ? 'אתמול' : new Date(iso).toLocaleDateString('he-IL', { weekday: 'long' })

  async function exportXlsx() {
    setExporting(true)
    try {
      const columns: XlsxColumn[] = [
        { header: 'תאריך', kind: 'date', width: 12 }, { header: 'שעה', width: 7 }, { header: 'תאריך עברי', width: 16 },
        { header: 'נרשם', width: 22 }, { header: 'ת"ז', kind: 'id', width: 12 }, { header: 'מה קרה', width: 50 },
        { header: 'פירוט', width: 40 }, { header: 'ערוץ', width: 9 },
      ]
      const data = rows.map((e) => {
        const l = learners.get(e.learner_id)
        const t = eventText(e)
        return [e.created_at, hhmm(e.created_at), hebDate(e.created_at), l?.full_name ?? '', l?.id_number ?? '', t.title, t.sub, EVENT_SOURCE_LABEL[e.source] ?? e.source]
      })
      await downloadXlsx({ filename: `חלוקת הש"ס - פעילות ${todayStamp()}`, sheetName: 'פעילות', columns, rows: data })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הייצוא נכשל')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className={SEG} role="group" aria-label="סוג">
          <button type="button" aria-pressed={!group} onClick={() => { setGroup(''); setLimit(PAGE) }} className={segBtn(!group)}>הכל</button>
          {EVENT_GROUPS.map((g) => (
            <button key={g.key} type="button" aria-pressed={group === g.key} onClick={() => { setGroup(g.key); setLimit(PAGE) }} className={segBtn(group === g.key)}>{g.label}</button>
          ))}
        </div>
        <div className={SEG} role="group" aria-label="ערוץ">
          {([['', 'כל הערוצים'], ['phone', 'טלפון'], ['nedarim', 'נדרים'], ['admin', 'מנהל']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={src === k} onClick={() => { setSrc(k); setLimit(PAGE) }} className={segBtn(src === k)}>{label}</button>
          ))}
        </div>
        <button type="button" onClick={exportXlsx} disabled={exporting || rows.length === 0}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-line-strong bg-white px-3.5 py-2 text-[13px] font-bold text-navy hover:bg-sand disabled:opacity-50 sm:ms-auto">
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
          ייצוא לאקסל ({rows.length.toLocaleString('he-IL')})
        </button>
      </div>
      <p className="text-xs text-ink-faint">מוצגים {days} הימים האחרונים</p>

      {days_.length === 0 ? (
        <p className="rounded-xl border border-line bg-white px-4 py-8 text-center text-sm text-ink-soft">אין פעילות שמתאימה לסינון</p>
      ) : days_.map(([k, list]) => (
        <section key={k}>
          <p className="mb-2 text-xs font-extrabold text-ink-soft">
            {dayTitle(k, list[0].created_at)} · {hebDate(list[0].created_at)} · {shortDate(list[0].created_at)}{' '}
            <span className="font-medium">({list.length})</span>
          </p>
          <div className="divide-y divide-[#F3EEE2] rounded-xl border border-line bg-white">
            {list.map((e) => {
              const l = learners.get(e.learner_id)
              const t = eventText(e)
              return (
                <div key={e.id} className="grid grid-cols-[28px_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 px-3.5 py-2.5 text-sm sm:grid-cols-[52px_28px_minmax(0,1fr)_auto]">
                  <span className="order-3 col-start-2 text-xs text-ink-faint tabular-nums sm:order-none sm:col-start-auto sm:pt-0.5">{hhmm(e.created_at)}</span>
                  <EventIcon kind={e.kind} />
                  <span className="min-w-0 text-ink">
                    <button type="button" onClick={() => onOpenLearner(e.learner_id)} className="font-extrabold text-navy hover:underline">
                      {l?.full_name ?? 'ללא שם'}
                    </button>{' '}
                    {t.title}
                    {t.sub && <span className="block text-xs text-ink-faint">{t.sub}</span>}
                  </span>
                  <span className="col-start-2 sm:col-start-auto"><SourceChip source={e.source} /></span>
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {rows.length > limit && (
        <button type="button" onClick={() => setLimit((n) => n + PAGE)}
          className="w-full rounded-lg border border-line-strong bg-white px-4 py-2 text-sm font-bold text-navy hover:bg-sand">
          הצגת עוד ({(rows.length - limit).toLocaleString('he-IL')} נוספים)
        </button>
      )}
    </div>
  )
}
