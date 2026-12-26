'use client'

// 🔴 15.12.2026 (שלמה): דף בקשת סיוע לפי מוקאפ "א+ב" שאושר — ~/Downloads/mockups/aid-request-page.html.
// תור הבקשות קבוע מימין (חיפוש + סינון עם מספרים + סימוני "חסר מסמך"/"נעזר בעבר"),
// כותרת נדבקת עם חצי "הקודמת / הבאה" ושלבי הטיפול, פס "הצעד הבא" אחד, ו-5 לשוניות.
// מעבר בין בקשות בלי טעינת דף: הכתובת מתעדכנת (replaceState), סדר הדורות נטען לפי הצורך.
import './workspace.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import DocThumb from '@/components/ui/DocThumb'
import DownloadDocButton from '@/components/ui/DownloadDocButton'
import { docViewUrl } from '@/lib/docUrl'
import { aidMoney } from '@/lib/aidCurrency'
import type { FinancialAidRequest } from '@/types'
import { identityFlag, IDENTITY_FLAG_LABEL } from '@/lib/aidWidows'
import { registrationSourceLabel } from '@/lib/distributionSources'
import {
  ST, displayStatus, REASON_LABEL, aidPersonName, isGrandchild, grandchildLabel, missingDocsOf, pastAidOf, isInquiryReturned,
  asFamily, asIncome, totalIncome, souls, perCapita, ageFrom, fmtMoney, fmtDate, fmtDateTime, fmtShort,
  needsFamilyApproval, findPrevious, prevText, parseManagerReply, type DisplayStatus,
} from '@/lib/aidDepartmentV2'
import { useCan } from '@/components/StaffPermissions'
import AidApproveDialog from './AidApproveDialog'
import AidThreads, { type Channel } from './AidThreads'
import FinancialAidDetail from './FinancialAidDetail'
import { BackFromManagerTag, ManageBar, ReturnedTag, type AidRow } from '../FinancialAidClient'

type Tab = 'overview' | 'family' | 'docs' | 'mail' | 'history'
type Filter = 'all' | 'pending' | 'deep' | 'manager' | 'inquiry'
type Doc = { url: string; label: string; fileName: string }
type Ben = NonNullable<AidRow['beneficiary']> & {
  community_affiliation?: string | null; registration_source?: string | null; spouse_name?: string | null
  children_count?: number | null; eligibility_status?: string | null
}
type Contacts = { rabbiName?: string; rabbiRole?: string; rabbiPhone?: string; askanName?: string; askanPhone?: string }
type Bank = { bankCode?: string; bankName?: string; branchCode?: string; branchName?: string; account?: string }

const TABS: [Tab, string][] = [['overview', 'סקירה'], ['family', 'המבקש והמשפחה'], ['docs', 'מסמכים'], ['mail', 'התכתבות'], ['history', 'היסטוריה']]
// 🔴 16.12.2026 (שלמה): "הכול" בלי מה שבבירור — הבקשה יורדת מהתור עד שהמבקש משיב
const FILTERS: [Filter, string][] = [['all', 'הכול'], ['pending', 'ממתין'], ['deep', 'מעמיקה'], ['manager', 'אצל המנהל'], ['inquiry', 'בבירור']]
const OPEN: DisplayStatus[] = ['pending', 'deep', 'inquiry']
const STEP: Record<DisplayStatus, number> = { pending: 0, deep: 1, inquiry: 1, manager: 2, back: 2, approved: 4, rejected: 4 }

const inFilter = (r: AidRow, f: Filter) => {
  const s = displayStatus(r)
  if (f === 'all') return s !== 'inquiry'
  return f === 'manager' ? s === 'manager' || s === 'back' : s === f
}
const idOf = (r: AidRow) => String(r.beneficiary?.id_number || r.applicant_id_number || '')
const matches = (r: AidRow, needle: string) => {
  const q = needle.trim()
  if (!q) return true
  if (aidPersonName(r).includes(q)) return true
  const digits = q.replace(/\D/g, '')
  if (!digits) return false
  return String(r.request_no ?? '').includes(digits) || (digits.length >= 4 && idOf(r).includes(digits))
}
const details = (r: AidRow) => (r.applicant_details ?? {}) as Record<string, unknown>
const contactsOf = (r: AidRow) => (details(r).contacts ?? null) as Contacts | null
const bankOf = (r: AidRow) => (details(r).bank ?? null) as Bank | null
const docsOf = (r: AidRow): Doc[] => {
  const rows = [...(r.documents ?? [])] as { label?: string | null; kind?: string | null; file_url?: string | null; file_name?: string | null; created_at?: string | null }[]
  rows.sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))
  const list = rows.filter(d => d.file_url).map(d => ({
    url: d.file_url as string,
    label: d.label || (d.kind === 'id_card' ? 'צילום ת.ז.' : d.file_name || 'מסמך'),
    fileName: d.file_name || (d.file_url as string),
  }))
  const legacy = r as { document_url?: string | null; document_name?: string | null }
  if (!list.length && legacy.document_url) list.push({ url: legacy.document_url, label: legacy.document_name || 'מסמך מצורף', fileName: legacy.document_name || legacy.document_url })
  return list
}
// פרטי הטופס לפי סוג הבקשה (רפואי / אלמנות / קרן / תמיכה קבועה) — כמו בדף הקודם
function formRows(r: AidRow): [string, string][] {
  const a = (details(r).answers ?? null) as Record<string, string> | null
  const rows: [string, string][] = []
  if (a?.medKind === 'ongoing') rows.push(['בקשה רפואית עבור', `צריכה שוטפת בתקופת המחלה · ${a.medDetails ?? ''}`])
  else if (a?.medKind === 'treatment') rows.push(['בקשה רפואית עבור', `תשלום טיפול רפואי · עלות ${a.treatCost ?? ''} · משולם ע"י קופ"ח/ביטוח/קרנות/אחר: ${a.treatCovered ?? ''}`])
  if (a?.widKind === 'ongoing') rows.push(['אלמנות ויתומים עבור', 'צריכה שוטפת'])
  else if (a?.widKind === 'special') {
    const sp = a.widSpecial === 'wedding'
      ? `חתונת יתומים · קרן/תוכנית ערבים: ${a.wedFund === 'yes' ? `כן · ${a.wedFundDetails ?? ''}` : 'לא'} (ההזמנה בין המסמכים)`
      : `אחר: ${a.widSpecialText ?? ''}`
    rows.push(['אלמנות ויתומים עבור', `עזרה במקרה מיוחד · ${sp}`])
  }
  if (a?.fund) rows.push(['הוקמה קרן למשפחה', a.fund === 'yes' ? 'כן' : 'לא'])
  if (a?.support === 'yes') rows.push(['נתמכת בקביעות (למחייתם/צדקה)', `כן · ${a.supportDetails ?? ''}`])
  else if (a?.support === 'no') rows.push(['נתמכת בקביעות (למחייתם/צדקה)', 'לא'])
  return rows
}
const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(d.error || 'הפעולה נכשלה')
  return d
}
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

