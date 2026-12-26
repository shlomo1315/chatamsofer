'use client'

import { aidMoney } from '@/lib/aidCurrency'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import AidIcon from '@/components/admin/AidIcon'
import AidThreads from './[id]/AidThreads'
import AidApproveDialog from './[id]/AidApproveDialog'
import { useCan } from '@/components/StaffPermissions'
import DataTable, { type Column } from '@/components/ui/DataTable'
import {
  ST, STH, ST_ORDER, AID_TABS, DEFAULT_AID_TAB, inAidTab, isInquiryReturned, parseManagerReply, type AidTab, REASONS, REASON_LABEL, displayStatus, missingDocsOf, pastAidOf,
  asFamily, asIncome, totalIncome, souls, perCapita, ageFrom, fmtMoney, fmtDate, fmtShort, fmtDateTime,
  sourceLabel, isGrandchild, grandchildLabel, findPrevious, prevText, aidPersonName,
  type AidRowForMail, type AidReason, type DisplayStatus,
} from '@/lib/aidDepartmentV2'
import { identityFlag, IDENTITY_FLAG_LABEL } from '@/lib/aidWidows'
import { downloadXlsx, todayStamp } from '@/lib/downloadXlsx'
import BankAccountFields from '@/components/ui/BankAccountFields'
import DocThumb from '@/components/ui/DocThumb'
import { docViewUrl } from '@/lib/docUrl'
import { BANK_REQUIRED_MSG, EMPTY_BANK, bankErrors, type AidBank, type BankField } from '@/lib/aidBank'

export type AidRow = AidRowForMail & {
  status: string
  /** המבקש השיב לבירור (מחושב בטעינה מ-aid_messages, לא עמודה) */
  inquiry_returned?: boolean
  /** המבקש השיב אחרי מייל האישור (מחושב בטעינה): תשובה שלא נקראה, או שנקראה */
  approved_reply?: 'new' | 'seen'
  request_no?: number | null
  amount?: number | null
  decision_reply?: string | null
  decision_replied_at?: string | null
  sent_to_decision_at?: string | null
  reminder_sent_at?: string | null
  final_message_sent_at?: string | null
  decision_note?: string | null
  applicant_phone?: string | null
  applicant_email?: string | null
  claimed_descendant?: boolean | null
  match_found?: boolean | null
  match_method?: string | null
  deceased_date?: string | null
  submitter?: { name?: string; relation?: string; phone?: string; email?: string } | null
  submitter_id_number?: string | null
  missing_docs?: string[] | null
  duplicate_of?: string[] | null
  beneficiary?: (NonNullable<AidRowForMail['beneficiary']> & { phone?: string | null; email?: string | null; marital_status?: string | null }) | null
  documents?: { label?: string | null; kind?: string | null; file_url?: string | null; file_name?: string | null }[]
}

type Src = 'registered' | 'link' | 'prev'

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'הפעולה נכשלה')
  return d
}

// 🔴 21.12.2026 (שלמה): "חזר מהמנהל" = "אצל המנהל" + תג כתום מהבהב (כמו "חזר מבירור" ביולדות ובהלוואות)
export const BackFromManagerTag = () => (
  <span className="animate-returned-pulse inline-flex items-center whitespace-nowrap rounded-full border border-[#FCD34D] bg-[#FEF3C7] px-2 py-px text-[11.5px] font-extrabold text-[#92400E]"
    title="המנהל השיב — לאשר את הבקשה ולשלוח מייל למגיש">חזר מהמנהל</span>
)
const Pill = ({ st }: { st: DisplayStatus }) => st === 'back'
  ? <span className="inline-flex flex-wrap items-center gap-1.5"><span className="pill st-manager">{ST.manager}</span><BackFromManagerTag /></span>
  : <span className={`pill st-${st}`}>{ST[st]}</span>
const PrevTag = ({ text }: { text: string | null }) => text
  ? <span className="prev" title={text}><AidIcon name="hist" size={12} />הגיש בעבר</span>
  : null

// 🔴 16.12.2026 (שלמה): המבקש השיב לבירור — הבקשה חזרה למסך ומהבהבת עד שמטפלים בה, כמו בהלוואות
export const ReturnedTag = ({ r }: { r: AidRow }) => isInquiryReturned(r)
  ? <span className="ret-tag animate-returned-pulse" title="המבקש השיב לבירור — הבקשה ממתינה לטיפולכם">חזר מבירור</span>
  // 🔴 27.12.2026 (שמרלר): מבקש שאושר והשיב. מהבהב עד שקוראים; אחר כך נשאר בשקט, כדי לראות מי כבר השיב
  : r.approved_reply === 'new'
    ? <span className="ret-tag animate-returned-pulse" title="המבקש השיב אחרי האישור. התשובה עוד לא נקראה">השיב אחרי האישור</span>
    : r.approved_reply === 'seen'
      ? <span className="ret-tag seen" title="המבקש השיב אחרי האישור. התשובה נקראה">השיב</span>
      : null

const no = (r: AidRow) => r.request_no ?? '—'

// שורת משנה בטבלה: מה צריך לדעת על הבקשה במבט אחד
function subLine(r: AidRow, st: DisplayStatus) {
  if (st === 'back') return `תשובה התקבלה ${fmtDateTime(r.decision_replied_at)}`
  if (st === 'approved' && r.amount) return `אושר ${aidMoney(r.amount, r.amount_currency)}`
  if (st === 'inquiry') return 'ממתינים לתשובת המבקש'
  if (isInquiryReturned(r)) return 'המבקש השיב לבירור'
  return ''
}

