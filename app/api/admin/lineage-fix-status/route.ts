import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { docCandidates, emailCandidate } from '@/lib/lineageFixRecheck'
import { allowedFixSender } from '@/lib/lineageFixSenders'
import { fixStatus, sendFixMail } from '@/lib/lineageFixMail'
import { saveChainFromLink } from '@/lib/lineageChainSave'
import { lineageSaveDeps } from '@/lib/lineageChainSaveDeps'
import { logActivity } from '@/lib/activityLog'
import { escapeLike } from '@/lib/likeEscape'

export const dynamic = 'force-dynamic'

// "בדוק מצב תיקון" — תיק אחד לפי ת.ז., דרכון או מייל (השדה email בכרטסת, בלי הבדל אותיות). ראו lib/lineageFixRecheck.ts.
//   GET  ?doc=<ת.ז./דרכון> או ?id=<כרטסת> → מה נשמר בקישור ומתי, דור אחר דור,
//        מה "בדוק שוב" יעשה, ונוסח מענה. קריאה בלבד.
//   POST { id, action: 'recheck' } → תואם: מחיל (ממתין לאישור ראשוני); לא תואם: מעדכן סיבה.
//   POST { id, action: 'email' }   → מייל אחד למשפחה עם הסיבה וקישור תיקון חדש.
// 🔴 שום דבר לא נשלח ולא משתנה אוטומטית — רק בלחיצה, ורק על התיק הזה.

const err = (error: string, status: number) => NextResponse.json({ error }, { status })
const status = fixStatus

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
      }, s.sub.chain, s.approved, { staffReviewed: true })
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

  // action === 'email'. מחזיר גם את המייל שנשלח בפועל, להצגה בחלונית "המייל נשלח".
  const sent = await sendFixMail(db, staff.userId, id, sender, s)
  if (!sent.ok) return err(sent.error, sent.status)
  return NextResponse.json({
    ok: true, sentTo: sent.to, recipientName: sent.recipientName, subject: sent.subject, html: sent.html, sender: sent.sender, expiresAt: sent.expiresAt,
  })
}
