import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { deliverMail, type MailAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { decisionReplyAddress, managerThreadAnchor, managerThreadHeaders, recordManagerOutgoing } from '@/lib/aidDecisionReply'
import { financialAidManagerEmail, aidManagerFollowupEmail, AID_MANAGER_SIGNATURE } from '@/lib/emailTemplates'
import { managerMailData, findPrevious, aidPersonName, isGrandchild, aidBankLine, type AidRowForMail } from '@/lib/aidDepartmentV2'
import { loadAidLineage } from '@/lib/aidLineage'
import { storagePath } from '@/lib/docUrl'

const MANAGER_FROM_NAME = 'מחלקת סיוע · איגוד צאצאי החתם סופר'
// 🔴 13.12.2026: המייל למנהל נראה כמו מכתב של אדם פרטי — שם השולח הוא שם המבקש.
// transactional: בלי פיקסל מעקב ובלי כותרות הסרה מרשימת תפוצה.
const senderName = (row: AidRowForMail) => aidPersonName(row).replace(/["<>@,;:\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || MANAGER_FROM_NAME

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// גוף המכתב כטקסט לשרשור בכרטסת (המייל עצמו נשלח כ-HTML פשוט)
function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>\s*\n?/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim()
}

type DocRow = { id?: string; kind: string; file_url: string; file_name?: string | null; label?: string | null }

// הורדת מסמכי הבקשה כצרופות — דרך service-role, כדי שיעבוד גם כשהדלי פרטי.
async function loadAttachments(admin: SupabaseClient, docs: { url: string; name?: string | null }[]): Promise<MailAttachment[]> {
  const out: MailAttachment[] = []
  for (const d of docs) {
    try {
      const { data: blob } = await admin.storage.from('documents').download(storagePath(d.url))
      if (!blob) continue
      const buf = Buffer.from(await blob.arrayBuffer())
      const ext = (d.url.split('?')[0].split('.').pop() ?? '').toLowerCase()
      out.push({ filename: d.name || `מסמך-מצורף.${ext || 'pdf'}`, mimeType: blob.type || 'application/octet-stream', contentB64: buf.toString('base64') })
    } catch { /* אם נכשל — שולחים בלי הצרופה הזו */ }
  }
  return out
}

// שולח לגורם המאשר את המכתב (או תזכורת, או הודעת המשך) ורושם אותו בשרשור "הגורם המאשר".
export async function POST(request: NextRequest) {
  const staff = await requirePermission('financial_aid', 'edit')
  if (!staff) return forbidden()
  const { id, remind, resend, preview, note, followup, docUrls } = await request.json()
  if (!id) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // select('*') כדי לעבוד גם לפני שהמיגרציה הוסיפה עמודות
  const { data: req } = await admin
    .from('financial_aid_requests')
    .select('*, beneficiary:beneficiaries(family_name, full_name, id_number, birth_date, address, city, eligibility_status, lineage_node_id, lineage_chain, lineage_manual)')
    .eq('id', id).maybeSingle()
  if (!req) return NextResponse.json({ error: 'הבקשה לא נמצאה' }, { status: 404 })

  const benRaw = (req as Record<string, unknown>).beneficiary
  const ben = (Array.isArray(benRaw) ? benRaw[0] : benRaw) as (AidRowForMail['beneficiary'] & { eligibility_status?: string }) | undefined
  const row = { ...(req as AidRowForMail), beneficiary: ben ?? null }
  // סדר הדורות במכתב — רק לנכד שמשויך לכרטיס צאצא
  const lineage = isGrandchild(row) ? await loadAidLineage(ben as Parameters<typeof loadAidLineage>[0]) : []
  const r = req as { status?: string; decision_email?: string | null; decision_reply?: string | null }
  const { data: me } = await admin.from('profiles').select('full_name').eq('id', staff.userId).maybeSingle()
  const staffName = String(me?.full_name ?? '').trim() || 'מחלקת סיוע'

  const { data: docRows } = await admin.from('financial_aid_documents').select('*').eq('request_id', id).order('created_at')
  const docs = (docRows ?? []) as DocRow[]
  const docName = (d: DocRow) => d.label || d.file_name || 'מסמך'

  // 🔴 16.12.2026 (שלמה): מייל הגורם המאשר דינמי — תמיד הכתובת שמוגדרת עכשיו בהגדרות,
  // גם לתזכורת ולהודעת המשך על בקשה שנשלחה פעם לכתובת הקודמת.
  const { data: setting } = await admin.from('app_settings').select('value').eq('key', 'financial_aid_decision_email').maybeSingle()
  const decisionEmail = String(setting?.value ?? '').trim()
  const target = decisionEmail || r.decision_email || ''
  const syncEmail = async () => {
    if (decisionEmail && decisionEmail !== r.decision_email) await admin.from('financial_aid_requests').update({ decision_email: decisionEmail }).eq('id', id)
  }

  const replyTo = preview ? null : await decisionReplyAddress(admin, id)
  if (!replyTo && !preview) return NextResponse.json({ error: 'שגיאת שרת ביצירת כתובת התשובה' }, { status: 500 })

  // ── הודעת המשך של המזכירות למנהל, באותו שרשור, בשם "מחלקת סיוע" ──
  if (followup !== undefined) {
    const text = String(followup ?? '').trim().slice(0, 5000)
    if (!text) return NextResponse.json({ error: 'ההודעה ריקה' }, { status: 400 })
    if (!r.decision_email) return NextResponse.json({ error: 'הבקשה עוד לא נשלחה לגורם המאשר' }, { status: 400 })
    const wanted = new Set<string>(Array.isArray(docUrls) ? docUrls.map(String) : [])
    const chosen = docs.filter(d => wanted.has(d.file_url))
    const attachments = await loadAttachments(admin, chosen.map(d => ({ url: d.file_url, name: d.file_name || docName(d) })))
    const headers = await managerThreadHeaders(admin, id)
    const subject = `Re: ${financialAidManagerEmail(managerMailData(row, null, [])).subject}`
    const sent = await deliverMail(target, subject, aidManagerFollowupEmail(text), attachments.length ? attachments : undefined, {
      ...mailFor('aid'), fromName: AID_MANAGER_SIGNATURE, replyTo: replyTo!, gmailPriority: 'never', expectsReply: true, transactional: true,
      sentBy: staffName, ...headers,
    })
    if (!sent.ok) {
      console.error('financial-aid followup error:', sent.error)
      return NextResponse.json({ error: 'שליחת ההודעה למנהל נכשלה. נסו שוב.' }, { status: 500 })
    }
    await syncEmail()
    await recordManagerOutgoing(admin, id, {
      body: text, senderId: staff.userId, senderName: AID_MANAGER_SIGNATURE,
      attachments: chosen.map(d => ({ filename: docName(d), url: d.file_url })),
    })
    return NextResponse.json({ ok: true })
  }

  // תזכורת: באותו שרשור, רק לבקשה שכבר ממתינה למנהל
  if (remind) {
    if (r.status !== 'awaiting_decision' || !r.decision_email || r.decision_reply) {
      return NextResponse.json({ error: 'אפשר לשלוח תזכורת רק לבקשה שממתינה לתשובת המנהל' }, { status: 400 })
    }
    const mail = financialAidManagerEmail({ ...managerMailData(row, null, docs.map(docName)), lineage, reminder: true })
    const headers = await managerThreadHeaders(admin, id)
    const sent = await deliverMail(target, `Re: ${mail.subject.replace(/^תזכורת: /, '')}`, mail.html, undefined, {
      ...mailFor('aid'), fromName: senderName(row), replyTo: replyTo!, gmailPriority: 'never', expectsReply: true, transactional: true,
      sentBy: staffName, ...headers,
    })
    if (!sent.ok) {
      console.error('financial-aid reminder error:', sent.error)
      return NextResponse.json({ error: 'שליחת התזכורת נכשלה. נסו שוב.' }, { status: 500 })
    }
    const now = new Date().toISOString()
    await admin.from('financial_aid_requests').update({ reminder_sent_at: now, updated_at: now, ...(decisionEmail ? { decision_email: decisionEmail } : {}) }).eq('id', id)
    await recordManagerOutgoing(admin, id, { body: 'תזכורת: הבקשה עדיין ממתינה לתשובתך.', senderId: staff.userId, senderName: senderName(row) })
    return NextResponse.json({ ok: true })
  }

  // 🔴 13.12.2026 (החלטת המשתמש): משפחה שטרם אושרה באיגוד אינה חוסמת שליחה למנהל.

  // 🔴 14.12.2026 (החלטת המשתמש): פרטי חשבון הבנק חובה ותמיד מופיעים במכתב.
  // בטופס הם כבר חובה; כאן נחסמות רק בקשות ישנות שהוגשו לפני שהשדה נוסף.
  if (!preview && !aidBankLine(row.applicant_details?.bank)) {
    return NextResponse.json({ error: 'בבקשה חסרים פרטי חשבון בנק, ולא ניתן לשלוח אותה לגורם המאשר. יש לבקש מהמבקש להשלים אותם.' }, { status: 400 })
  }

  // שליחה מחדש של המכתב המלא — רק כשממתינים לתשובה (הגורם המאשר לא ראה / לא קלט)
  if (resend && (r.status !== 'awaiting_decision' || r.decision_reply)) {
    return NextResponse.json({ error: 'אפשר לשלוח מחדש רק בקשה שממתינה לתשובת הגורם המאשר' }, { status: 400 })
  }
  if (!decisionEmail && !preview) return NextResponse.json({ error: 'לא הוגדר מייל המנהל. הגדירו אותו בראש הדף.' }, { status: 400 })

  // "הגיש בעבר": פנימי, מוצג רק למנהל
  const idNum = String(row.applicant_id_number || ben?.id_number || '').replace(/\D/g, '')
  const ors = [row.beneficiary_id ? `beneficiary_id.eq.${row.beneficiary_id}` : '', idNum ? `applicant_id_number.eq.${idNum}` : '', idNum ? `applicant_id_number.eq.${idNum.replace(/^0+/, '')}` : ''].filter(Boolean)
  const others = ors.length
    ? ((await admin.from('financial_aid_requests').select('*').or(ors.join(',')).lt('created_at', row.created_at)).data ?? []) as AidRowForMail[]
    : []
  const prev = findPrevious(row, [row, ...others])

  const personalNote = String(note ?? '').trim().slice(0, 1000)
  const mail = financialAidManagerEmail({ ...managerMailData(row, prev, docs.map(docName)), lineage, personalNote })
  const docList: { url: string; name?: string | null; label: string }[] = docs.length
    ? docs.map(d => ({ url: d.file_url, name: d.file_name, label: docName(d) }))
    : ((req as { document_url?: string }).document_url
      ? [{ url: (req as { document_url: string }).document_url, name: (req as { document_name?: string }).document_name, label: (req as { document_name?: string }).document_name || 'מסמך' }]
      : [])

  // תצוגת המייל בלשונית "הגורם המאשר": אותו מייל בדיוק, בלי לשלוח
  if (preview) {
    return NextResponse.json({
      ok: true, subject: mail.subject, html: mail.html, text: htmlToText(mail.html),
      fromName: senderName(row), to: decisionEmail || null,
      attachments: docList.map(d => ({ name: d.label, url: d.url })),
    })
  }

  const attachments = await loadAttachments(admin, docList)

  // 🔴 13.12.2026: Resend ולא Gmail — ראו lib/aidDecisionReply. תשובת המנהל חוזרת
  // לכתובת office+d<token>@ ונקלטת ב-resend-inbound.
  const opts = {
    ...mailFor('aid'), fromName: senderName(row), replyTo: replyTo!, gmailPriority: 'never' as const, expectsReply: true, transactional: true,
    sentBy: staffName, inReplyTo: managerThreadAnchor(id), references: managerThreadAnchor(id),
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
  await recordManagerOutgoing(admin, id, {
    body: htmlToText(mail.html), senderId: staff.userId, senderName: senderName(row),
    attachments: attachmentSkipped ? [] : docList.map(d => ({ filename: d.label, url: d.url })),
  })
  return NextResponse.json({ ok: true, attachmentSkipped })
}
