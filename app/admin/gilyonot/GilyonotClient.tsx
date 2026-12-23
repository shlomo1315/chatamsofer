'use client'

import { gilyonFileName, parashaLabel } from '@/lib/gilyonotFileName'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { CheckCircle2, Copy, Minimize2, Download, ExternalLink, Eye, FileSpreadsheet, FileText, FileUp, Inbox, Link2, Loader2, MailCheck, Newspaper, Plus, RefreshCw, Search, Send, ShieldAlert, Trash2, Truck, Upload, UserPlus, Users, X } from 'lucide-react'
import { downloadXlsx, todayStamp } from '@/lib/downloadXlsx'
import { defaultSubject } from '@/lib/gilyonotMail'
import { heichalotSubject, hebrewMonthLabel, issueNumberLabel } from '@/lib/gilyonotHeichalot'
import type { NedarimPullView } from '@/lib/gilyonotNedarimPull'
import NedarimPull from './NedarimPull'
import Distributors from './Distributors'
import MailEditor from './MailEditor'
import { IssueAnalytics, IssuesDashboard } from './IssueAnalytics'
import { LinkClicks, SchedulePanel, SendsManager } from './SendsManager'
import { ArchivePanel, ListPicker, ListsManager, type ListCount } from './Lists'
import type { GilyonotList } from '@/lib/gilyonotLists'
import { Badge, btnDanger, btnGhost, btnPrimary, Card, CardHeader, input, link, Meter, Notice, Stat, StepNum, Stepper, type Tone } from './ui'

export interface SubscriberView {
  id: string
  email: string
  full_name: string | null
  source: 'web' | 'nedarim' | 'manual' | 'import'
  status: 'active' | 'unsubscribed'
  created_at: string
  unsubscribed_at: string | null
}

export interface IssueView {
  id: string
  title: string
  parasha: string
  subject: string
  intro: string | null
  body_html: string | null
  design: unknown
  file_name: string
  file_size: number | null
  /** קובץ שני ("היכלות"), אם הועלה */
  file2_name?: string | null
  file2_size?: number | null
  /** הקובץ שנשלח הוא הגרסה המכווצת */
  compressed: boolean
  status: 'draft' | 'scheduled' | 'sending' | 'paused' | 'sent'
  scheduled_at?: string | null
  schedule_error?: string | null
  total_count: number | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  sent_count: number
  failed_count: number
  pending_count: number
  opened_count: number
  downloaded_count: number
  delivery_mode?: 'link' | 'attachment'
  delivered_count: number
  bounced_count: number
  complained_count: number
  clicked_count: number
  unsubscribed_count: number
  archive_published?: boolean
  archive_topic?: string | null
  archive_date?: string | null
}

const SOURCES: Record<SubscriberView['source'], string> = { web: 'אתר', nedarim: 'נדרים פלוס', manual: 'ידני', import: 'ייבוא' }
const SOURCE_TONE: Record<SubscriberView['source'], Tone> = { web: 'navy', nedarim: 'sky', manual: 'neutral', import: 'neutral' }
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—')
const pct = (n: number, of: number) => (of ? ` (${Math.round((n / of) * 100)}%)` : '')
const num = (n: number) => n.toLocaleString('he-IL')

