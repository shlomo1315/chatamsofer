'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import PdfCanvasView from '@/components/ui/PdfCanvasView'
import { Loader2, FileText, Send, Check, X, Eye, Mail, Square, RefreshCw } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
// שליחת שוברי החגים.
//
// 🔴 תצוגה מקדימה לפני הכול: השובר נשלח לאלפי משפחות, וטעות עיצוב
// שמתגלה אצל הנמענים אי אפשר להחזיר.
//
// ⚠️ נשלח רק למי שבחר מוקד — השובר כולו בנוי סביב המוקד.
// ─────────────────────────────────────────────────────────────────────────────

interface Stats {
  total: number
  registered?: number
  released?: boolean
  withCenter: number
  sendable: number
  alreadySent: number
  noCenter: number
  noEmail: number
}

interface Report {
  sent: number
  failed: number
  skippedNoCenter: number
  skippedNoEmail: number
  skippedAlreadySent: number
  failures: { id: string; email: string; error: string }[]
}

const fmt = (n: number) => new Intl.NumberFormat('he-IL').format(n)

// 🔴 06.12: השליחה לכולם רצה ברקע בשרת — המסך רק מציג את ההתקדמות (כל 4 שניות).
interface Job {
  state: 'running' | 'done' | 'stopped' | 'failed'
  total: number; sent: number; failed: number; skipped: number
  startedAt: string; heartbeat: string; finishedAt?: string | null; error?: string | null
  failures?: { id: string; email: string; error: string }[]
}
interface StatusJob { state: string; done: number; total: number }
const JOB_LABEL: Record<Job['state'], string> = { running: 'שולח עכשיו…', done: 'השליחה הסתיימה', stopped: 'השליחה נעצרה', failed: 'השליחה נכשלה' }

const whenShort = (iso: string) =>
  new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

/** הודעות השגיאה של ספק המייל באנגלית — תרגום קצר למזכירות. המקור המלא נשאר ב-title. */
function friendlyMailError(e: string): string {
  if (/invalid `?to`? field|invalid email|not a valid/i.test(e)) return 'כתובת מייל לא תקינה'
  if (/bounce|mailbox.*(full|unavailable)|does not exist/i.test(e)) return 'התיבה לא קיימת'
  if (/rate limit|too many/i.test(e)) return 'עומס אצל הספק — לנסות שוב'
  return e.length > 40 ? e.slice(0, 40) + '…' : e
}

