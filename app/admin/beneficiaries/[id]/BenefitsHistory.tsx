'use client'
// לשונית "היסטוריית פעילות" בכרטסת צאצא — כל ההטבות של המשפחה בכל המחלקות.
// מוקאפ שאושר: docs/mockups/mockup-family-benefits-history.html, כיוון ג (טור
// מחלקות עם סכום לכל מחלקה, סה"כ בכחול, כרטיס לכל הטבה עם שלבים, מתג תקופה)
// בשילוב כיוון ב (ציר זמן לפי חודש עברי עם קו "נרשמה למערכת").
// הנתונים מוכנים בשרת (lib/benefitsHistory) — כאן רק תצוגה ומתגים.
import { useMemo, useState } from 'react'
import Link from 'next/link'
import Modal from '@/components/ui/Modal'
import {
  DEPT_LABEL, DEPT_ORDER, DEPT_CURRENCY, deliveredTotals, onTheWayTotals, fmtMoney, shortHeb,
  type BenefitsHistoryData, type Currency, type Dept, type HistoryItem,
} from '@/lib/benefitsHistory'

const DEPT_COLOR: Record<Dept, string> = {
  hol: '#C0912F', mat: '#A04A6C', loan: '#22345E', aid: '#2E7D6B', wid: '#7A7060', other: '#958C78',
}
const PILL: Record<HistoryItem['state'], string> = {
  done: 'bg-[#E8F2EC] text-[#25603F]',
  wait: 'bg-[#FBF0D9] text-[#83560F]',
  no: 'bg-[#F8E7E5] text-[#9B2C2C]',
  decl: 'border border-line-strong text-[#4E5466]',
  file: 'border border-line-strong text-[#4E5466]',
}
const LINK_LABEL: Partial<Record<Dept, string>> = {
  loan: 'לתיק ההלוואה', mat: 'לתיק הלידה', hol: 'לרשימת החלוקה', aid: 'לבקשת הסיוע',
}

type DeptSel = Dept | 'all'
type View = 'dept' | 'timeline'
type EraSel = 'all' | 'sys' | 'pre'

const Num = ({ children }: { children: React.ReactNode }) => (
  <span className="tabular-nums [direction:ltr] [unicode-bidi:isolate] inline-block">{children}</span>
)
const Dot = ({ d, className = '' }: { d: Dept; className?: string }) => (
  <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${className}`} style={{ background: DEPT_COLOR[d] }} />
)
const Pill = ({ i }: { i: HistoryItem }) => (
  <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${PILL[i.state]}`}>
    {i.stateLabel}
  </span>
)

/** סכומים לפי מטבע — לעולם לא מחוברים. */
function MoneyList({ t, prefer }: { t: Record<Currency, number>; prefer: Currency }) {
  const order: Currency[] = prefer === 'USD' ? ['USD', 'ILS'] : ['ILS', 'USD']
  const parts = order.filter(c => t[c] > 0 || c === prefer)
  return <>{parts.map((c, ix) => <span key={c}>{ix > 0 && ' · '}<Num>{fmtMoney(t[c], c)}</Num></span>)}</>
}

function AmountCell({ i, big }: { i: HistoryItem; big?: boolean }) {
  if (i.amount == null) {
    return <span className="text-[13px] font-medium text-ink-soft">{i.era === 'pre' ? 'לא נרשם סכום' : 'טרם נקבע סכום'}</span>
  }
  const muted = !i.counted
  const hint = i.rejected ? 'לא בסה״כ'
    : i.state === 'decl' ? 'הצהרה, לא בסה״כ'
    : i.era === 'pre' && !i.counted ? 'לא נלקח, לא בסה״כ'
    : i.era === 'sys' && !i.counted ? 'בדרך, לא בסה״כ'
    : ''
  return (
    <span className="flex flex-col items-end">
      <span className={`${big ? 'text-xl' : 'text-sm'} ${muted ? 'font-semibold text-[#4E5466]' : 'font-extrabold text-ink'} ${i.rejected ? 'line-through' : ''}`}>
        <Num>{fmtMoney(i.amount, i.currency)}</Num>
      </span>
      {hint && <span className="text-xs text-ink-soft">{hint}</span>}
    </span>
  )
}