async function api(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'הפעולה נכשלה')
  return data
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export default function GilyonotClient(props: {
  tab: 'subscribers' | 'issues' | 'sends' | 'nedarim' | 'distributors' | 'lists'
  lists: GilyonotList[]
  subscribers: SubscriberView[]
  counts: { active: number; recent: number; removed: number }
  nedarim: NedarimPullView | null
  distributors: Omit<React.ComponentProps<typeof Distributors>, 'canAdd' | 'canEdit' | 'canDelete'> | null
  issues: IssueView[]
  defaultParasha: string
  canAdd: boolean
  canEdit: boolean
  canDelete: boolean
}) {
  const active = props.counts.active
  const tabs = [
    { key: 'subscribers', label: 'רשימת תפוצה', count: active, icon: Users },
    { key: 'issues', label: 'גיליונות ושליחה', count: props.issues.length, icon: Newspaper },
    { key: 'sends', label: 'שליחות', count: props.issues.filter(i => i.status !== 'draft').length, icon: Send },
    { key: 'lists', label: 'רשימות תפוצה', count: props.lists.filter(l => l.active).length, icon: Inbox },
    { key: 'distributors', label: 'מפיצים', count: props.distributors ? props.distributors.rows.filter(r => r.status === 'active').length : null, icon: Truck },
    ...(props.nedarim ? [{ key: 'nedarim', label: 'נדרים פלוס', count: null, icon: RefreshCw }] : []),
  ]
  return (
    <div className="space-y-6">
      <Overview counts={props.counts} issues={props.issues} />

      <nav aria-label="לשוניות">
        <div className="flex flex-wrap gap-1 rounded-2xl bg-slate-200/60 p-1 sm:inline-flex">
          {tabs.map(t => {
            const on = props.tab === t.key
            return (
              <Link
                key={t.key} href={`?tab=${t.key}`} scroll={false} aria-current={on ? 'page' : undefined}
                className={`flex min-h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-medium transition-colors duration-150 sm:flex-none ${on ? 'bg-white text-[#2563eb] shadow-sm ring-1 ring-slate-900/5' : 'text-slate-600 hover:text-slate-900'}`}
              >
                <t.icon className="h-4 w-4" aria-hidden />{t.label}
                {t.count !== null && <span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${on ? 'bg-[#2563eb] text-white' : 'bg-white/70 text-slate-600'}`}>{num(t.count)}</span>}
              </Link>
            )
          })}
        </div>
      </nav>

      {props.tab === 'lists'
        ? <ListsManager lists={props.lists} canEdit={props.canEdit} />
        : props.tab === 'distributors'
        ? (props.distributors ? <Distributors {...props.distributors} canAdd={props.canAdd} canEdit={props.canEdit} canDelete={props.canDelete} /> : null)
        : props.tab === 'nedarim' && props.nedarim
        ? <NedarimPull view={props.nedarim} />
        : props.tab === 'sends'
        ? <SendsManager rows={props.issues} />
        : props.tab !== 'issues'
        ? <Subscribers rows={props.subscribers} canAdd={props.canAdd} canEdit={props.canEdit} canDelete={props.canDelete} />
        : <Issues rows={props.issues} lists={props.lists} activeCount={active} defaultParasha={props.defaultParasha} canAdd={props.canAdd} canEdit={props.canEdit} canDelete={props.canDelete} />}
    </div>
  )
}

// ─── תמונת מצב בראש העמוד ────────────────────────────────────────────────────

function Overview({ counts, issues }: { counts: { active: number; recent: number; removed: number }; issues: IssueView[] }) {
  const { active, recent, removed } = counts
  const lastSent = issues.find(i => i.status !== 'draft')
  const draft = issues.find(i => i.status === 'draft')

  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <OverviewTile label="נרשמים פעילים" value={num(active)} sub={removed ? `${num(removed)} הסירו את עצמם` : 'אף אחד לא הסיר את עצמו'} />
      <OverviewTile label="הצטרפו ב-30 יום" value={num(recent)} sub="מכל המקורות" />
      <OverviewTile
        label="גיליון אחרון"
        value={lastSent ? `פרשת ${lastSent.parasha}` : '—'}
        sub={lastSent ? (lastSent.status === 'sending' ? 'בשליחה עכשיו' : lastSent.status === 'paused' ? 'השליחה עצורה' : `נשלח ${fmtDate(lastSent.completed_at ?? lastSent.started_at)}`) : 'עוד לא נשלח גיליון'}
      />
      <OverviewTile
        label={draft ? 'ממתין לשליחה' : 'פתחו את האחרון'}
        value={draft ? `פרשת ${draft.parasha}` : lastSent ? `${lastSent.sent_count ? Math.round((lastSent.opened_count / lastSent.sent_count) * 100) : 0}%` : '—'}
        sub={draft ? 'טיוטה מוכנה, בלשונית הגיליונות' : lastSent ? `${num(lastSent.opened_count)} מתוך ${num(lastSent.sent_count)}` : ''}
        accent={!!draft}
      />
    </dl>
  )
}

function OverviewTile({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl px-4 py-4 sm:px-5 ${accent ? 'bg-[#2563eb] text-white shadow-md shadow-[#2563eb]/20' : 'bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-slate-900/[0.06]'}`}>
      <dt className={`text-xs font-medium ${accent ? 'text-white/70' : 'text-slate-500'}`}>{label}</dt>
      <dd className={`mt-1.5 truncate text-xl font-bold tabular-nums sm:text-2xl ${accent ? 'text-white' : 'text-slate-900'}`}>{value}</dd>
      {sub && <dd className={`mt-1 truncate text-xs ${accent ? 'text-white/75' : 'text-slate-500'}`}>{sub}</dd>}
    </div>
  )
}

// ─── רשימת התפוצה ────────────────────────────────────────────────────────────

function Subscribers({ rows, canAdd, canEdit, canDelete }: { rows: SubscriberView[]; canAdd: boolean; canEdit: boolean; canDelete: boolean }) {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [source, setSource] = useState('')
  const [status, setStatus] = useState('active')
  const [panel, setPanel] = useState<'' | 'add' | 'paste'>('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter(r =>
      (!source || r.source === source) && (!status || r.status === status) &&
      (!needle || r.email.includes(needle) || (r.full_name ?? '').toLowerCase().includes(needle)))
  }, [rows, q, source, status])

  const signupUrl = typeof window === 'undefined' ? '/gilyonot' : `${window.location.origin}/gilyonot`

  async function run(fn: () => Promise<string>) {
    setBusy(true); setMsg(null); setSummary(null)
    try { setMsg({ ok: true, text: await fn() }); router.refresh() }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'הפעולה נכשלה' }) }
    finally { setBusy(false) }
  }

  // יבוא מקובץ או מהדבקה: אותו מסלול בשרת, והתוצאה מוצגת כסיכום
  async function importWith(init: RequestInit) {
    setBusy(true); setMsg(null); setSummary(null)
    try {
      const d = await api('/api/admin/gilyonot/subscribers', init)
      setSummary({ added: Number(d.added) || 0, exists: Number(d.exists) || 0, blocked: Number(d.blocked) || 0, invalid: Number(d.invalid) || 0 })
      setPanel('')
      router.refresh()
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'היבוא נכשל' }) }
    finally { setBusy(false) }
  }
  function uploadFile(file: File) {
    const fd = new FormData()
    fd.set('file', file)
    importWith({ method: 'POST', body: fd })
  }
  const pickFile = () => fileRef.current?.click()

  const setRowStatus = (r: SubscriberView, next: SubscriberView['status']) =>
    run(async () => { await api('/api/admin/gilyonot/subscribers', json('PATCH', { id: r.id, status: next })); return next === 'active' ? `${r.email} הוחזר לרשימה` : `${r.email} הוסר מהרשימה` })
  const remove = (r: SubscriberView) => {
    if (!confirm(`למחוק לגמרי את ${r.email}? (עדיף "הסרה", שמונעת הוספה חוזרת בייבוא)`)) return
    run(async () => { await api(`/api/admin/gilyonot/subscribers?id=${r.id}`, { method: 'DELETE' }); return `${r.email} נמחק` })
  }

  function exportXlsx() {
    downloadXlsx({
      filename: `gilyonot-subscribers-${todayStamp()}.xlsx`,
      sheetName: 'רשימת תפוצה',
      columns: [{ header: 'שם', width: 24 }, { header: 'מייל', width: 32 }, { header: 'מקור' }, { header: 'סטטוס' }, { header: 'נרשם', kind: 'date' }],
      rows: filtered.map(r => [r.full_name ?? '', r.email, SOURCES[r.source], r.status === 'active' ? 'פעיל' : 'הוסר', new Date(r.created_at)]),
    }).catch(e => setMsg({ ok: false, text: e instanceof Error ? e.message : 'הייצוא נכשל' }))
  }

  const th = 'px-4 py-3 text-right text-xs font-semibold text-slate-500'
  const filteredOut = rows.length > 0 && !filtered.length

  return (
    <div className="space-y-5">
      <input ref={fileRef} type="file" accept={IMPORT_ACCEPT} className="hidden" aria-hidden tabIndex={-1}
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadFile(f) }} />

      <div className={`grid grid-cols-1 gap-4 [&>*]:min-w-0 ${canAdd ? 'lg:grid-cols-3' : ''}`}>
        {canAdd && <div className="lg:col-span-2"><UploadCard busy={busy} onPick={pickFile} onFile={uploadFile} onPaste={() => setPanel(panel === 'paste' ? '' : 'paste')} /></div>}
        <Card className="flex flex-col justify-between gap-4 p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2563eb]/[0.07] text-[#2563eb]"><Link2 className="h-5 w-5" aria-hidden /></div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">קישור ההרשמה לציבור</h2>
              <p className="mt-0.5 text-sm text-slate-600">מי שנרשם דרכו נכנס לרשימה מיד.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-1.5 ring-1 ring-inset ring-slate-900/[0.05]">
            <span dir="ltr" className="min-w-0 flex-1 truncate px-2 text-right text-sm text-slate-600">{signupUrl}</span>
            <a href={signupUrl} target="_blank" rel="noreferrer" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-900" aria-label="פתיחת דף ההרשמה">
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
            <button type="button" className={`${btnGhost} min-h-9 shrink-0 px-3`} onClick={() => { navigator.clipboard?.writeText(signupUrl); setMsg({ ok: true, text: 'הקישור הועתק' }) }}>
              <Copy className="h-4 w-4" aria-hidden />העתקה
            </button>
          </div>
        </Card>
      </div>

      {summary && <ImportResult s={summary} onClose={() => setSummary(null)} />}
      {panel === 'paste' && <PasteForm busy={busy} onClose={() => setPanel('')} onSubmit={text => importWith(json('POST', { mode: 'import', text }))} />}

      <Card className="overflow-hidden">
        <div className="space-y-4 p-4 sm:p-5">
          <CardHeader
            icon={<Users className="h-5 w-5" aria-hidden />}
            title="הנרשמים"
            hint={rows.length ? `${num(filtered.length)} מוצגים מתוך ${num(rows.length)}` : 'כאן יופיעו כל מי שנרשם לקבל את הגיליון'}
          >
            {canAdd && <button type="button" className={btnPrimary} onClick={() => setPanel(panel === 'add' ? '' : 'add')}><UserPlus className="h-4 w-4" aria-hidden />הוספת נרשם</button>}
            <button type="button" className={btnGhost} onClick={exportXlsx} disabled={!filtered.length}><Download className="h-4 w-4" aria-hidden />ייצוא לאקסל</button>
          </CardHeader>

          {panel === 'add' && <AddForm busy={busy} onClose={() => setPanel('')} onSubmit={(email, name) => run(async () => {
            const d = await api('/api/admin/gilyonot/subscribers', json('POST', { mode: 'add', email, name }))
            const o = d.outcome
            return o === 'exists' ? 'המייל כבר ברשימה' : o === 'blocked_unsubscribed' ? 'המייל הוסר בעבר לבקשת הנמען, ולכן לא הוחזר. אפשר להחזיר אותו ידנית מסינון "הוסרו".' : 'נוסף לרשימה'
          })} />}

          {rows.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative sm:flex-1">
                <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <input className={`${input} pr-10`} placeholder="חיפוש לפי שם או מייל" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש" />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <select className={`${field} w-full sm:w-40`} value={source} onChange={e => setSource(e.target.value)} aria-label="מקור">
                  <option value="">כל המקורות</option>
                  {Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <select className={`${field} w-full sm:w-32`} value={status} onChange={e => setStatus(e.target.value)} aria-label="סטטוס">
                  <option value="active">פעילים</option>
                  <option value="unsubscribed">הוסרו</option>
                  <option value="">הכול</option>
                </select>
              </div>
            </div>
          )}

          <Notice msg={msg} />
        </div>

        {!rows.length ? (
          <div className="border-t border-slate-100 px-6 py-14 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2563eb]/[0.07] text-[#2563eb]"><Inbox className="h-7 w-7" aria-hidden /></div>
            <p className="mt-4 font-bold text-slate-900">עוד אין נרשמים</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">העלו רשימה מקובץ, חברו את טופס נדרים פלוס, או שתפו את קישור ההרשמה.</p>
          </div>
        ) : (
          <>
            <div className="border-t border-slate-100">
              <table className="w-full table-fixed text-sm">
                <thead className="bg-slate-50/70">
                  <tr>
                    <th className={`${th} w-[40%] sm:w-[28%]`}>שם</th>
                    <th className={th}>מייל</th>
                    <th className={`${th} hidden w-32 sm:table-cell`}>מקור</th>
                    <th className={`${th} hidden w-36 md:table-cell`}>נרשם</th>
                    <th className={`${th} w-24 sm:w-28`}><span className="sr-only">פעולות</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.slice(0, 500).map(r => {
                    const off = r.status === 'unsubscribed'
                    return (
                      <tr key={r.id} className="transition-colors hover:bg-slate-50/60">
                        <td className="px-4 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className={`hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold sm:flex ${off ? 'bg-slate-100 text-slate-400' : 'bg-[#2563eb]/[0.08] text-[#2563eb]'}`} aria-hidden>
                              {(r.full_name || r.email).trim().charAt(0).toUpperCase()}
                            </span>
                            <span className={`min-w-0 break-words font-medium ${off ? 'text-slate-400' : 'text-slate-900'}`}>{r.full_name || <span className="font-normal text-slate-400">ללא שם</span>}</span>
                          </div>
                        </td>
                        <td className={`break-all px-4 py-3 text-right ${off ? 'text-slate-400' : 'text-slate-700'}`} dir="ltr">
                          {r.email}
                          <span className="mt-1 flex flex-wrap gap-1 sm:hidden" dir="rtl"><Badge tone={SOURCE_TONE[r.source]}>{SOURCES[r.source]}</Badge>{off && <Badge tone="rose">הוסר</Badge>}</span>
                        </td>
                        <td className="hidden px-4 py-3 sm:table-cell">
                          <span className="flex flex-wrap gap-1"><Badge tone={SOURCE_TONE[r.source]}>{SOURCES[r.source]}</Badge>{off && <Badge tone="rose">הוסר</Badge>}</span>
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-3 tabular-nums text-slate-500 md:table-cell">{fmtDate(r.created_at)}</td>
                        <td className="px-2 py-2 text-left sm:px-4">
                          <div className="flex items-center justify-end gap-1">
                            {canEdit && (r.status === 'active'
                              ? <button type="button" disabled={busy} className="min-h-9 rounded-lg px-2.5 text-sm text-slate-600 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50" onClick={() => setRowStatus(r, 'unsubscribed')}>הסרה</button>
                              : <button type="button" disabled={busy} className="min-h-9 rounded-lg px-2.5 text-sm text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50" onClick={() => setRowStatus(r, 'active')}>החזרה</button>)}
                            {canDelete && <button type="button" disabled={busy} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50" onClick={() => remove(r)} aria-label={`מחיקת ${r.email}`}><Trash2 className="h-4 w-4" /></button>}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {filteredOut && (
              <div className="border-t border-slate-100 px-6 py-10 text-center">
                <Search className="mx-auto h-6 w-6 text-slate-300" aria-hidden />
                <p className="mt-2 text-sm text-slate-600">אין נרשמים שמתאימים לחיפוש או לסינון</p>
                <button type="button" className={`${link} mt-2 text-sm`} onClick={() => { setQ(''); setSource(''); setStatus('') }}>ניקוי הסינון</button>
              </div>
            )}
            {filtered.length > 500 && <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">מוצגים 500 הראשונים. כדי לראות את כולם, צמצמו בחיפוש או ייצאו לאקסל.</p>}
          </>
        )}
      </Card>
    </div>
  )
}

interface ImportSummary { added: number; exists: number; blocked: number; invalid: number }
const IMPORT_ACCEPT = '.xlsx,.csv,.txt'
// שדה בלי w-full: בסרגל הסינון הרוחב נקבע לפי המקום
const field = input.replace('w-full ', '')

function downloadSample() {
  const csv = '﻿שם,מייל\nישראל ישראלי,israel@example.com\nמשה כהן,moshe@example.com\n'
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = 'gilyonot-sample.csv'
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function UploadCard({ busy, onPick, onFile, onPaste }: { busy: boolean; onPick: () => void; onFile: (f: File) => void; onPaste: () => void }) {
  const [over, setOver] = useState(false)
  return (
    <Card
      aria-label="העלאת רשימת תפוצה"
      onDragOver={e => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !busy) onFile(f) }}
      className="h-full p-2"
    >
      <div className={`flex h-full flex-col gap-4 rounded-xl border-2 border-dashed p-4 transition-colors duration-150 sm:flex-row sm:items-center sm:p-5 ${over ? 'border-[#2563eb] bg-[#2563eb]/[0.04]' : 'border-slate-200'}`}>
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#2563eb]/[0.07] text-[#2563eb]">
          <FileSpreadsheet className="h-6 w-6" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-slate-900">העלאת רשימה מקובץ</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">גררו לכאן Excel או CSV עם עמודת מייל (ושם, אם יש). מי שכבר ברשימה לא ייכנס פעמיים.</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <button type="button" className={link} onClick={downloadSample}>קובץ לדוגמה</button>
            <button type="button" className={link} onClick={onPaste}>הדבקת רשימה</button>
          </div>
        </div>
        <button type="button" disabled={busy} onClick={onPick} className={`${btnPrimary} sm:shrink-0`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Upload className="h-4 w-4" aria-hidden />}
          {busy ? 'מעלה...' : 'בחירת קובץ'}
        </button>
      </div>
    </Card>
  )
}

