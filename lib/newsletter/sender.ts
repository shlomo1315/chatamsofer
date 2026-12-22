import { Resend } from 'resend'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { mailFor, type DepartmentKey } from '../departments'
import { applyMerge } from './merge'
import { buildCampaignHtml, type Block } from './blocks'
import { unsubscribeUrl } from '../unsubscribe'
import { addTracking } from './tracking'
import { cleanOutgoingHtml, stripInvisibleChars } from '../emailSanitize'
import { isBlockedForMail } from '../jewishCalendar'
import type { SegmentDef as SegmentDefType } from './segments'
import { attachmentLinks, parseAttachments } from './attachments'
import { buildGilyonCampaignHtml, gilyonDesignOf } from './gilyonStyle'

// ─────────────────────────────────────────────────────────────────────────────
// מנוע השליחה.
//
// Resend מגביל 2 בקשות לשנייה, ו-Batch API שולח עד 100 מיילים בבקשה אחת.
// לולאה נאיבית של אלפי מיילים פשוט תיחסם — לכן: batch + throttle.
//
// חסינות: אם השרת נופל באמצע, ה-worker ממשיך מהשורות שנשארו 'pending'.
// אפס כפילויות (unique index על campaign_id+email), אפס אובדן.
// ─────────────────────────────────────────────────────────────────────────────

const BATCH_SIZE = 100          // תקרת Resend Batch API
const REQUESTS_PER_SEC = 2      // תקרת Resend
const THROTTLE_MS = 1000 / REQUESTS_PER_SEC
const MAX_ATTEMPTS = 3
const MAX_BATCHES_PER_TICK = 20 // ~2,000 מיילים בריצה; השאר בטיק הבא
const LOCK_KEY = 771122334      // advisory lock — מונע ריצה כפולה
const REPLY_DOMAIN = 'chasamsofer.info'

function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const isRateLimit = (e: unknown) => {
  const x = e as { name?: string; statusCode?: number } | null
  return x?.name === 'rate_limit_exceeded' || x?.statusCode === 429
}
/** קמפיין עם קבצים נשלח מייל-מייל: כמה מיילים בטיק (~50 שניות בקצב של 2 לשנייה) */
const SINGLE_PER_TICK = 100
const PAUSE_CHECK_EVERY = 20

/**
 * כתובת ש-Resend יקבל: ASCII בלבד; חלק מקומי בלי נקודה בהתחלה, בסוף או כפולה;
 * דומיין מתוויות של אותיות, ספרות ומקף (לא בקצוות), עם סיומת של 2 אותיות לפחות.
 */
export function isSendableEmail(email: string): boolean {
  const LOCAL = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"
  const LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?'
  return new RegExp(`^${LOCAL}(?:\\.${LOCAL})*@(?:${LABEL}\\.)+[A-Za-z]{2,}$`).test(email)
}

interface CampaignRow {
  id: string
  subject: string
  preheader: string | null
  name: string
  from_department: string
  content: Block[]
  content_mode: 'blocks' | 'html'
  raw_html: string | null
  status: string
  attachments?: unknown
}

interface RecipientRow {
  id: string
  email: string
  merge_data: Record<string, string>
  attempts: number
}

/**
 * ה-worker. נקרא כל דקה מ-instrumentation.ts.
 * שולח את הקמפיינים שבסטטוס 'sending'.
 */
export async function runCampaignSender(): Promise<{ sent: number; failed: number }> {
  const empty = { sent: 0, failed: 0 }
  const db = adminClient()
  if (!db) return empty

  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) { console.error('[newsletter] RESEND_API_KEY חסר'); return empty }

  // מנעול — אם השרת מריץ שתי מכונות, רק אחת שולחת
  const { data: gotLock } = await db.rpc('try_worker_lock', { p_key: LOCK_KEY })
  if (gotLock === false) return empty

  let sent = 0, failed = 0

  try {
    // קמפיינים מתוזמנים שהגיע מועדם → מעבירים ל-'sending'.
    // לא שולחים בשבת/חג — הקמפיין פשוט ימתין לטיק הבא ביום חול.
    if (!isBlockedForMail(new Date())) {
      const { data: due } = await db
        .from('campaigns')
        .select('id')
        .eq('status', 'scheduled')
        .lte('scheduled_at', new Date().toISOString())

      for (const c of due ?? []) {
        const started = await startScheduledCampaign(db, String(c.id))
        if (!started) continue
      }
    }

    const { data: campaigns } = await db
      .from('campaigns')
      .select('*')
      .eq('status', 'sending')
      .order('started_at')

    for (const campaign of (campaigns ?? []) as CampaignRow[]) {
      const res = await sendCampaignBatches(db, apiKey, campaign)
      sent += res.sent
      failed += res.failed
    }
  } catch (err) {
    console.error('[newsletter] worker failed', err)
  } finally {
    await db.rpc('release_worker_lock', { p_key: LOCK_KEY })
  }

  return { sent, failed }
}

