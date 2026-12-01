import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { loadLineageFault } from '@/lib/lineageFaultLoad'
import {
  checkLinkChain, docCandidates, emailCandidate, fixStatusEmail, latestLinkSubmission, linkReplyText, planRecheck,
} from '@/lib/lineageFixRecheck'
import { allowedFixSender, withRecheckNote } from '@/lib/lineageFixSenders'
import { saveChainFromLink } from '@/lib/lineageChainSave'
import { lineageSaveDeps } from '@/lib/lineageChainSaveDeps'
import { recipientNameOf } from '@/lib/lineageFaultNotice'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { logActivity } from '@/lib/activityLog'
import { escapeLike } from '@/lib/likeEscape'

export const dynamic = 'force-dynamic'

// "בדוק מצב תיקון" — תיק אחד לפי ת.ז., דרכון או מייל (השדה email בכרטסת, בלי הבדל אותיות). ראו lib/lineageFixRecheck.ts.
//   GET  ?doc=<ת.ז./דרכון> או ?id=<כרטסת> → מה נשמר בקישור ומתי, דור אחר דור,
//        מה "בדוק שוב" יעשה, ונוסח מענה. קריאה בלבד.
//   POST { id, action: 'recheck' } → תואם: מחיל (ממתין לאישור ראשוני); לא תואם: מעדכן סיבה.
//   POST { id, action: 'email' }   → מייל אחד למשפחה עם הסיבה וקישור תיקון חדש.
// 🔴 שום דבר לא נשלח ולא משתנה אוטומטית — רק בלחיצה, ורק על התיק הזה.