function ImportResult({ s, onClose }: { s: ImportSummary; onClose: () => void }) {
  return (
    <Card role="status" className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden />היבוא הסתיים</h2>
        <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800" aria-label="סגירת הסיכום"><X className="h-4 w-4" /></button>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="נקלטו" value={num(s.added)} tone="green" />
        <Stat label="כבר ברשימה" value={num(s.exists)} />
        <Stat label="הסירו את עצמם בעבר" value={num(s.blocked)} />
        <Stat label="שורות לא תקינות" value={num(s.invalid)} tone={s.invalid ? 'rose' : undefined} />
      </dl>
      {s.blocked > 0 && <p className="mt-3 text-xs text-slate-600">מי שהסיר את עצמו מהרשימה לא מוחזר ביבוא. אם צריך, אפשר להחזיר ידנית מסינון &quot;הוסרו&quot;.</p>}
    </Card>
  )
}

function AddForm({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (email: string, name: string) => void }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  return (
    <form className="grid gap-3 rounded-xl bg-slate-50 p-3 ring-1 ring-inset ring-slate-900/[0.05] sm:grid-cols-[1fr_1fr_auto]" onSubmit={e => { e.preventDefault(); onSubmit(email, name); setEmail(''); setName('') }}>
      <input className={input} placeholder="שם (לא חובה)" value={name} onChange={e => setName(e.target.value)} aria-label="שם" />
      <input className={input} type="email" dir="ltr" placeholder="email@example.com" required value={email} onChange={e => setEmail(e.target.value)} aria-label="מייל" />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !email.trim()} className={`${btnPrimary} flex-1 sm:flex-none`}><Plus className="h-4 w-4" aria-hidden />הוספה</button>
        <button type="button" className={btnGhost} onClick={onClose} aria-label="סגירה"><X className="h-4 w-4" /></button>
      </div>
    </form>
  )
}