/**
 * מפעיל קמפיין מתוזמן שהגיע מועדו.
 * מממש את הקהל (הקפאת הרשימה) ומעביר ל-'sending'.
 */
async function startScheduledCampaign(db: SupabaseClient, id: string): Promise<boolean> {
  try {
    const { data: campaign } = await db
      .from('campaigns')
      .select('id, segment, status')
      .eq('id', id)
      .maybeSingle()

    // מירוץ: ייתכן שמכונה אחרת כבר הרימה אותו
    if (!campaign || campaign.status !== 'scheduled') return false

    const { resolveSegment } = await import('./segments')
    const { recipients } = await resolveSegment(db, (campaign.segment ?? {}) as SegmentDefType)

    if (!recipients.length) {
      await db.from('campaigns').update({
        status: 'failed',
        updated_at: new Date().toISOString(),
      }).eq('id', id)
      console.error(`[newsletter] קמפיין מתוזמן ${id} — אין נמענים`)
      return false
    }

    // מימוש הקהל — הרשימה מוקפאת ברגע השליחה
    await db.from('campaign_recipients').delete().eq('campaign_id', id)

    for (let i = 0; i < recipients.length; i += 500) {
      const chunk = recipients.slice(i, i + 500).map(r => ({
        campaign_id: id,
        beneficiary_id: r.beneficiaryId,
        email: r.email,
        merge_data: r.mergeData,
        status: 'pending',
      }))
      await db.from('campaign_recipients')
        .upsert(chunk, { onConflict: 'campaign_id,email', ignoreDuplicates: true })
    }

    await db.from('campaigns').update({
      status: 'sending',
      started_at: new Date().toISOString(),
      total_count: recipients.length,
      updated_at: new Date().toISOString(),
    }).eq('id', id)

    console.log(`[newsletter] קמפיין מתוזמן ${id} הופעל · ${recipients.length} נמענים`)
    return true
  } catch (err) {
    console.error(`[newsletter] הפעלת קמפיין מתוזמן ${id} נכשלה:`, err)
    return false
  }
}

