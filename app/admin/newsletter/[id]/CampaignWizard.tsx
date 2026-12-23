'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Users, FileText, Eye, Send, Loader2, Save, Check, AlertTriangle, Clock, Paperclip, X } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import SegmentBuilder from '@/components/newsletter/SegmentBuilder'
import BlockEditor, { MergeTagPicker, insertAtCursor } from '@/components/newsletter/BlockEditor'
import DateTimePicker from '@/components/newsletter/DateTimePicker'
import type { SegmentDef } from '@/lib/newsletter/segments'
import type { Block } from '@/lib/newsletter/blocks'
import { DEPARTMENTS } from '@/lib/departments'
import { fetchJson } from '@/lib/newsletter/fetchJson'
import { parseAttachments, type CampaignAttachment } from '@/lib/newsletter/attachments'
import { gilyonDesignOf } from '@/lib/newsletter/gilyonMarker'
import MailEditor from '@/app/admin/gilyonot/MailEditor'
import type { IssueView } from '@/app/admin/gilyonot/GilyonotClient'

/** הכותרת של מייל בסגנון הגיליון כשלא נכתבה כותרת (זהה ל-GILYON_DEFAULT_TITLE בשרת) */
const GILYON_TITLE = 'היכל החתם סופר'

type PreviewData = {
  html: string; subject: string; sampleEmail: string | null; index: number; total: number
  attachments?: { name: string; size: number }[]
}

export interface Campaign {
  id: string
  name: string
  subject: string
  preheader: string | null
  from_department: string
  content: Block[]
  content_mode: 'blocks' | 'html'
  raw_html: string | null
  segment: SegmentDef
  status: string
  attachments?: unknown
}

const STEPS = [
  { key: 'audience', label: 'נמענים', icon: Users },
  { key: 'content',  label: 'תוכן',   icon: FileText },
  { key: 'preview',  label: 'תצוגה מקדימה', icon: Eye },
  { key: 'send',     label: 'שליחה',  icon: Send },
] as const

// מעל כמות זו, נדרש לאשר את מספר הנמענים בהקלדה — הגנה משליחה בשוגג
const CONFIRM_THRESHOLD = 500

/** מצב משובץ בלשונית של חלוקת חגים: הקהל נעול לחלוקה, והחזרה היא לרשימת הלשונית. */
export interface EmbeddedMode { distributionId: string; onBack: () => void; onSent: () => void }