function PasteForm({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <Card className="p-5">
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); onSubmit(text) }}>
        <CardHeader icon={<Copy className="h-5 w-5" aria-hidden />} title="הדבקת רשימה" hint="מאקסל או מהייצוא של נדרים: שורה לכל נרשם, מייל ושם בכל סדר, מופרדים בטאב, פסיק או נקודה-פסיק." />
        <textarea className={`${input} h-40 font-mono`} dir="ltr" value={text} onChange={e => setText(e.target.value)} aria-label="רשימה לייבוא" />
        <div className="flex gap-2">
          <button type="submit" disabled={busy || !text.trim()} className={btnPrimary}>{busy ? 'מייבא...' : 'יבוא לרשימה'}</button>
          <button type="button" className={btnGhost} onClick={onClose}>ביטול</button>
        </div>
      </form>
    </Card>
  )
}

// ─── גיליונות: העלאה, תצוגה מקדימה, שליחה וארכיון ───────────────────────────

const STATUS: Record<IssueView['status'], { label: string; tone: Tone }> = {
  draft: { label: 'טיוטה', tone: 'amber' },
  scheduled: { label: 'מתוזמן', tone: 'navy' },
  sending: { label: 'בשליחה', tone: 'sky' },
  paused: { label: 'עצור', tone: 'rose' },
  sent: { label: 'נשלח', tone: 'green' },
}