async function sendCampaignBatches(
  db: SupabaseClient,
  apiKey: string,
  campaign: CampaignRow,
): Promise<{ sent: number; failed: number }> {
  const resend = new Resend(apiKey)
  const dept = mailFor((campaign.from_department as DepartmentKey) ?? 'mailing')

  let sent = 0, failed = 0
  // קמפיין "בסגנון הגיליון": אותו מבנה מייל כמו הגיליון השבועי (lib/newsletter/gilyonStyle.ts)
  const gDesign = gilyonDesignOf(campaign)

  // ── קבצים מצורפים ──
  // ⚠️ Batch API של Resend לא מקבל קבצים, ולכן קמפיין עם קבצים נשלח מייל-מייל
  // (100 בטיק). הקבצים עוברים כקישור חתום ש-Resend מושך, כמו בגיליונות.
  const atts = parseAttachments(campaign.attachments)
  let links: { filename: string; path: string }[] | null = null
  if (atts.length) {
    links = await attachmentLinks(db, atts)
    if (!links) {
      // קובץ שנעלם מהאחסון: לא שולחים בלעדיו. עוצרים, כדי שאפשר יהיה לתקן ולהמשיך.
      console.error(`[newsletter] קמפיין ${campaign.id}: קובץ מצורף לא נמצא באחסון — השליחה נעצרה`)
      await db.from('campaigns').update({ status: 'paused', updated_at: new Date().toISOString() })
        .eq('id', campaign.id).eq('status', 'sending')
      return { sent, failed }
    }
  }

  for (let batchNum = 0; batchNum < MAX_BATCHES_PER_TICK; batchNum++) {
    // עצירה ידנית באמצע — מכבדים מיד
    const { data: fresh } = await db
      .from('campaigns').select('status').eq('id', campaign.id).maybeSingle()
    if (fresh?.status !== 'sending') break

    const { data: batch } = await db
      .from('campaign_recipients')
      .select('id, email, merge_data, attempts')
      .eq('campaign_id', campaign.id)
      .eq('status', 'pending')
      .limit(links ? SINGLE_PER_TICK : BATCH_SIZE)

    const fetched = (batch ?? []) as RecipientRow[]

    // אין עוד נמענים — הקמפיין הושלם
    if (!fetched.length) {
      await finalizeCampaign(db, campaign.id)
      break
    }

    // Resend דוחה את כל ה-batch בגלל כתובת פגומה אחת, לכן מסננים אותן מראש:
    // הכתובת הפגומה מסומנת failed, ושאר ה-batch נשלח כרגיל.
    const invalid = fetched.filter(r => !isSendableEmail(r.email))
    if (invalid.length) {
      await db.from('campaign_recipients').update({
        status: 'failed',
        attempts: MAX_ATTEMPTS,
        error: 'כתובת מייל לא תקינה',
      }).in('id', invalid.map(r => r.id))
      failed += invalid.length
    }
    const recipients = fetched.filter(r => isSendableEmail(r.email))
    if (!recipients.length) continue

    // בניית המיילים — כל אחד עם המשתנים שלו
    const payload = recipients.map(r => {
      const unsubUrl = unsubscribeUrl(r.email, campaign.id)
      const data = { ...r.merge_data, 'קישור_הסרה': unsubUrl }

      const html = gDesign ? buildGilyonCampaignHtml({
        bodyHtml: campaign.raw_html,
        design: gDesign,
        preheader: applyMerge(campaign.preheader ?? '', data, false),
        unsubscribeUrl: unsubUrl,
        fromEmail: dept.fromEmail,
        fromName: dept.fromName,
      }) : buildCampaignHtml({
        preheader: applyMerge(campaign.preheader ?? '', data, true),
        blocks: campaign.content,
        rawHtml: campaign.raw_html ?? undefined,
        mode: campaign.content_mode,
        unsubscribeUrl: unsubUrl,
        fromDepartment: dept.department,
        fromEmail: dept.fromEmail,
        fromName: dept.fromName,
      })

      return {
        from: `${dept.fromName} <${dept.fromEmail}>`,
        to: r.email,
        // בנושא לא מנטרלים HTML — זה טקסט רגיל
        subject: stripInvisibleChars(applyMerge(campaign.subject, data, false)),
        // פיקסל וקישורים עטופים משלנו (אחרי המיזוג, כדי שגם קישורים אישיים ייעטפו).
        // הניקוי אחרון, כדי שיתפוס גם תווים שהגיעו מנתוני המיזוג.
        html: cleanOutgoingHtml(addTracking(applyMerge(html, data, true), r.id, [unsubUrl])),
        // plus-addressing עם 8 התווים הראשונים של מזהה הקמפיין —
        // כך תגובה חוזרת מזוהה ומקושרת לקמפיין. (כתובת קצרה; מזהה מלא
        // היה חורג מהאורך ש-Resend מקבל.)
        replyTo: `office+c${campaign.id.replace(/-/g, '').slice(0, 8)}@${REPLY_DOMAIN}`,
        // המעקב אצלנו (lib/newsletter/tracking.ts), לכן כבוי ב-Resend כדי שלא ייספר פעמיים
        tracking: { open: false, click: false },
        headers: {
          // mailto בדומיין השולח לצד הקישור: נותן לספקים אפשרות הסרה גם בדומיין
          // של ה-From, כמו ב-deliverMail.
          'List-Unsubscribe': `<${unsubUrl}>, <mailto:office@chasamsofer.info?subject=unsubscribe>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }
    })

    if (links) {
      const res = await sendOneByOne(db, resend, campaign.id, recipients, payload, links)
      sent += res.sent
      failed += res.failed
      // מנה אחת בטיק: הטיק הבא ימשיך מהשורות שנשארו pending
      break
    }

    try {
      // Batch API — עד 100 מיילים בבקשה אחת
      const { data: result, error } = await resend.batch.send(payload)

      if (error) throw new Error(String(error.message ?? error))

      // שמירת resend_id לכל נמען — המפתח לכל המעקב
      const ids = (result?.data ?? []) as { id?: string }[]
      const nowIso = new Date().toISOString()

      await Promise.all(recipients.map((r, i) =>
        db.from('campaign_recipients').update({
          status: 'sent',
          resend_id: ids[i]?.id ?? null,
          sent_at: nowIso,
          attempts: r.attempts + 1,
        }).eq('id', r.id),
      ))
      // סימון שהמעקב אצלנו, כדי שה-webhook לא יספור פתיחות וקליקים של Resend.
      // בנפרד ובלי לעצור, כי לפני המיגרציה העמודה לא קיימת.
      await db.from('campaign_recipients').update({ own_tracking: true })
        .in('id', recipients.map(r => r.id)).then(() => {}, () => {})

      sent += recipients.length
      await db.rpc('bump_campaign_sent', { p_campaign: campaign.id, p_delta: recipients.length })
        .then(() => {}, () => {}) // אם ה-RPC לא קיים — לא נופלים

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[newsletter] batch failed (${campaign.id}):`, msg)

      // כשל בבatch — כל נמען מקבל attempt, ומי שמיצה עובר ל-failed
      await Promise.all(recipients.map(r => {
        const attempts = r.attempts + 1
        return db.from('campaign_recipients').update({
          attempts,
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          error: msg.slice(0, 300),
        }).eq('id', r.id)
      }))

      failed += recipients.length
      // לא ממשיכים לירות על קיר — יוצאים ונחזור בטיק הבא
      break
    }

    // כיבוד תקרת הקצב של Resend
    await sleep(THROTTLE_MS)
  }

  return { sent, failed }
}

type MailPayload = Parameters<Resend['emails']['send']>[0]

/**
 * שליחה מייל-מייל עם קבצים מצורפים, בקצב של Resend (2 לשנייה).
 * חסימת קצב (429) לא נספרת כניסיון: הנמען נשאר pending וממשיכים בטיק הבא.
 * כל מייל מסומן במסד מיד אחרי שנשלח, כך שנפילה באמצע לא שולחת פעמיים.
 */
export async function sendOneByOne(
  db: SupabaseClient,
  resend: Pick<Resend, 'emails'>,
  campaignId: string,
  recipients: RecipientRow[],
  payload: MailPayload[],
  links: { filename: string; path: string }[],
  throttleMs = THROTTLE_MS,
): Promise<{ sent: number; failed: number }> {
  let sent = 0, failed = 0
  for (let i = 0; i < recipients.length; i++) {
    // עצירה ידנית באמצע — בודקים כל כמה מיילים
    if (i > 0 && i % PAUSE_CHECK_EVERY === 0) {
      const { data: fresh } = await db.from('campaigns').select('status').eq('id', campaignId).maybeSingle()
      if (fresh?.status !== 'sending') break
    }
    const r = recipients[i]
    let error: { message?: string; name?: string; statusCode?: number } | null = null
    let resendId: string | null = null
    try {
      const res = await resend.emails.send({ ...payload[i], attachments: links } as MailPayload)
      error = res.error as typeof error
      resendId = (res.data as { id?: string } | null)?.id ?? null
    } catch (e) {
      error = { message: e instanceof Error ? e.message : String(e) }
    }

    if (error && isRateLimit(error)) break

    if (error) {
      const attempts = r.attempts + 1
      await db.from('campaign_recipients').update({
        attempts,
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
        error: String(error.message ?? 'שליחה נכשלה').slice(0, 300),
      }).eq('id', r.id)
      failed++
    } else {
      await db.from('campaign_recipients').update({
        status: 'sent', resend_id: resendId, sent_at: new Date().toISOString(), attempts: r.attempts + 1,
      }).eq('id', r.id)
      await db.from('campaign_recipients').update({ own_tracking: true }).eq('id', r.id).then(() => {}, () => {})
      await db.rpc('bump_campaign_sent', { p_campaign: campaignId, p_delta: 1 }).then(() => {}, () => {})
      sent++
    }
    if (throttleMs) await sleep(throttleMs)
  }
  return { sent, failed }
}

// סימון הקמפיין כהושלם + עדכון המונים מהמצב האמיתי ב-DB
async function finalizeCampaign(db: SupabaseClient, campaignId: string): Promise<void> {
  const [{ count: sentCount }, { count: failedCount }] = await Promise.all([
    db.from('campaign_recipients').select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId).eq('status', 'sent'),
    db.from('campaign_recipients').select('id', { count: 'exact', head: true })
      .eq('campaign_id', campaignId).eq('status', 'failed'),
  ])

  await db.from('campaigns').update({
    status: 'sent',
    completed_at: new Date().toISOString(),
    sent_count: sentCount ?? 0,
    failed_count: failedCount ?? 0,
    updated_at: new Date().toISOString(),
  }).eq('id', campaignId)

  console.log(`[newsletter] קמפיין ${campaignId} הושלם · נשלחו ${sentCount} · נכשלו ${failedCount}`)
}