// 🔴 21.12.2026: "חזר מהמנהל" = "אצל המנהל" + תג כתום מהבהב
const Pill = ({ st }: { st: DisplayStatus }) => st === 'back'
  ? <span className="inline-flex flex-wrap items-center gap-1.5"><span className="ws-pill ws-p-manager">{ST.manager}</span><BackFromManagerTag /></span>
  : <span className={`ws-pill ws-p-${st}`}>{ST[st]}</span>

function Overlay({ label, onClose, wide, children }: { label: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="ws-ov" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`ws-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>
  )
}

export default function AidWorkspace({ requests, initialId, initialLineage, openApplicant = false }: { requests: AidRow[]; initialId: string; initialLineage: string[]; openApplicant?: boolean }) {
  const router = useRouter()
  const rootRef = useRef<HTMLDivElement>(null)
  const [curId, setCurId] = useState(initialId)
  const [tab, setTab] = useState<Tab>(openApplicant ? 'mail' : 'overview')
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [picker, setPicker] = useState(false)
  const [pq, setPq] = useState('')
  const [more, setMore] = useState(false)
  const [manage, setManage] = useState<null | 'reject' | 'edit' | 'delete'>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [mgrEmail, setMgrEmail] = useState('')
  const [lineage, setLineage] = useState<Record<string, string[]>>(() => ({ [initialId]: initialLineage }))
  // 🔴 21.12.2026 (שלמה): חלונית "אישור הבקשה" מסטטוס "אצל המנהל" / "חזר מהמנהל"
  const [approveOpen, setApproveOpen] = useState(false)
  const canEdit = useCan('financial_aid', 'edit')
  const [thread, setThread] = useState<{ seed: number; tab: Channel; text: string }>({ seed: 0, tab: openApplicant ? 'applicant' : 'manager', text: '' })

  const cur = requests.find(r => r.id === curId) ?? requests[0]

  // בקשה שנמחקה: מוצגת הראשונה בתור, והכתובת מתעדכנת אליה
  const shownId = cur?.id
  useEffect(() => {
    if (shownId && shownId !== curId) window.history.replaceState(null, '', `/admin/financial-aid/${shownId}`)
  }, [shownId, curId])

  useEffect(() => {
    fetch('/api/admin/financial-aid/decision-email').then(r => r.json()).then(d => setMgrEmail(d.email ?? '')).catch(() => {})
    // תשובות המנהל נקלטות בשקט בכניסה למסך, כמו ברשימה
    fetch('/api/admin/financial-aid/check-replies', { method: 'POST' })
      .then(r => r.json()).then(d => { if (d.updated > 0) router.refresh() }).catch(() => {})
  }, [router])

  // סדר הדורות של בקשה שעוד לא נטען
  const needLineage = !!cur?.beneficiary_id && !(cur.id in lineage)
  useEffect(() => {
    if (!needLineage || !cur) return
    let live = true
    const id = cur.id
    fetch(`/api/admin/financial-aid/lineage?id=${id}`).then(r => r.json())
      .then(d => { if (live) setLineage(m => ({ ...m, [id]: Array.isArray(d.names) ? d.names : [] })) })
      .catch(() => { if (live) setLineage(m => ({ ...m, [id]: [] })) })
    return () => { live = false }
  }, [needLineage, cur])

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([k]) => [k, requests.filter(r => inFilter(r, k)).length])) as Record<Filter, number>, [requests])
  const list = useMemo(() => requests.filter(r => inFilter(r, filter) && matches(r, q)), [requests, filter, q])
  // החצים עוברים בתוך התור המסונן; בקשה שמחוץ לסינון — בתוך כל הבקשות
  const nav = cur && list.some(r => r.id === cur.id) ? list : requests
  const pos = cur ? nav.findIndex(r => r.id === cur.id) : -1
  const flagsOf = useMemo(() => {
    const m = new Map<string, { miss: boolean; past: boolean }>()
    for (const r of requests) m.set(r.id, { miss: missingDocsOf(r).length > 0 || !!r.missing_docs?.length, past: pastAidOf(r.applicant_details)?.helped === true })
    return m
  }, [requests])

  const pick = useCallback((id: string) => {
    setCurId(id); setMore(false); setPicker(false); setErr(''); setManage(null); setNoteOpen(false)
    setThread(t => ({ seed: t.seed + 1, tab: 'manager', text: '' }))
    window.history.replaceState(null, '', `/admin/financial-aid/${id}`)
    rootRef.current?.closest('main')?.scrollTo({ top: 0 })
    requestAnimationFrame(() => document.getElementById(`ws-q-${id}`)?.scrollIntoView({ block: 'nearest' }))
  }, [])
  const go = useCallback((d: number) => {
    const n = nav[pos + d]
    if (n) pick(n.id)
  }, [nav, pos, pick])

  // מקלדת: ↑ ↓ בקשה קודמת/הבאה · 1–5 לשוניות (לא בזמן הקלדה ולא כשחלון פתוח)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return
      // רק חלון גלוי חוסם (תפריט הצד של הנייד נשאר בדף עם aria-modal גם כשהוא סגור)
      if ([...document.querySelectorAll('[aria-modal="true"]')].some(el => el.getBoundingClientRect().width > 0)) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(e.key === 'ArrowDown' ? 1 : -1) }
      else if (/^[1-5]$/.test(e.key)) setTab(TABS[Number(e.key) - 1][0])
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [go])

  useEffect(() => {
    if (!more) return
    const close = () => setMore(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [more])

  if (!cur) return <div className="ws-card ws-pad">אין בקשות סיוע להצגה.</div>

  const st = displayStatus(cur)
  const atManager = st === 'manager' || st === 'back'
  const mgrParsed = parseManagerReply(cur.decision_reply)
  const name = aidPersonName(cur) || 'ללא שם'
  const b = (cur.beneficiary ?? null) as Ben | null
  const det = details(cur)
  const docs = docsOf(cur)
  const gallery = docs.map(d => ({ url: d.url, name: d.label }))
  const missing = [...new Set([...missingDocsOf(cur), ...(cur.missing_docs ?? [])])]
  const past = pastAidOf(cur.applicant_details)
  const con = contactsOf(cur)
  const bank = bankOf(cur)
  const typeLabel = REASON_LABEL[cur.aid_type ?? ''] ?? 'סיוע'
  const otherText = String(det.other_text ?? '').trim()
  const phone = b?.phone || cur.applicant_phone || ''
  const idn = idOf(cur)
  const prev = findPrevious(cur, requests)
  const sameIdHistory = requests.filter(x => x.id !== cur.id && ((cur.beneficiary_id && x.beneficiary_id === cur.beneficiary_id) || (idn && idOf(x).replace(/^0+/, '') === idn.replace(/^0+/, ''))))
  const lin = lineage[cur.id]
  const step = STEP[st]

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr(''); setMore(false)
    try { await fn(); router.refresh() } catch (e) { setErr((e as Error).message) }
    setBusy('')
  }
  const setStatus = (status: string) => act(status, async () => { await post('/api/admin/financial-aid/decide', { id: cur.id, status }) })
  const openThread = (ch: Channel, text = '') => { setThread(t => ({ seed: t.seed + 1, tab: ch, text })); setTab('mail') }

  // ── פס "הצעד הבא": פעולה אחת נכונה לפי מצב הבקשה ──
  const next = (() => {
    if (isInquiryReturned(cur)) return {
      tone: 'warn', ic: '↩', title: 'המבקש השיב לבירור',
      sub: 'התשובה נמצאת בהתכתבות עם המגיש. אחרי שקוראים — שולחים לגורם המאשר או ממשיכים את הבירור.',
      btn: { label: 'קריאת התשובה', run: () => openThread('applicant') },
    }
    if (cur.approved_reply === 'new') return {
      tone: 'warn', ic: '↩', title: 'המבקש השיב אחרי האישור',
      sub: 'התשובה נמצאת בהתכתבות עם המגיש.',
      btn: { label: 'קריאת התשובה', run: () => openThread('applicant') },
    }
    if (OPEN.includes(st) && missing.length) return {
      tone: 'warn', ic: '!', title: `חסר מסמך: ${missing.join(', ')}`,
      sub: 'יש להשלים את המסמך לפני השליחה לגורם המאשר.',
      btn: { label: 'בקשת המסמך מהמגיש', run: () => openThread('applicant', `כדי שנוכל להמשיך בטיפול בבקשה, חסר לנו: ${missing.join(', ')}.`) },
    }
    if (st === 'inquiry') return {
      tone: '', ic: '?', title: 'הבקשה בבירור מול המגיש',
      sub: 'ממתינים לתשובה או למסמך מהמגיש. כשהפרטים יושלמו אפשר לשלוח לגורם המאשר.',
      btn: { label: 'להתכתבות עם המגיש', run: () => openThread('applicant') },
    }
    if (st === 'pending' || st === 'deep') return {
      tone: '', ic: '←', title: 'הצעד הבא: שליחה לגורם המאשר',
      sub: 'כל הפרטים והמסמכים נמצאים. המכתב מוכן בלשונית "התכתבות".',
      btn: { label: 'צפייה במכתב ושליחה', run: () => openThread('manager') },
    }
    if (st === 'manager') return {
      tone: '', ic: '…', title: 'ממתינים לתשובת הגורם המאשר',
      sub: `נשלח ${fmtDateTime(cur.sent_to_decision_at) || ''}${cur.reminder_sent_at ? ` · תזכורת נשלחה ${fmtDateTime(cur.reminder_sent_at)}` : ''}. אפשר לשלוח תזכורת מההתכתבות.`,
      btn: { label: 'להתכתבות עם הגורם המאשר', run: () => openThread('manager') },
    }
    if (st === 'back') return {
      tone: '', ic: '←', title: 'התקבלה תשובה מהגורם המאשר: לאשר ולשלוח מייל למגיש',
      sub: cur.decision_reply ? `"${cur.decision_reply.slice(0, 140)}${cur.decision_reply.length > 140 ? '…' : ''}"` : `התקבלה ${fmtDateTime(cur.decision_replied_at)}`,
      btn: { label: 'להתכתבות עם הגורם המאשר', run: () => openThread('manager') },
    }
    if (st === 'approved') return {
      tone: 'ok', ic: '✓', title: `הבקשה אושרה${cur.amount ? ` · ${aidMoney(cur.amount, cur.amount_currency)}` : ''}`,
      sub: cur.final_message_sent_at ? `מייל נשלח למגיש ${fmtDateTime(cur.final_message_sent_at)}.` : 'המייל למגיש עוד לא נשלח.',
      btn: { label: 'להתכתבות עם המגיש', run: () => openThread('applicant') },
    }
    return {
      tone: 'warn', ic: '✕', title: 'הבקשה לא אושרה',
      sub: cur.final_message_sent_at ? `מייל נשלח למגיש ${fmtDateTime(cur.final_message_sent_at)}.` : 'המייל למגיש לא נשלח.',
      btn: { label: 'להתכתבות עם המגיש', run: () => openThread('applicant') },
    }
  })()

  // סימונים פנימיים לצוות
  const idFlag = identityFlag(cur)
  const attention: string[] = [
    ...(idFlag ? [IDENTITY_FLAG_LABEL[idFlag]] : []),
    ...(prev ? [`כבר הגיש בקשה: ${prevText(prev)}`] : []),
    ...(cur.duplicate_of?.length ? [`ת.ז. זו מופיעה גם ב-${cur.duplicate_of.length} בקשות נוספות`] : []),
    ...(needsFamilyApproval(cur, b) ? ['המשפחה עוד לא אושרה באיגוד (לידיעה, לא חוסם)'] : []),
  ]

  const thumb = (d: Doc, i: number) => (
    <div className="ws-th">
      <DocThumb href={docViewUrl(d.url)} rawUrl={d.url} name={d.label} size={150} gallery={gallery} index={i} fill />
    </div>
  )

  // ── לשוניות ──
  const overview = (
    <>
      <div className="ws-facts">
        <div>
          {st === 'approved' && cur.amount
            ? <><span className="k">סכום שאושר</span><b className="green num">{aidMoney(cur.amount, cur.amount_currency)}</b><small>לפי החלטת הגורם המאשר</small></>
            : <><span className="k">סכום מבוקש</span><b className="num">{cur.requested_amount ? fmtMoney(cur.requested_amount) : '—'}</b><small>הנדיב מחליט על הסכום</small></>}
        </div>
        <div>
          <span className="k">נעזר בעבר בהיכל</span>
          {past?.helped === true
            ? <><b className="red">כן{past.amount ? <> · <span className="num">{past.amount}</span></> : ''}</b><small>{[past.date, past.reason].filter(Boolean).join(' · ') || 'לא פורט'}</small></>
            : past?.helped === false
              ? <><b className="green">לא</b><small>{past.extra ? `סיוע נוסף: ${past.extraDetails || 'כן'}` : 'לא קיבל סיוע נוסף'}</small></>
              : <><b>—</b><small>לא נשאל בטופס</small></>}
        </div>
        <div>
          <span className="k">מסמכים</span>
          <b><span className="num">{docs.length}</span>{missing.length ? <span className="sub"> · חסר {missing.length}</span> : null}</b>
          <small>{missing.length ? `חסר: ${missing.join(', ')}` : !docs.length ? 'לא צורפו מסמכים' : docs.some(d => d.label.includes('חתימ')) ? 'כולל חתימה · כל מסמכי החובה צורפו' : 'כל מסמכי החובה צורפו'}</small>
        </div>
        <div>
          <span className="k">הגורם המאשר</span>
          <b>{st === 'manager' ? <>נשלח <span className="num">{fmtShort(cur.sent_to_decision_at)}</span></> : st === 'back' ? 'השיב' : st === 'approved' || st === 'rejected' ? 'הוכרע' : 'טרם נשלח'}</b>
          <small className="ltr" style={{ textAlign: 'right' }}>{mgrEmail || '—'}</small>
        </div>
      </div>

      {attention.length > 0 && (
        <div className="ws-flags">{attention.map(t => <div key={t} className="ws-flag inf"><span aria-hidden>●</span><span>{t} <span className="ws-muted">· פנימי, המגיש לא רואה</span></span></div>)}</div>
      )}

      <div className="ws-ovw ws-panel">
        <div className="ws-card ws-pad wide">
          <div className="ws-hd"><p className="ws-ht">סיבת הבקשה · {typeLabel}{otherText ? ` · ${otherText}` : ''}</p></div>
          <p className="ws-quote">{cur.reason?.trim() || '—'}</p>
          {formRows(cur).length > 0 && (
            <div className="ws-kv" style={{ marginTop: 18 }}>{formRows(cur).map(([l, v]) => <div key={l} className="wide"><span className="k">{l}</span><b>{v}</b></div>)}</div>
          )}
        </div>

        <div className="ws-card ws-pad">
          <div className="ws-hd"><p className="ws-ht">ממליצים</p></div>
          <div className="ws-kv">
            {con?.rabbiName
              ? <><div><span className="k">הרב הממליץ</span><b>{[con.rabbiName, con.rabbiRole].filter(Boolean).join(', ')}</b></div><div><span className="k">טלפון הרב</span><b className="num">{con.rabbiPhone || '—'}</b></div></>
              // בטופס החדש (יש contacts) שדה referrer הוא "רב או עסקן" — שם העסקן אינו רב ממליץ
              : cur.referrer && !con
                ? <div className="wide"><span className="k">הרב הממליץ</span><b>{cur.referrer}</b></div>
                : <div className="wide"><div className="ws-flag inf"><span aria-hidden>⚠</span><span>בקשה ישנה: לא נמסר רב ממליץ (עכשיו זה חובה בטופס).</span></div></div>}
            {con?.askanName && <><div><span className="k">עסקן מלווה</span><b>{con.askanName}</b></div><div><span className="k">טלפון העסקן</span><b className="num">{con.askanPhone || '—'}</b></div></>}
          </div>
        </div>

        <div className="ws-card ws-pad">
          <div className="ws-hd"><p className="ws-ht">סיוע שקיבל מאיתנו בעבר</p><span className="ws-hint">לפי הטופס</span></div>
          {past?.helped === true ? (
            <div className="ws-flag warn blk">
              <span className="big">כן, נעזר בעבר{past.amount ? <>: <span className="num">{past.amount}</span></> : ''}</span>
              <div className="ws-kv">
                <div><span className="k">תאריך</span><b>{past.date || '—'}</b></div>
                <div><span className="k">סיבת התמיכה</span><b>{past.reason || '—'}</b></div>
                <div className="wide"><span className="k">סיוע נוסף דרכינו</span><b>{past.extra ? `כן · ${past.extraDetails}` : past.extra === false ? 'לא' : '—'}</b></div>
              </div>
            </div>
          ) : past ? (
            <div className="ws-kv">
              <div><span className="k">נעזר בעבר בהיכל</span><b>{past.helped === false ? 'לא' : '—'}</b></div>
              <div><span className="k">סיוע נוסף דרכינו</span><b>{past.extra ? `כן · ${past.extraDetails}` : past.extra === false ? 'לא' : '—'}</b></div>
            </div>
          ) : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>הבקשה הוגשה לפני שהשאלה נוספה לטופס.</p>}
        </div>

        <div className="ws-card ws-pad">
          <div className="ws-hd"><p className="ws-ht">מסמכים · <span className="num">{docs.length}</span></p><button type="button" className="ws-lnk" onClick={() => setTab('docs')}>לכל המסמכים ←</button></div>
          {docs.length ? (
            <div className="ws-mdocs">{docs.slice(0, 4).map((d, i) => <div key={d.url} className="ws-doc">{thumb(d, i)}<span className="ws-lbl" title={d.label}>{d.label}</span></div>)}</div>
          ) : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>לא צורפו מסמכים.</p>}
        </div>

        <div className="ws-card ws-pad">
          <div className="ws-hd"><p className="ws-ht">חשבון בנק להעברה</p></div>
          {bank?.account ? (
            <>
              <div className="ws-muted" style={{ fontSize: 'var(--w-t2)', lineHeight: 1.5 }}>{bank.bankName ? `בנק ${String(bank.bankName).replace(/^בנק\s+/, '')}` : 'בנק'}{bank.bankCode ? ` (${bank.bankCode})` : ''}</div>
              {bank.branchCode && <div className="ws-muted" style={{ fontSize: 'var(--w-t2)', lineHeight: 1.5 }}>סניף <span className="num">{bank.branchCode}</span>{bank.branchName ? ` · ${bank.branchName}` : ''}</div>}
              <b className="ws-bankacc num">{bank.account}</b>
              <span className="ws-hint">מספר חשבון</span>
            </>
          ) : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>לא נמסרו פרטי בנק.</p>}
        </div>
      </div>
    </>
  )

  const fam = asFamily(cur.family)
  const inc = asIncome(cur.income)
  const kids = fam?.kids ?? []
  const birth = b?.birth_date || cur.applicant_birth_date || String(det.birth_date ?? '')
  const age = ageFrom(birth || null)
  const community = b?.community_affiliation?.trim()
  const kv = (l: string, v: React.ReactNode, cls?: string, wide?: boolean) => (
    <div key={l} className={wide ? 'wide' : undefined}><span className="k">{l}</span><b className={cls}>{v || '—'}</b></div>
  )
  const incRows: [string, number][] = inc ? ([
    [['הבעל', inc.husbandJob].filter(Boolean).join(' · '), inc.husband],
    [['האישה', inc.wifeJob].filter(Boolean).join(' · '), inc.wife],
    ['קצבאות', inc.benefits],
    ['הכנסה אחרת', inc.other],
    ['שכר דירה', -inc.rent],
    ['חובות פתוחים', -inc.debts],
  ] as [string, number][]).filter(([, v]) => v) : []

  const family = (
    <div className="ws-card ws-panel" style={{ gap: 0 }}>
      <div className="ws-sec">
        <p className="ws-ht">המבקש</p>
        <div className="ws-kv">
          {kv('שם מלא', name)}
          {kv('תעודת זהות', idn, 'num')}
          {kv('תאריך לידה', birth ? <>{fmtDate(birth)}{age != null ? <span className="ws-muted"> · גיל {age}</span> : null}</> : '')}
          {kv('מצב משפחתי', b?.marital_status || String(det.marital_status ?? ''))}
          {kv('טלפון', phone, 'num')}
          {kv('מייל', b?.email || cur.applicant_email || '', 'ltr')}
          {kv('קהילה', community || '')}
          {cur.deceased_date ? kv('תאריך פטירה', fmtDate(cur.deceased_date), 'num') : null}
          {kv('כתובת', [b?.address ?? cur.applicant_address, b?.city ?? cur.applicant_city].filter(Boolean).join(', '), undefined, true)}
          {kv('אופן ההרשמה', b ? registrationSourceLabel(b.registration_source) : cur.source === 'admin' ? 'הוזנה במשרד' : 'קישור ציבורי')}
          {kv('שייכות', `${grandchildLabel(cur)} · ${cur.beneficiary_id ? 'רשום באיגוד' : 'לא רשום באיגוד'}`)}
          {(cur as { relation?: string | null }).relation ? kv('קשר למשפחה', String((cur as { relation?: string | null }).relation)) : null}
        </div>
      </div>

      {cur.submitter?.name && (
        <div className="ws-sec">
          <p className="ws-ht">הוגש על ידי אחר</p>
          <div className="ws-kv">
            {kv('שם', cur.submitter.name)}
            {kv('קרבה', cur.submitter.relation || '')}
            {kv('טלפון', cur.submitter.phone || '', 'num')}
            {kv('ת.ז. המגיש', cur.submitter_id_number || '', 'num')}
          </div>
        </div>
      )}

      <div className="ws-sec">
        <p className="ws-ht">המשפחה</p>
        <div className="ws-kv">
          {fam?.wife?.name
            ? <>{kv('האישה', fam.wife.name)}{kv('ת.ז. האישה', fam.wife.id, 'num')}{kv('תאריך לידה', fam.wife.birth ? fmtDate(fam.wife.birth) : '')}{kv('טלפון האישה', fam.wife.phone, 'num')}</>
            : kv('בן/בת זוג', b?.spouse_name || String(det.spouse_name ?? ''))}
          {kv('ילדים', String(kids.length || b?.children_count || det.children_count || '0'))}
          {inc ? kv('נפשות בבית', String(souls(fam))) : null}
        </div>
        {kids.length > 0 && (
          <table className="ws-tbl" style={{ marginTop: 16 }}>
            <thead><tr><th>שם</th><th>גיל</th><th>מצב</th></tr></thead>
            <tbody>{kids.map((k, i) => <tr key={i}><td>{k.name}</td><td className="num">{ageFrom(k.birth) ?? '—'}</td><td>{k.status}</td></tr>)}</tbody>
          </table>
        )}
      </div>

      {inc && (
        <div className="ws-sec">
          <p className="ws-ht">הכנסות והוצאות בחודש</p>
          {incRows.length > 0 && (
            <table className="ws-tbl"><tbody>{incRows.map(([l, v]) => <tr key={l}><td>{l}</td><td className="num" style={{ textAlign: 'left' }}>{v < 0 ? `−${fmtMoney(-v)}` : fmtMoney(v)}</td></tr>)}</tbody></table>
          )}
          <div className="ws-money">
            <div><small>סה״כ הכנסות</small><b className="num">{fmtMoney(totalIncome(inc))}</b></div>
            <div><small>לנפש ({souls(fam)} נפשות)</small><b className="num">{fmtMoney(perCapita(inc, fam))}</b></div>
          </div>
        </div>
      )}

      <div className="ws-sec">
        <p className="ws-ht">סדר הדורות עד החתם סופר{lin?.length ? ` · ${lin.length} דורות` : ''}</p>
        {!cur.beneficiary_id ? <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>המבקש אינו משויך לכרטיס צאצא.</p>
          : !lin ? <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>טוען…</p>
            : lin.length ? <ol className="ws-lin">{lin.map((n, i) => <li key={i}>{n}</li>)}</ol>
              : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>לא נמצא סדר דורות בכרטיס הצאצא.</p>}
      </div>
    </div>
  )

  const docsTab = (
    <div className="ws-card ws-sec ws-panel">
      <div className="ws-hd" style={{ marginBottom: 4 }}><p className="ws-ht">מסמכים · <span className="num">{docs.length}</span></p><span className="ws-hint">לחיצה פותחת בחלונית · חצים לדפדוף</span></div>
      {docs.length || missing.length ? (
        <div className="ws-docs">
          {docs.map((d, i) => (
            <div key={d.url} className="ws-doc">
              {thumb(d, i)}
              <div className="ws-dl"><span className="ws-lbl" title={d.label}>{d.label}</span><DownloadDocButton url={d.url} docType={d.label} person={name} name={d.fileName} variant="icon" /></div>
            </div>
          ))}
          {missing.map(l => <div key={l} className="ws-doc ws-miss"><div className="ws-th">חסר</div><span className="ws-lbl">{l}</span></div>)}
        </div>
      ) : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>לא צורפו מסמכים.</p>}
    </div>
  )

  const mail = (
    <div className="ws-panel">
      <AidThreads
        key={`${cur.id}-${thread.seed}`}
        requestId={cur.id}
        requestNo={cur.request_no ?? null}
        status={cur.status}
        amount={cur.amount ?? null}
        currency={cur.amount_currency ?? null}
        requested={cur.requested_amount ?? null}
        createdAt={cur.created_at}
        decisionEmail={(cur as { decision_email?: string | null }).decision_email ?? null}
        sentAt={cur.sent_to_decision_at ?? null}
        decisionReply={cur.decision_reply ?? null}
        decisionRepliedAt={cur.decision_replied_at ?? null}
        applicantName={name}
        applicantEmail={cur.applicant_email || b?.email || null}
        docs={docs.map(d => ({ url: d.url, label: d.label }))}
        initialTab={thread.tab}
        initialText={thread.text}
      />
    </div>
  )

  const timeline: [string | null | undefined, string][] = [
    [cur.created_at, cur.source === 'admin' ? 'נוספה במשרד' : cur.beneficiary_id ? 'הוגשה מהאזור האישי' : 'הוגשה מהקישור הייחודי'],
    [cur.sent_to_decision_at, 'נשלחה לגורם המאשר'],
    [cur.reminder_sent_at, 'נשלחה תזכורת לגורם המאשר'],
    [cur.decision_replied_at, 'תשובת הגורם המאשר התקבלה במייל'],
    [cur.final_message_sent_at, 'נשלח מייל סופי למגיש'],
  ]
  const futureStep = OPEN.includes(st) ? 'שליחה לגורם המאשר' : st === 'manager' ? 'תשובת הגורם המאשר' : st === 'back' ? 'עדכון ההחלטה ומייל למגיש' : ''
  const history = (
    <div className="ws-panel">
      <div className="ws-card ws-sec">
        <p className="ws-ht">מה קרה עם הבקשה</p>
        <ol className="ws-tl">
          {timeline.filter(([t]) => t).map(([t, l]) => <li key={l}><time className="num">{fmtDate(t)} · {fmtDateTime(t).split(' · ')[1]}</time>{l}</li>)}
          {futureStep && <li className="future"><time>הבא</time>{futureStep}</li>}
        </ol>
      </div>
      <div className="ws-card ws-sec">
        <p className="ws-ht">בקשות קודמות של אותו מבקש{sameIdHistory.length ? ` · ${sameIdHistory.length}` : ''}</p>
        {sameIdHistory.length ? (
          <table className="ws-tbl">
            <thead><tr><th>מס׳</th><th>הוגשה</th><th>סוג</th><th>מצב</th><th>קיבל</th></tr></thead>
            <tbody>{sameIdHistory.map(h => (
              <tr key={h.id}>
                <td className="num">{h.request_no ?? '—'}</td>
                <td className="num">{fmtDate(h.created_at)}</td>
                <td>{REASON_LABEL[h.aid_type ?? ''] ?? 'סיוע'}</td>
                <td><button type="button" className="ws-lnk" onClick={() => pick(h.id)}>{ST[displayStatus(h)]}</button></td>
                <td className="num">{h.status === 'approved' && h.amount ? aidMoney(h.amount, h.amount_currency) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="ws-muted" style={{ margin: 0, fontSize: 'var(--w-t2)' }}>אין בקשות קודמות במערכת.</p>}
        <p className="ws-hint" style={{ margin: '12px 0 0' }}>ניתן להגיש בקשה אחת בשנה לכל מספר זהות.</p>
      </div>
      <div className="ws-card ws-sec">
        <div className="ws-hd"><p className="ws-ht">הערה פנימית</p><button type="button" className="ws-lnk" onClick={() => setNoteOpen(true)}>{cur.notes ? 'עריכה' : 'הוספה'}</button></div>
        <p style={{ margin: 0, fontSize: 'var(--w-t3)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }} className={cur.notes ? undefined : 'ws-muted'}>{cur.notes || 'אין הערה. רק הצוות רואה את ההערות.'}</p>
      </div>
      <FinancialAidDetail key={`${cur.id}-${cur.status}-${cur.amount ?? 0}`} req={cur as unknown as FinancialAidRequest} />
    </div>
  )

  const panel = { overview, family, docs: docsTab, mail, history }[tab]
  const pickList = requests.filter(r => matches(r, pq)).slice(0, 60)

  return (
    <div ref={rootRef} className="ws">
      {/* ── תור הבקשות ── */}
      <aside className="ws-q" aria-label="תור הבקשות">
        <div className="ws-qh">
          <div className="ws-qt"><b>תור הבקשות</b><Link href="/admin/financial-aid">לרשימה המלאה</Link></div>
          <input className="ws-search" type="search" placeholder="חיפוש: שם, ת״ז או מספר" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש בקשה" />
          <div className="ws-seg" role="group" aria-label="סינון לפי מצב">
            {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}><b className="num">{counts[k]}</b>{l}</button>)}
          </div>
        </div>
        <ul className="ws-ql">
          {list.map(x => {
            const xs = displayStatus(x)
            const f = flagsOf.get(x.id)
            return (
              <li key={x.id}>
                <button id={`ws-q-${x.id}`} type="button" className={`ws-qi${x.id === cur.id ? ' sel' : ''}`} aria-current={x.id === cur.id ? 'true' : undefined} onClick={() => pick(x.id)}>
                  <div className="ws-l1"><b>{aidPersonName(x) || 'ללא שם'}</b><Pill st={xs} /></div>
                  <div className="ws-l2"><span><span className="num">{x.request_no ?? '—'}</span> · {REASON_LABEL[x.aid_type ?? ''] ?? 'סיוע'}</span><span className="num">{fmtDateTime(x.created_at)}</span></div>
                  {(f?.miss || f?.past || isInquiryReturned(x) || x.approved_reply) && <div className="ws-ind"><ReturnedTag r={x} />{f?.miss && <i className="m">חסר מסמך</i>}{f?.past && <i className="p">נעזר בעבר</i>}</div>}
                </button>
              </li>
            )
          })}
          {!list.length && <li className="ws-qempty">לא נמצאו בקשות</li>}
        </ul>
        <div className="ws-kb"><kbd className="ws-kbd">↑</kbd> <kbd className="ws-kbd">↓</kbd> בקשה קודמת / הבאה · <kbd className="ws-kbd">1</kbd>–<kbd className="ws-kbd">5</kbd> לשוניות</div>
      </aside>

      {/* ── הבקשה ── */}
      <section className="ws-m" aria-label={`בקשה ${cur.request_no ?? ''}`}>
        <header className="ws-h">
          <div className="ws-r0">
            <span><Link href="/admin/financial-aid">מחלקת סיוע</Link> ‹ בקשה <b className="num">{cur.request_no ?? '—'}</b> · הוגשה <span className="num">{fmtDate(cur.created_at)} {fmtDateTime(cur.created_at).split(' · ')[1]}</span></span>
            <div className="ws-switch" aria-label="מעבר בין בקשות">
              <button type="button" className="ws-arr" title="הבקשה הקודמת (↑)" aria-label="הבקשה הקודמת" disabled={pos <= 0} onClick={() => go(-1)}>→</button>
              <button type="button" className="ws-pos" onClick={() => { setPq(''); setPicker(true) }}><span className="num">{pos + 1}</span> מתוך <span className="num">{nav.length}</span> ▾</button>
              <button type="button" className="ws-arr" title="הבקשה הבאה (↓)" aria-label="הבקשה הבאה" disabled={pos < 0 || pos >= nav.length - 1} onClick={() => go(1)}>←</button>
            </div>
          </div>
          <div className="ws-r1">
            <div style={{ minWidth: 0 }}>
              <h1 className="ws-h1">{name}</h1>
              <div className="ws-meta">
                <Pill st={st} />
                <ReturnedTag r={cur} />
                <span className={`ws-chip ${isGrandchild(cur) ? 'grand' : 'notgrand'}`}>{grandchildLabel(cur)}</span>
                <span className="ws-chip">{typeLabel}</span>
                {cur.source === 'admin' && <span className="ws-chip">הוזנה במשרד</span>}
                {idn && <span>ת.ז. <span className="num">{idn}</span></span>}
                {phone && <><span aria-hidden>·</span><span className="num">{phone}</span></>}
              </div>
            </div>
            <ol className="ws-steps" aria-label="שלבי הטיפול">
              {['הוגשה', 'בבדיקה', 'אצל המנהל', 'החלטה'].map((s, j) => <li key={s} className={j < step ? 'done' : j === step ? 'cur' : undefined} aria-current={j === step ? 'step' : undefined}>{s}</li>)}
            </ol>
          </div>
          <div className="ws-tabs" role="tablist" aria-label="לשוניות הבקשה">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" className="ws-tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                <span className="l" data-l={l}><span>{l}</span></span>
                {k === 'docs' && <span className="ws-cnt num">{docs.length}</span>}
              </button>
            ))}
          </div>
        </header>

        <div className="ws-b">
          <div className={`ws-next${next.tone ? ` ${next.tone}` : ''}`}>
            <span className="ws-ic" aria-hidden>{next.ic}</span>
            <div className="ws-tx"><b>{next.title}</b><span>{next.sub}</span></div>
            <div className="ws-bt">
              {atManager && canEdit && <>
                <button type="button" className="ws-btn ok" onClick={() => setApproveOpen(true)}>
                  ✓ אישור הבקשה{mgrParsed.decision === 'approved' && mgrParsed.amount ? ` · ${aidMoney(mgrParsed.amount, mgrParsed.currency)}` : ''}
                </button>
                <button type="button" className="ws-btn" onClick={() => setManage('reject')}>לא מאושר</button>
              </>}
              <button type="button" className={`ws-btn ${atManager && canEdit ? '' : 'pri'}`} onClick={next.btn.run}>{next.btn.label}</button>
              {OPEN.includes(st) && (st === 'deep'
                ? <button type="button" className="ws-btn" disabled={!!busy} onClick={() => setStatus('pending')}>{busy === 'pending' ? 'מעדכן…' : 'החזרה לממתין'}</button>
                : <button type="button" className="ws-btn" disabled={!!busy} onClick={() => setStatus('deep_review')}>{busy === 'deep_review' ? 'מעביר…' : 'בדיקה מעמיקה'}</button>)}
              <button type="button" className="ws-btn" aria-label="עוד פעולות" aria-expanded={more} onClick={e => { e.stopPropagation(); setMore(m => !m) }}>⋯</button>
              {more && (
                <div className="ws-more" role="menu" onClick={e => e.stopPropagation()}>
                  <button type="button" role="menuitem" onClick={() => { setMore(false); setManage('edit') }}>עריכת הבקשה</button>
                  {OPEN.includes(st) && st !== 'inquiry' && <button type="button" role="menuitem" onClick={() => { setStatus('inquiry'); openThread('applicant') }}>העברה לבירור</button>}
                  {st === 'inquiry' && <button type="button" role="menuitem" onClick={() => setStatus('pending')}>החזרה לממתין</button>}
                  <button type="button" role="menuitem" onClick={() => { setMore(false); setNoteOpen(true) }}>הוספת הערה פנימית</button>
                  <hr />
                  {st !== 'rejected' && <button type="button" role="menuitem" className="red" onClick={() => { setMore(false); setManage('reject') }}>דחיית הבקשה</button>}
                  <button type="button" role="menuitem" className="red" onClick={() => { setMore(false); setManage('delete') }}>מחיקת הבקשה</button>
                </div>
              )}
            </div>
          </div>
          {err && <p className="ws-err" role="alert">{err}</p>}
          {tab === 'overview' ? overview : panel}
        </div>
      </section>

      {/* ── חלונות באמצע המסך ── */}
      {picker && (
        <Overlay label="מעבר לבקשה" onClose={() => setPicker(false)}>
          <div className="ws-mh"><b>מעבר לבקשה</b><button type="button" className="ws-btn ghost sm" onClick={() => setPicker(false)}>סגירה ✕</button></div>
          <input className="ws-big" type="search" autoFocus placeholder="שם, תעודת זהות או מספר בקשה" value={pq} onChange={e => setPq(e.target.value)} aria-label="חיפוש בקשה" />
          <ul className="ws-rlist">
            {pickList.map(x => (
              <li key={x.id}><button type="button" className={x.id === cur.id ? 'sel' : undefined} onClick={() => pick(x.id)}>
                <span className="no num">{x.request_no ?? '—'}</span>
                <span className="nm">{aidPersonName(x) || 'ללא שם'}<span className="ty">{REASON_LABEL[x.aid_type ?? ''] ?? 'סיוע'} · <span className="num">{fmtDate(x.created_at)}</span></span></span>
                <Pill st={displayStatus(x)} />
              </button></li>
            ))}
            {!pickList.length && <li className="ws-qempty">לא נמצאה בקשה</li>}
          </ul>
        </Overlay>
      )}
      {manage && (
        <Overlay label="ניהול הבקשה" wide onClose={() => setManage(null)}>
          <div className="ws-mh"><b>{manage === 'edit' ? 'עריכת הבקשה' : manage === 'reject' ? 'דחיית הבקשה' : 'מחיקת הבקשה'} · {name}</b><button type="button" className="ws-btn ghost sm" onClick={() => setManage(null)}>סגירה ✕</button></div>
          <ManageBar key={`${cur.id}-${manage}`} r={cur} initial={manage} onDone={() => { setManage(null); router.refresh() }} onClose={() => setManage(null)} />
        </Overlay>
      )}
      {approveOpen && (
        <AidApproveDialog key={cur.id} requestId={cur.id} requestNo={cur.request_no ?? null} applicantName={name}
          applicantEmail={cur.applicant_email || b?.email || null} createdAt={cur.created_at}
          initialAmount={mgrParsed.decision === 'approved' ? mgrParsed.amount : null} initialCurrency={mgrParsed.currency}
          managerReply={cur.decision_reply ?? null}
          onClose={() => setApproveOpen(false)} onDone={() => { setApproveOpen(false); router.refresh() }} />
      )}
      {noteOpen && <NoteDialog key={cur.id} id={cur.id} value={cur.notes ?? ''} onClose={() => setNoteOpen(false)} onSaved={() => { setNoteOpen(false); router.refresh() }} />}
    </div>
  )
}

function NoteDialog({ id, value, onClose, onSaved }: { id: string; value: string; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(value)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true); setErr('')
    try { await post('/api/admin/financial-aid/decide', { id, notes: v }); onSaved() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <Overlay label="הערה פנימית" onClose={onClose}>
      <div className="ws-mh"><b>הערה פנימית</b><button type="button" className="ws-btn ghost sm" onClick={onClose}>סגירה ✕</button></div>
      <textarea className="ws-area" autoFocus rows={5} value={v} onChange={e => setV(e.target.value)} placeholder="רק הצוות רואה את זה" />
      {err && <p className="ws-err" role="alert" style={{ marginTop: 10 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button type="button" className="ws-btn pri" disabled={busy || v === value} onClick={save}>{busy ? 'שומר…' : 'שמירת ההערה'}</button>
        <button type="button" className="ws-btn" onClick={onClose}>ביטול</button>
      </div>
    </Overlay>
  )
}