export default function FinancialAidClient({ requests }: { requests: AidRow[] }) {
  const router = useRouter()
  const [fil, setFil] = useState<AidTab>(DEFAULT_AID_TAB)
  const [q, setQ] = useState('')
  const [reason, setReason] = useState<AidReason | ''>('')
  const [src, setSrc] = useState<Src | null>(null)
  const [cur, setCur] = useState<string | null>(null)
  const [mgrEmail, setMgrEmail] = useState('')
  const [editMgr, setEditMgr] = useState(false)
  const [copied, setCopied] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    fetch('/api/admin/financial-aid/decision-email').then(r => r.json()).then(d => setMgrEmail(d.email ?? '')).catch(() => {})
    // תשובות המנהל נקלטות בשקט בכניסה למסך; ההחלטה עצמה נשמרת רק בלחיצה
    fetch('/api/admin/financial-aid/check-replies', { method: 'POST' })
      .then(r => r.json()).then(d => { if (d.updated > 0) router.refresh() }).catch(() => {})
  }, [router])

  const prevOf = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const r of requests) { const p = findPrevious(r, requests); m.set(r.id, p ? prevText(p) : null) }
    return m
  }, [requests])

  const counts = useMemo(() => {
    const c = Object.fromEntries(ST_ORDER.map(k => [k, 0])) as Record<DisplayStatus, number>
    for (const r of requests) c[displayStatus(r)]++
    return c
  }, [requests])

  const list = useMemo(() => {
    const needle = q.trim()
    const digits = needle.replace(/\D/g, '')
    return requests.filter(r => {
      if (!inAidTab(r, fil)) return false
      if (reason && r.aid_type !== reason) return false
      if (src === 'registered' && !isGrandchild(r)) return false
      if (src === 'link' && isGrandchild(r)) return false
      if (src === 'prev' && !prevOf.get(r.id)) return false
      if (!needle) return true
      if (aidPersonName(r).includes(needle)) return true
      if (digits && String(r.request_no ?? '').includes(digits)) return true
      const idn = String(r.beneficiary?.id_number || r.applicant_id_number || '')
      return !!digits && digits.length >= 4 && idn.includes(digits)
    // "חזר מהמנהל" ראשונים — צריך לטפל בהם
    }).sort((a, b) => Number(displayStatus(b) === 'back') - Number(displayStatus(a) === 'back'))
  }, [requests, fil, reason, src, q, prevOf])

  const open = requests.find(r => r.id === cur) ?? null

  // 🔴 13.12.2026 (שלמה): טבלה מסודרת וברורה — 6 עמודות במקום 8.
  // ת"ז ומקור עברו לשורת משנה מתחת לשם, הסיבה תגית, פירוט הסטטוס מתחת לתגית הסטטוס,
  // והסכום שאושר (במטבע שאושר) בולט בירוק במקום הסכום המבוקש.
  const columns = useMemo<Column<AidRow>[]>(() => [
    { key: 'request_no', header: 'מס׳', kind: 'number', sortable: true, value: r => r.request_no ?? 0, render: r => <span className="text-[13px] font-semibold text-ink-soft tabular-nums">{no(r)}</span> },
    {
      key: 'name', header: 'מבקש', sortable: true, value: r => aidPersonName(r) || '',
      render: r => {
        const idn = r.beneficiary?.id_number || r.applicant_id_number || ''
        return (
          <div className="min-w-0 py-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-[15px] font-bold text-ink">{aidPersonName(r) || 'ללא שם'}</b>
              <PrevTag text={prevOf.get(r.id) ?? null} />
              <ReturnedTag r={r} />
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-soft">
              {idn && <span className="tabular-nums" dir="ltr">{idn}</span>}
              {idn && <span aria-hidden="true">·</span>}
              <span>{sourceLabel(r)}</span>
            </div>
          </div>
        )
      },
    },
    {
      key: 'aid_type', header: 'סיבה', sortable: true, value: r => REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע',
      render: r => <span className="inline-block whitespace-nowrap rounded-full border border-[#E2DDD2] bg-[#F7F4EE] px-2.5 py-0.5 text-xs font-semibold text-slate-700">{REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע'}</span>,
    },
    {
      key: 'created_at', header: 'הוגשה', kind: 'date', sortable: true, value: r => r.created_at ?? '',
      render: r => (
        <div className="tabular-nums leading-tight">
          <span className="block text-[13px] font-semibold text-ink">{fmtDate(r.created_at)}</span>
          <span className="block text-xs text-ink-soft">{(fmtDateTime(r.created_at).split('·')[1] ?? '').trim()}</span>
        </div>
      ),
    },
    {
      key: 'amount', header: 'סכום שאושר', kind: 'number', sortable: true, value: r => (r.status === 'approved' ? r.amount ?? 0 : 0),
      render: r => r.status === 'approved' && r.amount
        ? <span className="whitespace-nowrap text-[15px] font-extrabold text-[#1E6B3A] tabular-nums" dir="ltr">{aidMoney(r.amount, r.amount_currency)}</span>
        : <span className="text-ink-soft">—</span>,
    },
    {
      key: 'status', header: 'סטטוס', sortable: true, value: r => ST[displayStatus(r)],
      render: r => {
        const st = displayStatus(r)
        const sub = st === 'approved' ? '' : subLine(r, st)
        return (
          <div className="leading-tight">
            <Pill st={st} />
            {sub && <span className="mt-1 block text-xs text-ink-soft">{sub}</span>}
          </div>
        )
      },
    },
  ], [prevOf])

  const copyLink = async () => {
    await navigator.clipboard.writeText(`${location.origin}/medical/new`).catch(() => {})
    setCopied(true); setTimeout(() => setCopied(false), 1800)
  }

  // 🔴 הייצוא יוצא מאותה רשימה שהטבלה מציגה (לשונית, חיפוש, סיבה, מקור), ובכלל זה
  // אלמנות ויתומים ומי שאינו נכד. הייצוא הישן מהשרת השמיט את שניהם (שם/ת"ז ריקים).
  // לטבלה אין סינון בכותרות, ולכן list הוא בדיוק מה שעל המסך.
  const exportList = async () => {
    setExporting(true)
    try {
      await downloadXlsx({
        filename: `בקשות-סיוע-${todayStamp()}`,
        sheetName: 'בקשות סיוע',
        columns: [
          { header: 'מס׳ בקשה', kind: 'number' }, { header: 'שם' }, { header: 'מספר זהות', kind: 'id' },
          { header: 'טלפון', kind: 'id' }, { header: 'מייל' }, { header: 'עיר' },
          { header: 'סיבה' }, { header: 'מקור' }, { header: 'הוגשה', kind: 'date' },
          { header: 'סכום מבוקש', kind: 'number' }, { header: 'סטטוס' }, { header: 'סכום מאושר', kind: 'number' }, { header: 'מטבע' },
          { header: 'הודעה נשלחה למגיש', kind: 'date' },
          { header: 'בנק' }, { header: 'סניף', kind: 'id' }, { header: 'מספר חשבון', kind: 'id' },
        ],
        rows: list.map(r => {
          const st = displayStatus(r)
          const bank = (r.applicant_details?.bank ?? null) as { bankCode?: string; bankName?: string; branchCode?: string; branchName?: string; account?: string } | null
          return [
            r.request_no ?? null, aidPersonName(r), r.beneficiary?.id_number || r.applicant_id_number || '',
            r.beneficiary?.phone || r.applicant_phone || '', r.applicant_email || r.beneficiary?.email || '',
            r.beneficiary?.city || r.applicant_city || '',
            REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע', sourceLabel(r), r.created_at ?? '',
            r.requested_amount ?? null, ST[st], st === 'approved' ? (r.amount ?? null) : null,
            st === 'approved' && r.amount ? (r.amount_currency === 'USD' ? 'דולר' : 'ש״ח') : '',
            r.final_message_sent_at ?? '',
            bank?.bankName ? `${bank.bankName} (${bank.bankCode})` : '',
            bank?.branchCode ? [bank.branchCode, bank.branchName].filter(Boolean).join(' ') : '',
            bank?.account ?? '',
          ]
        }),
      })
    } catch (e) {
      alert(e instanceof Error ? e.message : 'הייצוא נכשל')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <div className="ph">
        <div><h1>מחלקת סיוע</h1><p>בקשות סיוע מצאצאים רשומים ומפונים מהקישור</p></div>
        <div className="acts">
          {/* 🔴 14.12.2026: הזנת בקשה במשרד — אותו טופס בדיוק, בלי אימות קוד ובלי חתימה, ומסומנת "הוזנה במשרד" */}
          <a className="btn pri" href="/medical/new?office=1" target="_blank" rel="noopener" title="פותח את טופס הבקשה המלא להזנה בשם המבקש">+ בקשה חדשה</a>
          <button className="btn" onClick={copyLink}><AidIcon name="link" />{copied ? 'הקישור הועתק' : 'העתק קישור להגשה'}</button>
          <a className="btn" href="/shared/aid" target="_blank" rel="noopener" title="דף לקריאה בלבד, מוגן בסיסמה (נקבעת בהגדרות)"><AidIcon name="link" />קישור צפייה</a>
          <button className="btn" onClick={exportList} disabled={exporting || list.length === 0}>
            <AidIcon name="dl" />{exporting ? 'מכין קובץ…' : `ייצוא לאקסל (${list.length})`}
          </button>
        </div>
      </div>

      <div className="mgrline">
        <AidIcon name="mail" />
        {mgrEmail
          ? <>בקשות שמועברות לאישור נשלחות אל <span className="ltr">{mgrEmail}</span> · </>
          : <>עוד לא הוגדר מייל המנהל · </>}
        <button onClick={() => setEditMgr(true)}>שינוי בהגדרות</button>
      </div>

      <div className="counters">
        <button className="ctr st-general" style={{ background: 'var(--card)' }}
          aria-pressed={fil === 'general'} onClick={() => setFil('general')}>
          <span className="lbl">כללי</span><span className="v">{requests.length - counts.inquiry}</span><span className="h">כל הבקשות, בלי מה שבבירור</span>
        </button>
        {AID_TABS.map(k => (
          <button key={k} className={`ctr st-${k}`} style={{ background: 'var(--card)', position: 'relative' }}
            aria-pressed={fil === k} onClick={() => setFil(fil === k ? DEFAULT_AID_TAB : k)}>
            {k === 'manager' && counts.back > 0 && <span style={{ position: 'absolute', top: 10, left: 10 }}
              className="animate-returned-pulse rounded-full border border-[#FCD34D] bg-[#FEF3C7] px-2 py-px text-[11.5px] font-extrabold text-[#92400E]">
              {counts.back} חזרו</span>}
            <span className="lbl">{ST[k]}</span><span className="v">{k === 'manager' ? counts.manager + counts.back : counts[k]}</span><span className="h">{STH[k]}</span>
          </button>
        ))}
      </div>

      <div className="bar">
        <div className="search"><AidIcon name="search" /><input className="inp" placeholder="שם, תעודת זהות או מספר בקשה" value={q} onChange={e => setQ(e.target.value)} /></div>
        <select className="chip" aria-label="סיבה" value={reason} onChange={e => setReason(e.target.value as AidReason | '')}>
          <option value="">כל הסיבות</option>
          {REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {([['registered', 'נכד החת"ס'], ['link', 'לא נכד החת"ס'], ['prev', 'הגיש בעבר']] as [Src, string][]).map(([k, l]) => (
          <button key={k} className="chip" aria-pressed={src === k} onClick={() => setSrc(src === k ? null : k)}>{l}</button>
        ))}
      </div>

      {/* אותו רכיב טבלה כמו בצאצאים */}
      <div className="aidtable">
        <DataTable
          data={list}
          columns={columns}
          tableId="financial-aid-v2"
          arrangeable
          onRowClick={row => setCur(row.id)}
          emptyMessage="אין בקשות להצגה"
        />
      </div>
      <div className="mlist">
        {list.map(r => {
          const st = displayStatus(r)
          return (
            <button key={r.id} className={`qi ${r.id === cur ? 'sel' : ''}`} onClick={() => setCur(r.id)}>
              <b>{aidPersonName(r) || 'ללא שם'}</b>
              <span className="amt">{st === 'approved' && r.amount ? aidMoney(r.amount, r.amount_currency) : ''}</span>
              <span className="meta"><Pill st={st} /><span>{REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע'}</span><span>·</span><span className="num">{fmtShort(r.created_at)}</span><PrevTag text={prevOf.get(r.id) ?? null} /><ReturnedTag r={r} /></span>
              {st === 'back' && <span className="snip">המנהל: &quot;{r.decision_reply}&quot;</span>}
            </button>
          )
        })}
      </div>

      {open && <Card key={open.id} r={open} prev={prevOf.get(open.id) ?? null} onClose={() => setCur(null)} onDone={() => router.refresh()} />}
      {editMgr && <ManagerEmail value={mgrEmail} onClose={() => setEditMgr(false)} onSaved={v => { setMgrEmail(v); setEditMgr(false); router.refresh() }} />}
    </>
  )
}

// חלון במרכז המסך עם טשטוש מאחור; נסגר בלחיצה בחוץ או ב-Escape
function Modal({ label, onClose, width, children }: { label: string; onClose: () => void; width?: number; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <>
      <div className="scrim" onClick={onClose} style={width ? { zIndex: 40 } : undefined} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={label} style={width ? { width: `min(${width}px, calc(100% - 24px))`, zIndex: 41 } : undefined}>
        {children}
      </aside>
    </>
  )
}

function ManagerEmail({ value, onClose, onSaved }: { value: string; onClose: () => void; onSaved: (v: string) => void }) {
  const [v, setV] = useState(value)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr('')
    try { await post('/api/admin/financial-aid/decision-email', { email: v }); onSaved(v.trim()) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <Modal label="מייל המנהל" onClose={onClose} width={460}>
      <div className="card-h">
        <div className="top"><b>הגדרות</b><button className="x" aria-label="סגירה" onClick={onClose}><AidIcon name="x" /></button></div>
        <h2>מייל המנהל</h2>
      </div>
      <div className="card-b">
        <div className="field" style={{ marginBottom: 12 }}>
          <label>בקשות שמועברות לאישור יישלחו לכתובת</label>
          <input className="inp ltr" dir="ltr" type="email" value={v} onChange={e => setV(e.target.value)} />
        </div>
        <p className="note" style={{ marginBottom: 12 }}>השינוי חל גם על בקשות פתוחות שכבר נשלחו: תזכורת, הודעת המשך ושליחה מחדש ייצאו לכתובת החדשה.</p>
        {err && <p className="note" style={{ color: 'var(--no)' }}>{err}</p>}
        <div className="act" style={{ border: 0, padding: 0 }}><div className="row">
          <button className="btn pri" disabled={busy} onClick={save}>{busy ? 'שומר…' : 'שמירה'}</button>
          <button className="btn" onClick={onClose}>ביטול</button>
        </div></div>
      </div>
    </Modal>
  )
}

export const DEFAULT_REJECT_TEXT = 'לצערנו, בשלב זה לא נוכל להיענות לבקשה. אם יחול שינוי במצב, אפשר להגיש בקשה חדשה בכל עת.'

const EDIT_FIELDS: { key: 'applicant_name' | 'applicant_id_number' | 'applicant_phone' | 'applicant_email' | 'applicant_address' | 'applicant_city'; label: string; ltr?: boolean }[] = [
  { key: 'applicant_name', label: 'שם מלא' },
  { key: 'applicant_id_number', label: 'תעודת זהות / דרכון', ltr: true },
  { key: 'applicant_phone', label: 'טלפון', ltr: true },
  { key: 'applicant_email', label: 'מייל', ltr: true },
  { key: 'applicant_address', label: 'כתובת' },
  { key: 'applicant_city', label: 'עיר' },
]

// פעולות ניהול על בקשה: דחייה (עם בחירת נוסח המייל), עריכת פרטי המבקש ומחיקה
export function ManageBar({ r, onDone, onClose, initial = null }: { r: AidRow; onDone: () => void; onClose: () => void; initial?: null | 'reject' | 'edit' | 'delete' }) {
  const [panel, setPanel] = useState<null | 'reject' | 'edit' | 'delete'>(initial)
  const [text, setText] = useState(DEFAULT_REJECT_TEXT)
  const [sendMail, setSendMail] = useState(true)
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(EDIT_FIELDS.map(f => [f.key, String(r[f.key] ?? '')])))
  const [gc, setGc] = useState(isGrandchild(r))
  // 🔴 14.12.2026: עריכת הבקשה עצמה, לא רק פרטי המבקש
  const [reqv, setReqv] = useState(() => ({
    aid_type: String(r.aid_type ?? 'medical'), requested_amount: r.requested_amount != null ? String(r.requested_amount) : '',
    reason: String(r.reason ?? ''), referrer: String(r.referrer ?? ''),
  }))
  const [bank, setBank] = useState<AidBank>(() => {
    const k = (r.applicant_details?.bank ?? null) as Partial<AidBank> | null
    return k ? { ...EMPTY_BANK, bankCode: String(k.bankCode ?? ''), branchCode: String(k.branchCode ?? ''), branchName: String(k.branchName ?? ''), account: String(k.account ?? '') } : EMPTY_BANK
  })
  const [bankTouched, setBankTouched] = useState<Partial<Record<BankField, boolean>>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const hasMail = !!(r.applicant_email || r.beneficiary?.email)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }

  return (
    <div className="blk" style={{ marginBottom: 12 }}>
      <h5>ניהול הבקשה</h5>
      <div className="mgbtns">
        {r.status !== 'rejected' && <button className="btn" onClick={() => setPanel(panel === 'reject' ? null : 'reject')}><AidIcon name="x" />דחיית הבקשה</button>}
        <button className="btn" onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>עריכת הבקשה</button>
        <button className="btn no" onClick={() => setPanel(panel === 'delete' ? null : 'delete')}>מחיקת הבקשה</button>
      </div>

      {panel === 'reject' && (
        <div style={{ marginTop: 12 }}>
          <div className="field">
            <label>מה לכתוב למבקש במייל הדחייה? (אפשר לערוך)</label>
            <textarea className="inp" rows={5} value={text} onChange={e => setText(e.target.value)} style={{ width: '100%' }} />
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={sendMail} disabled={!hasMail} onChange={e => setSendMail(e.target.checked)} />
            {hasMail ? 'לשלוח את המייל למבקש' : 'אין כתובת מייל למבקש, הדחייה תישמר בלי מייל'}
          </label>
          <button className="btn pri" disabled={busy} onClick={() => run(async () => {
            await post('/api/admin/financial-aid/decide', { id: r.id, status: 'rejected', customText: text, sendMail: sendMail && hasMail })
            onDone()
          })}>{busy ? 'שומר…' : sendMail && hasMail ? 'דחה ושלח את המייל' : 'דחה בלי לשלוח מייל'}</button>
        </div>
      )}

      {panel === 'edit' && (
        <div style={{ marginTop: 12 }}>
          <div className="field">
            <label>האם המבקש נכד של החתם סופר?</label>
            <div className="seg" role="group" aria-label="נכד החתם סופר">
              <button type="button" aria-pressed={gc} onClick={() => setGc(true)}>כן, נכד</button>
              <button type="button" aria-pressed={!gc} onClick={() => setGc(false)}>לא נכד</button>
            </div>
            <small>נכד צריך משפחה מאושרת באיגוד לפני שליחה למנהל. מי שאינו נכד לא נבדק מול האיגוד.</small>
          </div>
          {EDIT_FIELDS.map(f => (
            <div className="field" key={f.key}>
              <label>{f.label}</label>
              <input className="inp" dir={f.ltr ? 'ltr' : undefined} value={vals[f.key]} onChange={e => setVals({ ...vals, [f.key]: e.target.value })} />
            </div>
          ))}
          <div className="field">
            <label>סוג הבקשה</label>
            <select className="inp" value={reqv.aid_type} onChange={e => setReqv({ ...reqv, aid_type: e.target.value })}>
              {REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="field">
            <label>סכום מבוקש (₪)</label>
            <input className="inp" dir="ltr" inputMode="numeric" value={reqv.requested_amount} onChange={e => setReqv({ ...reqv, requested_amount: e.target.value.replace(/[^\d]/g, '') })} />
          </div>
          <div className="field">
            <label>תיאור הבקשה</label>
            <textarea className="inp" rows={5} value={reqv.reason} onChange={e => setReqv({ ...reqv, reason: e.target.value })} style={{ width: '100%' }} />
          </div>
          <div className="field">
            <label>הרב הממליץ</label>
            <input className="inp" value={reqv.referrer} onChange={e => setReqv({ ...reqv, referrer: e.target.value })} />
          </div>
          <div className="field">
            <label>פרטי חשבון הבנק</label>
            <BankAccountFields value={bank} onChange={setBank}
              errors={Object.fromEntries(Object.entries(bankErrors(bank)).filter(([f]) => bankTouched[f as BankField]))}
              onTouch={f => setBankTouched(t => ({ ...t, [f]: true }))} />
          </div>
          <button className="btn pri" disabled={busy} onClick={() => run(async () => {
            const bad = Object.keys(bankErrors(bank)) as BankField[]
            if (bad.length) { setBankTouched(t => ({ ...t, ...Object.fromEntries(bad.map(b => [b, true])) })); throw new Error(BANK_REQUIRED_MSG) }
            await post('/api/admin/financial-aid/update', { id: r.id, fields: vals, claimed_descendant: gc, request: { ...reqv, bank } })
            onDone()
          })}>{busy ? 'שומר…' : 'שמירת השינויים'}</button>
        </div>
      )}

      {panel === 'delete' && (
        <div style={{ marginTop: 12 }}>
          <p className="note" style={{ color: 'var(--no)' }}>הבקשה והמסמכים שלה יימחקו לצמיתות. הפעולה תירשם ביומן.</p>
          <button className="btn" style={{ color: 'var(--no)' }} disabled={busy} onClick={() => run(async () => {
            await post('/api/admin/financial-aid/delete', { id: r.id })
            onDone(); onClose()
          })}>{busy ? 'מוחק…' : 'כן, מחק את הבקשה'}</button>
        </div>
      )}
      {err && <p className="note" role="alert" style={{ color: 'var(--no)' }}>{err}</p>}
    </div>
  )
}

function Card({ r, prev, onClose, onDone }: { r: AidRow; prev: string | null; onClose: () => void; onDone: () => void }) {
  const st = displayStatus(r)
  // 🔴 21.12.2026 (שלמה): "אישור הבקשה" ישר מהכרטסת, בסטטוס "אצל המנהל" / "חזר מהמנהל"
  const [approveOpen, setApproveOpen] = useState(false)
  const canEdit = useCan('financial_aid', 'edit')
  const mgr = parseManagerReply(r.decision_reply)
  const [notes, setNotes] = useState(r.notes ?? '')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr('')
    try { await fn() } catch (e) { setErr((e as Error).message) }
    setBusy('')
  }

  const b = r.beneficiary
  const fam = asFamily(r.family)
  const inc = asIncome(r.income)
  const det = (r.applicant_details ?? {}) as Record<string, unknown>
  const con = ((det.contacts ?? {}) as Record<string, string | undefined>)
  const kids = fam?.kids ?? []
  const docs = r.documents ?? []
  const missing = missingDocsOf(r)
  const docLabel = (d: { label?: string | null; kind?: string | null; file_name?: string | null }) =>
    d.label || (d.kind === 'id_card' ? 'צילום ת.ז.' : d.file_name || 'מסמך')
  const shown = docs.filter((d): d is typeof d & { file_url: string } => !!d.file_url)
  const gallery = shown.map(d => ({ url: d.file_url, name: docLabel(d) }))
  const past = pastAidOf(det)
  const fromLink = !r.beneficiary_id
  // סימונים פנימיים לצוות בלבד (המגיש לא רואה אותם)
  const idFlag = identityFlag(r)
  const flags: string[] = [
    ...(idFlag ? [IDENTITY_FLAG_LABEL[idFlag]] : []),
    ...(r.missing_docs?.length ? [`חסרים מסמכים: ${r.missing_docs.join(', ')}`] : []),
    ...(r.duplicate_of?.length ? [`ת.ז. זו מופיעה גם ב-${r.duplicate_of.length} בקשות נוספות`] : []),
  ]

  const personal: [string, string | null | undefined, string?][] = [
    ['תעודת זהות', b?.id_number || r.applicant_id_number, 'num'],
    ['תאריך לידה', fmtDate(b?.birth_date || r.applicant_birth_date || String(det.birth_date ?? '')), 'num'],
    ['טלפון', b?.phone || r.applicant_phone, 'ltr'],
    ['מייל', b?.email || r.applicant_email, 'ltr'],
    ...(r.deceased_date ? [['תאריך פטירה', fmtDate(r.deceased_date), 'num'] as [string, string, string]] : []),
    ['מצב משפחתי', b?.marital_status || String(det.marital_status ?? '')],
    ['כתובת', [b?.address ?? r.applicant_address, b?.city ?? r.applicant_city].filter(Boolean).join(', ')],
    ['הרב שהמליץ', [con.rabbiName, con.rabbiRole].filter(Boolean).join(', ')],
    ['טלפון הרב', con.rabbiPhone, 'ltr'],
    ['עסקן מלווה', con.askanName],
    ['טלפון העסקן', con.askanPhone, 'ltr'],
  ]
  const incRows: [string, number][] = inc ? ([
    [['הבעל', inc.husbandJob].filter(Boolean).join(' · '), inc.husband],
    [['האישה', inc.wifeJob].filter(Boolean).join(' · '), inc.wife],
    ['קצבאות', inc.benefits],
    ['הכנסה אחרת', inc.other],
    ['שכר דירה', -inc.rent],
    ['חובות פתוחים', -inc.debts],
  ] as [string, number][]).filter(([, v]) => v) : []
  const money = (n: number) => (n < 0 ? `−${fmtMoney(-n)}` : fmtMoney(n))

  const timeline: [string | null | undefined, string][] = [
    [r.created_at, r.source === 'office' ? 'נוספה במשרד' : fromLink ? 'הוגשה מהקישור הייחודי' : 'הוגשה מהאזור האישי'],
    [r.sent_to_decision_at, 'הועברה לאישור המנהל'],
    [r.reminder_sent_at, 'נשלחה תזכורת למנהל'],
    [r.decision_replied_at, 'תשובת המנהל התקבלה במייל'],
    [r.final_message_sent_at, 'נשלח מייל למגיש'],
  ]

  // 🔴 13.12.2026: שליחה למנהל, תזכורת, תשובה והחלטה — בלשונית "הגורם המאשר" (AidThreads).
  // כאן נשאר רק סיכום לבקשה שכבר הוכרעה.
  const action: React.ReactNode = (st === 'approved' || st === 'rejected') ? (
    <div className="act">
      <h4><Pill st={st} /> {st === 'approved' && r.amount ? `אושר ${aidMoney(r.amount, r.amount_currency)}` : ''}</h4>
      <p className="note" style={{ margin: 0 }}>
        <AidIcon name={r.final_message_sent_at ? 'check' : 'x'} />{r.final_message_sent_at ? 'מייל נשלח למגיש.' : 'המייל למגיש לא נשלח.'}
        {r.decision_note ? ` הערה: ${r.decision_note}` : ''}
      </p>
    </div>
  ) : (st === 'manager' || st === 'back') && canEdit ? (
    <div className="act">
      <h4><Pill st={st} /></h4>
      {st === 'back' && r.decision_reply && <p className="note" style={{ margin: '0 0 8px' }}>המנהל: &quot;{r.decision_reply.slice(0, 140)}&quot;</p>}
      <button type="button" onClick={() => setApproveOpen(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#1E6B3A] px-5 text-[14px] font-bold text-white hover:bg-[#185A2B]">
        ✓ אישור הבקשה{mgr.decision === 'approved' && mgr.amount ? ` · ${aidMoney(mgr.amount, mgr.currency)}` : ''}
      </button>
    </div>
  ) : null

  return (
    <>
      {approveOpen && (
        <AidApproveDialog requestId={r.id} requestNo={r.request_no ?? null} applicantName={aidPersonName(r) || 'ללא שם'}
          applicantEmail={r.applicant_email || r.beneficiary?.email || null} createdAt={r.created_at}
          initialAmount={mgr.decision === 'approved' ? mgr.amount : null} initialCurrency={mgr.currency}
          managerReply={r.decision_reply ?? null}
          onClose={() => setApproveOpen(false)} onDone={() => { setApproveOpen(false); onDone() }} />
      )}
      <Modal label="כרטסת בקשה" onClose={onClose} width={820}>
        <div className="card-h">
          <div className="top">
            <Pill st={st} />
            <span className="num" style={{ color: 'var(--faint)', fontSize: 13 }}>בקשה {no(r)}</span>
            <button className="x" aria-label="סגירה" onClick={onClose}><AidIcon name="x" /></button>
          </div>
          <h2>{aidPersonName(r) || 'ללא שם'}</h2>
          <div className="m">
            <span>{REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע'}</span>
            {/* נכד החת"ס או לא: בולט, כי ממנו נקבע אם צריך אישור משפחה באיגוד */}
            <span style={{ fontWeight: 700, padding: '1px 10px', borderRadius: 999, background: isGrandchild(r) ? '#E6F4EA' : '#FDECEA', color: isGrandchild(r) ? '#1E6B34' : '#A3341F' }}>{grandchildLabel(r)}</span>
            {r.source === 'admin' && <span>הוזנה במשרד</span>}
            <span>הוגשה <span className="num">{fmtDate(r.created_at)}</span></span>
            {r.requested_amount ? <span>מבוקש <b className="num" style={{ color: 'var(--ink)' }}>{fmtMoney(r.requested_amount)}</b></span> : null}
          </div>
        </div>
        <div className="card-b">
          {prev && (
            <div className="internal"><AidIcon name="hist" /><div>
              <b>כבר הגיש בקשה: {prev}</b>
              <div className="lk"><AidIcon name="lock" size={12} /> פנימי · המגיש לא רואה את זה</div>
            </div></div>
          )}
          {action}
          {/* 🔴 13.12.2026: שני שרשורי מייל — הגורם המאשר ומגיש הבקשה */}
          <AidThreads
            requestId={r.id}
            requestNo={r.request_no ?? null}
            status={r.status}
            amount={r.amount ?? null}
            currency={r.amount_currency ?? null}
            requested={r.requested_amount ?? null}
            createdAt={r.created_at}
            decisionEmail={(r as { decision_email?: string | null }).decision_email ?? null}
            sentAt={r.sent_to_decision_at ?? null}
            decisionReply={r.decision_reply ?? null}
            decisionRepliedAt={r.decision_replied_at ?? null}
            applicantName={aidPersonName(r) || ''}
            applicantEmail={r.applicant_email || b?.email || null}
            docs={docs.filter(d => d.file_url).map(d => ({ url: d.file_url as string, label: d.label || d.file_name || 'מסמך' }))}
          />
          {err && <p className="note" role="alert" style={{ color: 'var(--no)', marginTop: -8 }}>{err}</p>}
          <ManageBar r={r} onDone={onDone} onClose={onClose} />

          {flags.length > 0 && (
            <div className="blk"><h5>לתשומת לב הצוות</h5><div className="kv">
              {flags.map(t => <div key={t}><b>{t}</b></div>)}
              <div className="lk"><AidIcon name="lock" size={12} /> פנימי · המגיש לא רואה את זה</div>
            </div></div>
          )}
          {r.submitter?.name && (
            <div className="blk"><h5>הוגש על ידי אחר</h5><div className="kv">
              <div><span>שם</span><b>{r.submitter.name}</b></div>
              <div><span>קרבה</span><b>{r.submitter.relation || '—'}</b></div>
              <div><span>טלפון</span><b className="ltr" dir="ltr">{r.submitter.phone || '—'}</b></div>
              <div><span>ת.ז. המגיש</span><b className="num">{r.submitter_id_number || '—'}</b></div>
            </div></div>
          )}
          <div className="blk"><h5>פרטים אישיים</h5><div className="kv">
            {personal.map(([l, v, c]) => <div key={l}><span>{l}</span><b className={c} dir={c === 'ltr' ? 'ltr' : undefined}>{v || '—'}</b></div>)}
          </div></div>

          {/* 🔴 15.12.2026 (שלמה): מה שהמבקש כתב בטופס על סיוע שקיבל מאיתנו */}
          {past && (
            <div className="blk"><h5>סיוע שקיבל מאיתנו בעבר (לפי הטופס)</h5><div className="kv">
              <div><span>נעזר בעבר בהיכל</span><b style={{ color: past.helped ? '#A3341F' : undefined }}>{past.helped === true ? 'כן' : past.helped === false ? 'לא' : '—'}</b></div>
              {past.helped && <div><span>סכום</span><b className="num">{past.amount || '—'}</b></div>}
              {past.helped && <div><span>תאריך</span><b>{past.date || '—'}</b></div>}
              {past.helped && <div><span>סיבת התמיכה</span><b>{past.reason || '—'}</b></div>}
              <div><span>סיוע נוסף דרכינו</span><b>{past.extra === true ? `כן · ${past.extraDetails || ''}` : past.extra === false ? 'לא' : '—'}</b></div>
            </div></div>
          )}

          {fam?.wife?.name && (
            <div className="blk"><h5>האישה</h5><div className="kv">
              <div><span>שם</span><b>{fam.wife.name}</b></div>
              <div><span>תעודת זהות</span><b className="num">{fam.wife.id || '—'}</b></div>
              <div><span>תאריך לידה</span><b className="num">{fmtDate(fam.wife.birth) || '—'}</b></div>
            </div></div>
          )}

          {kids.length > 0 && (
            <div className="blk"><h5>ילדים · {kids.length}</h5><table className="mini"><tbody>
              <tr><th>שם</th><th>גיל</th><th>מצב</th></tr>
              {kids.slice(0, 4).map((k, i) => <tr key={i}><td>{k.name}</td><td className="num">{ageFrom(k.birth) ?? '—'}</td><td>{k.status}</td></tr>)}
              {kids.length > 4 && <tr><td colSpan={3} style={{ color: 'var(--faint)' }}>ועוד {kids.length - 4} ילדים</td></tr>}
            </tbody></table></div>
          )}

          {inc && (
            <div className="blk"><h5>הכנסות והוצאות בחודש</h5>
              {incRows.length > 0 && <table className="mini"><tbody>{incRows.map(([l, v]) => <tr key={l}><td>{l}</td><td className="num">{money(v)}</td></tr>)}</tbody></table>}
              <div className="money">
                <div><small>סה״כ הכנסות</small><span className="big num">{fmtMoney(totalIncome(inc))}</span></div>
                <div><small>לנפש ({souls(fam)} נפשות)</small><span className="big num">{fmtMoney(perCapita(inc, fam))}</span></div>
              </div>
            </div>
          )}

          {r.reason && <div className="blk"><h5>הסיבה</h5><p style={{ margin: 0, fontSize: 'var(--t-sm)', whiteSpace: 'pre-wrap' }}>&quot;{r.reason}&quot;</p></div>}

          {/* 🔴 15.12.2026 (שלמה): כל המסמכים מיד בתצוגה, קליק פותח בחלונית (בלי לשונית חדשה — לא נחסם בנטפרי) */}
          <div className="blk"><h5>מסמכים · {shown.length}</h5>
            {shown.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: missing.length ? 10 : 0 }}>
                {shown.map((d, i) => (
                  <div key={d.file_url} style={{ width: 120, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <DocThumb href={docViewUrl(d.file_url)} rawUrl={d.file_url} name={docLabel(d)} size={120} gallery={gallery} index={i} />
                    <span title={docLabel(d)} style={{ fontSize: 12, lineHeight: 1.35, color: 'var(--ink)' }}>{docLabel(d)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="files">
              {missing.map(l => <span key={l} className="file miss"><AidIcon name="x" />{l} · חסר</span>)}
              {shown.length === 0 && missing.length === 0 && <span style={{ color: 'var(--faint)', fontSize: 'var(--t-sm)' }}>לא צורפו מסמכים</span>}
            </div>
          </div>

          <div className="blk"><h5>הערה פנימית</h5>
            <textarea className="inp" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="רק הצוות רואה את זה" style={{ width: '100%', resize: 'vertical' }} />
            {notes !== (r.notes ?? '') && (
              <button className="btn" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => run('notes', async () => { await post('/api/admin/financial-aid/decide', { id: r.id, notes }); onDone() })}>
                {busy === 'notes' ? 'שומר…' : 'שמירת הערה'}
              </button>
            )}
          </div>

          <div className="blk"><h5>מה קרה עם הבקשה</h5><ul className="tl">
            {timeline.filter(([t]) => t).map(([t, l]) => <li key={l}><time>{fmtDateTime(t)}</time><span>{l}</span></li>)}
          </ul></div>

          <p className="note" style={{ margin: 0 }}><Link href={`/admin/financial-aid/${r.id}`}>לדף הבקשה המלא</Link></p>
        </div>
      </Modal>
    </>
  )
}
