'use client'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Search, Loader2, AlertCircle } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import {
  STAGES, MODE_LABELS, MODE_DESC,
  type JourneyRow, type SendMode, type EditKind,
} from '@/lib/maternityEmailJourney'

// ─────────────────────────────────────────────────────────────────────────────
// מסלול היולדת (כיוון א במוקאפ): המיילים לפי שלבי התיק, עם סינון לפי אופן
// שליחה וחיפוש. לחיצה על שורה פותחת חלון: דוגמה · פרטים · שליחות אחרונות.
// הדוגמה והשליחות נטענות רק כשפותחים — לא בטעינת הדף.
// ─────────────────────────────────────────────────────────────────────────────

type Filter = 'all' | SendMode | 'edit'
type Tab = 'sample' | 'details' | 'sends'

interface Sample { subject: string | null; html: string; disabled?: boolean }
interface SendRow { at: string; to: string; subject: string; attachments: number }
interface Sends { logged: boolean; note: string | null; count: number | null; rows: SendRow[] }
type Loadable<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; msg: string }

const FILTERS: [Filter, string][] = [
  ['all', 'הכול'], ['auto', 'מיידי'], ['scheduled', 'מתוזמן'], ['manual', 'בלחיצת צוות'], ['staff', 'לצוות'], ['edit', 'ניתן לעריכה'],
]

const isEditable = (r: JourneyRow) => r.edit === 'yes' || r.edit === 'auto'
const mailbox = (from: string) => `${from}chasamsofer.info`

const dateFmt = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
})
function fmtDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d)
}

const MODE_TAG: Record<SendMode, string> = {
  auto: 'bg-navy/[.06] text-ink-soft',
  scheduled: 'bg-gold-soft text-[#7A5A1C]',
  manual: 'border border-line-strong text-ink-soft',
  staff: 'bg-[#E9EDF5] text-[#2B3F6B]',
}