function Issues({ rows, lists, activeCount, defaultParasha, canAdd, canEdit, canDelete }: {
  rows: IssueView[]; lists: GilyonotList[]; activeCount: number; defaultParasha: string; canAdd: boolean; canEdit: boolean; canDelete: boolean
}) {
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(rows.find(r => r.status === 'draft')?.id ?? null)
  const open = rows.find(r => r.id === openId) ?? null
  const router = useRouter()
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [delError, setDelError] = useState<string | null>(null)
  const removeDraft = async (r: IssueView) => {
    if (!confirm(`למחוק את הטיוטה של פרשת ${r.parasha} ואת הקובץ?`)) return
    setDeletingId(r.id); setDelError(null)
    try {
      await api(`/api/admin/gilyonot/issues/${r.id}`, { method: 'DELETE' })
      if (openId === r.id) setOpenId(null)
      router.refresh()
    } catch (e) {
      setDelError(e instanceof Error ? e.message : 'המחיקה נכשלה')
    } finally { setDeletingId(null) }
  }
  const th = 'px-4 py-3 text-right text-xs font-semibold text-slate-500'

  return (
    <div className="space-y-5">
      {!creating && (
        <Card className="p-5">
          <CardHeader icon={<Newspaper className="h-5 w-5" aria-hidden />} title="הגיליון השבועי" hint="שלושה צעדים, ואפשר לעצור בכל אחד מהם.">
            {canAdd && <button type="button" className={btnPrimary} onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />גיליון חדש</button>}
          </CardHeader>
          <ol className="mt-5 grid gap-3 sm:grid-cols-3">
            {[
              ['העלאת הקובץ', 'PDF, Word או תמונה, עם פרשה ונושא למייל.'],
              ['בדיקה', 'תצוגה מקדימה של המייל, ומייל ניסיון אליכם.'],
              ['שליחה לכל הרשימה', `${num(activeCount)} נרשמים פעילים. יוצא במנות, לא בשבת ובחג.`],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-3 rounded-xl bg-slate-50/80 p-3.5 ring-1 ring-inset ring-slate-900/[0.04]">
                <StepNum n={i + 1} />
                <div><p className="text-sm font-semibold text-slate-900">{t}</p><p className="mt-0.5 text-xs leading-relaxed text-slate-600">{d}</p></div>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {creating && <NewIssue defaultParasha={defaultParasha} onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setOpenId(id) }} />}
      {open && <IssueDetail key={open.id} issue={open} lists={lists} activeCount={activeCount} canEdit={canEdit} canDelete={canDelete} onClose={() => setOpenId(null)} />}

      <IssuesDashboard rows={rows} />

      <Card className="overflow-hidden">
        <div className="p-4 sm:p-5">
          <CardHeader icon={<FileText className="h-5 w-5" aria-hidden />} title="ארכיון הגיליונות" hint={rows.length ? `${num(rows.length)} גיליונות, מהחדש לישן` : undefined} />
        </div>
        {!rows.length ? (
          <div className="border-t border-slate-100 px-6 py-14 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2563eb]/[0.07] text-[#2563eb]"><Newspaper className="h-7 w-7" aria-hidden /></div>
            <p className="mt-4 font-bold text-slate-900">עוד לא הועלו גיליונות</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">לחצו &quot;גיליון חדש&quot; כדי להעלות את הגיליון של השבוע.</p>
          </div>
        ) : (
          <div className="border-t border-slate-100">
            <table className="w-full text-sm">
              <thead className="bg-slate-50/70">
                <tr>
                  <th className={th}>פרשה</th>
                  <th className={th}>סטטוס</th>
                  <th className={`${th} hidden md:table-cell`}>נמענים</th>
                  <th className={`${th} hidden sm:table-cell`}>פתחו</th>
                  <th className={`${th} hidden lg:table-cell`}>חזרו</th>
                  <th className={`${th} hidden lg:table-cell`}>נכשלו</th>
                  <th className={th}><span className="sr-only">פעולות</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(r => {
                  const draft = r.status === 'draft'
                  return (
                    <tr key={r.id} onClick={() => setOpenId(r.id)} className={`cursor-pointer transition-colors ${r.id === openId ? 'bg-[#2563eb]/[0.03]' : 'hover:bg-slate-50/60'}`}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{parashaLabel(r.parasha)}</p>
                        <p className="text-xs text-slate-500">{r.title}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={STATUS[r.status].tone} dot>{STATUS[r.status].label}</Badge>
                        {!draft && <p className="mt-1 text-xs tabular-nums text-slate-500">{fmtDate(r.completed_at ?? r.started_at)}</p>}
                      </td>
                      <td className="hidden px-4 py-3 tabular-nums text-slate-700 md:table-cell">{draft ? '—' : `${num(r.sent_count)} / ${num(r.total_count ?? 0)}`}</td>
                      <td className="hidden px-4 py-3 sm:table-cell" title={draft ? undefined : `${r.opened_count}${pct(r.opened_count, r.sent_count)}`}>{draft ? '—' : <Meter value={r.opened_count} of={r.sent_count} />}</td>
                      <td className={`hidden px-4 py-3 tabular-nums lg:table-cell ${r.bounced_count ? 'text-rose-700' : 'text-slate-400'}`}>{r.bounced_count || '—'}</td>
                      <td className={`hidden px-4 py-3 tabular-nums lg:table-cell ${r.failed_count ? 'text-rose-700' : 'text-slate-400'}`}>{r.failed_count || '—'}</td>
                      <td className="px-4 py-3 text-left">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" className={`${btnGhost} min-h-9 px-3`} onClick={e => { e.stopPropagation(); setOpenId(r.id) }}>
                            <Eye className="h-4 w-4" aria-hidden />{draft ? 'המשך' : 'פרטים'}
                          </button>
                          {draft && canDelete && (
                            <button type="button" disabled={deletingId === r.id} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50" onClick={e => { e.stopPropagation(); removeDraft(r) }} aria-label={`מחיקת הטיוטה של פרשת ${r.parasha}`}>
                              {deletingId === r.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {delError && <p role="alert" className="border-t border-rose-100 bg-rose-50 px-5 py-3 text-sm text-rose-700">{delError}</p>}
        {rows.length > 0 && <p className="border-t border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-500">&quot;פתחו&quot; נספר לפי טעינת תמונה במייל, ולכן הוא הערכה: חלק מתוכנות המייל חוסמות תמונות. מי שהוריד את הקובץ נספר גם כמי שפתח.</p>}
      </Card>
    </div>
  )
}

export function NewIssue({ defaultParasha, onClose, onCreated }: { defaultParasha: string; onClose: () => void; onCreated: (id: string) => void }) {
  const router = useRouter()
  const [title, setTitle] = useState('גיליון היכל החתם סופר')
  const [parasha, setParasha] = useState(defaultParasha)
  const [subject, setSubject] = useState('')
  const [intro, setIntro] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [file2, setFile2] = useState<File | null>(null)
  const [heichalotNew, setHeichalotNew] = useState(false)
  const [currentHeichalot, setCurrentHeichalot] = useState<{ name: string; month: string } | null>(null)
  // מספר הגיליון הבא מהשרת (null = עוד לא הוגדר), ושדה ההגדרה
  const [nextNum, setNextNum] = useState<number | null>(null)
  const [numInput, setNumInput] = useState('')
  const [numMsg, setNumMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    api('/api/admin/gilyonot/settings').then(d => {
      setNextNum(typeof d.nextIssueNumber === 'number' ? d.nextIssueNumber : null)
      setCurrentHeichalot((d.currentHeichalot ?? null) as { name: string; month: string } | null)
    }).catch(() => null)
  }, [])

  // הנושא האוטומטי הוא הצעה בלבד (placeholder): מה שנכתב ידנית בשדה גובר ולא נדרס
  const autoSubject = nextNum || heichalotNew
    ? heichalotSubject({ number: nextNum, parasha, heichalotNew })
    : defaultSubject(title, parasha)

  async function saveNumber() {
    const n = Number(numInput)
    setNumMsg('')
    try {
      const d = await api('/api/admin/gilyonot/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nextIssueNumber: n }) })
      setNextNum(Number(d.nextIssueNumber)); setNumInput(''); setNumMsg('נשמר')
    } catch (e) { setNumMsg(e instanceof Error ? e.message : 'השמירה נכשלה') }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!file) { setErr('בחרו את קובץ הגיליון'); return }
    if (heichalotNew && !file2) { setErr('סימנתם "יש היכלות חדש": העלו את קובץ ההיכלות החדש, או בטלו את הסימון.'); return }
    setBusy(true); setErr('')
    const fd = new FormData()
    fd.set('file', file); if (file2) fd.set('file2', file2); fd.set('title', title); fd.set('parasha', parasha); fd.set('intro', intro)
    // נושא ידני בלבד: אם ריק, השרת בונה את האוטומטי עם מספר הגיליון הנכון
    if (subject.trim()) fd.set('subject', subject.trim())
    if (heichalotNew) fd.set('heichalot_new', '1')
    try {
      const d = await api('/api/admin/gilyonot/issues', { method: 'POST', body: fd })
      router.refresh()
      onCreated(String(d.id))
    } catch (e) { setErr(e instanceof Error ? e.message : 'ההעלאה נכשלה') }
    finally { setBusy(false) }
  }

  const label = 'mb-1.5 block text-sm font-medium text-slate-800'
  return (
    <Card className="p-5 sm:p-6">
      <form onSubmit={submit} className="space-y-5">
        <CardHeader icon={<FileUp className="h-5 w-5" aria-hidden />} title="גיליון חדש" hint="אחרי ההעלאה תראו בדיוק איך המייל ייראה, לפני שהוא נשלח למישהו." />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className={label}>פרשה</span>
            <input className={input} value={parasha} onChange={e => setParasha(e.target.value)} required maxLength={60} />
            <span className="mt-1 block text-xs text-slate-500">הוצע לפי השבוע הנוכחי. אפשר לשנות.</span>
          </label>
          <label className="block"><span className={label}>שם הגיליון</span>
            <input className={input} value={title} onChange={e => setTitle(e.target.value)} required maxLength={120} />
          </label>
        </div>
        <label className="block"><span className={label}>נושא המייל</span>
          <input className={input} aria-label="נושא המייל" value={subject} onChange={e => setSubject(e.target.value)} placeholder={autoSubject} maxLength={200} />
          <span className="mt-1 block text-xs text-slate-500">אם תשאירו ריק, יישלח הנושא שמוצג באפור. מה שתכתבו כאן גובר, ואפשר לערוך אותו גם אחרי ההעלאה.</span>
        </label>
        <details className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">אפשרויות מתקדמות (פתיח)</summary>
          <div className="mt-4 space-y-4">
        <label className="block"><span className={label}>פתיח למייל <span className="font-normal text-slate-500">(לא חובה)</span></span>
          <textarea className={`${input} h-24`} value={intro} onChange={e => setIntro(e.target.value)} maxLength={4000} />
          <span className="mt-1 block text-xs text-slate-500">בשלב הבא תוכלו לעצב את המייל בעורך: טקסט, קישורים, כפתורים, תמונות ותבניות שמורות.</span>
        </label>
          </div>
        </details>
        <div className="grid gap-4 sm:grid-cols-2">
          <FileBox title="גיליון הפרשה" required file={file} onChange={setFile} />
          {heichalotNew && <FileBox title="היכלות חדש" required file={file2} onChange={setFile2} />}
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
          <input type="checkbox" checked={heichalotNew} onChange={e => { setHeichalotNew(e.target.checked); if (!e.target.checked) setFile2(null) }} className="mt-1 h-4 w-4" />
          <span className="text-sm text-slate-800"><span className="font-medium">יש היכלות חדש</span>
            <span className="mt-0.5 block text-xs text-slate-500">
              {heichalotNew
                ? <>חובה להעלות קובץ חדש. הוא יחליף את הנוכחי, ובנושא המייל יתווסף: | הקובץ החדש &quot;היכלות&quot; - חודש {hebrewMonthLabel()}</>
                : currentHeichalot
                  ? <>בלי סימון יצורף ההיכלות השמור ({currentHeichalot.name}, חודש {currentHeichalot.month}).</>
                  : <span className="font-medium text-amber-700">עוד אין קובץ היכלות שמור, ולכן לא יצורף היכלות. סמנו כאן והעלו קובץ.</span>}
            </span>
          </span>
        </label>
        <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
          <p className="text-sm text-slate-800"><span className="font-medium">מספר הגיליון הבא:</span> {nextNum ? `גיליון ${issueNumberLabel(nextNum)}` : 'עוד לא הוגדר'}</p>
          <p className="mt-0.5 text-xs text-slate-500">המספר עולה אוטומטית אחרי כל שליחה אמיתית (לא אחרי מייל ניסיון). אפשר לקבוע אותו מחדש בכל רגע.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input className={`${input} !w-32`} type="number" min={1} max={999} inputMode="numeric" aria-label="מספר גיליון" placeholder="למשל 81" value={numInput} onChange={e => setNumInput(e.target.value)} />
            <button type="button" className={btnGhost} onClick={saveNumber} disabled={!numInput}>קביעת המספר</button>
            {numMsg && <span role="status" className="text-xs text-slate-600">{numMsg}</span>}
          </div>
        </div>
        {err && <Notice msg={{ ok: false, text: err }} />}
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-5">
          <button type="submit" disabled={busy} className={btnPrimary}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Upload className="h-4 w-4" aria-hidden />}{busy ? 'מעלה...' : 'העלאה והמשך לתצוגה מקדימה'}</button>
          <button type="button" className={btnGhost} onClick={onClose}>ביטול</button>
        </div>
      </form>
    </Card>
  )
}

/** תיבת העלאת קובץ אחד. "היכלות" אופציונלי, גיליון הפרשה חובה. */
function FileBox({ title, required, file, onChange }: { title: string; required?: boolean; file: File | null; onChange: (f: File | null) => void }) {
  return (
    <label className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors duration-150 focus-within:ring-4 focus-within:ring-[#2563eb]/10 ${file ? 'border-emerald-300 bg-emerald-50/50' : 'border-slate-200 hover:border-[#2563eb]/40 hover:bg-slate-50'}`}>
      {file ? <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden /> : <Upload className="h-7 w-7 text-[#2563eb]" aria-hidden />}
      <span className="text-sm font-semibold text-slate-900">{title} <span className="font-normal text-slate-500">{required ? '(חובה)' : '(לא חובה)'}</span></span>
      <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-xs text-slate-500">{file ? `${file.name} · לחצו כדי להחליף` : 'PDF, Word או תמונה, עד 25MB'}</span>
      <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={e => onChange(e.target.files?.[0] ?? null)} className="sr-only" />
    </label>
  )
}

function IssueDetail({ issue, lists, canEdit, canDelete, onClose }: { issue: IssueView; lists: GilyonotList[]; activeCount: number; canEdit: boolean; canDelete: boolean; onClose: () => void }) {
  const router = useRouter()
  const base = `/api/admin/gilyonot/issues/${issue.id}`
  const draft = issue.status === 'draft'
  const [testTo, setTestTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [frameKey, setFrameKey] = useState(0)
  const saveRef = useRef<(() => Promise<void>) | null>(null)
  const editing = draft && canEdit
  // גיליון מתוזמן או שכבר נשלח: העורך נשאר פתוח לתיקונים. שליחה חוזרת לא מוצעת כאן.
  const reEdit = canEdit && (issue.status === 'scheduled' || issue.status === 'sent')
  // שלב התחלתי לפי מצב הגיליון: הקובץ כבר הועלה, אז בדיקה; ואם כבר נשלח ניסיון – שליחה
  const [step, setStep] = useState(2)
  const [tested, setTested] = useState(false)
  const [picked, setPicked] = useState<string[]>(() => lists.filter(l => l.active && l.preselected).map(l => l.id))
  const [count, setCount] = useState<ListCount | null>(null)
  const testedKey = `gilyonot-tested-${issue.id}`
  useEffect(() => {
    const t = setTimeout(() => { if (localStorage.getItem(testedKey)) { setTested(true); setStep(3) } }, 0)
    return () => clearTimeout(t)
  }, [testedKey])

  async function run(fn: () => Promise<string>) {
    setBusy(true); setMsg(null)
    try { await saveRef.current?.(); setMsg({ ok: true, text: await fn() }); router.refresh() }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'הפעולה נכשלה' }) }
    finally { setBusy(false) }
  }

  const sendTest = () => run(async () => {
    const d = await api(`${base}/test`, json('POST', { email: testTo }))
    localStorage.setItem(testedKey, '1'); setTested(true); setStep(3)
    return `מייל ניסיון נשלח אל ${d.to}`
  })
  const sendAll = () => {
    if (!count?.total) return
    if (!confirm(`לשלוח את "${issue.title}" ל-${count.total.toLocaleString('he-IL')} נמענים ייחודיים? אי אפשר לבטל אחרי השליחה.`)) return
    run(async () => {
      const d = await api(`${base}/send`, json('POST', { listIds: picked }))
      return `השליחה התחילה ל-${Number(d.total).toLocaleString('he-IL')} נמענים. המיילים יוצאים במנות בדקות הקרובות (לא בשבת ובחג).`
    })
  }
  const remove = () => {
    if (!confirm('למחוק את הטיוטה ואת הקובץ?')) return
    run(async () => { await api(base, { method: 'DELETE' }); onClose(); return 'הטיוטה נמחקה' })
  }

  return (
    <Card className={editing ? '' : 'overflow-hidden'}>
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">{parashaLabel(issue.parasha)}</h2>
            <Badge tone={STATUS[issue.status].tone} dot>{STATUS[issue.status].label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-600"><span className="text-slate-500">נושא:</span> {issue.subject}</p>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            <a href={`${base}/file`} target="_blank" rel="noreferrer" className={`${link} inline-flex items-center gap-1.5 text-sm`}>
              <FileText className="h-4 w-4" aria-hidden />{gilyonFileName(issue, issue.file_name)}
            </a>
            {issue.file2_name && (
              <a href={`${base}/file?n=2`} target="_blank" rel="noreferrer" className={`${link} inline-flex items-center gap-1.5 text-sm`}>
                <FileText className="h-4 w-4" aria-hidden />{issue.file2_name}
              </a>
            )}
          </div>
        </div>
        <button type="button" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900" onClick={onClose} aria-label="סגירה"><X className="h-5 w-5" /></button>
      </div>

      {!draft && issue.status !== 'scheduled' && <IssueAnalytics issue={issue} base={base} />}
      {!draft && issue.status !== 'scheduled' && <LinkClicks issueId={issue.id} />}
      {issue.status === 'scheduled' && <div className="p-5 pb-0"><SchedulePanel issue={issue} listIds={picked} canEdit={canEdit} /></div>}
      {editing && <Stepper steps={['העלאת הקובץ', 'בדיקה', 'שליחה לכל הרשימה']} current={step} done={[true, tested, false]} onSelect={setStep} />}
      {editing && step === 1 && <FilePanel issue={issue} base={base} />}
      {editing && <div className={step === 2 ? '' : 'hidden'}><MailEditor base={base} issue={issue} saveRef={saveRef} /></div>}
      {reEdit && (
        <div className="space-y-4">
          <p className="mx-5 mt-5 rounded-xl bg-amber-50 p-3 text-sm leading-relaxed text-amber-900 ring-1 ring-inset ring-amber-200">
            {issue.status === 'sent'
              ? 'הגיליון כבר נשלח. התיקונים נשמרים בארכיון ובגיליון, אבל מיילים שכבר יצאו לא משתנים, ושליחה חוזרת לרשימה לא מתבצעת מכאן.'
              : 'הגיליון מתוזמן. התיקונים נשמרים והשליחה המתוזמנת תשתמש בגרסה העדכנית.'}
          </p>
          <MailEditor base={base} issue={issue} saveRef={saveRef} />
          {canEdit && (
            <div className="mx-5 rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
              <h3 className="text-sm font-semibold text-slate-900">מייל ניסיון</h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">הניסיון נשלח עם הנושא והתוכן העדכניים. בלי כתובת, יישלח למייל שלכם.</p>
              <input className={`${input} mt-3`} type="email" dir="ltr" placeholder="המייל שלי (ברירת מחדל)" value={testTo} onChange={e => setTestTo(e.target.value)} aria-label="כתובת לניסיון" />
              <button type="button" disabled={busy} className={`${btnGhost} mt-2 w-full`} onClick={sendTest}><MailCheck className="h-4 w-4" aria-hidden />שליחת ניסיון</button>
              <div className="mt-3"><Notice msg={msg} /></div>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-5 p-5">
        {!editing && !reEdit && <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><Eye className="h-4 w-4" aria-hidden />כך המייל ייראה אצל הנמען</h3>
            <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800" onClick={() => setFrameKey(k => k + 1)}><RefreshCw className="h-3.5 w-3.5" aria-hidden />רענון</button>
          </div>
          <div className="overflow-hidden rounded-xl bg-slate-100 p-2 ring-1 ring-inset ring-slate-900/[0.05]">
            <iframe key={frameKey} src={`${base}/preview`} title="תצוגה מקדימה" className="h-[560px] w-full rounded-lg bg-white" />
          </div>
          <div className="mt-4"><Notice msg={msg} /></div>
        </div>}

        {editing && (
          <>
            {step === 2 && (
              <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
                <h3 className="text-sm font-semibold text-slate-900">מייל ניסיון</h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">שלחו לעצמכם ובדקו שהכול נראה טוב, כולל כפתור ההורדה. בלי כתובת, יישלח למייל שלכם.</p>
                <input className={`${input} mt-3`} type="email" dir="ltr" placeholder="המייל שלי (ברירת מחדל)" value={testTo} onChange={e => setTestTo(e.target.value)} aria-label="כתובת לניסיון" />
                <button type="button" disabled={busy} className={`${btnGhost} mt-2 w-full`} onClick={sendTest}><MailCheck className="h-4 w-4" aria-hidden />שליחת ניסיון</button>
              </div>
            )}

            {step === 3 && (
              <div className="rounded-xl p-4 ring-1 ring-inset ring-[#2563eb]/15">
                <h3 className="text-sm font-semibold text-slate-900">שליחה</h3>
                <ListPicker lists={lists} selected={picked} onChange={setPicked} onCount={setCount} />
                <dl className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-sm ring-1 ring-inset ring-slate-900/[0.04]">
                  <div className="flex gap-2"><dt className="text-slate-500">נמענים:</dt><dd className="font-medium text-slate-900">{count ? num(count.total) : '...'}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500">נושא:</dt><dd className="min-w-0 font-medium text-slate-900">{issue.subject}</dd></div>
                  <div className="flex gap-2"><dt className="text-slate-500">קבצים מצורפים:</dt><dd className="min-w-0 font-medium text-slate-900">{[gilyonFileName(issue, issue.file_name), issue.file2_name].filter(Boolean).join(' · ')}</dd></div>
                </dl>
                {!tested && <p className="mt-2 text-xs font-medium text-amber-700">עוד לא שלחתם מייל ניסיון. מומלץ לעבור קודם לשלב 2.</p>}
                <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-slate-600"><ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />אחרי שליחה אי אפשר לבטל. כל נמען מקבל כפתור להורדת הגיליון. המיילים יוצאים לאט, לא בשבת ובחג.</p>
                <button type="button" disabled={busy || !count?.total} className={`${btnPrimary} mt-3 w-full py-2.5`} onClick={sendAll}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}שליחה ל-{num(count?.total ?? 0)} נמענים
                </button>
                {canEdit && <div className="mt-3"><SchedulePanel issue={issue} listIds={picked} canEdit={canEdit} /></div>}
              </div>
            )}

            {(msg || canDelete) && (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1"><Notice msg={msg} /></div>
                {canDelete && <button type="button" disabled={busy} className={btnDanger} onClick={remove}><Trash2 className="h-4 w-4" aria-hidden />מחיקת הטיוטה</button>}
              </div>
            )}
          </>
        )}
        <ArchivePanel issueId={issue.id} published={!!issue.archive_published} topic={issue.archive_topic ?? null} date={issue.archive_date ?? null} canEdit={canEdit} />
      </div>
    </Card>
  )
}

const fmtSize = (b: number) => b >= 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`

interface Squeeze { before: number; after: number; savedPct: number; worthIt: boolean; fits: boolean }

/** שלב 1: הקובץ וגודלו. כיווץ בלי פגיעה באיכות זמין תחת "אפשרויות מתקדמות". */
function FilePanel({ issue, base }: { issue: IssueView; base: string }) {
  const router = useRouter()
  const size = issue.file_size ?? 0
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<Squeeze | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function act(action: 'try' | 'use' | 'revert') {
    setBusy(true); setMsg(null)
    try {
      const d = await api(`${base}/compress`, json('POST', { action }))
      if (action === 'try') setRes(d as unknown as Squeeze)
      else { setRes(null); setMsg({ ok: true, text: action === 'use' ? 'הגיליון ישתמש בגרסה המכווצת. המקור נשמר.' : 'חזרנו לקובץ המקורי.' }); router.refresh() }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'הפעולה נכשלה' }) }
    finally { setBusy(false) }
  }

  return (
    <div className="space-y-4 p-5">
      <div className="rounded-xl bg-slate-50/80 p-4 ring-1 ring-inset ring-slate-900/[0.04]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <a href={`${base}/file`} target="_blank" rel="noreferrer" className={`${link} inline-flex items-center gap-1.5 text-sm`}><FileText className="h-4 w-4" aria-hidden />{gilyonFileName(issue, issue.file_name)}</a>
            <p className="mt-1 text-sm text-slate-700">גודל הקובץ: <strong className="tabular-nums">{fmtSize(size)}</strong>{issue.compressed && <Badge tone="green">גרסה מכווצת</Badge>}</p>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">הקובץ נשלח לנמענים כקישור הורדה, ולכן אין מגבלת גודל של המייל.</p>
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">אפשרויות מתקדמות</summary>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btnGhost} onClick={() => act('try')}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Minimize2 className="h-4 w-4" aria-hidden />}כווץ את הקובץ
            </button>
            {issue.compressed && <button type="button" disabled={busy} className={btnGhost} onClick={() => act('revert')}>חזרה למקור</button>}
          </div>
        </details>
      </div>

      {res && (
        <div className="rounded-xl p-4 ring-1 ring-inset ring-[#2563eb]/20">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div><p className="text-xs text-slate-500">לפני</p><p className="text-lg font-bold tabular-nums text-slate-900">{fmtSize(res.before)}</p></div>
            <div><p className="text-xs text-slate-500">אחרי</p><p className="text-lg font-bold tabular-nums text-slate-900">{fmtSize(res.after)}</p></div>
            <div><p className="text-xs text-slate-500">חיסכון</p><p className="text-lg font-bold tabular-nums text-[#2563eb]">{res.savedPct}%</p></div>
          </div>
          {res.worthIt ? (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={btnPrimary} onClick={() => act('use')}>להשתמש בגרסה המכווצת</button>
                <button type="button" disabled={busy} className={btnGhost} onClick={() => setRes(null)}>להשאיר את המקור</button>
              </div>
              <p className="mt-2 text-xs text-slate-500">שתי הגרסאות נשמרות עד שתבחרו. אפשר לחזור למקור בכל שלב לפני השליחה.</p>
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-700">החיסכון זניח ({res.savedPct}%), אז הקובץ לא הוחלף.</p>
          )}
        </div>
      )}
      <Notice msg={msg} />
    </div>
  )
}
