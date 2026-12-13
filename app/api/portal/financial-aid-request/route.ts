import { awaitingFixById, AWAITING_FIX_MESSAGE } from '@/lib/awaitingFixServer'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { deliverMail, urlToAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { requestReceivedEmail } from '@/lib/emailTemplates'
import { ensureEmailTexts } from '@/lib/emailTextsStore'
import { signedDocUrl } from '@/lib/docUrl'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { notifyRejectedRequest } from '@/lib/rejectedRequestMail'
import { rateLimit } from '@/lib/rateLimit'
import { isDepartmentAccessible, departmentClosedMessage } from '@/lib/departmentGates'

export const dynamic = 'force-dynamic'

const BUCKET = 'documents'
const MAX_SIZE = 10 * 1024 * 1024

// סוגי קבצים מותרים בלבד — מסמכים ותמונות. ה-Content-Type נקבע בשרת לפי הסיומת.
const ALLOWED_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', gif: 'image/gif', pdf: 'application/pdf',
}

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// בקשת סיוע רפואי מהטופס הציבורי: נימוק + מסמך מצורף.
export async function POST(request: NextRequest) {
  // 🔴 13.12.2026: בקשות סיוע מתקבלות רק מהטופס המלא (/medical), שמחייב פרטי חשבון בנק.
  // הנתיב הזה שמר בקשה בלי בנק. דף ישן שנשאר פתוח מקבל הודעה ברורה במקום שמירה חסרה.
  if (request.method === 'POST') return NextResponse.json({ error: 'טופס הבקשה עודכן. יש להגיש דרך הקישור /medical' }, { status: 410 })
  await ensureEmailTexts()
  // שער המחלקה — סיוע רפואי סגור → לא מקבלים בקשות
  // ⚠️ ?preview= עוקף את השער לבקשה זו בלבד (ראו lib/departmentGates).
  if (!(await isDepartmentAccessible('financial_aid', request.nextUrl.searchParams.get('preview')))) {
    return NextResponse.json({ error: departmentClosedMessage('financial_aid'), departmentClosed: true }, { status: 403 })
  }
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  let formData: FormData
  try { formData = await request.formData() }
  catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }

  const beneficiaryId = formData.get('beneficiary_id') as string | null
  const reason = (formData.get('reason') as string | null)?.trim() || null
  const file = formData.get('file') as File | null
  if (!beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })
  if (!reason) return NextResponse.json({ error: 'יש לפרט את סיבת הבקשה' }, { status: 400 })

  // אימות סשן הפורטל — הגשת בקשה רק עבור המוטב שאותר בסשן הנוכחי
  const sessionId = getPortalBeneficiaryId(request)
  if (!sessionId || sessionId !== beneficiaryId) {
    return NextResponse.json({ error: 'נדרש אימות מחדש — נא לבצע כניסה מחדש לפורטל' }, { status: 401 })
  }

  // הגבלת קצב per-מוטב — בולמת הצפת בקשות (spam / double-submit)
  if (!rateLimit(`financial-aid-request:${sessionId}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'הגשת יותר מדי בקשות. נסה שוב מאוחר יותר.' }, { status: 429 })
  }

  const { data: ben } = await admin
    .from('beneficiaries')
    .select('id, eligibility_status, rejection_reason, email, full_name, family_name, id_number, phone, address, city, marital_status, spouse_name, spouse_id_number, children_count')
    .eq('id', beneficiaryId)
    .maybeSingle()
  if (!ben) return NextResponse.json({ error: 'נרשם לא נמצא' }, { status: 404 })
  if (ben.eligibility_status === 'rejected') {
    notifyRejectedRequest(ben)
    return NextResponse.json({ error: 'הגשת בקשה אינה זמינה עבור חשבון זה' }, { status: 403 })
  }
  // 🔴 06.12 (שלמה): נשלח בירור ולא טופל ⇒ "ממתין לתיקון", אין הגשת בקשות (lib/awaitingFix).
  if (await awaitingFixById(admin, ben.id)) {
    return NextResponse.json({ error: AWAITING_FIX_MESSAGE, awaitingFix: true }, { status: 403 })
  }

  let documentUrl: string | null = null
  let documentName: string | null = null
  if (file && typeof file !== 'string') {
    if (file.size > MAX_SIZE) return NextResponse.json({ error: 'הקובץ גדול מ-10MB' }, { status: 400 })
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'pdf'
    // אימות סוג הקובץ בשרת לפי הסיומת — דחיית סוגים לא נתמכים (כגון svg/html)
    const contentType = ALLOWED_TYPES[ext]
    if (!contentType) {
      return NextResponse.json({ error: 'סוג הקובץ אינו נתמך. ניתן להעלות תמונות או PDF בלבד.' }, { status: 400 })
    }
    const path = `${beneficiaryId}/financial-aid/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
    const { error: upErr } = await admin.storage.from(BUCKET).upload(path, await file.arrayBuffer(), { contentType, upsert: false })
    if (upErr) return NextResponse.json({ error: 'שגיאה בהעלאת המסמך' }, { status: 500 })
    documentUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
    documentName = file.name
  }

  const { error } = await admin.from('financial_aid_requests').insert({
    beneficiary_id: beneficiaryId,
    reason,
    document_url: documentUrl,
    document_name: documentName,
    status: 'pending',
  })
  if (error) return NextResponse.json({ error: `שגיאה בשמירת הבקשה: ${error.message}` }, { status: 500 })

  if (ben.email) {
    const benEmail = ben.email
    void (async () => {
      const mail = requestReceivedEmail({
        type: 'financial_aid', firstTime: ben.eligibility_status !== 'approved', beneficiary: ben,
        requestRows: [['סיבת הבקשה', reason]],
        documents: documentUrl ? [{ name: documentName || 'מסמך מצורף', url: await signedDocUrl(admin, documentUrl) }] : [],
      })
      const att = documentUrl ? await urlToAttachment(documentUrl, documentName || 'מסמך-מצורף') : null
      await deliverMail(benEmail, mail.subject, mail.html, att ? [att] : undefined, mailFor('igud'))
    })().catch(() => {})
  }

  return NextResponse.json({ ok: true })
}