export default function SendVouchersPanel({ distributionId }: { distributionId: string }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [report, setReport] = useState<Report | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [testMsg, setTestMsg] = useState('')
  // 🔴 הגנה מלחיצה כפולה: ref מתעדכן מיד, בניגוד ל-state שמתעדכן ברינדור הבא.
  const sending = useRef(false)
  const [job, setJob] = useState<Job | null>(null)
  const [running, setRunning] = useState(false)
  const [statusJob, setStatusJob] = useState<StatusJob | null>(null)

  const pollJob = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/holiday-voucher/send?distribution_id=${encodeURIComponent(distributionId)}&job=1`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json() as { job: Job | null; running: boolean; statusJob: StatusJob | null }
      setJob(d.job); setRunning(d.running); setStatusJob(d.statusJob)
    } catch { /* רשת — ננסה שוב בסבב הבא */ }
  }, [distributionId])

  useEffect(() => {
    // setTimeout(0) כמו בשאר המסכים — הכלל set-state-in-effect מסמן קריאה ישירה.
    const first = setTimeout(() => { void pollJob() }, 0)
    const t = setInterval(() => { void pollJob() }, 4000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [pollJob])

  async function post(body: object) {
    const res = await fetch('/api/admin/holiday-voucher/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ distribution_id: distributionId, confirm: true, ...body }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) setErr(d.error ?? 'הפעולה נכשלה')
    void pollJob()
    return res.ok
  }

  async function loadStats(): Promise<Stats | null> {
    const res = await fetch(`/api/admin/holiday-voucher/send?distribution_id=${encodeURIComponent(distributionId)}`,
      { cache: 'no-store' })
    const d = await res.json()
    if (!res.ok) { setErr(d.error ?? 'הבדיקה נכשלה'); return null }
    return d as Stats
  }

  async function check() {
    setBusy(true); setErr(''); setReport(null)
    try { setStats(await loadStats()) } catch { setErr('שגיאת רשת') } finally { setBusy(false) }
  }

  /** הכפתור הייעודי: טוען את מספר הנמענים ופותח חלון אישור. */
  async function openConfirm() {
    setBusy(true); setErr(''); setReport(null)
    try {
      const s = await loadStats()
      if (s) { setStats(s); setTestMsg(''); setConfirmOpen(true) }
    } catch { setErr('שגיאת רשת') } finally { setBusy(false) }
  }

  /** שובר לדוגמה לכתובת של המנהל עצמו. לא מסמן ולא משחרר. */
  async function sendTest() {
    if (sending.current) return
    sending.current = true
    setBusy(true); setErr(''); setTestMsg('')
    try {
      const res = await fetch('/api/admin/holiday-voucher/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ distribution_id: distributionId, confirm: true, test_me: true }),
      })
      const d = await res.json()
      if (!res.ok) { setTestMsg(''); setErr(d.error ?? 'מייל הבדיקה נכשל'); return }
      setTestMsg(`מייל בדיקה נשלח אל ${d.testSentTo}`)
    } catch { setErr('שגיאת רשת') } finally { sending.current = false; setBusy(false) }
  }

  async function send() {
    if (sending.current) return
    sending.current = true
    setBusy(true); setErr(''); setReport(null)
    try {
      const res = await fetch('/api/admin/holiday-voucher/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ distribution_id: distributionId, confirm: true }),
      })
      const d = await res.json()
      setConfirmOpen(false)
      if (!res.ok) { setErr(d.error ?? 'השליחה נכשלה'); return }
      if (d.background) { setStats(null); void pollJob(); return }
      setReport({
        sent: d.sent ?? 0, failed: d.failed ?? 0,
        skippedNoCenter: d.skippedNoCenter ?? 0, skippedNoEmail: d.skippedNoEmail ?? 0,
        skippedAlreadySent: d.skippedAlreadySent ?? 0, failures: d.failures ?? [],
      })
      setStats(null)
    } catch { setConfirmOpen(false); setErr('שגיאת רשת') } finally { sending.current = false; setBusy(false) }
  }

  return (
    <div className="rounded-2xl border-2 border-line bg-sand/50 p-4">
      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-extrabold text-navy-dark">
        <FileText size={15} /> שוברי החלוקה
      </h3>
      <p className="mb-3 text-[11px] text-slate-500">
        השובר כולל את המוקד שנבחר, הכתובת והשעות.
        <strong className="text-slate-700"> נשלח רק למי שבחר מוקד.</strong>
      </p>

      <button type="button" onClick={openConfirm} disabled={busy || running}
        className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-navy px-4 py-3 text-sm font-extrabold text-white hover:bg-navy-dark disabled:opacity-40">
        {busy && !stats ? <Loader2 size={16} className="animate-spin" /> : <Mail size={16} />}
        שלח שוברים לכולם במייל
      </button>

      <div className="flex flex-wrap items-center gap-2">
        {/* 🔴 לראות לפני ששולחים. */}
        {/* ⚠️ חלונית ולא כרטיסייה חדשה — ראו HolidayVoucherSettings.
            עריכת המלל עצמה נמצאת בהגדרות, כי היא כללית לכל החלוקות. */}
        <button type="button" onClick={() => setPreviewOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-white px-3 py-2 text-xs font-bold text-navy-dark hover:bg-sand">
          <Eye size={13} /> תצוגה מקדימה של השובר
        </button>
        <button type="button" onClick={check} disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
          {busy && !stats ? <Loader2 size={13} className="animate-spin" /> : null}
          בדיקה לפני שליחה
        </button>
      </div>

      {job && (() => {
        const interrupted = !running && job.state === 'running'
        const tone = running ? 'sky' : job.state === 'done' && !interrupted ? 'emerald' : 'amber'
        const toneBox = { sky: 'border-sky-200 bg-sky-50/60', emerald: 'border-emerald-200 bg-emerald-50/60', amber: 'border-amber-200 bg-amber-50/60' }[tone]
        const toneIcon = { sky: 'bg-sky-100 text-sky-700', emerald: 'bg-emerald-100 text-emerald-700', amber: 'bg-amber-100 text-amber-700' }[tone]
        const pct = job.total ? Math.round(((job.sent + job.failed) / job.total) * 100) : 100
        const failures = job.failures ?? []
        const tiles = [
          { n: job.sent, l: 'נשלחו בהצלחה', c: 'text-emerald-800' },
          { n: job.failed, l: 'נכשלו', c: job.failed ? 'text-rose-700' : 'text-slate-400' },
          { n: job.skipped, l: 'דולגו', c: 'text-slate-700' },
          { n: job.total, l: 'סה״כ לשליחה', c: 'text-slate-800' },
        ]
        return (
          <div className={`mt-3 overflow-hidden rounded-2xl border ${toneBox}`}>
            {/* כותרת: מצב + שעות */}
            <div className="flex items-start justify-between gap-2 px-4 pt-3.5">
              <div className="flex items-center gap-2.5">
                <span className={`grid size-8 shrink-0 place-items-center rounded-full ${toneIcon}`}>
                  {running ? <Loader2 size={16} className="animate-spin" /> : tone === 'emerald' ? <Check size={16} /> : <X size={16} />}
                </span>
                <div>
                  <p className="text-sm font-extrabold text-slate-800">
                    {running ? JOB_LABEL.running : interrupted ? 'השליחה נקטעה (השרת התחלף) — אפשר להמשיך' : JOB_LABEL[job.state]}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    התחילה {whenShort(job.startedAt)}
                    {job.finishedAt && <> · הסתיימה {whenShort(job.finishedAt)}</>}
                    {running && <> · {pct}%</>}
                  </p>
                </div>
              </div>
              {running && (
                <button type="button" onClick={() => void post({ action: 'stop' })}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50">
                  <Square size={11} /> עצירה
                </button>
              )}
            </div>

            {running && (
              <div className="mx-4 mt-3 h-2 overflow-hidden rounded-full bg-white">
                <div className="h-full rounded-full bg-navy transition-all" style={{ width: `${pct}%` }} />
              </div>
            )}

            {/* מספרים */}
            <dl className="mx-4 mt-3 grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-white text-center sm:grid-cols-4">
              {tiles.map((t, i) => (
                <div key={t.l} className={`px-2 py-2.5 ${i % 2 ? 'border-s border-line' : ''} ${i >= 2 ? 'border-t border-line sm:border-t-0' : ''} ${i === 2 ? 'sm:border-s' : ''}`}>
                  <dd className={`text-xl font-black tabular-nums ${t.c}`}>{fmt(t.n)}</dd>
                  <dt className="text-[11px] text-slate-500">{t.l}</dt>
                </div>
              ))}
            </dl>
            {job.skipped > 0 && (
              <p className="mx-4 mt-1.5 text-[11px] text-slate-500">דולגו = כבר קיבלו קודם, לא בחרו מוקד, או אין כתובת מייל.</p>
            )}
            {job.error && <p className="mx-4 mt-2 text-xs font-semibold text-rose-700">{job.error}</p>}

            {/* כשלים */}
            {!running && failures.length > 0 && (
              <div className="mx-4 mt-3 rounded-xl border border-rose-200 bg-white">
                <p className="border-b border-rose-100 px-3 py-2 text-xs font-extrabold text-rose-800">
                  {fmt(failures.length)} כתובות לא קיבלו — צריך לתקן את המייל בתיק המשפחה
                </p>
                <ul className="max-h-44 divide-y divide-rose-50 overflow-y-auto">
                  {failures.map(f => (
                    <li key={f.id} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                      <span dir="ltr" className="min-w-0 truncate font-mono text-slate-700" title={f.email}>{f.email}</span>
                      <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700" title={f.error}>
                        {friendlyMailError(f.error)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* מעקב מסירה */}
            {!running && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/5 bg-white/60 px-4 py-2.5">
                <button type="button" onClick={() => void post({ action: 'refresh_status' })}
                  disabled={statusJob?.state === 'running'}
                  className="inline-flex items-center gap-1 rounded-lg border border-line-strong bg-white px-2.5 py-1 text-xs font-bold text-navy-dark hover:bg-sand disabled:opacity-50">
                  <RefreshCw size={11} className={statusJob?.state === 'running' ? 'animate-spin' : ''} />
                  {statusJob?.state === 'running' ? `בודק מסירה… ${fmt(statusJob.done)}/${fmt(statusJob.total)}` : 'בדיקת מסירה (נמסר / חזר)'}
                </button>
                <span className="text-[11px] text-slate-500">פתיחות והורדות מתעדכנות לבד בטבלת הנרשמים.</span>
              </div>
            )}
            {running && <div className="h-3.5" />}
          </div>
        )
      })()}

      {stats && (
        <div className="mt-3 rounded-xl border border-line-strong bg-white p-3.5">
          <p className="text-sm text-slate-700">
            יישלחו <strong className="text-navy-dark">{fmt(stats.sendable)}</strong> שוברים
          </p>
          <ul className="my-2 flex flex-col gap-0.5 text-[11px] text-slate-500">
            <li>· {fmt(stats.withCenter)} משפחות בחרו מוקד</li>
            {stats.noCenter > 0 && <li className="text-amber-700">· {fmt(stats.noCenter)} עוד לא בחרו מוקד — לא יקבלו</li>}
            {stats.alreadySent > 0 && <li>· {fmt(stats.alreadySent)} כבר קיבלו ולא יקבלו שוב</li>}
            {stats.noEmail > 0 && (
              <li className="text-amber-700">· {fmt(stats.noEmail)} בלי כתובת מייל — לא יקבלו</li>
            )}
          </ul>

          {stats.sendable > 0 ? (
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setConfirmOpen(true)} disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-xs font-extrabold text-white hover:bg-navy-dark disabled:opacity-40">
                <Send size={13} />
                שלח {fmt(stats.sendable)} שוברים
              </button>
              <button type="button" onClick={() => setStats(null)}
                className="text-xs font-bold text-slate-500 hover:text-slate-700">ביטול</button>
            </div>
          ) : (
            <p className="text-xs font-semibold text-slate-500">אין שוברים לשליחה</p>
          )}
        </div>
      )}

      {previewOpen && (
        <div className="dlg-backdrop "
          onClick={() => setPreviewOpen(false)}>
          <div className="flex h-full max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h4 className="text-sm font-extrabold text-slate-800">תצוגה מקדימה — שובר החלוקה</h4>
              <button type="button" onClick={() => setPreviewOpen(false)}
                className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            {/* 🔴 canvas ולא iframe.
                ⚠️ נטפרי חוסם PDF שנטען ב-iframe ומציג במקומו מסך
                "הקובץ הזה יסונן באופן אוטומטי" — כלומר המנהל אינו רואה
                את השובר כלל. PdfCanvasView מצייר את העמודים בעצמו, וזה
                אותו פתרון שכבר עובד במסמכי המשפחה ובאישור הלידה. */}
            <div className="flex-1 overflow-y-auto bg-slate-100 p-3">
              {/* ⚠️ asData ולא direct: הנתיב דורש סשן צוות ומייצר PDF דינמית.
                  direct מושך application/pdf גולמי — וזה בדיוק סוג התוכן
                  שנטפרי חוסמת, כך שהתצוגה המקדימה נכשלה אצל כל מי שגולש
                  דרך הסינון. ערוץ הנתונים מעביר base64 מעורבל ב-JSON. */}
              <PdfCanvasView key={String(previewOpen)}
                url="/api/admin/holiday-voucher/preview"
                name="שובר החלוקה" asData
                className="mx-auto w-full max-w-2xl" />
            </div>
          </div>
        </div>
      )}

      {confirmOpen && stats && (
        <div className="dlg-backdrop" onClick={() => { if (!busy) setConfirmOpen(false) }}>
          <div role="dialog" aria-modal="true" aria-label="אישור שליחת שוברים"
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h4 className="mb-3 text-base font-extrabold text-slate-800">
              {stats.sendable > 0 ? `לשלוח עכשיו ${fmt(stats.sendable)} שוברים במייל?` : 'אין שוברים לשליחה'}
            </h4>
            <dl className="mb-3 grid grid-cols-2 overflow-hidden rounded-xl border border-line text-center sm:grid-cols-4">
              {[
                { n: stats.registered ?? stats.total, l: 'רשומים', hl: false },
                { n: stats.withCenter, l: 'בחרו מוקד', hl: false },
                { n: stats.sendable, l: 'יקבלו מייל', hl: true },
                { n: stats.noEmail, l: 'בלי מייל, רק באזור האישי', hl: false },
              ].map(c => (
                <div key={c.l} className="border-line px-2 py-2.5 [&:not(:first-child)]:border-s">
                  <dd className={`text-xl font-black tabular-nums ${c.hl ? 'text-emerald-800' : 'text-slate-800'}`}>{fmt(c.n)}</dd>
                  <dt className="text-[11px] text-slate-500">{c.l}</dt>
                </div>
              ))}
            </dl>
            <ul className="mb-4 flex list-disc flex-col gap-0.5 ps-5 text-xs text-slate-600">
              <li>באותו רגע השובר נפתח באזור האישי של {fmt(stats.withCenter)} המשפחות שבחרו מוקד.</li>
              {stats.noCenter > 0 && <li>{fmt(stats.noCenter)} משפחות שלא בחרו מוקד לא יקבלו כלום.</li>}
              <li>כל משפחה מקבלת מייל אישי עם שובר צבעוני ושובר בשחור-לבן.</li>
              <li>השליחה רצה ברקע בשרת (כשעה ל-6,000) — אפשר לסגור את המסך. ההתקדמות מוצגת כאן.</li>
              <li>אי אפשר לבטל שליחת מייל. מי שכבר קיבל לא יקבל פעמיים.</li>
            </ul>
            {testMsg && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">{testMsg}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {stats.sendable > 0 && (
                <button type="button" onClick={send} disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-sm font-extrabold text-white hover:bg-navy-dark disabled:opacity-40">
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  {busy ? 'שולח…' : `שליחת ${fmt(stats.sendable)} שוברים`}
                </button>
              )}
              <button type="button" onClick={sendTest} disabled={busy}
                className="rounded-xl border border-line-strong bg-white px-3 py-2 text-sm font-bold text-navy-dark hover:bg-sand disabled:opacity-40">
                שליחת מייל בדיקה אליי
              </button>
              <button type="button" onClick={() => setConfirmOpen(false)} disabled={busy}
                className="text-sm font-bold text-slate-500 hover:text-slate-700 disabled:opacity-40">ביטול</button>
            </div>
          </div>
        </div>
      )}

      {report && (
        <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
          <p className="mb-1 flex items-center gap-1.5 font-extrabold"><Check size={15} /> דוח שליחה</p>
          <ul className="flex flex-col gap-0.5 text-xs">
            <li>נשלחו: <strong>{fmt(report.sent)}</strong></li>
            <li>נכשלו: <strong>{fmt(report.failed)}</strong></li>
            <li>דולגו, בלי מוקד: <strong>{fmt(report.skippedNoCenter)}</strong></li>
            <li>דולגו, בלי מייל: <strong>{fmt(report.skippedNoEmail)}</strong></li>
            {report.skippedAlreadySent > 0 && <li>דולגו, כבר קיבלו: <strong>{fmt(report.skippedAlreadySent)}</strong></li>}
          </ul>
          {report.failures.length > 0 && (
            <ul className="mt-2 flex flex-col gap-0.5 text-[11px] text-rose-700">
              {report.failures.map(f => <li key={f.id}>{f.email}: {f.error}</li>)}
            </ul>
          )}
        </div>
      )}
      {err && (
        <p className="mt-3 flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          <X size={15} /> {err}
        </p>
      )}
    </div>
  )
}
