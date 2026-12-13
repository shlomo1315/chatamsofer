// ─────────────────────────────────────────────────────────────────────────────
// שחזור שקט של תשובות שאבדו (אוגוסט–13.12.2026) לכרטסות.
//
// 🔴 הרקע: Google Workspace מקטין את כתובת הנמען, והטוקנים הישנים היו עם אותיות
// גדולות. האימות נכשל, והתשובה נחתה רק בתיבה הכללית (office@) ולא ברשומה שלה.
// קדימה זה תוקן ב-#1015; כאן מוחזרות התשובות ההיסטוריות מתוך אינדקס ה-Gmail.
//
// סוגים: m=תשובה לבירור יולדת (maternity_messages) · l=תשובה לבירור הלוואה
// (loan_messages) · g=מכתב ברכה (gratitude_letters) · s=משוב בית החלמה (survey_responses).
//
// 🔴 בשקט, בכוונה: לא נשלח שום מייל (לא אישור, לא שובר, לא מענה אוטומטי),
// ולא משתנה שום סטטוס של בקשה או בירור. רק נוספות הרשומות החסרות, באותה צורה
// שהמטפלים החיים יוצרים, עם created_at של זמן השליחה המקורי.
//
// ⚠️ אי-כפילות: m/l — לפי Message-ID (בכל הטבלה) או אותה רשומה בחלון של 30 דק';
// g/s — רשומה אחת ללידה, ואין דריסה (ignoreDuplicates). בטוח להריץ שוב.
// ⚠️ ישנה מ-14 יום ⇒ is_read=true, כדי לא להציף את הצוות בחיוויים.
// ⚠️ מוגן ב-CRON_SECRET ונכשל-סגור. ?dry=1 — דוח בלבד, בלי שום כתיבה.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { getGmailClientForToken, getAttachments, type Attachment } from '@/lib/gmail'
import { downloadGmailAttachments } from '@/lib/gmailAttachments'
import { htmlToPlainText } from '@/lib/sendMail'
import { stripQuotedReply, parseScores } from '@/lib/surveyParse'
import {
  RESTORE_KINDS, type RestoreKind, parseReplyAddress, isOwnSender, restoredIsRead, withinWindow,
  plainBodyFromPayload, headerValue, senderNameFromHeader, isScanImage, mergeGratitudeBodies,
  sampleText, MIN_SCAN_BYTES, cleanBody, copyKey,
} from '@/lib/lostReplyRestore'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

const OFFICE = 'office@chasamsofer.info'
const BUDGET_MS = 240_000
const FETCH_CONCURRENCY = 3
const FETCH_BUDGET_MS = 160_000
const SAMPLES = 6

type Db = SupabaseClient

interface Candidate {
  gmailId: string
  kind: RestoreKind
  token: string
  sentAt: string
  fromEmail: string
  entityId?: string
  entityTable?: string
  // ממולא אחרי המשיכה מ-Gmail
  body?: string        // אחרי חיתוך הציטוט
  rawBody?: string     // לפני החיתוך (לפענוח ציוני המשוב)
  messageId?: string
  references?: string
  senderName?: string | null
  attachments?: Attachment[]
  fetchError?: string
}

interface KindReport {
  candidates: number
  duplicateCopies: number
  tokenUnknown: number
  entityMissing: number
  fetchErrors: Record<string, number>
  deferredPartial: number
  deletedInGmail: number
  gmailMissing: number
  alreadySaved: number
  empty: number
  restored: number
  restoredUnread: number
  failed: number
  attachmentsStored: number
  attachmentsFailed: number
  samples: { at: string; entity: string; text: string; files: string[] }[]
}

const emptyReport = (): KindReport => ({
  candidates: 0, duplicateCopies: 0, tokenUnknown: 0, entityMissing: 0, fetchErrors: {}, deferredPartial: 0, deletedInGmail: 0, gmailMissing: 0, alreadySaved: 0, empty: 0,
  restored: 0, restoredUnread: 0, failed: 0, attachmentsStored: 0, attachmentsFailed: 0, samples: [],
})

