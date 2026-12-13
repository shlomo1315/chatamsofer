import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { decisionReplyAddress } from '@/lib/aidDecisionReply'
import { financialAidManagerEmail } from '@/lib/emailTemplates'
import { managerMailData, findPrevious, aidPersonName, type AidRowForMail } from '@/lib/aidDepartmentV2'
import { storagePath } from '@/lib/docUrl'

const MANAGER_FROM_NAME = 'מחלקת סיוע · איגוד צאצאי החתם סופר'
// 🔴 13.12.2026: המייל למנהל נראה כמו מכתב של אדם פרטי — שם השולח הוא שם המבקש.
// transactional: בלי פיקסל מעקב ובלי כותרות הסרה מרשימת תפוצה.
const senderName = (row: AidRowForMail) => aidPersonName(row).replace(/["<>@,;:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || MANAGER_FROM_NAME
// עוגן שרשור קבוע לבקשה, כדי שהתזכורת תשורשר אצל המנהל תחת המייל המקורי
const threadAnchor = (id: string) => `<aid-decision-${id}@chasamsofer.info>`

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// שולח לגורם המאשר מייל מעוצב, ושומר את threadId/messageId לצורך שליפת התשובה.
export async function POST(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'edit'))) return forbidden()
  const { id, remind, preview } = await request.json()
  if (!id) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // select('*') כדי לעבוד גם לפני שהמיגרציה הוסיפה עמודות
  const { data: req } = await admin
    .from('financial_aid_requests')
    .select('*, beneficiary:beneficiaries(family_name, full_name, id_number, birth_date, address, city, eligibility_status)')
    .eq('id', id).maybeSingle()
  if (!req) return NextResponse.json({ error: 'הבקשה לא נמצאה' }, { status: 404 })

  const benRaw = (req as Record<string, unknown>).beneficiary
  const ben = (Array.isArray(benRaw) ? benRaw[0] : benRaw) as (AidRowForMail['beneficiary'] & { eligibility_status?: string }) | undefined
  const row = { ...(req as AidRowForMail), beneficiary: ben ?? null }

  // תזכורת: באותו שרשור, רק לבקשה שכבר ממתינה למנהל
  if (remind) {
    const r = req as { status?: string; gmail_thread_id?: string | null; decision_email?: string | null; decision_reply?: string | null }
    if (r.status !== 'awaiting_decision' || !r.decision_email || r.decision_reply) {
      return NextResponse.json({ error: 'אפשר לשלוח תזכורת רק לבקשה שממתינה לתשובת המנהל' }, { status: 400 })
    }
    const docs = (await admin.from('financial_aid_documents').select('label, file_name').eq('request_id', id)).data ?? []
    const mail = financialAidManagerEmail({ ...managerMailData(row, null, docs.map(d => d.label || d.file_name || 'מסמך')), reminder: true })
    const replyTo = await decisionReplyAddress(admin, id)
    if (!replyTo) return NextResponse.json({ error: 'שגיאת שרת ביצירת כתובת התשובה' }, { status: 500 })
    const sent = await deliverMail(r.decision_email, `Re: ${mail.subject.replace(/^תזכורת: /, '')}`, mail.html, undefined, {
      ...mailFor('aid'), fromName: senderName(row), replyTo, gmailPriority: 'never', expectsReply: true, transactional: true,
      inReplyTo: threadAnchor(id), references: threadAnchor(id),
    })
    if (!sent.ok) {
      console.error('financial-aid reminder error:', sent.error)
      return NextResponse.json({ error: 'שליחת התזכורת נכשלה. נסו שוב.' }, { status: 500 })
    }
    const now = new Date().toISOString()
    await admin.from('financial_aid_requests').update({ reminder_sent_at: now, updated_at: now }).eq('id', id)
    return NextResponse.json({ ok: true })
  }

  // 🔴 13.12.2026 (החלטת המשתמש): משפחה שטרם אושרה באיגוד אינה חוסמת שליחה למנהל.

  const { data: setting } = await admin.from('app_settings').select('value').eq('key', 'financial_aid_decision_email').maybeSingle()
  const decisionEmail = (setting?.value ?? '').trim()
  if (!decisionEmail) return NextResponse.json({ error: 'לא הוגדר מייל המנהל. הגדירו אותו בראש הדף.' }, { status: 400 })

  // "הגיש בעבר": פנימי, מוצג רק למנהל
  const idNum = String(row.applicant_id_number || ben?.id_number || '').replace(/\D/g, '')
  const ors = [row.beneficiary_id ? `beneficiary_id.eq.${row.beneficiary_id}` : '', idNum ? `applicant_id_number.eq.${idNum}` : '', idNum ? `applicant_id_number.eq.${idNum.replace(/^0+/, '')}` : ''].filter(Boolean)
  const others = ors.length
    ? ((await admin.from('financial_aid_requests').select('*').or(ors.join(',')).lt('created_at', row.created_at)).data ?? []) as AidRowForMail[]
    : []
  const prev = findPrevious(row, [row, ...others])

  const { data: docRows } = await admin.from('financial_aid_documents').select('*').eq('request_id', id).order('created_at')
  const docs = (docRows ?? []) as { kind: string; file_url: string; file_name?: string | null; label?: string | null }[]
  const mail = financialAidManagerEmail(managerMailData(row, prev, docs.map(d => d.label || d.file_name || 'מסמך')))
  // "הצג את המייל שנשלח": אותו מייל, בלי לשלוח
  if (preview) return NextResponse.json({ ok: true, subject: mail.subject, html: mail.html })

  // צירוף המסמך שהמבקש העלה בבקשה (אם קיים) — הורדה דרך service-role כדי שתעבוד
  // גם כשהדלי פרטי (לא מסתמכים על URL ציבורי).
  const attachments: { filename: string; mimeType: string; contentB64: string }[] = []
  const docList: { url: string; name?: string | null }[] = docs.length
    ? docs.map(d => ({ url: d.file_url, name: d.file_name }))
    : ((req as { document_url?: string }).document_url ? [{ url: (req as { document_url: string }).document_url, name: (req as { document_name?: string }).document_name }] : [])
  for (const d of docList) {
    const docUrl = d.url
    const docName = d.name
    try {
      const { data: blob } = await admin.storage.from('documents').download(storagePath(docUrl))
      if (blob) {
        const buf = Buffer.from(await blob.arrayBuffer())
        const ext = (docUrl.split('?')[0].split('.').pop() ?? '').toLowerCase()
        attachments.push({
          filename: docName || `מסמך-מצורף.${ext || 'pdf'}`,
          mimeType: blob.type || 'application/octet-stream',
          contentB64: buf.toString('base64'),
        })
      }
    } catch { /* אם נכשל — שולחים בלי הצרופה */ }
  }

  // 🔴 13.12.2026: Resend ולא Gmail — ראו lib/aidDecisionReply. תשובת המנהל חוזרת
  // לכתובת office+d<token>@ ונקלטת ב-resend-inbound.
  const replyTo = await decisionReplyAddress(admin, id)
  if (!replyTo) return NextResponse.json({ error: 'שגיאת שרת ביצירת כתובת התשובה' }, { status: 500 })
  const opts = {
    ...mailFor('aid'), fromName: senderName(row), replyTo, gmailPriority: 'never' as const, expectsReply: true, transactional: true,
    inReplyTo: threadAnchor(id), references: threadAnchor(id),
  }
  let attachmentSkipped = false
  let sent = await deliverMail(decisionEmail, mail.subject, mail.html, attachments.length ? attachments : undefined, opts)
  if (!sent.ok && attachments.length) {
    // צרופות גדולות מדי או פגומות — שולחים בלי, כדי שהמייל בכל זאת יגיע
    console.error('financial-aid send with attachment failed, retrying without:', sent.error)
    attachmentSkipped = true
    sent = await deliverMail(decisionEmail, mail.subject, mail.html, undefined, opts)
  }
  if (!sent.ok) {
    console.error('financial-aid send error:', sent.error)
    return NextResponse.json({ error: 'שליחת המייל למנהל נכשלה. נסו שוב.' }, { status: 500 })
  }
  const now = new Date().toISOString()
  await admin.from('financial_aid_requests').update({
    status: 'awaiting_decision',
    decision_email: decisionEmail,
    // ⚠️ null: בדיקת התשובות הישנה (check-replies) קוראת שרשורי Gmail בלבד
    gmail_thread_id: null,
    gmail_message_id: sent.id ?? null,
    sent_to_decision_at: now,
    decision_reply: null,
    decision_replied_at: null,
    updated_at: now,
  }).eq('id', id)
  return NextResponse.json({ ok: true, attachmentSkipped })
}