function Steps({ i }: { i: HistoryItem }) {
  if (!i.steps?.length) {
    return (
      <span className="mt-3 block border-t border-dashed border-line pt-3 text-xs text-ink-soft">
        {i.period ? `${i.period} · ` : ''}לא נרשם תאריך מדויק. המקור: {i.source.startsWith('legacy') ? 'קובץ הגמ״ח הישן' : 'טופס הרישום'}
      </span>
    )
  }
  return (
    <span className="mt-3 flex flex-wrap gap-y-2 border-t border-[rgba(27,35,56,.08)] pt-3">
      {i.steps.map((s, ix) => (
        <span key={ix} className="relative grow basis-[45%] pt-3.5 text-xs sm:basis-0">
          <span aria-hidden className={`absolute inset-x-0 top-[4px] h-0.5 ${s.state === 'ok' ? 'bg-[#25603F]' : 'bg-line'}`} />
          <span aria-hidden className={`absolute start-0 top-0 h-2.5 w-2.5 rounded-full border-2 ${
            s.state === 'ok' ? 'border-[#25603F] bg-[#25603F]' : s.state === 'cur' ? 'border-[#83560F] bg-[#FBF0D9]' : 'border-line-strong bg-paper'}`} />
          <b className={`block ${i.rejected && ix === i.steps!.length - 1 ? 'text-[#9B2C2C]' : ''}`}>{s.label}</b>
          <span className="text-ink-soft">
            {s.at ? <>{shortHeb(s.at)} · <Num>{s.at.g}</Num></> : s.state === 'ok' ? 'תאריך לא נרשם' : '—'}
          </span>
        </span>
      ))}
    </span>
  )
}