/** צירופים שראוי לשמור: בלי לוגו קטן בחתימה. */
const realAttachments = (atts: Attachment[] = []) =>
  atts.filter(a => !/^image\//i.test(a.mimeType ?? '') || (a.size ?? 0) >= MIN_SCAN_BYTES)

/**
 * שאילתת .in() במנות. ⚠️ המנה קטנה בכוונה: הערכים נכנסים לכתובת ה-URL, ו-200
 * Message-ID ארוכים חרגו ממגבלת השער (502 מ-nginx).
 */
async function inChunks<T>(label: string, ids: string[], q: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, size = 50): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += size) {
    const { data, error } = await q(ids.slice(i, i + size))
    if (error) throw new Error(`${label}: ${String(error.message).slice(0, 200)}`)
    out.push(...(data ?? []))
  }
  return out
}

export async function GET(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'server misconfigured' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const dry = sp.get('dry') === '1'
  const kinds = (sp.get('kinds') ?? '').split(',').filter((k): k is RestoreKind => (RESTORE_KINDS as string[]).includes(k))
  const want = new Set<RestoreKind>(kinds.length ? kinds : RESTORE_KINDS)
  const started = Date.now()
  const timeLeft = () => Date.now() - started < BUDGET_MS

  try {
    const out = await run(db, { dry, want, timeLeft })
    console.log('[restore-lost-replies]', JSON.stringify({ dry, ...out, reports: undefined, summary: summarize(out.reports) }))
    return NextResponse.json({ dry, ...out }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[restore-lost-replies] failed:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

function summarize(reports: Record<string, KindReport>) {
  return Object.fromEntries(Object.entries(reports).map(([k, r]) => [k, { ...r, samples: undefined }]))
}

async function run(db: Db, opt: { dry: boolean; want: Set<RestoreKind>; timeLeft: () => boolean }) {
  // ── החשבון ──
  const { data: acc } = await db.from('gmail_accounts')
    .select('id, email, refresh_token').ilike('email', OFFICE).maybeSingle()
  if (!acc?.refresh_token) throw new Error('חשבון office@ לא נמצא או לא מחובר')
  const gmail = getGmailClientForToken(String(acc.refresh_token))

  // ── ההודעות מהאינדקס (שני השדות: to_email ו-original_to) ──
  type Row = { gmail_message_id: string; from_email: string | null; to_email: string | null; original_to: string | null; sent_at: string | null; deleted_at: string | null }
  const cols = 'gmail_message_id, from_email, to_email, original_to, sent_at, deleted_at'
  const byId = new Map<string, Row>()
  for (const col of ['to_email', 'original_to'] as const) {
    const { rows, error } = await fetchAllRows<Row>((from, to) =>
      db.from('gmail_messages').select(cols).eq('account_id', acc.id).like(col, '%+%').order('gmail_message_id').range(from, to))
    if (error) throw new Error(`שליפת האינדקס נכשלה: ${error}`)
    for (const r of rows) byId.set(r.gmail_message_id, r)
  }

  const reports: Record<string, KindReport> = {}
  const notHandled: Record<string, number> = {}
  // עותקים כפולים (dual-delivery) מאוחדים: עותק אחד לכל מייל, ועדיף אחד שלא נמחק ב-Gmail
  const copies = new Map<string, { row: Row; kind: RestoreKind; token: string; n: number }>()
  for (const r of byId.values()) {
    if (isOwnSender(r.from_email)) continue
    const p = parseReplyAddress(`${r.to_email ?? ''} ${r.original_to ?? ''}`)
    if (!p) continue
    if (!(RESTORE_KINDS as string[]).includes(p.kind)) { notHandled[p.kind] = (notHandled[p.kind] ?? 0) + 1; continue }
    const kind = p.kind as RestoreKind
    if (!opt.want.has(kind)) continue
    const key = copyKey(kind, p.token, r.sent_at)
    const prev = copies.get(key)
    if (!prev) copies.set(key, { row: r, kind, token: p.token, n: 1 })
    else { prev.n++; if (prev.row.deleted_at && !r.deleted_at) prev.row = r }
  }
  const cands: Candidate[] = []
  for (const { row: r, kind, token, n } of copies.values()) {
    const rep = (reports[kind] ??= emptyReport())
    rep.candidates++
    rep.duplicateCopies += n - 1
    if (r.deleted_at) { rep.deletedInGmail++; continue }
    cands.push({ gmailId: r.gmail_message_id, kind, token, sentAt: r.sent_at ?? '', fromEmail: String(r.from_email ?? '') })
  }

  // ── טוקן → רשומה (בלי רגישות לאותיות, התאמה יחידה בלבד, בלי בדיקת תוקף: התשובה נשלחה כשהיה בתוקף) ──
  const { rows: tokens, error: tokErr } = await fetchAllRows<{ token: string; kind: string; entity_id: string; entity_table: string }>((from, to) =>
    db.from('reply_tokens').select('token, kind, entity_id, entity_table').in('kind', [...opt.want]).order('token').range(from, to))
  if (tokErr) throw new Error(`שליפת הטוקנים נכשלה: ${tokErr}`)
  const tokMap = new Map<string, { entity_id: string; entity_table: string }[]>()
  for (const t of tokens) {
    const k = `${t.kind}:${String(t.token).toLowerCase()}`
    tokMap.set(k, [...(tokMap.get(k) ?? []), t])
  }
  const resolved: Candidate[] = []
  for (const c of cands) {
    const hits = tokMap.get(`${c.kind}:${c.token}`) ?? []
    const expectTable = c.kind === 'l' ? 'loans' : 'maternity_aids'
    if (hits.length !== 1 || hits[0].entity_table !== expectTable) { reports[c.kind].tokenUnknown++; continue }
    c.entityId = String(hits[0].entity_id)
    c.entityTable = hits[0].entity_table
    resolved.push(c)
  }

  // ── משיכת ההודעות המלאות מ-Gmail ──
  let cursor = 0
  // זמן למשיכה; השאר לכתיבה ולהעלאת צירופים. מה שלא נמשך נדחה לריצה הבאה.
  const fetchDeadline = Date.now() + FETCH_BUDGET_MS
  const worker = async () => {
    while (cursor < resolved.length) {
      const c = resolved[cursor++]
      if (Date.now() > fetchDeadline) { c.fetchError = 'נדחה לריצה הבאה (זמן)'; continue }
      try {
        // ⚠️ ניסיון חוזר על מכסה/שגיאת שרת. 🔴 Gmail מחזיר 403 "Quota exceeded … per minute"
        // (לא 429) כשעוברים את מכסת הדקה — זה לא "הודעה חסרה", צריך לחכות לדקה הבאה.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let res: any
        for (let attempt = 0; ; attempt++) {
          try { res = await gmail.users.messages.get({ userId: 'me', id: c.gmailId, format: 'full' }); break } catch (e) {
            const code = Number((e as { code?: number; status?: number })?.code ?? (e as { status?: number })?.status ?? 0)
            const quota = code === 429 || (code === 403 && /quota|rate/i.test(e instanceof Error ? e.message : String(e)))
            if (attempt >= 4 || !(quota || code >= 500) || Date.now() > fetchDeadline) throw e
            await new Promise(r => setTimeout(r, quota ? 20_000 : 1000 * 2 ** attempt))
          }
        }
        const payload = res?.data?.payload
        const raw = plainBodyFromPayload(payload, htmlToPlainText)
        c.rawBody = raw
        c.body = cleanBody(stripQuotedReply(raw))
        c.messageId = headerValue(payload, 'message-id') || undefined
        c.references = headerValue(payload, 'references') || headerValue(payload, 'in-reply-to') || undefined
        c.senderName = senderNameFromHeader(headerValue(payload, 'from')) || c.fromEmail || null
        c.attachments = getAttachments(payload)
        if (!c.sentAt && res?.data?.internalDate) c.sentAt = new Date(Number(res.data.internalDate)).toISOString()
      } catch (e) {
        const code = (e as { code?: number })?.code
        c.fetchError = `${code ?? ''} ${e instanceof Error ? e.message : String(e)}`.trim().slice(0, 80)
      }
    }
  }
  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker))
  // לידה שאחת מתשובותיה לא נמשכה — לא משחזרים חלקית (מכתב/משוב אחד ללידה); בריצה הבאה
  const partialAids = new Set(resolved.filter(c => c.fetchError && (c.kind === 'g' || c.kind === 's')).map(c => `${c.kind}:${c.entityId}`))
  const ready = resolved.filter(c => {
    if (c.fetchError || !c.sentAt) {
      const rep = reports[c.kind]
      rep.gmailMissing++
      const why = c.fetchError ?? 'אין זמן שליחה'
      rep.fetchErrors[why] = (rep.fetchErrors[why] ?? 0) + 1
      return false
    }
    if (partialAids.has(`${c.kind}:${c.entityId}`)) { reports[c.kind].deferredPartial++; return false }
    return true
  })
  ready.sort((a, b) => a.sentAt.localeCompare(b.sentAt))

  const now = new Date()
  const ctx = { db, gmail, dry: opt.dry, now, timeLeft: opt.timeLeft }
  let incomplete = resolved.some(c => c.fetchError?.startsWith('נדחה'))
  for (const kind of RESTORE_KINDS) {
    if (!opt.want.has(kind) || !reports[kind]) continue
    const list = ready.filter(c => c.kind === kind)
    const done = kind === 'm' || kind === 'l'
      ? await restoreThreadReplies(ctx, kind, list, reports[kind])
      : await restorePerAid(ctx, kind, list, reports[kind])
    if (!done) { incomplete = true; break }
  }

  return { indexed: byId.size, notHandled, incomplete, reports }
}

type Ctx = { db: Db; gmail: ReturnType<typeof getGmailClientForToken>; dry: boolean; now: Date; timeLeft: () => boolean }

function addSample(rep: KindReport, c: Candidate, text: string, files: string[]) {
  if (rep.samples.length < SAMPLES) rep.samples.push({ at: c.sentAt, entity: String(c.entityId), text: sampleText(text), files })
}

async function storeAttachments(ctx: Ctx, c: Candidate, atts: Attachment[], rep: KindReport) {
  if (!atts.length) return []
  const stored = await downloadGmailAttachments(ctx.gmail, ctx.db, c.gmailId, atts.map(a => ({
    filename: a.filename, mimeType: a.mimeType, size: a.size, attachmentId: a.attachmentId || undefined, inlineData: a.inlineData,
  })))
  rep.attachmentsStored += stored.filter(s => s.url).length
  rep.attachmentsFailed += stored.filter(s => !s.url).length
  return stored.filter(s => s.url) as { filename: string; mimeType: string; size: number; url: string }[]
}

// ── m / l: הודעה בשרשור הבירור ──
async function restoreThreadReplies(ctx: Ctx, kind: 'm' | 'l', list: Candidate[], rep: KindReport): Promise<boolean> {
  const table = kind === 'm' ? 'maternity_messages' : 'loan_messages'
  const fk = kind === 'm' ? 'aid_id' : 'loan_id'
  const entityIds = [...new Set(list.map(c => String(c.entityId)))]
  const msgIds = [...new Set(list.map(c => c.messageId).filter((x): x is string => !!x))]

  type Existing = { entity: string; created_at: string }
  const existing = (await inChunks<Record<string, string>>(`${table} לפי רשומה`, entityIds, ch =>
    ctx.db.from(table).select(`${fk}, created_at`).eq('direction', 'applicant').in(fk, ch)))
    .map(r => ({ entity: String(r[fk]), created_at: String(r.created_at) }) as Existing)
  const knownMsgIds = new Set((await inChunks<{ message_id: string }>(`${table} לפי Message-ID`, msgIds, ch =>
    ctx.db.from(table).select('message_id').in('message_id', ch), 15)).map(r => String(r.message_id)))
  // רשומה שנמחקה מאז (למשל הלוואות ניסיון) — אין לאן לשחזר
  const parentTable = kind === 'm' ? 'maternity_aids' : 'loans'
  const alive = new Set((await inChunks<{ id: string }>(parentTable, entityIds, ch =>
    ctx.db.from(parentTable).select('id').in('id', ch))).map(r => String(r.id)))

  for (const c of list) {
    if (!ctx.timeLeft()) return false
    if (!alive.has(String(c.entityId))) { rep.entityMissing++; continue }
    const dup = (c.messageId && knownMsgIds.has(c.messageId))
      || existing.some(e => e.entity === c.entityId && withinWindow(e.created_at, c.sentAt))
    if (dup) { rep.alreadySaved++; continue }

    const text = (c.body ?? '').trim()
    const atts = realAttachments(c.attachments)
    if (!text && !atts.length) { rep.empty++; continue }
    addSample(rep, c, text, atts.map(a => a.filename))
    const isRead = restoredIsRead(c.sentAt, ctx.now)
    if (ctx.dry) {
      rep.restored++; if (!isRead) rep.restoredUnread++
      existing.push({ entity: String(c.entityId), created_at: c.sentAt })
      if (c.messageId) knownMsgIds.add(c.messageId)
      continue
    }

    const files = await storeAttachments(ctx, c, atts, rep)
    const base = {
      [fk]: c.entityId,
      direction: 'applicant',
      is_read: isRead,
      message_id: c.messageId ?? null,
      references_chain: c.references ?? null,
      ...(kind === 'm' ? { sender_name: c.senderName ?? null } : {}),
    }
    // ההודעה עצמה + הצירוף הראשון; כל צירוף נוסף כשורה משלו (העמודות מחזיקות קובץ אחד)
    const rows: Record<string, unknown>[] = [{
      ...base,
      body: text || (kind === 'l' ? 'המסמך המבוקש צורף.' : 'צורף מסמך.'),
      created_at: c.sentAt,
      ...(files[0] ? { attachment_url: files[0].url, attachment_name: files[0].filename } : {}),
    }]
    files.slice(1).forEach((f, i) => rows.push({
      ...base, body: `קובץ מצורף נוסף: ${f.filename}`,
      created_at: new Date(new Date(c.sentAt).getTime() + i + 1).toISOString(),
      attachment_url: f.url, attachment_name: f.filename,
    }))
    const { error } = await ctx.db.from(table).insert(rows)
    if (error) { rep.failed++; console.error(`[restore-lost-replies] ${table} insert failed:`, error.message); continue }
    rep.restored++
    if (!isRead) rep.restoredUnread++
    existing.push({ entity: String(c.entityId), created_at: c.sentAt })
    if (c.messageId) knownMsgIds.add(c.messageId)

    // הלוואה: המסמך נוסף גם למסמכי הבקשה, כמו במטפל החי — בלי לגעת בסטטוס או ב-updated_at
    if (kind === 'l' && files.length) {
      const { data: loanRow } = await ctx.db.from('loans').select('document_urls').eq('id', c.entityId).maybeSingle()
      const cur = Array.isArray(loanRow?.document_urls) ? loanRow.document_urls : []
      const known = new Set(cur.map((d: { url?: string }) => String(d?.url ?? '')))
      const fresh = files.filter(f => !known.has(f.url)).map(f => ({ url: f.url, name: f.filename, added_in_inquiry: true }))
      if (fresh.length) await ctx.db.from('loans').update({ document_urls: [...cur, ...fresh] }).eq('id', c.entityId)
    }
  }
  return true
}

// ── g / s: רשומה אחת ללידה ──
async function restorePerAid(ctx: Ctx, kind: 'g' | 's', list: Candidate[], rep: KindReport): Promise<boolean> {
  const table = kind === 'g' ? 'gratitude_letters' : 'survey_responses'
  const groups = new Map<string, Candidate[]>()
  for (const c of list) groups.set(String(c.entityId), [...(groups.get(String(c.entityId)) ?? []), c])
  const aidIds = [...groups.keys()]

  const aids = new Map((await inChunks<{ id: string; beneficiary_id: string | null; recovery_home: string | null }>('maternity_aids', aidIds, ch =>
    ctx.db.from('maternity_aids').select('id, beneficiary_id, recovery_home').in('id', ch))).map(a => [String(a.id), a]))
  const have = new Set((await inChunks<{ maternity_aid_id: string }>(`${table} לפי לידה`, aidIds, ch =>
    ctx.db.from(table).select('maternity_aid_id').in('maternity_aid_id', ch))).map(r => String(r.maternity_aid_id)))
  const benIds = [...new Set([...aids.values()].map(a => a.beneficiary_id).filter((x): x is string => !!x))]
  const benRows = await inChunks<{ beneficiary_id: string; created_at: string }>(`${table} לפי משפחה`, benIds, ch =>
    ctx.db.from(table).select('beneficiary_id, created_at').in('beneficiary_id', ch))

  let scaleQs: { id: string; position: number }[] = []
  if (kind === 's') {
    const { data: qs } = await ctx.db.from('survey_questions').select('id, position, type')
      .eq('survey', 'recovery').eq('is_active', true).order('position')
    scaleQs = (qs ?? []).filter(q => q.type === 'scale') as { id: string; position: number }[]
  }

  for (const [aidId, replies] of groups) {
    if (!ctx.timeLeft()) return false
    const aid = aids.get(aidId)
    if (!aid) { rep.entityMissing += replies.length; continue }
    // כבר יש רשומה ללידה, או שנקלטה בזמן אמת ללידה אחרת של המשפחה (מסלול הנפילה לפי שולחת)
    const savedNearby = benRows.some(b => b.beneficiary_id === aid.beneficiary_id && replies.some(r => withinWindow(b.created_at, r.sentAt)))
    if (have.has(aidId) || savedNearby) { rep.alreadySaved += replies.length; continue }

    if (kind === 'g') {
      const body = mergeGratitudeBodies(replies.map(r => r.body ?? ''))
      let scanFrom: Candidate | undefined, scan: Attachment | undefined
      for (const r of replies) { const img = (r.attachments ?? []).find(isScanImage); if (img) { scanFrom = r; scan = img; break } }
      if (!body && !scan) { rep.empty += replies.length; continue }
      addSample(rep, replies[0], body, scan ? [scan.filename] : [])
      if (ctx.dry) { rep.restored++; continue }

      let scanUrl: string | null = null
      if (scan && scanFrom) scanUrl = (await storeAttachments(ctx, scanFrom, [scan], rep))[0]?.url ?? null
      const { error } = await ctx.db.from('gratitude_letters').upsert({
        maternity_aid_id: aidId,
        beneficiary_id: aid.beneficiary_id,
        source: scanUrl ? 'scan' : 'email',
        body: body || null,
        scan_url: scanUrl,
        is_anonymous: false,
        created_at: replies[0].sentAt,
      }, { onConflict: 'maternity_aid_id', ignoreDuplicates: true })
      if (error) { rep.failed++; console.error('[restore-lost-replies] gratitude insert failed:', error.message); continue }
      rep.restored++
      continue
    }

    // s: התשובה הראשונה שיש בה ציונים או טקסט — כמו המטפל החי (הראשונה נשמרת)
    let picked: { c: Candidate; answers: Record<string, number>; freeText: string } | null = null
    for (const r of replies) {
      const { scores, freeText } = parseScores(r.rawBody ?? '', scaleQs.length)
      if (!Object.keys(scores).length && !freeText) continue
      const answers: Record<string, number> = {}
      for (const q of scaleQs) { const v = scores[q.position]; if (v !== undefined) answers[q.id] = v }
      picked = { c: r, answers, freeText }
      break
    }
    if (!picked) { rep.empty += replies.length; continue }
    addSample(rep, picked.c, `${Object.keys(picked.answers).length} ציונים מתוך ${scaleQs.length} · ${picked.freeText}`, [])
    if (ctx.dry) { rep.restored++; continue }
    const { error } = await ctx.db.from('survey_responses').upsert({
      maternity_aid_id: aidId,
      beneficiary_id: aid.beneficiary_id,
      recovery_home: aid.recovery_home,
      source: 'email',
      answers: picked.answers,
      free_text: picked.freeText || null,
      created_at: picked.c.sentAt,
    }, { onConflict: 'maternity_aid_id', ignoreDuplicates: true })
    if (error) { rep.failed++; console.error('[restore-lost-replies] survey insert failed:', error.message); continue }
    rep.restored++
  }
  return true
}