export default function CampaignWizard({ campaign: initial, embedded }: { campaign: Campaign; embedded?: EmbeddedMode }) {
  const router = useRouter()
  const toast = useToast()

  const [step, setStep] = useState(0)
  const [c, setC] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  // שורת הנושא — כדי שבורר משתני המיזוג יוכל להזריק לתוכה
  const subjectRef = useRef<HTMLInputElement>(null)

  const patch = useCallback(<K extends keyof Campaign>(key: K, val: Campaign[K]) => {
    setC(prev => ({ ...prev, [key]: val }))
    setDirty(true)
  }, [])

  // ── "בסגנון הגיליון": עורך הגיליון שומר בעצמו את הנושא, הגוף והעיצוב ──
  const gDesign = gilyonDesignOf(c)
  const isGilyon = !!gDesign
  const gilyonSaveRef = useRef<(() => Promise<void>) | null>(null)

  const save = useCallback(async (silent = false) => {
    setSaving(true)
    try {
      // שמירה ממתינה של עורך הגיליון — קודם, כדי שהשלב הבא יראה את הגרסה האחרונה
      if (gilyonSaveRef.current) await gilyonSaveRef.current()
      // ⚠️ בסגנון הגיליון לא שולחים נושא ותוכן מכאן: הם נשמרים מעורך הגיליון,
      // והמצב המקומי כאן ישן ביחס אליו. שליחה שלהם הייתה דורסת את העריכה.
      const contentFields = gilyonDesignOf(c) ? {} : {
        subject: c.subject, content: c.content, content_mode: c.content_mode, raw_html: c.raw_html,
      }
      // ניסיון חוזר אחד: תקלה רגעית בדרך לשרת לא מאבדת את השמירה
      const { ok, data: d } = await fetchJson<{ error?: string }>(`/api/admin/campaigns/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: c.name, preheader: c.preheader,
          from_department: c.from_department,
          ...contentFields,
          segment: c.segment,
        }),
      }, { retries: 1 })
      if (!ok) throw new Error(d.error || 'שמירה נכשלה')
      setDirty(false)
      if (!silent) toast.success('נשמר')
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
      return false
    } finally { setSaving(false) }
  }, [c, toast])

  // שמירה אוטומטית כל 20 שניות אם יש שינויים
  useEffect(() => {
    if (!dirty) return
    const t = setTimeout(() => { void save(true) }, 20000)
    return () => clearTimeout(t)
  }, [dirty, save])

  async function next() {
    await save(true)
    setStep(s => Math.min(s + 1, STEPS.length - 1))
  }

  // מעבר בין העורך הרגיל לעורך בסגנון הגיליון. התוכן לא עובר בין השניים.
  const [switching, setSwitching] = useState(false)
  async function switchStyle(toGilyon: boolean) {
    if (toGilyon === isGilyon) return
    const hasContent = toGilyon
      ? (c.content_mode === 'html' ? !!c.raw_html?.trim() : (c.content ?? []).length > 0)
      : !!c.raw_html?.replace(/<p><br><\/p>/g, '').trim()
    if (hasContent && !confirm('התוכן שכתבתם בעורך הנוכחי לא יעבור לעורך השני. להמשיך?')) return
    setSwitching(true)
    try {
      if (toGilyon) {
        const { ok, data: d } = await fetchJson<{ error?: string; content: Block[]; raw_html: string }>(
          `/api/admin/campaigns/${c.id}/gilyon`,
          { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
        if (!ok) throw new Error(d.error || 'המעבר נכשל')
        setC(prev => ({ ...prev, content: d.content, content_mode: 'html', raw_html: d.raw_html }))
      } else {
        gilyonSaveRef.current = null
        const empty = { content: [] as Block[], content_mode: 'blocks' as const, raw_html: null }
        const { ok, data: d } = await fetchJson<{ error?: string }>(`/api/admin/campaigns/${c.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(empty),
        })
        if (!ok) throw new Error(d.error || 'המעבר נכשל')
        // הנושא נשמר מעורך הגיליון בשרת — מושכים אותו, כדי שהעורך הרגיל יציג אותו
        const { data: fresh } = await fetchJson<{ campaign?: Campaign }>(`/api/admin/campaigns/${c.id}`)
        setC(prev => ({ ...prev, ...empty, subject: fresh.campaign?.subject ?? prev.subject }))
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
    } finally { setSwitching(false) }
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      {embedded ? (
        <button onClick={embedded.onBack}
                className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowRight size={15} /> חזרה לקמפיינים של החלוקה
        </button>
      ) : (
        <Link href="/admin/newsletter"
              className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <ArrowRight size={15} /> חזרה לקמפיינים
        </Link>
      )}

      <div className="mb-5 flex items-start justify-between gap-4">
        <input
          value={c.name}
          onChange={e => patch('name', e.target.value)}
          className="w-full max-w-md rounded-lg border border-transparent bg-transparent px-2 py-1
                     text-2xl font-bold text-slate-800 hover:border-slate-200
                     focus:border-line-strong focus:bg-white focus:outline-none"
        />
        <button
          onClick={() => save()}
          disabled={saving || !dirty}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-xl border border-slate-200
                     bg-white px-3.5 py-2 text-sm font-semibold text-slate-600 transition
                     hover:bg-slate-50 disabled:opacity-40"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : dirty ? <Save size={14} /> : <Check size={14} />}
          {saving ? 'שומר…' : dirty ? 'שמירה' : 'נשמר'}
        </button>
      </div>

      {/* שלבים */}
      <div className="mb-6 flex gap-1.5">
        {STEPS.map((s, i) => {
          const Icon = s.icon
          const active = i === step
          const done = i < step
          return (
            <button
              key={s.key}
              onClick={async () => {
                // עריכה ממתינה בעורך הגיליון נשמרת לפני המעבר, כדי שהתצוגה המקדימה תהיה עדכנית
                if (gilyonSaveRef.current) await gilyonSaveRef.current().catch(() => {})
                setStep(i)
              }}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5
                          text-sm font-semibold transition ${
                active ? 'border-navy-soft bg-sand text-navy-dark'
                : done ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50'
              }`}
            >
              {done ? <Check size={15} /> : <Icon size={15} />}
              <span className="hidden sm:inline">{s.label}</span>
            </button>
          )
        })}
      </div>

      {/* שלב 1 — נמענים */}
      {step === 0 && (
        <SegmentBuilder value={c.segment ?? {}} onChange={v => patch('segment', v)}
                        lockedDistributionId={embedded?.distributionId} />
      )}

      {/* שלב 2 — תוכן */}
      {step === 1 && (
        <div className="flex flex-col gap-4">
          <StylePicker isGilyon={isGilyon} busy={switching} onPick={switchStyle} />

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            {!isGilyon && <>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-sm font-semibold text-slate-700">
                שורת נושא <span className="font-normal text-rose-500">*</span>
              </label>
              {/* הזרקת משתנה מיזוג ישירות לשורת הנושא */}
              <MergeTagPicker
                hint="המשתנה יתווסף במקום הסמן בשורת הנושא"
                onPick={t => insertAtCursor(subjectRef.current, `{{${t}}}`)}
              />
            </div>
            <input
              ref={subjectRef}
              value={c.subject}
              onChange={e => patch('subject', e.target.value)}
              placeholder="למשל: {{שם_משפחה}}, עדכון חשוב לקראת החג"
              className="mb-4 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm
                         focus:border-gold focus:outline-none focus:ring-2 focus:ring-line"
            />
            </>}

            <label className="mb-1.5 block text-sm font-semibold text-slate-700">
              טקסט מקדים <span className="font-normal text-slate-400">(מוצג לצד הנושא בתיבת הדואר)</span>
            </label>
            <input
              value={c.preheader ?? ''}
              onChange={e => patch('preheader', e.target.value)}
              className="mb-4 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm
                         focus:border-gold focus:outline-none focus:ring-2 focus:ring-line"
            />

            <label className="mb-1.5 block text-sm font-semibold text-slate-700">נשלח מטעם</label>
            <select
              value={c.from_department}
              onChange={e => patch('from_department', e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm
                         focus:border-gold focus:outline-none focus:ring-2 focus:ring-line"
            >
              {Object.values(DEPARTMENTS).map(d => (
                <option key={d.key} value={d.key}>{d.label} · {d.email}</option>
              ))}
            </select>
          </div>

          {/* הקבצים נשמרים בשרת מיד; כאן רק מעדכנים את המצב המקומי, בלי לסמן "לא נשמר" */}
          <AttachmentsCard campaignId={c.id} initial={c.attachments}
                           onChange={a => setC(prev => ({ ...prev, attachments: a }))} />

          {!isGilyon && <BlockEditor
            blocks={c.content ?? []}
            onChange={b => patch('content', b)}
            mode={c.content_mode}
            onModeChange={m => patch('content_mode', m)}
            rawHtml={c.raw_html ?? ''}
            onRawHtmlChange={h => patch('raw_html', h)}
          />}
        </div>
      )}

      {/* עורך הגיליון — נשאר טעון גם בשלבים האחרים (מוסתר), כדי שהעריכה לא תאבד במעבר בין שלבים */}
      {isGilyon && (
        <div className={step === 1 ? 'mt-4 rounded-2xl border border-slate-200 bg-white' : 'hidden'}>
          <MailEditor
            key={c.id}
            base={`/api/admin/campaigns/${c.id}/gilyon`}
            issue={{
              id: c.id, title: GILYON_TITLE, parasha: '', subject: c.subject,
              intro: null, body_html: c.raw_html, design: gDesign,
            } as unknown as IssueView}
            saveRef={gilyonSaveRef}
            options={{
              uploadUrl: '/api/admin/newsletter/upload',
              autoTemplate: false,
              showDownloadOption: false,
              showFileElement: false,
              titleHint: `ריק = "${GILYON_TITLE}"`,
              subHint: 'ריק = בלי כותרת משנה',
            }}
          />
        </div>
      )}

      {/* שלב 3 — תצוגה מקדימה */}
      {step === 2 && <PreviewStep campaignId={c.id} onSave={() => save(true)} dirty={dirty} />}

      {/* שלב 4 — שליחה */}
      {step === 3 && (
        <SendStep
          campaignId={c.id}
          onSave={() => save(true)}
          onSent={() => (embedded ? embedded.onSent() : router.refresh())}
        />
      )}

      {/* ניווט */}
      <div className="mt-6 flex justify-between">
        <button
          onClick={() => setStep(s => Math.max(s - 1, 0))}
          disabled={step === 0}
          className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold
                     text-slate-600 transition hover:bg-slate-50 disabled:opacity-30"
        >
          הקודם
        </button>
        {step < STEPS.length - 1 && (
          <button
            onClick={next}
            className="rounded-xl bg-navy px-6 py-2.5 text-sm font-bold text-white
                       transition hover:bg-navy-dark"
          >
            הבא
          </button>
        )}
      </div>
    </div>
  )
}

// ── בחירת העורך: בסגנון הגיליון או העורך הרגיל ──
function StylePicker({ isGilyon, busy, onPick }: { isGilyon: boolean; busy: boolean; onPick: (gilyon: boolean) => void }) {
  const opts = [
    { gilyon: true, title: 'עיצוב כמו בגיליון', text: 'אותו עורך ואותו מראה של הגיליון השבועי: כותרת עם לוגו, כפתורים, תמונות ותצוגה חיה' },
    { gilyon: false, title: 'העורך הרגיל', text: 'בלוקים של הניוזלטר, עם משתני מיזוג אישיים' },
  ]
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-700">איך לעצב את המייל?</h3>
        {busy && <Loader2 size={14} className="animate-spin text-slate-400" />}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {opts.map(o => {
          const active = o.gilyon === isGilyon
          return (
            <button key={o.title} type="button" disabled={busy} onClick={() => onPick(o.gilyon)}
              className={`rounded-xl border p-3 text-right transition disabled:opacity-60 ${
                active ? 'border-navy-soft bg-sand ring-1 ring-line' : 'border-slate-200 hover:bg-slate-50'}`}>
              <div className="text-sm font-bold text-slate-800">{o.title}</div>
              <div className="mt-0.5 text-xs text-slate-500">{o.text}</div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

const fmtSize = (b: number) => b >= 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`

// ── קבצים מצורפים (למשל גיליון PDF) ──
// נשמרים מיד בשרת, בלי לחכות לכפתור השמירה של הקמפיין.
function AttachmentsCard({ campaignId, initial, onChange }: {
  campaignId: string; initial: unknown; onChange: (a: CampaignAttachment[]) => void
}) {
  const toast = useToast()
  const [atts, setAttsState] = useState<CampaignAttachment[]>(() => parseAttachments(initial))
  const setAtts = (a: CampaignAttachment[]) => { setAttsState(a); onChange(a) }
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  async function upload(file: File) {
    setBusy(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch(`/api/admin/campaigns/${campaignId}/attachments`, { method: 'POST', body: form })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'העלאת הקובץ נכשלה')
      setAtts(parseAttachments(d.attachments))
      toast.success('הקובץ צורף')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function remove(path: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/campaigns/${campaignId}/attachments?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'המחיקה נכשלה')
      setAtts(parseAttachments(d.attachments))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
    } finally { setBusy(false) }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <label className="text-sm font-semibold text-slate-700">
          קבצים מצורפים <span className="font-normal text-slate-400">(לא חובה)</span>
        </label>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2
                     text-xs font-bold text-navy-dark transition hover:bg-sand disabled:opacity-40"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />} צירוף קובץ
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f) }}
        />
      </div>
      <p className="mb-3 text-xs text-slate-500">
        PDF, Word או תמונה, עד 25MB לקובץ. הקובץ יצורף לכל מייל שנשלח.
      </p>
      {atts.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {atts.map(a => (
            <li key={a.path} className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
              <Paperclip size={14} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate font-semibold text-slate-700">{a.name}</span>
              <span className="shrink-0 text-xs text-slate-400">{fmtSize(a.size)}</span>
              <button
                type="button"
                onClick={() => remove(a.path)}
                disabled={busy}
                title="הסרת הקובץ"
                className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── תצוגה מקדימה עם נתונים אמיתיים ──
function PreviewStep({ campaignId, onSave, dirty }: {
  campaignId: string; onSave: () => Promise<boolean>; dirty: boolean
}) {
  const toast = useToast()
  const [data, setData] = useState<PreviewData | null>(null)
  const [i, setI] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [testTo, setTestTo] = useState('')
  const [sendingTest, setSendingTest] = useState(false)

  const load = useCallback(async (idx: number) => {
    setLoading(true)
    setLoadError(false)
    try {
      if (dirty) await onSave()
      const { ok, data: d } = await fetchJson<PreviewData>(`/api/admin/campaigns/${campaignId}/preview?i=${idx}`)
      if (ok) setData(d)
      else setLoadError(true)
    } catch { setLoadError(true) }
    finally { setLoading(false) }
  }, [campaignId, dirty, onSave])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(i) }, [i]) // eslint-disable-line react-hooks/exhaustive-deps

  async function sendTest() {
    if (!testTo.includes('@')) { toast.error('כתובת לא תקינה'); return }
    setSendingTest(true)
    try {
      if (dirty && !(await onSave())) return
      const { ok, data: d } = await fetchJson<{ error?: string }>(`/api/admin/campaigns/${campaignId}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: testTo }),
      })
      if (!ok) throw new Error(d.error || 'שליחת הבדיקה נכשלה')
      toast.success(`מייל בדיקה נשלח אל ${testTo}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
    } finally { setSendingTest(false) }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <span className="text-slate-500">תצוגה עבור: </span>
            <strong className="text-slate-800">{data?.sampleEmail ?? 'נמען לדוגמה'}</strong>
            {data && data.total > 1 && (
              <span className="text-xs text-slate-400"> ({i + 1} מתוך {data.total})</span>
            )}
          </div>
          {data && data.total > 1 && (
            <div className="flex gap-1">
              <button onClick={() => setI(x => Math.max(0, x - 1))} disabled={i === 0}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs disabled:opacity-30">
                הקודם
              </button>
              <button onClick={() => setI(x => Math.min(data.total - 1, x + 1))} disabled={i >= data.total - 1}
                      className="rounded-lg border border-slate-200 px-3 py-1 text-xs disabled:opacity-30">
                הבא
              </button>
            </div>
          )}
        </div>

        {data && (
          <div className="mb-3 rounded-xl bg-slate-50 px-4 py-2.5">
            <div className="text-xs text-slate-400">נושא</div>
            <div className="text-sm font-semibold text-slate-800">{data.subject}</div>
            {(data.attachments?.length ?? 0) > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.attachments!.map(a => (
                  <span key={a.name} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600">
                    <Paperclip size={12} className="text-slate-400" /> {a.name} · {fmtSize(a.size)}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {loading ? (
          <div className="py-16 text-center text-slate-400"><Loader2 className="inline animate-spin" /></div>
        ) : loadError ? (
          <div role="alert" className="py-16 text-center">
            <p className="mb-3 text-sm font-semibold text-rose-700">טעינת התצוגה המקדימה נכשלה.</p>
            <button onClick={() => load(i)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
              נסה שוב
            </button>
          </div>
        ) : (
          <iframe
            srcDoc={data?.html ?? ''}
            // 🔴 sandbox (ביקורת אבטחה 07.10): בלעדיו סקריפט בתוכן הדיוור רץ
            // במקור של האתר עם הסשן של מי שצופה — עורך דיוור יכול היה להריץ
            // קוד בשם מנהל. allow-popups: קישורים במייל נפתחים בלשונית חדשה.
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            className="w-full rounded-xl border border-slate-200 bg-white"
            style={{ height: '65vh' }}
            title="תצוגה מקדימה"
          />
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="mb-1 font-bold text-slate-800">מייל בדיקה</h3>
        <p className="mb-3 text-xs text-slate-500">שלח לעצמך כדי לראות איך זה נראה בפועל בתיבת הדואר</p>
        <div className="flex gap-2">
          <input
            type="email"
            value={testTo}
            onChange={e => setTestTo(e.target.value)}
            placeholder="your@email.com"
            className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm
                       focus:border-gold focus:outline-none focus:ring-2 focus:ring-line"
          />
          <button
            onClick={sendTest}
            disabled={sendingTest}
            className="rounded-xl border border-line bg-white px-5 py-2.5 text-sm font-bold
                       text-navy-dark transition hover:bg-sand disabled:opacity-40"
          >
            {sendingTest ? <Loader2 size={15} className="animate-spin" /> : 'שליחת בדיקה'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── שליחה, עם הגנה משליחה בשוגג ──
function SendStep({ campaignId, onSave, onSent }: {
  campaignId: string; onSave: () => Promise<boolean>; onSent: () => void
}) {
  const toast = useToast()
  const [count, setCount] = useState<number | null>(null)
  const [files, setFiles] = useState<{ name: string; size: number }[]>([])
  const [confirmText, setConfirmText] = useState('')
  const [sending, setSending] = useState(false)
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [scheduledAt, setScheduledAt] = useState('')

  useEffect(() => {
    fetchJson<{ total?: number; attachments?: { name: string; size: number }[] }>(`/api/admin/campaigns/${campaignId}/preview`)
      .then(({ data: d }) => { setCount(d.total ?? 0); setFiles(d.attachments ?? []) })
      .catch(() => setCount(0))
  }, [campaignId])

  const needsConfirm = (count ?? 0) >= CONFIRM_THRESHOLD
  const canSend = count !== null && count > 0 &&
    (!needsConfirm || confirmText.trim() === String(count)) &&
    (when === 'now' || Boolean(scheduledAt))

  async function send() {
    setSending(true)
    try {
      // שמירה שנכשלה עוצרת את השליחה: אחרת יוצאת לנמענים הגרסה הקודמת של המייל
      if (!(await onSave())) return
      const { ok, data: d } = await fetchJson<{ error?: string; scheduled?: boolean; scheduledAt: string; moved?: boolean; total: number }>(`/api/admin/campaigns/${campaignId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          when === 'later' ? { scheduledAt: new Date(scheduledAt).toISOString() } : {},
        ),
      })
      if (!ok) throw new Error(d.error || 'שליחה נכשלה')

      if (d.scheduled) {
        const at = new Date(d.scheduledAt).toLocaleString('he-IL', {
          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
        })
        // המערכת לעולם לא שולחת בשבת/חג — אם המועד נדחה, מודיעים למה
        toast.success(d.moved
          ? `המועד נדחה ל-${at} — לא נשלחים מיילים בשבת ובחג`
          : `הקמפיין תוזמן ל-${at}`)
      } else {
        toast.success(`השליחה החלה — ${d.total.toLocaleString('he-IL')} נמענים`)
      }
      onSent()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
      setSending(false)
    }
  }

  // מינימום: עוד 5 דקות מעכשיו
  const minAt = new Date(Date.now() + 5 * 60_000)

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6">
      <h2 className="mb-1 text-lg font-bold text-slate-800">שליחת הקמפיין</h2>
      <p className="mb-5 text-sm text-slate-500">
        השליחה מתבצעת ברקע. אפשר לעצור אותה באמצע בכל רגע.
      </p>

      <div className="mb-5 rounded-2xl border-2 border-gold-soft bg-sand p-5 text-center">
        <div className="mb-1 text-xs font-semibold text-navy">עומד להישלח אל</div>
        <div className="text-4xl font-black text-navy-dark">
          {count === null ? '…' : count.toLocaleString('he-IL')}
        </div>
        <div className="mt-1 text-xs text-navy">נמענים</div>
        {files.length > 0 && (
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {files.map(f => (
              <span key={f.name} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-xs text-slate-600">
                <Paperclip size={12} className="text-slate-400" /> {f.name}
              </span>
            ))}
          </div>
        )}
      </div>

      {files.length > 0 && (count ?? 0) > 0 && (
        <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
          מייל עם קובץ מצורף נשלח אחד-אחד, ולכן השליחה לוקחת כ-{Math.max(1, Math.ceil((count ?? 0) / 100))} דקות.
        </p>
      )}

      {count === 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800">
          <AlertTriangle size={17} className="mt-0.5 flex-shrink-0" />
          <span>אין נמענים בקהל שנבחר. חזור לשלב "נמענים" ושנה את המסננים.</span>
        </div>
      )}

      {/* מתי לשלוח */}
      <div className="mb-4">
        <label className="mb-2 block text-sm font-semibold text-slate-700">מתי לשלוח?</label>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setWhen('now')}
            className={`rounded-xl border p-3 text-right transition ${
              when === 'now'
                ? 'border-navy-soft bg-sand ring-1 ring-line'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-sm font-bold text-slate-800">עכשיו</div>
            <div className="mt-0.5 text-xs text-slate-500">השליחה מתחילה מיד</div>
          </button>
          <button
            type="button"
            onClick={() => setWhen('later')}
            className={`rounded-xl border p-3 text-right transition ${
              when === 'later'
                ? 'border-navy-soft bg-sand ring-1 ring-line'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <div className="text-sm font-bold text-slate-800">במועד מאוחר יותר</div>
            <div className="mt-0.5 text-xs text-slate-500">בחרו תאריך ושעה</div>
          </button>
        </div>

        {when === 'later' && (
          <>
            <DateTimePicker value={scheduledAt} onChange={setScheduledAt} min={minAt} />
            <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
              המערכת <strong>לא שולחת מיילים בשבת ובחג</strong>. אם המועד שתבחרו נופל
              בשבת או ביום טוב, השליחה תידחה אוטומטית ליום החול הבא בשעה 09:00.
            </p>
          </>
        )}
      </div>

      {needsConfirm && (
        <div className="mb-4">
          <label className="mb-1.5 block text-sm font-semibold text-rose-700">
            הקלד <strong>{count?.toLocaleString('he-IL')}</strong> כדי לאשר שליחה לכמות גדולה
          </label>
          <input
            value={confirmText}
            onChange={e => setConfirmText(e.target.value)}
            placeholder={String(count)}
            className="w-full rounded-xl border border-rose-200 px-3.5 py-2.5 text-sm
                       focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100"
          />
        </div>
      )}

      <button
        onClick={send}
        disabled={!canSend || sending}
        className="w-full rounded-xl bg-navy py-3.5 text-sm font-bold text-white transition
                   hover:bg-navy-dark disabled:cursor-not-allowed disabled:opacity-40"
      >
        {sending
          ? <><Loader2 size={16} className="ml-2 inline animate-spin" /> {when === 'later' ? 'מתזמן…' : 'מתחיל שליחה…'}</>
          : when === 'later'
            ? <><Clock size={16} className="ml-2 inline" /> תזמן שליחה</>
            : <><Send size={16} className="ml-2 inline" /> שלח עכשיו</>}
      </button>

      <p className="mt-3 text-center text-xs leading-relaxed text-slate-400">
        כל מייל יכלול קישור הסרה מרשימת התפוצה, כנדרש בחוק.<br/>
        מי שהוסר בעבר לא ייכלל בשליחה.
      </p>
    </div>
  )
}