function ItemCard({ i, onOpen, showDept }: { i: HistoryItem; onOpen: () => void; showDept: boolean }) {
  return (
    <button type="button" onClick={onOpen}
      className={`mb-3 block w-full rounded-2xl border p-4 text-right transition-colors hover:border-line-strong ${
        i.era === 'pre' ? 'border-dashed border-line bg-sand' : 'border-line bg-paper'}`}>
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="flex items-center gap-2 font-bold text-ink">
            {showDept && <Dot d={i.dept} />}
            <span className="min-w-0 break-words">{i.title}</span>
          </span>
          {i.sub && <span className="mt-0.5 block text-xs text-ink-soft break-words">{showDept ? `${DEPT_LABEL[i.dept]} · ` : ''}{i.sub}</span>}
          {i.note && <span className="mt-1 block text-xs font-semibold text-[#8A6420]">{i.note}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1.5">
          <AmountCell i={i} big />
          <Pill i={i} />
        </span>
      </span>
      <Steps i={i} />
    </button>
  )
}

function TimelineEvent({ i, onOpen, pre }: { i: HistoryItem; onOpen: () => void; pre?: boolean }) {
  return (
    <button type="button" onClick={onOpen}
      className={`group relative ms-[5px] block w-full border-0 border-s-2 pb-3 ps-[26px] text-right ${pre ? 'border-dashed' : ''} border-line`}>
      <span aria-hidden className="absolute -start-[6px] top-1.5 h-2.5 w-2.5 rounded-full shadow-[0_0_0_3px_#FFFDF8]" style={{ background: DEPT_COLOR[i.dept] }} />
      <span className="flex flex-col gap-1.5 rounded-[10px] px-2.5 py-1.5 transition-colors group-hover:bg-sand sm:flex-row sm:justify-between sm:gap-3">
        <span className="min-w-0">
          <span className={`block ${pre ? 'font-semibold' : 'font-bold'} text-ink break-words`}>{i.title}</span>
          <span className="block text-xs text-ink-soft break-words">{DEPT_LABEL[i.dept]}{i.sub ? ` · ${i.sub}` : ''}</span>
          {i.note && <span className="block text-xs font-semibold text-[#8A6420]">{i.note}</span>}
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-3 sm:max-w-[52%] sm:justify-end">
          {i.date
            ? <span className="text-xs text-ink-soft">{i.dateLabel} {shortHeb(i.date)} · <Num>{i.date.g}</Num></span>
            : i.period ? <span className="text-xs text-ink-soft">{i.period}</span> : null}
          <Pill i={i} />
          <AmountCell i={i} />
        </span>
      </span>
    </button>
  )
}

export default function BenefitsHistory({ data, warnings = [] }: { data: BenefitsHistoryData; warnings?: string[] }) {
  const [dept, setDept] = useState<DeptSel>('all')
  const [view, setView] = useState<View>('dept')
  const [era, setEra] = useState<EraSel>('all')
  const [showRejected, setShowRejected] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)

  const visible = useMemo(() => data.items.filter(i => showRejected || !i.rejected), [data.items, showRejected])
  const rejectedCount = data.items.filter(i => i.rejected).length
  const sysAll = visible.filter(i => i.era === 'sys')
  const total = deliveredTotals(sysAll)

  // מחלקות בטור: חמש הקבועות, אלמנות רק כשיש תיק, "אחר" רק כשיש בו רישום.
  const depts = DEPT_ORDER.filter(d =>
    d === 'wid' ? data.hasWidowCase : d === 'other' ? data.items.some(i => i.dept === 'other') : true)

  const list = visible.filter(i => (dept === 'all' || i.dept === dept) && (era === 'all' || i.era === era))
  const sys = list.filter(i => i.era === 'sys')
  const pre = list.filter(i => i.era === 'pre')
  const open = openId ? data.items.find(i => i.id === openId) ?? null : null
  const showTopics = data.topics.length > 0 && (dept === 'all' || dept === 'other') && era !== 'sys'
  const prefer: Currency = dept === 'all' ? 'ILS' : DEPT_CURRENCY[dept]

  const seg = (on: boolean) =>
    `min-h-[34px] rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors ${on ? 'bg-paper text-ink shadow-[0_8px_24px_-12px_rgba(20,33,61,.28)]' : 'text-[#4E5466]'}`

  const emptyText = `אין למשפחה הטבות${dept === 'all' ? '' : ` ב${DEPT_LABEL[dept]}`}${era === 'pre' ? ' מלפני המערכת' : era === 'sys' ? ' מאז הרישום' : ''}`

  // ── ציר זמן: קיבוץ לפי חודש עברי ──
  const timeline = () => {
    const groups: { ym: string; items: HistoryItem[] }[] = []
    for (const i of sys) {
      const ym = i.date?.ym ?? 'ללא תאריך'
      const g = groups[groups.length - 1]
      if (g && g.ym === ym) g.items.push(i)
      else groups.push({ ym, items: [i] })
    }
    return (
      <div>
        {era !== 'pre' && (groups.length
          ? groups.map(g => (
            <div key={g.ym}>
              <div className="mb-2 mt-4 text-[13px] font-extrabold text-ink first:mt-0">{g.ym}</div>
              {g.items.map(i => <TimelineEvent key={i.id} i={i} onOpen={() => setOpenId(i.id)} />)}
            </div>))
          : <p className="p-3 text-center text-sm text-ink-soft">עדיין לא נרשם כלום מאז הרישום.</p>)}
        {era === 'all' && data.registered && (
          <div className="my-5 flex items-center gap-3 text-[13px] font-extrabold text-navy before:h-0.5 before:flex-1 before:bg-navy after:h-0.5 after:flex-1 after:bg-navy">
            <span>נרשמה למערכת · {data.registered.h} <small className="font-medium text-ink-soft"><Num>{data.registered.g}</Num></small></span>
          </div>
        )}
        {era !== 'sys' && (pre.length
          ? <div>
              <div className="mb-2 text-[13px] font-extrabold text-ink">תשפ״ו ולפני · מטופס הרישום ומקובץ הגמ״ח</div>
              {pre.map(i => <TimelineEvent key={i.id} i={i} pre onOpen={() => setOpenId(i.id)} />)}
            </div>
          : <p className="p-3 text-center text-sm text-ink-soft">אין רישום מלפני המערכת.</p>)}
      </div>
    )
  }

  // ── לפי מחלקה: כרטיס לכל הטבה ──
  const byDept = () => {
    if (!list.length) {
      return <div className="px-4 py-8 text-center text-sm text-ink-soft"><b className="mb-1 block text-ink">{emptyText}</b>כשתירשם הטבה, היא תופיע כאן עם הסכום והתאריך.</div>
    }
    const preTotal = deliveredTotals(pre)
    return (
      <>
        {sys.length > 0 && <>
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-[13px] font-extrabold">
            <span>מאז הרישום</span>
            <span className="font-medium text-ink-soft"><MoneyList t={deliveredTotals(sys)} prefer={prefer} /> נמסרו</span>
          </div>
          {sys.map(i => <ItemCard key={i.id} i={i} showDept={dept === 'all'} onOpen={() => setOpenId(i.id)} />)}
        </>}
        {pre.length > 0 && <>
          <div className="mb-2 mt-4 flex flex-wrap justify-between gap-2 text-[13px] font-extrabold">
            <span>מלפני המערכת</span>
            <span className="font-medium text-ink-soft">
              {pre.length} רשומות{preTotal.USD > 0 && <> · קובץ הגמ״ח: <Num>{fmtMoney(preTotal.USD, 'USD')}</Num> נלקחו</>}
            </span>
          </div>
          {pre.map(i => <ItemCard key={i.id} i={i} showDept={dept === 'all'} onOpen={() => setOpenId(i.id)} />)}
        </>}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {warnings.length > 0 && (
        <p className="rounded-xl border border-[#F3D9A6] bg-[#FBF0D9] px-3 py-2 text-xs font-semibold text-[#83560F]">
          חלק מהנתונים לא נטענו ({warnings.join(', ')}). ייתכן שחסרות הטבות ברשימה. נסו לרענן.
        </p>
      )}
      <div className="grid overflow-hidden rounded-2xl border border-line bg-paper sm:grid-cols-[232px_minmax(0,1fr)]">
        {/* ── טור המחלקות + סה"כ ── */}
        <div role="tablist" aria-label="מחלקות"
          className="flex flex-row flex-wrap gap-1.5 border-b border-line bg-sand p-3 sm:flex-col sm:flex-nowrap sm:gap-0 sm:border-b-0 sm:border-e sm:p-0">
          {(['all', ...depts] as DeptSel[]).map(d => {
            const items = visible.filter(i => d === 'all' || i.dept === d)
            const s = items.filter(i => i.era === 'sys')
            const p = items.filter(i => i.era === 'pre')
            const on = dept === d
            // 🔴 "בדרך" ליד הסכום: הלוואה שאושרה וטרם הופקדה הציגה "$0" בטור,
            // ונראתה כאילו אין למשפחה הלוואה כלל.
            const way = onTheWayTotals(s)
            const wayParts = (['USD', 'ILS'] as Currency[]).filter(c => way[c] > 0)
            return (
              <button key={d} type="button" role="tab" aria-selected={on} onClick={() => setDept(d)}
                className={`grid min-h-[44px] grow basis-[44%] grid-cols-[auto_1fr_auto] items-center gap-x-2 rounded-[10px] border border-line px-2.5 py-2 text-right transition-colors hover:bg-paper sm:min-h-[56px] sm:basis-auto sm:grow-0 sm:rounded-none sm:border-0 sm:border-b sm:px-4 sm:py-3 ${
                  on ? 'bg-paper shadow-[inset_0_-3px_0_#C0912F] sm:shadow-[inset_-3px_0_0_#C0912F]' : ''}`}>
                {d === 'all' ? <span aria-hidden className="h-2 w-2 rounded-full border border-ink-soft" /> : <Dot d={d} />}
                <span className="text-sm font-bold">{d === 'all' ? 'כל המחלקות' : DEPT_LABEL[d]}</span>
                <span className="flex flex-col items-end text-sm font-extrabold tabular-nums">
                  {s.length
                    ? <span><MoneyList t={deliveredTotals(s)} prefer={d === 'all' ? 'ILS' : DEPT_CURRENCY[d]} /></span>
                    : <span className="font-medium text-ink-soft">{p.length ? 'מלפני' : 'אין'}</span>}
                  {wayParts.length > 0 && (
                    <span className="text-[11px] font-semibold text-[#83560F]">
                      {wayParts.map((c, ix) => <span key={c}>{ix > 0 && ' · '}<Num>{fmtMoney(way[c], c)}</Num></span>)} בדרך
                    </span>
                  )}
                </span>
                <span className="col-span-2 col-start-2 hidden text-xs text-ink-soft sm:block">
                  {items.length ? `${s.length} במערכת · ${p.length} מלפני` : 'אין תיק במחלקה'}
                </span>
              </button>
            )
          })}
          <div className="flex grow basis-full items-end justify-between gap-3 rounded-[10px] bg-navy p-4 text-white sm:mt-auto sm:block sm:grow-0 sm:basis-auto sm:rounded-none">
            <div>
              <div className="text-xs font-semibold text-[#C9CEDA]">סה״כ מאז הרישום · שקלים</div>
              <div className="text-[28px] font-extrabold leading-tight"><Num>{fmtMoney(total.ILS, 'ILS')}</Num></div>
            </div>
            <div className="sm:mt-2">
              <div className="text-xs font-semibold text-[#C9CEDA]">הלוואות · דולר</div>
              <div className="text-xl font-extrabold text-gold-soft"><Num>{fmtMoney(total.USD, 'USD')}</Num></div>
            </div>
          </div>
        </div>

        {/* ── הפירוט ── */}
        <div className="min-w-0 p-4 sm:px-6">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div role="group" aria-label="תצוגה" className="inline-flex gap-0.5 rounded-full border border-line bg-sand p-[3px]">
              <button type="button" aria-pressed={view === 'dept'} className={seg(view === 'dept')} onClick={() => setView('dept')}>לפי מחלקה</button>
              <button type="button" aria-pressed={view === 'timeline'} className={seg(view === 'timeline')} onClick={() => setView('timeline')}>ציר זמן</button>
            </div>
            <div role="group" aria-label="תקופה" className="inline-flex gap-0.5 rounded-full border border-line bg-sand p-[3px]">
              {([['all', 'הכל'], ['sys', 'מאז הרישום'], ['pre', 'מלפני המערכת']] as const).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={era === k} className={seg(era === k)} onClick={() => setEra(k)}>{l}</button>
              ))}
            </div>
            {rejectedCount > 0 && (
              <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-[#4E5466]">
                <input type="checkbox" checked={showRejected} onChange={e => setShowRejected(e.target.checked)} />
                כולל בקשות שנדחו <span className="font-medium text-ink-soft">({rejectedCount})</span>
              </label>
            )}
          </div>

          {view === 'timeline' ? timeline() : byDept()}

          {showTopics && (
            <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-soft">
              <span className="font-semibold text-ink">נושאי עדכונים שביקשו בטופס:</span> {data.topics.join(' · ')}
            </p>
          )}
          {onTheWayTotals(sysAll).ILS + onTheWayTotals(sysAll).USD > 0 && (
            <p className="mt-3 text-xs text-ink-soft">בסה״כ נספר רק מה שנמסר בפועל (נטען, שולם או הופקד). דולרים ושקלים לא מחוברים לסכום אחד.</p>
          )}
        </div>
      </div>

      {/* ── חלון פירוט ── */}
      <Modal open={!!open} onClose={() => setOpenId(null)} title={open?.title ?? ''}>
        {open && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-xs font-bold text-ink-soft">
                <Dot d={open.dept} /> {DEPT_LABEL[open.dept]} · {open.era === 'sys' ? 'מאז הרישום' : 'מלפני המערכת'}
              </span>
              <Pill i={open} />
            </div>
            <dl className="grid grid-cols-1 gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[120px_1fr] sm:gap-y-2">
              <dt className="text-[13px] text-ink-soft">כמה</dt>
              <dd className="mb-2 font-semibold sm:mb-0">
                {open.amount == null ? 'לא נרשם סכום' : <Num>{fmtMoney(open.amount, open.currency)}</Num>}
                {open.currency === 'USD' && <span className="font-medium text-ink-soft"> (דולר)</span>}
                {open.amount != null && !open.counted && <span className="font-medium text-ink-soft"> · לא בסה״כ</span>}
              </dd>
              {open.sub && <><dt className="text-[13px] text-ink-soft">פרטים</dt><dd className="mb-2 sm:mb-0">{open.sub}</dd></>}
              {open.note && <><dt className="text-[13px] text-ink-soft">הערה</dt><dd className="mb-2 font-semibold text-[#8A6420] sm:mb-0">{open.note}</dd></>}
              {(open.steps ?? []).map((s, ix) => (
                <div key={ix} className="contents">
                  <dt className="text-[13px] text-ink-soft">{s.label}</dt>
                  <dd className="mb-2 font-semibold sm:mb-0">
                    {s.at ? <>{s.at.h} <span className="text-xs font-normal text-ink-soft"><Num>{s.at.g}</Num></span></>
                      : <span className="font-medium text-ink-soft">{s.state === 'ok' ? 'בוצע, תאריך לא נרשם' : 'טרם'}</span>}
                  </dd>
                </div>
              ))}
              {!open.steps && <><dt className="text-[13px] text-ink-soft">מתי</dt><dd className="mb-2 sm:mb-0">{open.period ?? 'לא נרשם תאריך'}</dd></>}
            </dl>
            <p className="border-t border-line pt-3 text-xs text-ink-soft">
              מקור: <code className="rounded border border-line bg-sand px-1 [direction:ltr] [unicode-bidi:isolate]">{open.source}</code>
            </p>
            <div className="flex flex-wrap gap-2">
              {open.href && LINK_LABEL[open.dept] && (
                <Link href={open.href} className="inline-flex min-h-[44px] items-center rounded-full bg-navy px-5 text-sm font-semibold text-white">
                  {LINK_LABEL[open.dept]} ←
                </Link>
              )}
              <button type="button" onClick={() => setOpenId(null)} className="min-h-[44px] rounded-full border border-line-strong bg-paper px-5 text-sm font-semibold">סגירה</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