const LINK_DAYS = 30
const siteBase = () =>
  (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
const err = (error: string, status: number) => NextResponse.json({ error }, { status })

async function status(db: SupabaseClient, id: string) {
  const r = await loadLineageFault(db, id)
  if (!r.ok) return r
  const sub = latestLinkSubmission(r.suggestions)
  const check = sub ? checkLinkChain(sub.chain, r.refRows, r.approved) : null
  const plan = planRecheck(r.ben.eligibility_status, sub, check)
  return {
    ...r, sub, check, plan,
    // בלי תיקון מהקישור — הנוסח לפי מה שרשום בעץ (כמו "מה התקלה")
    replyText: sub ? linkReplyText(sub, check) : r.explanation.replyText,
  }
}

export async function GET(req: NextRequest) {
  if (!(await requirePermission('lineage', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return err('שגיאת שרת', 500)

  const url = new URL(req.url)
  let id = url.searchParams.get('id')?.trim() || ''
  if (!id) {
    const q = url.searchParams.get('doc') ?? ''
    const email = emailCandidate(q)
    const c = email ? [] : docCandidates(q)
    if (!email && !c.length) return err('יש להקליד מספר תעודת זהות, דרכון או כתובת מייל תקינים', 400)
    const list = `(${c.join(',')})`
    const base = db.from('beneficiaries').select('id, id_number, full_name, family_name, eligibility_status')
    const { data, error } = await (email
      ? base.ilike('email', escapeLike(email))
      : base.or(`id_number.in.${list},spouse_id_number.in.${list}`)
    ).limit(10)
    if (error) return err('החיפוש נכשל', 500)
    const rows = (data ?? []) as { id: string; id_number: string | null; full_name: string | null; family_name: string | null; eligibility_status: string | null }[]
    if (!rows.length) {
      return err(email ? 'לא נמצא תיק עם כתובת המייל הזו' : 'לא נמצא תיק עם המספר הזה (נבדק גם מספר בן או בת הזוג)', 404)
    }
    if (rows.length > 1) {
      return NextResponse.json({
        matches: rows.map(r => ({ id: r.id, id_number: r.id_number, name: r.family_name || r.full_name, status: r.eligibility_status })),
      })
    }
    id = rows[0].id
  }

  const s = await status(db, id)
  if (!s.ok) return err(s.error, s.status)
  return NextResponse.json({
    beneficiaryId: id,
    email: s.ben.email ?? null,
    family: s.family,
    ...s.explanation,
    replyText: s.replyText,
    submission: s.sub ? { at: s.sub.at, chain: s.sub.chain } : null,
    linkCheck: s.check,
    plan: s.plan,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return err('שגיאת שרת', 500)

  let body: { id?: unknown; action?: unknown; sender?: unknown } = {}
  try { body = await req.json() } catch { /* נבדק מיד */ }
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!id || (body.action !== 'recheck' && body.action !== 'email')) return err('בקשה לא תקינה', 400)
  // 🔴 כתובת השולח רק מתוך הרשימה המותרת
  const sender = allowedFixSender(body.sender)
  if (!sender) return err('כתובת שולח לא מותרת', 400)

  const s = await status(db, id)
  if (!s.ok) return err(s.error, s.status)

  if (body.action === 'recheck') {
    const plan = s.plan
    let result: Record<string, unknown>
    if (plan.kind === 'apply' && s.sub) {
      const saved = await saveChainFromLink(db, lineageSaveDeps, {
        token: s.sub.token ?? '', root_node_id: s.sub.root_node_id, recipient_name: s.sub.reviewer_name, beneficiary_id: id,
      }, s.sub.chain, s.approved)
      if (!saved.ok) return err(saved.error, 500)
      result = saved.applied
        ? { changed: true, status: saved.status, message: saved.status === 'pending' ? 'התיקון הוחל. התיק עבר לממתין לאישור ראשוני.' : 'התיקון הוחל, אבל התיק נשאר בבדיקה מעמיקה מסיבה אחרת.' }
        : { changed: false, message: `התיקון לא הוחל: ${saved.reason}` }
    } else if (plan.kind === 'reason') {
      // ⚠️ רק אם עדיין בבדיקה מעמיקה — לא דורסים סטטוס ששונה בינתיים
      const { error } = await db.from('beneficiaries').update({ deep_review_reason: plan.reason })
        .eq('id', id).eq('eligibility_status', 'deep_review')
      if (error) return err('עדכון הסיבה נכשל', 500)
      result = { changed: true, status: 'deep_review', message: 'התיקון עדיין לא תואם. התיק נשאר בבדיקה מעמיקה, והסיבה עודכנה.' }
    } else {
      result = { changed: false, message: plan.kind === 'none' ? plan.why : '' }
    }
    await logActivity(db, {
      userId: staff.userId, action: 'lineage_fix_rechecked', entityType: 'beneficiary', entityId: id,
      details: { plan: plan.kind, ...result },
    }).catch(() => {})
    return NextResponse.json({ ok: true, ...result })
  }

  // action === 'email'
  const to = (s.ben.email ?? '').trim()
  if (!to) return err('אין כתובת מייל בתיק. יש להעתיק את הנוסח ולשלוח בדרך אחרת.', 400)
  const recipientName = recipientNameOf(s.ben as never)
  const token = randomBytes(16).toString('base64url')
  const { error: invErr } = await db.from('lineage_share_invites').insert({
    token, root_node_id: s.ben.lineage_node_id, beneficiary_id: id, mode: 'order',
    expires_at: new Date(Date.now() + LINK_DAYS * 86400_000).toISOString(),
    recipient_name: recipientName, recipient_email: to, created_by: staff.userId,
  })
  if (invErr) return err('יצירת קישור התיקון נכשלה', 500)

  const mail = fixStatusEmail({
    recipientName, text: withRecheckNote(s.replyText, sender), link: `${siteBase()}/lineage-review/${token}`, contact: sender,
  })
  let res: { ok: boolean; error?: string }
  try {
    res = await deliverMail(to, mail.subject, mail.html, [], {
      ...mailFor('igud'), fromEmail: sender, replyTo: sender, transactional: true,
    })
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (!res.ok) return err(`השליחה נכשלה: ${res.error ?? ''}`.trim(), 502)

  await db.from('beneficiaries').update({ lineage_link_sent_at: new Date().toISOString() }).eq('id', id)
  await logActivity(db, {
    userId: staff.userId, action: 'lineage_fix_status_emailed', entityType: 'beneficiary', entityId: id,
    details: { email: to, sender, failedGeneration: s.check?.failedGeneration ?? s.explanation.failedGeneration },
  }).catch(() => {})
  return NextResponse.json({ ok: true, sentTo: to })
}