function ModeTag({ row }: { row: JourneyRow }) {
  if (row.once) {
    return <span className="inline-flex items-center rounded-full border border-dashed border-ink-faint px-2.5 py-0.5 text-xs font-semibold text-ink-soft whitespace-nowrap">חד-פעמי</span>
  }
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${MODE_TAG[row.mode]}`}>{MODE_LABELS[row.mode]}</span>
}

const EDIT_LABEL: Record<EditKind, string> = {
  yes: 'נוסח ניתן לעריכה',
  auto: 'נערך במסך המענה האוטומטי',
  cfg: 'נוסח קבוע · הימים בהגדרות',
  no: 'נוסח קבוע בקוד',
}
function EditTag({ edit }: { edit: EditKind }) {
  const on = edit === 'yes' || edit === 'auto'
  return (
    <span className={`inline-flex items-center rounded-full text-xs font-semibold whitespace-nowrap ${on ? 'bg-[#E8F1EA] text-[#2E5B39] px-2.5 py-0.5' : 'text-ink-faint'}`}>
      {EDIT_LABEL[edit]}
    </span>
  )
}

function Attachments({ row }: { row: JourneyRow }) {
  if (!row.attachments.length) return <span className="text-xs text-ink-faint">בלי צרופות</span>
  return (
    <span className="flex flex-wrap gap-1">
      {row.attachments.map(a => (
        <span key={a} className="inline-flex items-center rounded-md border border-line bg-white px-2 py-0.5 text-xs text-ink-soft whitespace-nowrap">{a}</span>
      ))}
    </span>
  )
}

export default function MaternityEmailsClient({ rows }: { rows: JourneyRow[] }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('sample')
  const [samples, setSamples] = useState<Record<string, Loadable<Sample>>>({})
  const [sends, setSends] = useState<Record<string, Loadable<Sends>>>({})

  const counts = useMemo(() => ({
    total: rows.length,
    mother: rows.filter(r => r.toMother).length,
    staff: rows.filter(r => !r.toMother).length,
    edit: rows.filter(isEditable).length,
  }), [rows])

  const chipCount = (f: Filter) =>
    f === 'all' ? rows.length : f === 'edit' ? counts.edit : rows.filter(r => r.mode === f).length

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(r => {
      if (filter === 'edit' && !isEditable(r)) return false
      if (filter !== 'all' && filter !== 'edit' && r.mode !== filter) return false
      if (needle) {
        const hay = `${r.displayTitle} ${r.displaySubject} ${r.recipient} ${r.displayTrigger}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [rows, filter, q])

  // הטעינות נקראות מהלחיצה עצמה (לא מ-useEffect), ונשמרות לכל מייל.
  async function load<T>(
    key: string, url: string,
    cache: Record<string, Loadable<T>>, set: React.Dispatch<React.SetStateAction<Record<string, Loadable<T>>>>,
  ) {
    if (cache[key]?.state === 'ok' || cache[key]?.state === 'loading') return
    set(s => ({ ...s, [key]: { state: 'loading' } }))
    try {
      const res = await fetch(url)
      const d = await res.json()
      if (!res.ok) throw new Error(d?.error || 'הטעינה נכשלה')
      set(s => ({ ...s, [key]: { state: 'ok', data: d as T } }))
    } catch (e) {
      set(s => ({ ...s, [key]: { state: 'error', msg: e instanceof Error ? e.message : 'הטעינה נכשלה' } }))
    }
  }
  const loadSample = (key: string) =>
    load<Sample>(key, `/api/admin/maternity/auto-emails/sample?key=${encodeURIComponent(key)}`, samples, setSamples)
  const loadSends = (key: string) =>
    load<Sends>(key, `/api/admin/maternity/auto-emails/sends?key=${encodeURIComponent(key)}`, sends, setSends)

  function openRow(key: string) {
    setOpenKey(key)
    setTab('sample')
    void loadSample(key)
  }
  function selectTab(t: Tab) {
    setTab(t)
    if (!openKey) return
    if (t === 'sample') void loadSample(openKey)
    if (t === 'sends') void loadSends(openKey)
  }

  const open = openKey ? rows.find(r => r.key === openKey) ?? null : null

  return (
    <div className="flex flex-col gap-6">
      {/* ── מספרים ── */}
      <section aria-label="סיכום" className="grid grid-cols-3 md:grid-cols-[2fr_1fr_1fr_1fr] overflow-hidden rounded-[20px] border border-line bg-paper">
        <div className="col-span-3 md:col-span-1 border-b md:border-b-0 border-line px-5 py-4">
          <div className="text-5xl md:text-6xl font-black leading-none tabular-nums text-navy">{counts.total}</div>
          <div className="mt-1.5 text-sm font-medium text-ink-soft">מיילים שהמערכת שולחת ביולדות</div>
        </div>
        {[
          [counts.mother, 'ליולדת'],
          [counts.staff, 'לצוות, לבתי החלמה ולנדיבים'],
          [counts.edit, 'נוסח ניתן לעריכה'],
        ].map(([n, l], i) => (
          <div key={String(l)} className={`px-4 md:px-5 py-4 border-line ${i > 0 ? 'border-s' : 'md:border-s'}`}>
            <div className="text-3xl md:text-[44px] font-black leading-none tabular-nums text-navy">{n}</div>
            <div className="mt-1.5 text-[13px] font-medium text-ink-soft">{l}</div>
          </div>
        ))}
      </section>

      {/* ── סינון וחיפוש ── */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="סינון">
        <label className="relative order-first w-full md:order-last md:w-auto md:ms-auto">
          <span className="sr-only">חיפוש</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 -translate-y-1/2 start-3.5 text-ink-faint" />
          <input
            type="search"
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="חיפוש לפי שם, נושא או נמען"
            className="w-full md:w-64 rounded-full border border-line-strong bg-white py-2 ps-9 pe-4 text-[13px] text-navy placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-gold/40"
          />
        </label>
        {FILTERS.map(([f, label]) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
              filter === f ? 'border-navy bg-navy text-white' : 'border-line-strong bg-white text-ink-soft hover:border-ink-faint hover:text-navy'
            }`}
          >
            {label}
            <span className={`ms-1 tabular-nums ${filter === f ? 'text-white/60' : 'text-ink-faint'}`}>{chipCount(f)}</span>
          </button>
        ))}
      </div>

      {/* ── השלבים ── */}
      <div>
        {STAGES.map((s, idx) => {
          const list = visible.filter(r => r.stage === s.k)
          if (!list.length) return null
          return (
            <section key={s.k} className={`grid gap-3 md:grid-cols-[200px_minmax(0,1fr)] md:gap-8 py-6 ${idx > 0 ? 'border-t border-line' : ''}`}>
              <div className="md:sticky md:top-4 md:self-start">
                <div className="text-[13px] font-black tracking-wide tabular-nums text-[#7A5A1C]">0{s.k}</div>
                <h2 className="mt-0.5 mb-1.5 text-xl font-black leading-tight text-navy">{s.name}</h2>
                <p className="text-[13px] leading-relaxed text-ink-soft md:max-w-[26ch]">{s.desc}</p>
              </div>
              <div className="overflow-hidden rounded-[20px] border border-line bg-paper">
                {list.map((r, i) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => openRow(r.key)}
                    className={`grid w-full gap-2 px-4 py-4 text-start transition-colors hover:bg-white md:grid-cols-[minmax(0,1.6fr)_minmax(0,.7fr)_minmax(0,1fr)_auto] md:items-center md:gap-5 md:px-5 ${i > 0 ? 'border-t border-line' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-base font-bold leading-snug text-navy">
                        {r.displayTitle} <ModeTag row={r} />
                      </div>
                      <div className="mt-1 text-[13px] leading-relaxed text-ink-soft">{r.displayTrigger}</div>
                      <div className="mt-1 text-xs text-ink-faint break-words">נושא: {r.displaySubject}</div>
                    </div>
                    <div className="min-w-0 text-[13px] font-semibold text-navy">
                      {r.recipient}
                      <span className="ms-1 md:ms-0 md:block text-xs font-normal text-ink-faint">
                        מ-<span dir="ltr" className="inline-block">{mailbox(r.from)}</span>
                      </span>
                    </div>
                    <div className="min-w-0"><Attachments row={r} /></div>
                    <div className="flex items-center justify-between gap-3 md:flex-col md:items-end md:gap-1">
                      <EditTag edit={r.edit} />
                      <span className="whitespace-nowrap text-[13px] font-bold text-navy underline decoration-ink-faint underline-offset-4">צפה בדוגמה ←</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )
        })}
        {!visible.length && (
          <p className="py-8 text-sm text-ink-soft">אין מיילים שמתאימים לסינון. נקו את החיפוש או בחרו &quot;הכול&quot;.</p>
        )}
      </div>

      {/* ── החלון ── */}
      <Modal
        open={!!open}
        onClose={() => setOpenKey(null)}
        title={open?.displayTitle ?? ''}
        size="xl"
        footer={open ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="me-auto min-w-0 text-xs text-ink-faint break-words">
              מקור בקוד: <code dir="ltr" className="font-mono text-[12px]">{open.src}</code>
            </span>
            {(isEditable(open) || open.edit === 'cfg') && (
              <Link href="/admin/settings" className="inline-flex items-center rounded-xl border border-line-strong bg-white px-3.5 py-2 text-[13px] font-bold text-ink-soft hover:border-ink-faint hover:text-navy transition-colors">
                {open.edit === 'cfg' ? 'להגדרת ימי התזכורת ←' : 'לעריכת הנוסח ←'}
              </Link>
            )}
          </div>
        ) : undefined}
      >
        {open && (
          <div className="flex flex-col gap-4">
            <p className="text-[13px] leading-relaxed text-ink-soft">{open.displayTrigger}</p>

            <div role="tablist" aria-label="תצוגה" className="flex gap-1 border-b border-line">
              {([['sample', 'דוגמה'], ['details', 'פרטים'], ['sends', 'שליחות אחרונות']] as [Tab, string][]).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => selectTab(t)}
                  className={`-mb-px min-h-11 border-b-2 px-3 text-[13px] transition-colors ${
                    tab === t ? 'border-navy font-black text-navy' : 'border-transparent font-semibold text-ink-soft hover:text-navy'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'sample' && <SampleTab row={open} state={samples[open.key]} />}
            {tab === 'details' && <DetailsTab row={open} />}
            {tab === 'sends' && <SendsTab row={open} state={sends[open.key]} />}
          </div>
        )}
      </Modal>
    </div>
  )
}

function Loading() {
  return <div className="flex items-center gap-2 py-10 justify-center text-sm text-ink-soft"><Loader2 size={16} className="animate-spin" /> טוען…</div>
}
function ErrorBox({ msg }: { msg: string }) {
  return <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"><AlertCircle size={15} className="shrink-0" /> {msg}</div>
}

function SampleTab({ row, state }: { row: JourneyRow; state?: Loadable<Sample> }) {
  if (!state || state.state === 'loading') return <Loading />
  if (state.state === 'error') return <ErrorBox msg={state.msg} />
  const s = state.data
  return (
    <div className="flex flex-col gap-2">
      {s.disabled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-800">
          המענה האוטומטי של התיבה כבוי כרגע בהגדרות, ולכן המייל הזה לא נשלח.
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-line bg-white">
        <dl className="grid grid-cols-[56px_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-line px-4 py-3 text-[13px]">
          <dt className="text-ink-faint">מאת</dt>
          <dd className="min-w-0 font-medium text-navy">היכל החתם סופר <span dir="ltr" className="inline-block break-all">&lt;{mailbox(row.from)}&gt;</span></dd>
          <dt className="text-ink-faint">אל</dt>
          <dd className="min-w-0 font-medium text-navy">{row.recipient}</dd>
          <dt className="text-ink-faint">נושא</dt>
          <dd className="min-w-0 font-bold text-navy break-words">{s.subject ?? row.displaySubject}</dd>
          {row.attachments.length > 0 && (<>
            <dt className="text-ink-faint">מצורף</dt>
            <dd className="min-w-0"><Attachments row={row} /></dd>
          </>)}
        </dl>
        <iframe srcDoc={s.html} title={`דוגמה: ${row.displayTitle}`} sandbox="" className="block h-[560px] w-full border-0 bg-white" />
      </div>
      <p className="text-xs leading-relaxed text-ink-faint">
        דוגמה עם נתוני דמה, מאותה תבנית שנשלחת ועם הנוסח השמור היום. מה שמשתנה מתיק לתיק (שמות, מוקד, תאריכים) מתמלא בשליחה.
      </p>
    </div>
  )
}

function DetailsTab({ row }: { row: JourneyRow }) {
  const stage = STAGES.find(s => s.k === row.stage)
  const items: [string, React.ReactNode][] = [
    ['מתי', row.displayTrigger],
    ['אופן', `${row.once ? 'חד-פעמי' : MODE_LABELS[row.mode]}: ${MODE_DESC[row.mode]}`],
    ['שלב', stage ? `0${stage.k} · ${stage.name}` : ''],
    ['נמען', row.recipient],
    ['נשלח מ', <span key="f" dir="ltr" className="inline-block">{mailbox(row.from)}</span>],
    ['נושא', row.displaySubject],
    ['צרופות', <div key="a"><Attachments row={row} />{row.attNote && <div className="mt-1 text-xs text-ink-faint">{row.attNote}</div>}</div>],
    ['נוסח', <div key="e"><EditTag edit={row.edit} />{row.editNote && <div className="mt-1 text-xs text-ink-faint">{row.editNote}</div>}</div>],
  ]
  if (row.shared) items.push(['משותף', row.shared])
  items.push(['מעקב', row.log === 'none' ? 'לא נרשם ביומן המיילים' : row.log === 'auto_reply_log' ? 'נרשם ביומן המענים האוטומטיים' : 'כל שליחה נרשמת ביומן המיילים'])
  return (
    <dl className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-white px-5 py-4 text-[13px]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-faint">{k}</dt>
          <dd className="min-w-0 font-medium text-navy break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function SendsTab({ row, state }: { row: JourneyRow; state?: Loadable<Sends> }) {
  if (!state || state.state === 'loading') return <Loading />
  if (state.state === 'error') return <ErrorBox msg={state.msg} />
  const d = state.data
  if (!d.logged) {
    return <div className="rounded-2xl border border-line bg-white px-5 py-4 text-[13px] text-ink-soft">{d.note ?? 'המייל הזה לא נרשם ביומן.'}</div>
  }
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-white px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-black tabular-nums text-navy">{(d.count ?? 0).toLocaleString('he-IL')}</span>
        <span className="text-[13px] text-ink-soft">שליחות ביומן{d.rows.length ? ` · ${d.rows.length} האחרונות למטה` : ''}</span>
      </div>
      {(row.shared || d.note) && (
        <p className="text-xs leading-relaxed text-ink-faint">{[row.shared, d.note].filter(Boolean).join(' ')}</p>
      )}
      {d.rows.length === 0 ? (
        <p className="text-[13px] text-ink-soft">לא נמצאו שליחות של המייל הזה ביומן.</p>
      ) : (
        <table className="w-full table-fixed text-[13px]">
          <thead>
            <tr className="border-b border-line text-start text-xs font-semibold text-ink-soft">
              <th className="w-[7.5rem] py-2 pe-2 text-start font-semibold">מתי</th>
              <th className="py-2 pe-2 text-start font-semibold">נמען</th>
              <th className="hidden py-2 text-start font-semibold sm:table-cell">נושא</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r, i) => (
              <tr key={`${r.at}-${i}`} className="border-b border-navy/[.06] align-top">
                <td className="py-2 pe-2 tabular-nums text-ink-soft">{fmtDate(r.at)}</td>
                <td className="py-2 pe-2"><span dir="ltr" className="inline-block max-w-full break-all text-navy">{r.to}</span></td>
                <td className="hidden py-2 text-ink-soft sm:table-cell">
                  <span className="block truncate" title={r.subject}>{r.subject}</span>
                  {r.attachments > 0 && <span className="text-xs text-ink-faint">{r.attachments} צרופות</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
