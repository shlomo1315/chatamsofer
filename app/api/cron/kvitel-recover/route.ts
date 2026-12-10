// ─────────────────────────────────────────────────────────────────────────────
// החלמה של מיילי k@ (קוויטלעך) שלא נקלטו, בלי סשן מנהל.
//
// שני שלבים (?step=):
//   replay: מיילי k@ ש-Resend קיבל ואף פעם לא נשמרו אצלנו (ה-webhook דחה אותם, למשל חתימת Svix שגויה).
//           כל מייל כזה מורץ מחדש דרך נתיב הקליטה עצמו (/api/webhooks/resend-inbound), עם אירוע שחתום
//           בסוד האמיתי של ה-webhook. לכן הוא נשמר, מנותב ונקלט בדיוק כמו מייל חי, בלי קוד מקביל.
//   sync:   מיילי קוויטל שנשמרו אבל אין להם בקשה (למשל "no-names" לפני #898) נקלטים מחדש, כמו כפתור הסנכרון.
//   transcribe: שאלונים טלפוניים "לבדיקה" שעוד לא תומללו מתומללים ב-ElevenLabs (lib/kvitelTranscribe).
// ברירת מחדל: replay, sync ואז transcribe. ?dry=1 מציג מה יורץ ולא משנה כלום.
//
// ⚠️ אי-כפילות: שמירת המייל לפי message_id (ignoreDuplicates) והבקשה לפי source_ref.
// ⚠️ מוגן ב-CRON_SECRET ונכשל-סגור, כמו שאר נקודות ה-cron. רק מיילי k@ מורצים מחדש, לא תיבות אחרות.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, NextRequest } from 'next/server'
import { Resend } from 'resend'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { getInboundSigningSecret } from '@/lib/resendInboundSecret'
import { signSvixHeaders } from '@/lib/svix'
import { isKvitelMailbox } from '@/lib/kvitelEmail'
import { recipientsFromReceivingGet, type AuditResendItem } from '@/lib/kvitelResendAudit'
import { syncMails } from '@/lib/kvitelMailSync'
import { transcribeOpenQuestionnaires } from '@/lib/kvitelTranscribe'
import { POST as inboundWebhook } from '@/app/api/webhooks/resend-inbound/route'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

const BUDGET_MS = 230_000
const REPLAY_CAP = 40
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

type ResendItem = AuditResendItem & { from?: string; created_at?: string | null }

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'server misconfigured' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const step = sp.get('step')
  const dry = sp.get('dry') === '1'
  const sinceParam = sp.get('since') ?? ''
  const since = ISO_DAY.test(sinceParam) ? `${sinceParam}T00:00:00Z` : '2026-11-01T00:00:00Z'
  const started = Date.now()
  const out: Record<string, unknown> = {}

  const runs = (s: string) => !step || step === s
  if (runs('replay')) out.replay = await replay(db, since, dry, started)
  if (runs('sync') && !dry) {
    const total = { created: 0, noNames: 0, failed: 0, skipped: 0, batches: 0 }
    let before: string | null = sp.get('before')
    let done = false
    while (Date.now() - started < BUDGET_MS) {
      const r = await syncMails(db, before)
      if ('error' in r) { out.syncError = r.error; break }
      total.created += r.created; total.noNames += r.noNames; total.failed += r.failed; total.skipped += r.skipped; total.batches++
      before = r.next
      if (r.done) { done = true; break }
    }
    out.sync = { ...total, done, next: done ? null : before }
  }
  // שאלונים טלפוניים פתוחים שעוד לא תומללו ב-ElevenLabs (נקלטו לפני 10.12, או שהתמלול נכשל בקליטה)
  if (runs('transcribe') && !dry) out.transcribe = await transcribeOpenQuestionnaires(db, { deadline: started + BUDGET_MS })
  console.log('[kvitel-recover]', JSON.stringify(out))
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } })
}

async function replay(db: NonNullable<ReturnType<typeof getServiceClient>>, since: string, dry: boolean, started: number) {
  const key = process.env.RESEND_API_KEY
  if (!key) return { error: 'חסר RESEND_API_KEY' }
  const resend = new Resend(key)

  const items: ResendItem[] = []
  let after: string | undefined
  for (let page = 0; page < 200; page++) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const opts: any = { limit: 100 }
    if (after) opts.after = after
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await (resend.emails as any).receiving.list(opts).catch((e: unknown) => ({ error: String(e) }))
    if (res?.error) return { error: `שליפה מ-Resend נכשלה: ${JSON.stringify(res.error)}`, fetched: items.length }
    const payload = res?.data ?? res
    const list: ResendItem[] = payload?.data ?? []
    items.push(...list.filter(i => !i.created_at || new Date(i.created_at) >= new Date(since)))
    if (!payload?.has_more || !list.length) break
    const oldest = list[list.length - 1]
    if (oldest.created_at && new Date(oldest.created_at) < new Date(since)) break
    after = oldest.id
    if (!after) break
  }

  // מה שכבר שמור אצלנו לא נוגעים בו
  const ids = items.map(i => String(i.message_id ?? '')).filter(Boolean)
  const stored = new Set<string>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('inbound_emails').select('message_id').in('message_id', ids.slice(i, i + 200))
    for (const r of data ?? []) stored.add(String(r.message_id))
  }
  const unstored = items.filter(i => i.message_id && !stored.has(String(i.message_id)))

  // הנמען המקורי נמצא רק בשליפה המלאה
  const k: ResendItem[] = []
  let cursor = 0, fetchFailed = 0
  const worker = async () => {
    while (cursor < unstored.length) {
      const it = unstored[cursor++]
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const got: any = await (resend.emails as any).receiving.get(it.id)
        if (got?.error) { fetchFailed++; continue }
        if (isKvitelMailbox(recipientsFromReceivingGet(got))) k.push(it)
      } catch { fetchFailed++ }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  k.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))

  const summary = {
    fetchedFromResend: items.length, alreadyStored: items.length - unstored.length, unstored: unstored.length, fetchFailed,
    kvitelUnstored: k.length,
    candidates: dry ? k.map(i => ({ id: i.id, at: i.created_at, subject: i.subject })) : undefined,
  }
  if (dry || !k.length) return { ...summary, replayed: 0 }

  const secret = await getInboundSigningSecret() ?? process.env.RESEND_WEBHOOK_SIGNING_SECRET
  if (!secret) return { ...summary, error: 'אין סוד חתימה לאירוע' }

  const results: { id: string; status: number; kvitel?: unknown }[] = []
  for (const it of k.slice(0, REPLAY_CAP)) {
    if (Date.now() - started > BUDGET_MS) break
    const body = JSON.stringify({ type: 'email.received', created_at: it.created_at, data: { ...it, email_id: it.id } })
    const req = new NextRequest(new URL('/api/webhooks/resend-inbound', 'https://chasamsofer.co.il'), {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-kvitel-recover': '1', ...signSvixHeaders(body, secret, `msg_recover_${it.id}`) },
    })
    try {
      const res = await inboundWebhook(req)
      results.push({ id: it.id, status: res.status })
    } catch (e) {
      console.error('[kvitel-recover] replay failed:', it.id, e instanceof Error ? e.message : String(e))
      results.push({ id: it.id, status: 500 })
    }
  }
  return { ...summary, replayed: results.filter(r => r.status < 400).length, failed: results.filter(r => r.status >= 400).length, remaining: Math.max(0, k.length - results.length) }
}
