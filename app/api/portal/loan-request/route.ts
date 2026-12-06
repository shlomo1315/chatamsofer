import { awaitingFixById, AWAITING_FIX_MESSAGE } from '@/lib/awaitingFixServer'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { deliverMail, urlToAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { fmtLoanAmount } from '@/lib/loanCurrency'
import { requestReceivedEmail } from '@/lib/emailTemplates'
import { ensureEmailTexts } from '@/lib/emailTextsStore'
import { signedDocUrl } from '@/lib/docUrl'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { ownDocsOnly } from '@/lib/portalDocs'
import { notifyRejectedRequest } from '@/lib/rejectedRequestMail'
import { lineageGateError } from '@/lib/lineageGate'
import { rateLimit } from '@/lib/rateLimit'
import { LOAN_DECLARATIONS, LOAN_MAX_AMOUNT } from '@/lib/emailRequestForms'
import { isDepartmentAccessible, closedMessageFor } from '@/lib/departmentGates'
import { findOpenLoan, openLoanMessageFor } from '@/lib/openLoanGuard'

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

export async function POST(request: NextRequest) {
  await ensureEmailTexts()
  // שער המחלקה — גמ"ח הלוואות סגור → לא מקבלים בקשות (נחסם גם בקריאה ישירה ל-API).
  // ⚠️ קוד תצוגה מוקדמת (?preview=) עוקף את השער לבקשה זו בלבד — כדי שאפשר
  // יהיה לבדוק את כל הזרימה לפני הפתיחה לציבור, בלי לפתוח את המחלקה לכולם.
  // הוא אינו מדלג על אימות, ולידציה או הרשאות — רק על השער עצמו.
  const previewCode = request.nextUrl.searchParams.get('preview')
  if (!(await isDepartmentAccessible('gemach', previewCode))) {
    return NextResponse.json({ error: await closedMessageFor('gemach'), departmentClosed: true }, { status: 403 })
  }
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  const { beneficiary_id, amount, installments, purpose, purpose_details, declaration, notes, document_urls } = body

  if (!beneficiary_id || !amount || !installments || !purpose) {
    return NextResponse.json({ error: 'שדות חובה חסרים' }, { status: 400 })
  }

  // ההצהרה על פנייה קודמת לגמ"ח — שדה חובה, ורק אחת מהאפשרויות המוכרות
  const parsedDeclaration = String(declaration ?? '').trim()
  if (!parsedDeclaration) {
    return NextResponse.json({ error: 'חסרה תשובה: האם פנית בעבר לגמ"ח חתם סופר?' }, { status: 400 })
  }
  if (!LOAN_DECLARATIONS.includes(parsedDeclaration as typeof LOAN_DECLARATIONS[number])) {
    return NextResponse.json({ error: 'התשובה על פנייה קודמת לגמ"ח אינה תקינה' }, { status: 400 })
  }

  // אימות סשן הפורטל — הגשת בקשה רק עבור המוטב שאותר בסשן הנוכחי
  const sessionId = getPortalBeneficiaryId(request)
  if (!sessionId || sessionId !== String(beneficiary_id)) {
    return NextResponse.json({ error: 'נדרש אימות מחדש — נא לבצע כניסה מחדש לפורטל' }, { status: 401 })
  }

  // 🔴 רק מסמכים שהמוטב העלה בעצמו (lib/portalDocs) — נשמרים בבקשה ומצורפים
  // למייל. קודם נתיב של משפחה אחרת הורד וצורף למייל של המגיש.
  const ownDocs = ownDocsOnly<{ url?: string; name?: string }>(document_urls, sessionId)

  // הגבלת קצב per-מוטב — בולמת הצפת בקשות (spam / double-submit)
  if (!rateLimit(`loan-request:${sessionId}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'הגשת יותר מדי בקשות. נסה שוב מאוחר יותר.' }, { status: 429 })
  }

  const parsedAmount = parseFloat(String(amount))
  const parsedInstallments = parseInt(String(installments), 10)

  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    return NextResponse.json({ error: 'סכום לא תקין' }, { status: 400 })
  }
  // ⚠️ התקרה מגיעה מ-LOAN_MAX_AMOUNT ולא ממספר קשיח. הסכום הופיע כאן, בטופס
  // המייל ובטקסטים הציבוריים בשלושה עותקים נפרדים — ושינוי תקרה עדכן רק חלק
  // מהם. מקור אמת אחד מונע מהערוצים לסתור זה את זה.
  if (parsedAmount > LOAN_MAX_AMOUNT) {
    return NextResponse.json({ error: `הסכום המרבי הוא ${LOAN_MAX_AMOUNT.toLocaleString('en-US')}$` }, { status: 400 })
  }
  if (isNaN(parsedInstallments) || parsedInstallments <= 0) {
    return NextResponse.json({ error: 'מספר תשלומים לא תקין' }, { status: 400 })
  }
  if (parsedInstallments > 60) {
    return NextResponse.json({ error: 'מספר התשלומים המרבי הוא 60' }, { status: 400 })
  }
  // מטרת "אחר" — חובה לפרט
  if (String(purpose).trim() === 'אחר' && !(purpose_details && String(purpose_details).trim())) {
    return NextResponse.json({ error: 'יש לפרט את מטרת ההלוואה' }, { status: 400 })
  }

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data: ben } = await admin
    .from('beneficiaries')
    .select('id, eligibility_status, rejection_reason, email, full_name, family_name, id_number, phone, address, city, marital_status, spouse_name, spouse_id_number, children_count, lineage_chain')
    .eq('id', String(beneficiary_id))
    .maybeSingle()

  if (!ben) return NextResponse.json({ error: 'נרשם לא נמצא' }, { status: 404 })
  // 🔴 סדר דורות שגוי נדחה בשרת, כמו שההודעה בטופס מבטיחה (lib/lineageGate)
  const lineageErr = lineageGateError(ben)
  if (lineageErr) return NextResponse.json({ error: lineageErr, lineageInvalid: true }, { status: 403 })
  // בממשק הציבורי גם צאצא בסטטוס "ממתין לאישור" רשאי להגיש — הבקשה עוברת לבדיקת המזכיר.
  // רק צאצא שנדחה אינו רשאי להגיש — ומקבל מייל שהרישום לא אושר.
  if (ben.eligibility_status === 'rejected') {
    notifyRejectedRequest(ben)
    return NextResponse.json({ error: 'הגשת בקשה אינה זמינה עבור חשבון זה' }, { status: 403 })
  }
  // 🔴 06.12 (שלמה): נשלח בירור ולא טופל ⇒ "ממתין לתיקון", אין הגשת בקשות (lib/awaitingFix).
  if (await awaitingFixById(admin, ben.id)) {
    return NextResponse.json({ error: AWAITING_FIX_MESSAGE, awaitingFix: true }, { status: 403 })
  }

  // ⚠️ חסימת בקשה כפולה — הבדיקה האחרונה לפני ה-insert, אחרי כל שאר
  // הוולידציות: אין טעם לומר "יש לך בקשה פתוחה" למי שממילא שלח טופס פגום.
  const openLoan = await findOpenLoan(admin, String(beneficiary_id))
  if (openLoan) {
    return NextResponse.json(
      { error: openLoanMessageFor(openLoan), openLoan: true },
      { status: 409 },
    )
  }

  const monthly_payment = parsedAmount / parsedInstallments

  const { error } = await admin.from('loans').insert({
    beneficiary_id: String(beneficiary_id),
    amount: parsedAmount,
    installments: parsedInstallments,
    monthly_payment: Math.round(monthly_payment * 100) / 100,
    purpose: String(purpose).trim(),
    purpose_details: purpose_details ? String(purpose_details).trim() : null,
    declaration: parsedDeclaration,
    notes: notes ? String(notes).trim() : null,
    document_urls: ownDocs.length ? ownDocs : null,
    status: 'pending',
  })

  if (error) {
    return NextResponse.json({ error: 'שגיאה בשמירת הבקשה. אנא נסה שוב.' }, { status: 500 })
  }

  // אישור קבלה לצאצא (לא חוסם את הבקשה אם המייל נכשל) — כולל פרטי המבקש, פרטי ההלוואה והמסמכים
  if (ben.email) {
    const benEmail = ben.email
    const docs = ownDocs.map(d => ({ name: d.name || 'מסמך מצורף', url: d.url as string }))
    void (async () => {
      const signedDocs = await Promise.all(docs.map(async d => ({ name: d.name, url: await signedDocUrl(admin, d.url) })))
      const mailData = requestReceivedEmail({
        type: 'loan', firstTime: ben.eligibility_status !== 'approved', beneficiary: ben,
        requestRows: [
          ['מטרת ההלוואה', String(purpose).trim()],
          ['פירוט', purpose_details ? String(purpose_details).trim() : ''],
          ['סכום מבוקש', fmtLoanAmount(parsedAmount)],
          ['מספר תשלומים', parsedInstallments],
          ['תשלום חודשי משוער', fmtLoanAmount(monthly_payment)],
          ['פנייה קודמת לגמ"ח', parsedDeclaration],
          ['הערות', notes ? String(notes).trim() : ''],
        ],
        documents: signedDocs,
      })
      const atts = (await Promise.all(docs.map(d => urlToAttachment(d.url, d.name)))).filter(Boolean) as { filename: string; mimeType: string; contentB64: string }[]
      await deliverMail(benEmail, mailData.subject, mailData.html, atts.length ? atts : undefined, mailFor('igud'))
    })().catch(() => {})
  }

  return NextResponse.json({ ok: true })
}
