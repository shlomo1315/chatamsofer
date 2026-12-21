'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Loader2, Paperclip, X, Check } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { useCan } from '@/components/StaffPermissions'
import { parseManagerReply } from '@/lib/aidDepartmentV2'
import { docViewUrl } from '@/lib/docUrl'
import { useDocViewer } from '@/components/ui/DocViewer'
import { AID_REPLIES_CHANGED } from '@/components/admin/AidReplyAlert'
import { DEFAULT_AID_TEMPLATES, appendTemplate, type AidTemplate } from '@/lib/aidTemplates'
import AidTemplatesDialog from './AidTemplatesDialog'
import AidApproveDialog from './AidApproveDialog'
import { aidMoney, currencySymbol, type AidCurrency } from '@/lib/aidCurrency'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 13.12.2026 (לפי המוקאפ שאושר, כיוון א): שני שרשורי מייל בכרטסת, בלשוניות.
//   "הגורם המאשר" — תצוגת המכתב לפני שליחה, השרשור, תזכורת, הודעות המשך
//                   וזיהוי ההחלטה ("מאושר 6000") עם אישור בלחיצה.
//   "מגיש הבקשה"  — התכתבות מ-help@ (מיילים מעוצבים), קבצים והוספה למסמכים.
// השרת: lib/aidDecisionReply (מנהל), lib/aidInquiry (מבקש), resend-inbound (תשובות).
// ─────────────────────────────────────────────────────────────────────────────

export type Channel = 'manager' | 'applicant'
interface StoredFile { filename: string; url: string; mimeType?: string }
interface Msg {
  id: string
  channel?: Channel | null
  direction: 'staff' | 'applicant' | 'manager'
  body: string
  sender_name?: string | null
  created_at: string
  is_read: boolean
  attachment_url?: string | null
  attachment_name?: string | null
  attachments?: StoredFile[] | null
}
interface Preview { subject: string; text: string; fromName: string; to: string | null; attachments: { name: string; url: string }[] }

export interface AidThreadsProps {
  requestId: string
  requestNo?: number | null
  status: string
  amount?: number | null
  /** מטבע הסכום המאושר — ILS / USD */
  currency?: string | null
  requested?: number | null
  createdAt: string
  decisionEmail?: string | null
  sentAt?: string | null
  decisionReply?: string | null
  decisionRepliedAt?: string | null
  applicantName: string
  applicantEmail?: string | null
  docs: { url: string; label: string }[]
  /** הלשונית שנפתחת ראשונה (ברירת מחדל: הגורם המאשר) */
  initialTab?: Channel
  /** טקסט מוכן בתיבת ההודעה למגיש (למשל בקשת מסמך חסר) */
  initialText?: string
}

const MGR = '#8A5410', MGR_SOFT = '#F7EEDF', APP = '#0E6656', APP_SOFT = '#E3F1EC', NAVY = '#1B3256'
const AID_FROM_EMAIL = 'help@chasamsofer.info'

const p2 = (n: number) => String(n).padStart(2, '0')
const fmt = (d?: string | null) => {
  if (!d) return ''
  const t = new Date(d)
  return `${p2(t.getDate())}.${p2(t.getMonth() + 1)} · ${p2(t.getHours())}:${p2(t.getMinutes())}`
}
// 🔴 13.12.2026: המטבע דינמי — לפי תשובת הגורם המאשר (lib/aidCurrency)
const money = (n?: number | null, c?: unknown) => aidMoney(n, c)
const fileHref = (url: string) => (/\/documents\//.test(url) ? docViewUrl(url) : url)
const filesOf = (m: Msg): StoredFile[] => {
  const list = Array.isArray(m.attachments) ? m.attachments.filter(f => f?.url) : []
  if (!list.length && m.attachment_url) list.push({ filename: m.attachment_name || 'קובץ', url: m.attachment_url })
  return list
}
const toB64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(r.error)
  r.readAsDataURL(f)
})

function FileChip({ f }: { f: { filename?: string; name?: string; url: string } }) {
  const openDoc = useDocViewer()
  const name = f.filename || f.name || 'קובץ'
  const ext = (name.split('.').pop() ?? '').slice(0, 4).toUpperCase()
  const cls = 'inline-flex items-center gap-2 rounded-md border border-[#E2DDD2] bg-[#FFFDF9] px-2.5 py-1.5 text-[13px] text-slate-800 hover:bg-[#EFECE5]'
  const body = <>
    {ext && ext.length <= 4 && <i className="rounded-sm border border-red-200 px-1 text-[10px] font-extrabold not-italic text-red-700">{ext}</i>}
    <span className="max-w-[220px] truncate">{name}</span>
  </>
  // 🔴 15.12.2026: קובץ מהאחסון שלנו נפתח בחלונית הצפייה (ערוץ הנתונים — לא נחסם בנטפרי), לא בלשונית חדשה
  if (/\/documents\//.test(f.url)) {
    return <button type="button" onClick={() => openDoc({ url: f.url, name })} className={cls}>{body}</button>
  }
  return <a href={fileHref(f.url)} target="_blank" rel="noreferrer" className={cls}>{body}</a>
}

