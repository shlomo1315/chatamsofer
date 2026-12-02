import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { verifySignature } from '@/lib/signedToken'
import { sendEmail, templateRegistrationConfirmed } from '@/lib/email'
import { mailFor } from '@/lib/departments'
import { validateIsraeliId } from '@/lib/validation'
import { addDescendantToMailing } from '@/lib/gilyonotDescendants'
import { attachOrphanMailToBeneficiary } from '@/lib/legacyMailSync'

function verifyNonce(nonce: string, email: string): boolean {
  try {
    const decoded = Buffer.from(nonce, 'base64url').toString()
    const lastColon = decoded.lastIndexOf(':')
    const payload = decoded.slice(0, lastColon)
    const sig = decoded.slice(lastColon + 1)
    const [storedEmail, expStr] = payload.split(':')
    const exp = parseInt(expStr, 10)

    if (storedEmail !== email) return false
    if (isNaN(exp) || exp < Date.now()) return false

    // ⚠️ נכשל-סגור בהיעדר סוד חתימה (ראו lib/signedToken)
    return verifySignature(payload, sig)
  } catch {
    return false
  }
}

export async function POST(request: NextRequest) {
  // ── הגבלת קצב: אין. ──
  // ⚠️ אל תחזירו לכאן תקרת IP — אותה סיבה בדיוק כמו ב-portal/public-register:
  // IP אחד ≠ אדם אחד (סינון NetFree/רימון ורשתות משותפות), ותקרה של 10 לשעה
  // חסמה משפחות לגיטימיות. ההגנה כאן היא ה-nonce החתום על המייל + ת"ז ייחודית
  // במסד עם ספרת ביקורת.

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  const {
    nonce,
    email,
    id_number,
    full_name,
    phone,
    phone2,
    address,
    city,
    birth_date,
    gender,
    marital_status,
    children_count,
    notes,
    lineage_node_id,
    spouse_name,
    spouse_id_number,
  } = body as Record<string, string | number | undefined>

  // Validate nonce
  if (!nonce || !email || !verifyNonce(String(nonce), String(email))) {
    return NextResponse.json({ error: 'פג תוקף האימות. אנא התחל מחדש.' }, { status: 401 })
  }

  // Validate required fields
  if (!id_number || !full_name || !phone) {
    return NextResponse.json({ error: 'שדות חובה חסרים' }, { status: 400 })
  }

  // Sanitize ID number (digits only) + אימות ספרת ביקורת (אלא אם דרכון)
  const cleanId = String(id_number).replace(/\D/g, '')
  const isPassport = String((body as Record<string, unknown>).id_doc_type ?? 'id') === 'passport'
  if (isPassport) {
    if (String(id_number).trim().length < 5) return NextResponse.json({ error: 'מספר דרכון לא תקין' }, { status: 400 })
  } else if (!validateIsraeliId(cleanId)) {
    return NextResponse.json({ error: 'מספר תעודת זהות לא תקין' }, { status: 400 })
  }

  const adminClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  // Check uniqueness by ID number
  const { data: existingById } = await adminClient
    .from('beneficiaries')
    .select('id')
    .eq('id_number', cleanId)
    .maybeSingle()

  if (existingById) {
    return NextResponse.json({ error: 'תעודת זהות זו כבר רשומה במערכת' }, { status: 409 })
  }

  // Check uniqueness by email
  const { data: existingByEmail } = await adminClient
    .from('beneficiaries')
    .select('id')
    .eq('email', String(email))
    .maybeSingle()

  // 🔴 אכיפת שם עיר מהמאגר הרשמי — אותה בדיקה כמו ב-public-register.
  //
  // ⚠️ המסלול הזה ציבורי ולא היה בו שום אימות עיר, ולכן כל מחרוזת
  // נשמרה כמו-שהיא. שני מסלולי רישום עם שתי רמות אכיפה = הפרצה נשארת
  // פתוחה גם אחרי שסוגרים אחד מהם.
  if (city && String(city).trim()) {
    const { isKnownCity } = await import('@/lib/govData')
    if (!(await isKnownCity(adminClient, String(city).trim()))) {
      return NextResponse.json({
        error: 'יש לבחור עיר מתוך הרשימה. לא ניתן להזין עיר שאינה קיימת.',
        field: 'city',
      }, { status: 400 })
    }
  }

  if (existingByEmail) {
    return NextResponse.json({ error: 'כתובת אימייל זו כבר רשומה במערכת' }, { status: 409 })
  }

  const cleanEmail = String(email).toLowerCase().trim()
  const cleanSpouseId = spouse_id_number ? String(spouse_id_number).replace(/\D/g, '') : null
  // 🔴 דורות 2–5 מול הקובץ המאושר — ראו lib/earlyLineageGate. הטופס הזה
  // שולח רק lineage_node_id: בלי שיוך לעץ אין מה לבדוק → בדיקה מעמיקה.
  const { earlyLineageGate } = await import('@/lib/earlyLineageGate')
  const gate = await earlyLineageGate(adminClient, { lineage_node_id: lineage_node_id ? String(lineage_node_id) : null })
  if (gate.unknown) console.error('[register] בדיקת 5 הדורות לא הושלמה — נשלח לבדיקה מעמיקה')
  // 🔴 שבעה דורות לפחות (lib/minGenerations), כמו ברישום מהפורטל. כאן הדור הוא
  // הדור של הצומת שנבחר. עד 02.12 הטופס הזה לא בדק, ומשפחה בדור 2 נכנסה ל"ממתין".
  const { tooFewGenerations, tooFewReason } = await import('@/lib/minGenerations')
  let nodeGen: number | null = null
  if (lineage_node_id) {
    const { data: n } = await adminClient.from('lineage_nodes').select('generation').eq('id', String(lineage_node_id)).maybeSingle()
    nodeGen = Number(n?.generation) || null
  }
  const tooFew = tooFewGenerations(nodeGen)
  const initialStatus = tooFew ? 'rejected' : gate.deep ? 'deep_review' : 'pending'
  const initialReason = tooFew ? tooFewReason(nodeGen as number) : gate.deep ? gate.reason : null

  const { data: insertedBen, error } = await adminClient.from('beneficiaries').insert({
    id_number: cleanId,
    full_name: String(full_name).trim(),
    phone: String(phone).trim(),
    phone2: phone2 ? String(phone2).trim() : null,
    email: cleanEmail,
    address: address ? String(address).trim() : null,
    city: city ? String(city).trim() : null,
    birth_date: birth_date || null,
    gender: gender || null,
    marital_status: marital_status ? String(marital_status) : null,
    children_count: typeof children_count === 'number' ? children_count : parseInt(String(children_count || '0'), 10),
    notes: notes ? String(notes).trim() : null,
    lineage_node_id: lineage_node_id ? String(lineage_node_id) : null,
    spouse_name: spouse_name ? String(spouse_name).trim() : null,
    spouse_id_number: cleanSpouseId,
    eligibility_status: initialStatus,
    ...(initialReason ? { deep_review_reason: initialReason } : {}),
    is_active: true,
    // באיזה אופן נרשם — הראוט הזה הוא הרישום מהאתר שלנו
    registration_source: 'portal',
  }).select('id').single()

  if (error) {
    console.error('Registration error:', error.message)
    if (error.code === '23505') {
      return NextResponse.json({ error: 'פרטים אלו כבר קיימים במערכת' }, { status: 409 })
    }
    return NextResponse.json({ error: 'שגיאה בשמירת הנתונים. אנא נסה שוב.' }, { status: 500 })
  }

  // צירוף אוטומטי לרשימת הדיוור (best-effort, מכבד הסרה קיימת)
  await addDescendantToMailing(adminClient, { id: insertedBen?.id, email: cleanEmail, full_name: String(full_name) })

  // שיוך למפרע: מיילים ישנים של הנרשם שכבר במערכת אך ללא שיוך — לקשר אליו כעת (לא חוסם).
  if (insertedBen?.id) {
    attachOrphanMailToBeneficiary(adminClient, {
      id: insertedBen.id, email: cleanEmail, id_number: cleanId, spouse_id_number: cleanSpouseId,
    }).catch(e => console.error('[register] attach orphan mail failed:', e))
  }

  // סדר דורות שלא תואם את הקובץ → קישור לתיקון מיד (לא חוסם). ראו lib/lineageInquiry.
  if ((gate.deep || tooFew) && insertedBen?.id) {
    import('@/lib/lineageInquiry').then(m => m.autoSendLineageFixLink(adminClient, insertedBen.id))
      .catch(e => console.error('[register] lineage fix link failed:', e))
  }

  // Send confirmation email (non-blocking)
  sendEmail({ ...templateRegistrationConfirmed(String(full_name).trim()), to: cleanEmail }, mailFor('igud'))
    .catch(e => console.error('[register] confirmation email failed:', e))

  return NextResponse.json({ ok: true })
}