export default function AidThreads(p: AidThreadsProps) {
  const router = useRouter()
  const toast = useToast()
  const canEdit = useCan('financial_aid', 'edit')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Channel>(p.initialTab ?? 'manager')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [resendAsk, setResendAsk] = useState(false)
  // תבניות ההודעה למבקש — דינמיות, מההגדרות (lib/aidTemplates)
  const [templates, setTemplates] = useState<AidTemplate[]>(DEFAULT_AID_TEMPLATES)
  const [tplEdit, setTplEdit] = useState<null | 'edit' | 'new'>(null)
  useEffect(() => {
    let alive = true
    fetch('/api/admin/financial-aid/templates', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).then(d => { if (alive && Array.isArray(d?.templates)) setTemplates(d.templates) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  // 🔴 21.12.2026: אישור — אותה חלונית כמו כפתור "אישור הבקשה" (סכום, שטאנצים, תצוגת המייל)
  const [approve, setApprove] = useState<{ amount: number | null; currency: AidCurrency } | null>(null)
  const [mgrText, setMgrText] = useState('')
  const [mgrDocs, setMgrDocs] = useState<string[]>([])
  const [showDocPick, setShowDocPick] = useState(false)
  const [appText, setAppText] = useState(p.initialText ?? '')
  const [appFiles, setAppFiles] = useState<File[]>([])
  const [manual, setManual] = useState(false)
  const [manualAmount, setManualAmount] = useState('')
  const [manualCur, setManualCur] = useState<AidCurrency | null>(null)
  const [dlg, setDlg] = useState<{ approved: boolean; amount: number | null; currency: AidCurrency; subject: string; html: string } | null>(null)
  const [dlgNote, setDlgNote] = useState('')
  const [openLetters, setOpenLetters] = useState<Record<string, boolean>>({})
  const [addedDocs, setAddedDocs] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const firstLoad = useRef(true)

  const base = `/api/admin/aid/financial_aid_requests/${p.requestId}/messages`

  const load = useCallback(async (markRead?: Channel) => {
    try {
      const res = await fetch(markRead ? `${base}?read=${markRead}` : base)
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'טעינת ההתכתבות נכשלה')
      const list = (d.messages ?? []) as Msg[]
      setMsgs(list)
      // כניסה ראשונה: נפתחת הלשונית שיש בה תשובה חדשה
      if (firstLoad.current) {
        firstLoad.current = false
        const unread = (c: Channel) => list.some(m => (m.channel ?? 'applicant') === c && m.direction !== 'staff' && !m.is_read)
        if (unread('applicant') && !unread('manager')) setTab('applicant')
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'טעינת ההתכתבות נכשלה')
    } finally { setLoading(false) }
  }, [base, toast])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load() }, [load])
  // פתיחת לשונית = קריאת ההודעות שבה
  useEffect(() => {
    if (loading) return
    const has = msgs.some(m => (m.channel ?? 'applicant') === tab && m.direction !== 'staff' && !m.is_read)
    if (has) { const t = setTimeout(() => { void fetch(`${base}?read=${tab}`).then(() => window.dispatchEvent(new Event(AID_REPLIES_CHANGED))) }, 1500); return () => clearTimeout(t) }
  }, [tab, loading, msgs, base])

  const mgr = msgs.filter(m => m.channel === 'manager')
  const app = msgs.filter(m => (m.channel ?? 'applicant') === 'applicant')
  const unreadOf = (list: Msg[]) => list.filter(m => m.direction !== 'staff' && !m.is_read).length
  const open = ['pending', 'deep_review', 'inquiry'].includes(p.status)
  const sent = !!p.decisionEmail && !open
  const waiting = p.status === 'awaiting_decision' && !p.decisionReply
  const answered = p.status === 'awaiting_decision' && !!p.decisionReply
  const parsed = parseManagerReply(p.decisionReply)

  // תצוגת המכתב לפני שליחה — אותה פונקציה שבונה את המייל בפועל
  const loadPreview = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/financial-aid/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p.requestId, preview: true }) })
      const d = await r.json()
      if (r.ok) setPreview(d)
    } catch { /* התצוגה אינה חוסמת */ }
  }, [p.requestId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (open) loadPreview() }, [open, loadPreview])

  const post = async (url: string, body: unknown, key: string, okMsg?: string) => {
    setBusy(key)
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'הפעולה נכשלה')
      if (okMsg) toast.success(okMsg)
      return d
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הפעולה נכשלה')
      return null
    } finally { setBusy(null) }
  }

  const sendToManager = async () => {
    const d = await post('/api/admin/financial-aid/send', { id: p.requestId, note }, 'send', 'הבקשה נשלחה לגורם המאשר')
    if (d) {
      if (d.attachmentSkipped) toast.error('המסמכים היו גדולים מדי ולא צורפו. המכתב נשלח בלעדיהם.')
      setNote(''); await load(); router.refresh()
    }
  }
  // 🔴 16.12.2026 (שלמה): הגורם המאשר לא ראה / לא קלט — שולחים לו שוב את המכתב המלא עם המסמכים
  const resend = async () => {
    const d = await post('/api/admin/financial-aid/send', { id: p.requestId, resend: true }, 'resend', 'הבקשה נשלחה שוב לגורם המאשר')
    setResendAsk(false)
    if (d) {
      if (d.attachmentSkipped) toast.error('המסמכים היו גדולים מדי ולא צורפו. המכתב נשלח בלעדיהם.')
      await load(); router.refresh()
    }
  }
  const remind = async () => {
    if (await post('/api/admin/financial-aid/send', { id: p.requestId, remind: true }, 'remind', 'התזכורת נשלחה')) { await load(); router.refresh() }
  }
  const sendFollowup = async () => {
    if (!mgrText.trim()) return
    if (await post('/api/admin/financial-aid/send', { id: p.requestId, followup: mgrText, docUrls: mgrDocs }, 'followup', 'ההודעה נשלחה למנהל')) {
      setMgrText(''); setMgrDocs([]); setShowDocPick(false); await load()
    }
  }
  const sendToApplicant = async () => {
    if (!appText.trim()) return
    let files: { name: string; type: string; b64: string }[] = []
    try { files = await Promise.all(appFiles.map(async f => ({ name: f.name, type: f.type, b64: await toB64(f) }))) } catch { toast.error('קריאת הקובץ נכשלה'); return }
    if (await post(base, { message: appText, files }, 'app', 'ההודעה נשלחה למבקש')) {
      setAppText(''); setAppFiles([]); await load(); router.refresh()
    }
  }
  const addDoc = async (f: StoredFile) => {
    if (await post(base, { addDoc: { url: f.url, name: f.filename } }, `doc-${f.url}`, 'נוסף למסמכי הבקשה')) {
      setAddedDocs(s => [...s, f.url]); router.refresh()
    }
  }
  // חלון באמצע המסך: המייל שיישלח למבקש, ואז שמירת ההחלטה ושליחה
  const openDecision = async (approved: boolean, amount: number | null, currency: AidCurrency = 'ILS', withNote = '') => {
    const d = await post('/api/admin/financial-aid/decide', { id: p.requestId, status: approved ? 'approved' : 'rejected', amount, currency, note: withNote, preview: true }, 'preview')
    if (d) setDlg({ approved, amount, currency, subject: d.subject, html: d.html })
  }
  const confirmDecision = async () => {
    if (!dlg) return
    const d = await post('/api/admin/financial-aid/decide', { id: p.requestId, status: dlg.approved ? 'approved' : 'rejected', amount: dlg.amount, currency: dlg.currency, note: dlgNote }, 'decide')
    if (d) {
      toast.success(d.mailed ? 'ההחלטה נשמרה וההודעה נשלחה למבקש' : 'ההחלטה נשמרה (ההודעה למבקש לא נשלחה)')
      setDlg(null); setDlgNote(''); await load(); router.refresh()
    }
  }

  const docSet = new Set(p.docs.map(d => d.url))

  // ── הודעה בשרשור ──
  const bubble = (m: Msg) => {
    const out = m.direction === 'staff'
    const isMgr = m.direction === 'manager'
    const files = filesOf(m)
    const long = out && m.channel === 'manager' && m.body.length > 400
    const expanded = openLetters[m.id]
    // 18.12.2026: הודעה יוצאת מוצגת בשם "המזכירות", לא בשם איש הצוות ששלח
    const who = out ? 'המזכירות' : isMgr ? 'הגורם המאשר' : (m.sender_name || p.applicantName || 'המבקש')
    const what = out ? (m.channel === 'manager' ? (long ? `נשלח לגורם המאשר${files.length ? ` · ${files.length} קבצים` : ''}` : 'נשלח למנהל') : 'נשלח במייל') : 'השיב'
    return (
      <div key={m.id} className={`max-w-[88%] rounded-md border border-[#E2DDD2] ${out ? 'self-start border-s-[3px] bg-white' : 'self-end border-e-[3px]'}`}
        style={out ? { borderInlineStartColor: NAVY } : { borderInlineEndColor: isMgr ? MGR : APP, background: isMgr ? MGR_SOFT : APP_SOFT }}>
        <div className="flex items-baseline gap-2 px-3 pt-2 text-xs text-slate-500">
          <b className="text-[13px] text-slate-900">{who}</b><span>{what}</span><span className="ms-auto tabular-nums">{fmt(m.created_at)}</span>
        </div>
        <div className={`whitespace-pre-wrap px-3 pb-3 pt-1 text-[15px] leading-relaxed text-slate-800 ${long && !expanded ? 'max-h-[66px] overflow-hidden [mask-image:linear-gradient(#000_50%,transparent)]' : ''}`}>{m.body}</div>
        {long && (
          <button type="button" onClick={() => setOpenLetters(s => ({ ...s, [m.id]: !expanded }))} className="px-3 pb-2 text-xs font-bold" style={{ color: NAVY }}>
            {expanded ? 'צמצום' : 'הצגת המכתב המלא'}
          </button>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pb-3">
            {files.map(f => <FileChip key={f.url} f={f} />)}
          </div>
        )}
        {!out && canEdit && files.some(f => !docSet.has(f.url)) && (
          <div className="flex flex-wrap gap-2 px-3 pb-3">
            {files.filter(f => !docSet.has(f.url)).map(f => addedDocs.includes(f.url)
              ? <span key={f.url} className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: APP }}><Check size={13} /> {f.filename} נוסף למסמכי הבקשה</span>
              : <button key={f.url} type="button" disabled={busy === `doc-${f.url}`} onClick={() => addDoc(f)}
                  className="min-h-9 rounded-md border border-[#E2DDD2] bg-[#FFFDF9] px-3 text-[13px] font-bold text-slate-800 hover:bg-[#EFECE5] disabled:opacity-50">
                  + הוספה למסמכי הבקשה{files.length > 1 ? ` · ${f.filename}` : ''}
                </button>)}
          </div>
        )}
      </div>
    )
  }

  const thread = (list: Msg[], sys?: string) => {
    const firstUnread = list.findIndex(m => m.direction !== 'staff' && !m.is_read)
    return (
      <div className="flex flex-col gap-3">
        {sys && <div className="self-center rounded-full bg-[#EFECE5] px-3 py-0.5 text-xs text-slate-500">{sys}</div>}
        {list.map((m, i) => (
          <div key={m.id} className="contents">
            {i === firstUnread && (
              <div className="flex items-center gap-2 text-xs font-bold" style={{ color: APP }}>
                <span className="h-px flex-1 opacity-40" style={{ background: APP }} />חדש<span className="h-px flex-1 opacity-40" style={{ background: APP }} />
              </div>
            )}
            {bubble(m)}
          </div>
        ))}
      </div>
    )
  }

  const tabBtn = (c: Channel, title: string, sub: string, color: string, unread: number) => (
    <button key={c} type="button" role="tab" aria-selected={tab === c} onClick={() => setTab(c)}
      className="-mb-px min-h-14 flex-1 border-b-[3px] px-4 py-2.5 text-start sm:flex-none"
      style={{ borderBottomColor: tab === c ? color : 'transparent' }}>
      <span className={`flex items-center gap-2 text-[15px] font-bold ${tab === c ? 'text-slate-900' : 'text-slate-500'}`}>
        <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />{title}
        {unread > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-extrabold text-white" style={{ background: color }}>{unread}</span>}
      </span>
      <span className="hidden text-xs text-slate-500 sm:block">{sub}</span>
    </button>
  )

  const mgrSub = open ? 'טרם נשלח'
    : waiting ? `נשלח ${fmt(p.sentAt)} · ממתין לתשובה`
    : answered ? (parsed.decision === 'approved' && parsed.amount ? `המנהל ענה: מאושר ${money(parsed.amount, parsed.currency)}` : parsed.decision === 'rejected' ? 'המנהל ענה: לא מאושר' : 'המנהל ענה')
    : p.status === 'approved' ? `אושר ${money(p.amount, p.currency)}` : p.status === 'rejected' ? 'לא אושר' : ''
  const appUnread = unreadOf(app)
  const appSub = appUnread ? `${AID_FROM_EMAIL} · תשובה חדשה` : AID_FROM_EMAIL

  // שורת פרטי הבנק מודגשת בתצוגת המכתב
  const letterLines = (text: string) => text.split('\n').map((l, i) => (
    <span key={i} className={l.startsWith('פרטי חשבון') ? 'bg-[#FFF7E0] outline-dashed outline-1 outline-[#C9A54A]' : l === '--' || /^לתשובה משיבים|^נכד|^לא נכד|^הערת המזכירות/.test(l) ? 'text-slate-500' : ''}>{l}{'\n'}</span>
  ))

  return (
    <div className="min-w-0">
      <div role="tablist" className="mb-4 flex border-b border-[#E2DDD2]">
        {tabBtn('manager', 'הגורם המאשר', mgrSub, MGR, unreadOf(mgr))}
        {tabBtn('applicant', 'מגיש הבקשה', appSub, APP, appUnread)}
      </div>

      {loading ? <Loader2 size={18} className="mx-auto my-8 animate-spin text-slate-400" /> : tab === 'manager' ? (
        <section className="rounded-xl border border-[#E2DDD2] bg-[#FFFDF9]">
          <div className="flex items-center gap-3 border-b border-[#E2DDD2] px-4 py-3 text-[13px] text-slate-500">
            <span>שרשור עם</span><b className="text-slate-900">הגורם המאשר</b>
            {(p.decisionEmail || preview?.to) && <span className="ms-auto" dir="ltr">{p.decisionEmail || preview?.to}</span>}
          </div>
          <div className="flex flex-col gap-3 p-4">
            {/* 1 · לפני שליחה: המכתב בדיוק כפי שייצא */}
            {open && (
              <>
                <p className="text-[13px] text-slate-500">כך ייראה המייל אצל הגורם המאשר. מכתב רגיל, בלי עיצוב ובלי לוגו. <span className="bg-[#FFF7E0] px-1">פרטי הבנק</span> והמסמכים נכנסים אוטומטית.</p>
                {!preview ? <Loader2 size={18} className="mx-auto animate-spin text-slate-400" /> : (
                  <div className="overflow-hidden rounded-md border border-[#E2DDD2] bg-white">
                    <div className="grid grid-cols-[56px_1fr] gap-x-3 gap-y-0.5 border-b border-[#E2DDD2] bg-[#EFECE5] px-4 py-3 text-[13px]">
                      <span className="text-slate-500">מאת</span><span>{preview.fromName}</span>
                      <span className="text-slate-500">אל</span><span dir="ltr" className="text-end">{preview.to || <b className="text-red-700">לא הוגדר מייל המנהל</b>}</span>
                      <span className="text-slate-500">נושא</span><span>{preview.subject}</span>
                    </div>
                    <div className="whitespace-pre-wrap px-4 pb-5 pt-4 text-sm leading-7 text-[#202124]">{letterLines(preview.text)}</div>
                    {preview.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 border-t border-[#E2DDD2] px-4 py-3">
                        {preview.attachments.map(a => <FileChip key={a.url} f={a} />)}
                      </div>
                    )}
                  </div>
                )}
                {canEdit && (
                  <>
                    <details>
                      <summary className="cursor-pointer text-[13px] font-bold" style={{ color: NAVY }}>+ הוספת שורה אישית למנהל (רשות)</summary>
                      <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="למשל: משפחה מוכרת לנו, ממליץ בחום"
                        className="mt-2 w-full rounded-md border border-[#E2DDD2] p-2 text-sm" />
                      <p className="text-xs text-slate-500">השורה נכנסת מתחת לקו, יחד עם ההסבר למנהל איך לענות.</p>
                    </details>
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" onClick={sendToManager} disabled={busy === 'send' || !preview?.to}
                        className="inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-[13px] font-bold text-white transition active:scale-[.98] disabled:opacity-50" style={{ background: NAVY }}>
                        {busy === 'send' && <Loader2 size={15} className="animate-spin" />} שליחה לגורם המאשר ←
                      </button>
                      <span className="text-[13px] text-slate-500">התשובה של המנהל תיכנס לכאן אוטומטית</span>
                    </div>
                  </>
                )}
              </>
            )}

            {/* 2 · ממתין לתשובה */}
            {waiting && (
              <div className="flex flex-wrap items-center gap-3 rounded-md px-4 py-3 text-[13px]" style={{ background: MGR_SOFT, color: MGR }}>
                <span>⏳ <b>ממתין לתשובת המנהל</b> · נשלח {fmt(p.sentAt)}</span>
                {canEdit && !resendAsk && <span className="ms-auto flex flex-wrap gap-2">
                  <button type="button" onClick={() => setResendAsk(true)} disabled={!!busy} className="min-h-9 rounded-md border border-[#E2DDD2] bg-[#FFFDF9] px-3 font-bold text-slate-800 hover:bg-[#EFECE5] disabled:opacity-50">
                    שליחה מחדש לגורם המאשר
                  </button>
                  <button type="button" onClick={remind} disabled={!!busy} className="min-h-9 rounded-md border border-[#E2DDD2] bg-[#FFFDF9] px-3 font-bold text-slate-800 hover:bg-[#EFECE5] disabled:opacity-50">
                    {busy === 'remind' ? 'שולח…' : 'שליחת תזכורת'}
                  </button>
                </span>}
                {canEdit && resendAsk && <span className="ms-auto flex flex-wrap items-center gap-2">
                  <span className="font-bold">לשלוח שוב את הבקשה המלאה עם המסמכים?</span>
                  <button type="button" onClick={resend} disabled={busy === 'resend'} className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 font-bold text-white disabled:opacity-50" style={{ background: NAVY }}>
                    {busy === 'resend' && <Loader2 size={14} className="animate-spin" />} כן, לשלוח שוב
                  </button>
                  <button type="button" onClick={() => setResendAsk(false)} disabled={busy === 'resend'} className="min-h-9 rounded-md border border-[#E2DDD2] bg-[#FFFDF9] px-3 font-bold text-slate-800 hover:bg-[#EFECE5]">ביטול</button>
                </span>}
              </div>
            )}

            {/* 3 · המנהל ענה: זיהוי ההחלטה */}
            {answered && canEdit && (
              <div className={`grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 rounded-xl border p-4 ${parsed.decision === 'rejected' ? 'border-red-200 bg-red-50' : 'border-[#B9D8C2] bg-[#E4F2E8]'}`}>
                {parsed.decision === 'approved' && parsed.amount ? (
                  <>
                    <div className="row-span-2 text-4xl font-black leading-none tracking-tight text-[#1E6B3A] tabular-nums">{parsed.amount.toLocaleString('en-US')}<small className="text-xl font-bold"> {currencySymbol(parsed.currency)}</small></div>
                    <div className="text-[13px] font-bold text-[#1E6B3A]">זוהה בתשובת המנהל: מאושר{parsed.currency === 'USD' ? ' · בדולרים' : ''}</div>
                    <div className="text-[13px] text-slate-800">{p.requested ? `מבוקש ${money(p.requested)} · ` : ''}אושר {money(parsed.amount, parsed.currency)}</div>
                  </>
                ) : parsed.decision === 'rejected' ? (
                  <div className="col-span-2 text-[15px] font-bold text-red-800">זוהה בתשובת המנהל: לא מאושר</div>
                ) : (
                  <div className="col-span-2 text-[13px] text-slate-800"><b>המנהל ענה, אבל לא זוהה סכום.</b> מזינים את ההחלטה ידנית.</div>
                )}
                <div className="col-span-2 mt-2 flex flex-wrap items-center gap-2">
                  {parsed.decision === 'approved' && parsed.amount && !manual && (
                    <button type="button" onClick={() => setApprove({ amount: parsed.amount, currency: parsed.currency })} disabled={!!busy}
                      className="min-h-11 rounded-md bg-[#1E6B3A] px-4 text-[13px] font-bold text-white transition active:scale-[.98] disabled:opacity-50">
                      אישור על {money(parsed.amount, parsed.currency)} ושליחת הודעה למבקש
                    </button>
                  )}
                  {parsed.decision === 'rejected' && !manual && (
                    <button type="button" onClick={() => openDecision(false, null)} disabled={!!busy}
                      className="min-h-11 rounded-md bg-red-700 px-4 text-[13px] font-bold text-white disabled:opacity-50">דחייה ושליחת הודעה למבקש</button>
                  )}
                  {(manual || !(parsed.decision === 'rejected' || (parsed.decision === 'approved' && parsed.amount))) ? (
                    <>
                      <input type="number" min="1" value={manualAmount} onChange={e => setManualAmount(e.target.value)} placeholder="סכום מאושר"
                        className="min-h-11 w-36 rounded-md border border-[#E2DDD2] bg-white px-3 text-sm" />
                      <div role="radiogroup" aria-label="מטבע" className="inline-flex overflow-hidden rounded-md border border-[#E2DDD2] bg-white">
                        {(['ILS', 'USD'] as const).map(c => {
                          const on = (manualCur ?? parsed.currency) === c
                          return (
                            <button key={c} type="button" role="radio" aria-checked={on} onClick={() => setManualCur(c)}
                              className={`min-h-11 min-w-11 px-3 text-[15px] font-bold ${on ? 'bg-[#1B3256] text-white' : 'text-slate-600 hover:bg-[#EFECE5]'}`}>
                              {currencySymbol(c)}
                            </button>
                          )
                        })}
                      </div>
                      <button type="button" disabled={!(Number(manualAmount) > 0) || !!busy} onClick={() => setApprove({ amount: Math.round(Number(manualAmount)), currency: manualCur ?? parsed.currency })}
                        className="min-h-11 rounded-md bg-[#1E6B3A] px-4 text-[13px] font-bold text-white disabled:opacity-40">אישור בסכום הזה</button>
                      <button type="button" disabled={!!busy} onClick={() => openDecision(false, null)}
                        className="min-h-11 rounded-md border border-red-200 bg-white px-4 text-[13px] font-bold text-red-700">לא מאושר</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setManual(true)} className="min-h-11 px-2 text-[13px] text-slate-500 hover:text-slate-800">הסכום שגוי? הזנה ידנית</button>
                  )}
                </div>
              </div>
            )}

            {p.status === 'approved' && (
              <div className="rounded-md bg-[#E4F2E8] px-4 py-3 text-[13px] text-[#1E6B3A]">✓ <b>הבקשה אושרה על {money(p.amount, p.currency)}</b></div>
            )}
            {p.status === 'rejected' && (
              <div className="rounded-md bg-red-50 px-4 py-3 text-[13px] text-red-800"><b>הבקשה לא אושרה</b></div>
            )}

            {/* בקשה שנשלחה לפני שהשרשור נוסף: התשובה נשמרה רק בשדה הישן */}
            {sent && mgr.length === 0 && (
              <p className="text-xs text-slate-500">המכתב נשלח {p.sentAt ? `ב-${fmt(p.sentAt)} ` : ''}לפני שנוסף השרשור, ולכן הוא לא מוצג כאן. תשובות חדשות יופיעו כאן.</p>
            )}
            {mgr.length === 0 && p.decisionReply && (
              bubble({ id: 'legacy', channel: 'manager', direction: 'manager', body: p.decisionReply, created_at: p.decisionRepliedAt || p.sentAt || p.createdAt, is_read: true })
            )}
            {thread(mgr)}
          </div>

          {/* כתיבה למנהל באותו שרשור */}
          {canEdit && !!p.decisionEmail && (
            <div className="flex flex-col gap-2 border-t border-[#E2DDD2] p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">כתיבה למנהל באותו שרשור · יוצא בשם <span className="rounded-full border border-[#E2DDD2] bg-[#EFECE5] px-2.5 py-0.5 text-slate-800">מחלקת סיוע</span></div>
              <textarea value={mgrText} onChange={e => setMgrText(e.target.value)} rows={3} placeholder="למשל: הוספתי עכשיו דף בנק מעודכן שהמבקש שלח. מצורף."
                className="min-h-24 w-full resize-y rounded-md border border-[#E2DDD2] bg-white p-3 text-[15px]" />
              {showDocPick && (
                <div className="flex flex-col gap-1.5 rounded-md border border-[#E2DDD2] bg-white p-3 text-[13px]">
                  {p.docs.length === 0 && <span className="text-slate-500">אין מסמכים בבקשה.</span>}
                  {p.docs.map(d => (
                    <label key={d.url} className="flex items-center gap-2">
                      <input type="checkbox" checked={mgrDocs.includes(d.url)} onChange={e => setMgrDocs(s => e.target.checked ? [...s, d.url] : s.filter(u => u !== d.url))} />{d.label}
                    </label>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowDocPick(v => !v)} className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[13px] font-bold text-slate-500 hover:text-slate-800">
                  <Paperclip size={14} /> צירוף מסמך מהבקשה{mgrDocs.length ? ` (${mgrDocs.length})` : ''}
                </button>
                <button type="button" onClick={sendFollowup} disabled={busy === 'followup' || !mgrText.trim()}
                  className="ms-auto inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-[13px] font-bold text-white disabled:opacity-50" style={{ background: NAVY }}>
                  {busy === 'followup' && <Loader2 size={15} className="animate-spin" />} שליחה למנהל
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-xl border border-[#E2DDD2] bg-[#FFFDF9]">
          <div className="flex items-center gap-3 border-b border-[#E2DDD2] px-4 py-3 text-[13px] text-slate-500">
            <span>שרשור עם</span><b className="text-slate-900">{p.applicantName || 'המבקש'}</b>
            {p.applicantEmail && <span className="ms-auto" dir="ltr">{p.applicantEmail}</span>}
          </div>
          <div className="p-4">
            {thread(app, `הבקשה הוגשה${p.requestNo ? ` (מס׳ ${p.requestNo})` : ''} · ${fmt(p.createdAt)}`)}
            {app.length === 0 && <p className="mt-3 text-center text-[13px] text-slate-500">עוד אין הודעות. הודעה שתישלח כאן תגיע למבקש במייל מ-{AID_FROM_EMAIL}, והתשובה שלו תופיע כאן.</p>}
          </div>
          {canEdit && (
            <div className="flex flex-col gap-2 border-t border-[#E2DDD2] p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">יוצא מ- <span dir="ltr" className="rounded-full border border-[#E2DDD2] bg-[#EFECE5] px-2.5 py-0.5 text-slate-800">{AID_FROM_EMAIL}</span> · התשובה שלו תיכנס לכאן</div>
              <div className="flex flex-wrap gap-1.5">
                {templates.map(t => (
                  <button key={t.label} type="button" onClick={() => setAppText(cur => appendTemplate(cur, t.text))} title={t.text}
                    className="min-h-8 rounded-full border border-[#E2DDD2] bg-[#FFFDF9] px-3 text-xs text-slate-800 hover:bg-[#EFECE5]">{t.label}</button>
                ))}
                <button type="button" onClick={() => setTplEdit('new')}
                  className="min-h-8 rounded-full border border-dashed border-[#B9B2A2] px-3 text-xs font-bold hover:bg-[#EFECE5]" style={{ color: NAVY }}>+ תבנית חדשה</button>
                {templates.length > 0 && <button type="button" onClick={() => setTplEdit('edit')} aria-label="עריכת התבניות" title="עריכה ומחיקה של תבניות"
                  className="min-h-8 rounded-full px-2.5 text-xs text-slate-500 hover:bg-[#EFECE5] hover:text-slate-800">✎ עריכה</button>}
                {tplEdit && createPortal(
                  <AidTemplatesDialog initial={templates} startNew={tplEdit === 'new'} onClose={() => setTplEdit(null)}
                    onSaved={t => { setTemplates(t); setTplEdit(null); toast.success('התבניות נשמרו') }} />, document.body)}
              </div>
              <textarea value={appText} onChange={e => setAppText(e.target.value)} rows={3} disabled={!p.applicantEmail}
                placeholder={p.applicantEmail ? 'כתיבת הודעה למבקש…' : 'אין כתובת מייל למבקש, אי אפשר לשלוח.'}
                className="min-h-24 w-full resize-y rounded-md border border-[#E2DDD2] bg-white p-3 text-[15px]" />
              {appFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {appFiles.map((f, i) => (
                    <span key={i} className="inline-flex items-center gap-1.5 rounded-md border border-[#E2DDD2] bg-white px-2 py-1 text-[13px]">
                      {f.name}<button type="button" aria-label="הסרת הקובץ" onClick={() => setAppFiles(s => s.filter((_, j) => j !== i))}><X size={13} /></button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input ref={fileRef} type="file" multiple hidden onChange={e => { const fs = Array.from(e.target.files ?? []); setAppFiles(s => [...s, ...fs].slice(0, 5)); e.target.value = '' }} />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={!p.applicantEmail}
                  className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[13px] font-bold text-slate-500 hover:text-slate-800 disabled:opacity-40"><Paperclip size={14} /> צירוף קובץ</button>
                <button type="button" onClick={sendToApplicant} disabled={busy === 'app' || !appText.trim() || !p.applicantEmail}
                  className="ms-auto inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-[13px] font-bold text-white disabled:opacity-50" style={{ background: NAVY }}>
                  {busy === 'app' && <Loader2 size={15} className="animate-spin" />} שליחה למבקש
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {approve && (
        <AidApproveDialog requestId={p.requestId} requestNo={p.requestNo ?? null} applicantName={p.applicantName}
          applicantEmail={p.applicantEmail ?? null} createdAt={p.createdAt}
          initialAmount={approve.amount} initialCurrency={approve.currency} managerReply={p.decisionReply ?? null}
          onClose={() => setApprove(null)} onDone={async () => { setApprove(null); await load(); router.refresh() }} />
      )}

      {/* חלון באמצע עם טשטוש: המייל שיישלח למבקש */}
      {dlg && (
        <div role="dialog" aria-modal="true" aria-labelledby="aid-dlg-t" onClick={e => { if (e.target === e.currentTarget) setDlg(null) }}
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/35 p-4 backdrop-blur-md">
          <div className="max-h-[90vh] w-full max-w-[600px] overflow-auto rounded-xl border border-[#E2DDD2] bg-[#FFFDF9] shadow-2xl">
            <h2 id="aid-dlg-t" className="border-b border-[#E2DDD2] px-6 py-4 text-[17px] font-extrabold">
              {dlg.approved ? `אישור על ${money(dlg.amount, dlg.currency)} ושליחת הודעה למבקש` : 'דחייה ושליחת הודעה למבקש'}
            </h2>
            <div className="px-6 py-4">
              <div className="mb-2 grid grid-cols-[56px_1fr] gap-y-0.5 text-[13px]">
                <span className="text-slate-500">מאת</span><span dir="ltr" className="text-end">{AID_FROM_EMAIL}</span>
                <span className="text-slate-500">אל</span><span dir="ltr" className="text-end">{p.applicantEmail || '—'}</span>
                <span className="text-slate-500">נושא</span><span>{dlg.subject}</span>
              </div>
              <iframe title="המייל למבקש" srcDoc={dlg.html} sandbox="" className="h-[420px] w-full rounded-md border border-[#E2DDD2] bg-white" />
              <label className="mt-3 block text-[13px] font-bold text-slate-700">הערה למגיש (רשות, תופיע במייל)</label>
              <input value={dlgNote} onChange={e => setDlgNote(e.target.value)} onBlur={() => openDecision(dlg.approved, dlg.amount, dlg.currency, dlgNote)}
                placeholder={dlg.approved ? 'למשל: הסכום יועבר בשני תשלומים' : 'למשל: אם יחול שינוי במצב, אפשר להגיש בקשה חדשה.'}
                className="mt-1 min-h-11 w-full rounded-md border border-[#E2DDD2] bg-white px-3 text-sm" />
              <p className="mt-3 text-[13px] text-slate-500">ההודעה תיכנס לשרשור בלשונית &quot;מגיש הבקשה&quot;, והבקשה תסומן {dlg.approved ? `"אושר · ${money(dlg.amount, dlg.currency)}"` : '"לא אושר"'}.</p>
            </div>
            <div className="flex gap-2 px-6 pb-5">
              <button type="button" onClick={confirmDecision} disabled={busy === 'decide'}
                className={`inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-[13px] font-bold text-white disabled:opacity-50 ${dlg.approved ? 'bg-[#1E6B3A]' : 'bg-red-700'}`}>
                {busy === 'decide' && <Loader2 size={15} className="animate-spin" />} {dlg.approved ? 'אישור ושליחה' : 'דחייה ושליחה'}
              </button>
              <button type="button" onClick={() => setDlg(null)} className="min-h-11 rounded-md border border-[#E2DDD2] px-4 text-[13px] font-bold">ביטול</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
