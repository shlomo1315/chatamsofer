import { awaitingFixById, AWAITING_FIX_MESSAGE } from '@/lib/awaitingFixServer'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { deliverMail, urlToAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { requestReceivedEmail } from '@/lib/emailTemplates'
import { ensureEmailTexts } from '@/lib/emailTextsStore'
import { signedDocUrl } from '@/lib/docUrl'
import { validateIsraeliId } from '@/lib/validation'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { isOwnDoc } from '@/lib/portalDocs'
import { notifyRejectedRequest } from '@/lib/rejectedRequestMail'
import { lineageGateError } from '@/lib/lineageGate'
import { defaultRecoveryDays, type BabyEntry } from '@/lib/maternity'
import { rateLimit } from '@/lib/rateLimit'
import { MATERNITY_SUBMIT_DAYS } from '@/lib/emailRequestForms'
import { isDepartmentAccessible, departmentClosedMessage } from '@/lib/departmentGates'
import { canSubmitBirthFromPortal, BIRTH_NOT_MARRIED_MESSAGE } from '@/lib/birthEligibility'

export const dynamic = 'force-dynamic'

// לידה שקטה — מרווח מינימלי בין בקשות של אותה יולדת (חודשים).
// כלומר עד שתי בקשות בשנה. אין לנולד ת"ז, ולכן זו המגבלה היחידה שמונעת
// הגשות חוזרות באותו יום.
const SILENT_BIRTH_COOLDOWN_MONTHS = 6

// 🔴 משפחה שמזוהה בדרכון — מרווח מינימלי בין בקשות לידה (חודשים).
// ⚠️ אין מספר זיהוי יציב לנולד, ולכן בדיקת הכפילות לפי baby_id_number
// אינה מגינה. 10 חודשים הוא פרק הזמן המינימלי הסביר בין לידות.
const PASSPORT_COOLDOWN_MONTHS = 9

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

export async function POST(request: NextRequest) {
  await ensureEmailTexts()
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  const { beneficiary_id, birth_date, baby_name, baby_gender, recovery_home, notes, baby_id_number, baby_id_type, birth_certificate_url, birth_certificate_url_2, birth_type, is_twins, babies } = body

  if (!beneficiary_id || !birth_date) {
    return NextResponse.json({ error: 'שדות חובה חסרים' }, { status: 400 })
  }

  // ⚠️ אישור לידה חובה — נבדק בשרת ולא רק בקליינט. בלי זה, בקשה שנשלחה ישירות
  // ל-API (בעקיפת הטופס) הצליחה להיקלט ללא אישור לידה כלל.
  if (!birth_certificate_url || !String(birth_certificate_url).trim()) {
    return NextResponse.json({ error: 'חובה לצרף אישור לידה' }, { status: 400 })
  }

  // 🔴 בלידת תאומים יש שני אישורי לידה נפרדים (אחד לכל תינוק), ולא מסמך
  // משותף — לכן שני הקבצים חובה, לא רק הראשון.
  if (is_twins === true && (!birth_certificate_url_2 || !String(birth_certificate_url_2).trim())) {
    return NextResponse.json({ error: 'חובה לצרף אישור לידה עבור כל אחד משני התאומים' }, { status: 400 })
  }


  // ── בחירת ההטבות: כרטיס מזון ו/או בית החלמה ──
  // undefined = לא נשלח (לקוח ישן) → נחשב true, כדי לשמור על התנהגות "שתיהן".
  const wantsFoodCard = body.wants_food_card !== false
  const wantsRecovery = body.wants_recovery !== false
  // חובה לבחור לפחות אחת
  if (!wantsFoodCard && !wantsRecovery) {
    return NextResponse.json({ error: 'יש לבחור לפחות אחת מההטבות: כרטיס מזון או בית החלמה.' }, { status: 400 })
  }
  // בית החלמה נדרש רק אם נבחר. אם לא נבחר — מתעלמים מהערך שנשלח.
  const recoveryHomeVal = wantsRecovery ? (recovery_home ? String(recovery_home).trim() : '') : ''
  if (wantsRecovery && !recoveryHomeVal) {
    return NextResponse.json({ error: 'יש לבחור בית החלמה.' }, { status: 400 })
  }

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // ── צילומי תעודות הזהות והספחים ──
  //
  // 🔴 נדרשים בכל בקשת לידה (רגילה ושקטה), גם ממשפחה מאושרת. עד כה נדרש
  // אישור לידה בלבד, והצילומים נדרשו רק ממשפחה שטרם אושרה — כלומר משפחה
  // מאושרת הגישה בקשה בלי שום מסמך מזהה, והם נאספו ידנית מחוץ למערכת.
  // אותו כלל שכבר חל על בקשת הלוואה.
  //
  // ⚠️ נבדק בשרת ולא רק בטופס, מאותה סיבה כמו אישור הלידה: בקשה שנשלחת
  // ישירות ל-API עוקפת כל בדיקה שנעשית בלקוח בלבד.
  //
  // ⚠️ הרשימה נגזרת מהמצב המשפחתי ולא מ-required_docs: הצ'ק-ליסט של
  // המזכירות נקבע לצורך אישור הרישום ועשוי להיות ריק אחרי שהושלם.
  {
    const { data: benRow } = await admin.from('beneficiaries')
      .select('marital_status').eq('id', String(beneficiary_id)).maybeSingle()
    const ms = (benRow as { marital_status?: string | null } | null)?.marital_status ?? ''
    // 🔴 16.12 — מהפורטל: נשואים בלבד. לא נשואים פונים למחלקה במייל, והמזכירות
    // פותחת להם לידה במסך הניהול. ראו lib/birthEligibility.
    if (!canSubmitBirthFromPortal(ms)) {
      return NextResponse.json({ error: BIRTH_NOT_MARRIED_MESSAGE }, { status: 403 })
    }
    const needed = ms === 'נשואים' ? ['id_husband', 'id_husband_appx', 'id_wife', 'id_wife_appx']
      : ['גרושה', 'אלמנה'].includes(ms) ? ['id_wife', 'id_wife_appx']
      : ['id_husband', 'id_husband_appx']

    const { data: docRows } = await admin.from('documents')
      .select('doc_type').eq('beneficiary_id', String(beneficiary_id)).in('doc_type', needed)
    const have = new Set((docRows ?? []).map(d => (d as { doc_type: string }).doc_type))
    const missing = needed.filter(d => !have.has(d))
    if (missing.length) {
      const LABEL: Record<string, string> = {
        id_husband: 'תעודת זהות של הבעל', id_husband_appx: 'ספח של הבעל',
        id_wife: 'תעודת זהות של האישה', id_wife_appx: 'ספח של האישה',
      }
      return NextResponse.json(
        { error: `חובה לצרף: ${missing.map(d => LABEL[d] ?? d).join(', ')}` },
        { status: 400 },
      )
    }
  }

  // ── בחירת מוקד איסוף הכרטיס — חובה כשנבחר כרטיס מזון ──
  // הכרטיס ניתן לאיסוף רק במוקד שנבחר כאן, ולא בכל מוקד אחר.
  let cardCenterId: string | null = null
  if (wantsFoodCard) {
    cardCenterId = body.card_center_id ? String(body.card_center_id).trim() : ''
    if (!cardCenterId) {
      return NextResponse.json({ error: 'יש לבחור מוקד לאיסוף כרטיס המזון.' }, { status: 400 })
    }
    const { data: center } = await admin.from('card_centers')
      .select('id').eq('id', cardCenterId).eq('is_active', true).maybeSingle()
    if (!center) {
      return NextResponse.json({ error: 'המוקד שנבחר אינו זמין. אנא בחרו מוקד אחר.' }, { status: 400 })
    }
  }

  // ⚠️ שער המחלקה — אם עזר יולדות סגור כרגע, לא מקבלים בקשות חדשות.
  // נבדק לפני כל עיבוד, כדי שגם בקשה שנשלחת ישירות ל-API (עוקפת את הטופס) תיחסם.
  // ⚠️ ?preview= עוקף את השער לבקשה זו בלבד (ראו lib/departmentGates).
  if (!(await isDepartmentAccessible('maternity', request.nextUrl.searchParams.get('preview')))) {
    return NextResponse.json({ error: departmentClosedMessage('maternity'), departmentClosed: true }, { status: 403 })
  }

  // ── חלון ההגשה: 30 יום מהלידה (המימוש הוא 6 שבועות — ראה MATERNITY_SUBMIT_DAYS) ──
  // בורר התאריכים בטופס כבר מגביל, אבל אסור להסתמך על הלקוח: בקשה שנשלחת
  // ישירות ל-API עוקפת אותו לגמרי. זה אותו כלל שנאכף בהגשה במייל.
  const bd = new Date(String(birth_date))
  if (isNaN(bd.getTime())) {
    return NextResponse.json({ error: 'תאריך לידה אינו תקין' }, { status: 400 })
  }
  bd.setHours(0, 0, 0, 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const deadline = new Date(bd.getTime() + MATERNITY_SUBMIT_DAYS * 86400000)
  const fmt = (d: Date) => d.toLocaleDateString('he-IL')

  if (today > deadline) {
    return NextResponse.json({
      error: `ניתן להגיש בקשה עד 30 יום מתאריך הלידה. תאריך הלידה שצוין הוא ${fmt(bd)}, והמועד האחרון להגשה היה ${fmt(deadline)}. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד.`,
    }, { status: 400 })
  }
  if (bd.getTime() > today.getTime()) {
    return NextResponse.json({ error: 'תאריך הלידה הוא בעתיד — נא לבדוק את התאריך שהוזן' }, { status: 400 })
  }

  // אימות סשן הפורטל — הגשת בקשה רק עבור המוטב שאותר בסשן הנוכחי
  const sessionId = getPortalBeneficiaryId(request)
  if (!sessionId || sessionId !== String(beneficiary_id)) {
    return NextResponse.json({ error: 'נדרש אימות מחדש — נא לבצע כניסה מחדש לפורטל' }, { status: 401 })
  }

  // 🔴 אישור הלידה חייב להיות קובץ שהמוטב העלה בעצמו (lib/portalDocs) —
  // אחרת נתיב של משפחה אחרת הורד וצורף למייל של המגיש.
  if (!isOwnDoc(birth_certificate_url, sessionId)
    || (is_twins === true && !isOwnDoc(birth_certificate_url_2, sessionId))) {
    return NextResponse.json({ error: 'קובץ אישור הלידה לא תקין — נא להעלות אותו מחדש' }, { status: 400 })
  }

  // הגבלת קצב per-מוטב — בולמת הצפת בקשות (spam / double-submit)
  if (!rateLimit(`birth-request:${sessionId}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'הגשת יותר מדי בקשות. נסה שוב מאוחר יותר.' }, { status: 429 })
  }

  // לידה שקטה: ללא פרטי ילד (שם/ת.ז/מין) — רק מסמך אישור
  const isSilent = birth_type === 'silent'
  const twins = !isSilent && is_twins === true

  // בונים את רשימת התינוקות — בלידת תאומים מגיע מערך babies (שני תינוקות),
  // אחרת נופלים לשדות התינוק הבודד (תאימות לאחור עם לקוחות ישנים).
  type RawBaby = { name?: unknown; gender?: unknown; id_type?: unknown; id_number?: unknown }
  const rawBabies: RawBaby[] = Array.isArray(babies) && babies.length
    ? (babies as RawBaby[])
    : [{ name: baby_name, gender: baby_gender, id_type: baby_id_type, id_number: baby_id_number }]

  // נרמול + אימות כל תינוק (מדולג כליל בלידה שקטה)
  const normBabies: BabyEntry[] = []
  if (!isSilent) {
    const active = rawBabies.slice(0, twins ? 2 : 1)
    if (twins && active.length < 2) {
      return NextResponse.json({ error: 'בלידת תאומים יש להזין את פרטי שני התינוקות' }, { status: 400 })
    }
    for (const b of active) {
      const idRaw = b.id_number ? String(b.id_number).trim() : ''
      const isPass = b.id_type === 'passport'
      const gender = b.gender === 'male' || b.gender === 'female' ? b.gender : null
      if (!idRaw) return NextResponse.json({ error: 'יש להזין תעודת זהות או דרכון של הנולד/ת' }, { status: 400 })
      if (!isPass && !validateIsraeliId(idRaw)) {
        return NextResponse.json({ error: 'תעודת הזהות של הנולד/ת אינה תקינה' }, { status: 400 })
      }
      const idNorm = isPass ? idRaw : idRaw.replace(/\D/g, '').padStart(9, '0')
      normBabies.push({ name: b.name ? String(b.name).trim() : null, gender, id_type: isPass ? 'passport' : 'id', id_number: idNorm })
    }
    // תאומים — חובה שתי תעודות זהות שונות
    if (twins && normBabies[0].id_number === normBabies[1].id_number) {
      return NextResponse.json({ error: 'שני התאומים חייבים להיות עם תעודות זהות שונות' }, { status: 400 })
    }
  }
  const primary = normBabies[0]

  const { data: ben } = await admin
    .from('beneficiaries')
    .select('id, eligibility_status, rejection_reason, email, full_name, family_name, id_number, phone, address, city, marital_status, spouse_name, spouse_id_number, children_count, id_doc_type, spouse_doc_type, lineage_chain')
    .eq('id', String(beneficiary_id))
    .maybeSingle()

  if (!ben) return NextResponse.json({ error: 'נרשם לא נמצא' }, { status: 404 })
  // 🔴 סדר דורות שגוי נדחה בשרת, כמו שההודעה בטופס מבטיחה (lib/lineageGate)
  const lineageErr = lineageGateError(ben)
  if (lineageErr) return NextResponse.json({ error: lineageErr, lineageInvalid: true }, { status: 403 })
  if (ben.eligibility_status === 'rejected') {
    notifyRejectedRequest(ben)
    return NextResponse.json({ error: 'הגשת בקשה אינה זמינה עבור חשבון זה' }, { status: 403 })
  }
  // 🔴 06.12 (שלמה): נשלח בירור ולא טופל ⇒ "ממתין לתיקון", אין הגשת בקשות (lib/awaitingFix).
  if (await awaitingFixById(admin, ben.id)) {
    return NextResponse.json({ error: AWAITING_FIX_MESSAGE, awaitingFix: true }, { status: 403 })
  }

  // ── לידה שקטה: הגשה אחת ל-6 חודשים ──
  // ⚠️ בלידה שקטה אין ת"ז לנולד, ולכן בדיקת הכפילות שלמטה (לפי baby_id_number)
  // אינה רצה עליה כלל — ולא הייתה שום מגבלה. בפועל אותה יולדת הגישה כמה
  // בקשות באותו יום. מגבילים להגשה אחת כל 6 חודשים (עד פעמיים בשנה).
  // בקשה שנדחתה (cancelled) אינה נספרת, בעקביות עם בדיקת הכפילות.
  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 אותו צינון חל על משפחה או נולד שמזוהים בדרכון — 6 חודשים.
  //
  // ⚠️ למי שאין ת"ז ישראלית אין מספר יציב לנולד, ולכן בדיקת הכפילות לפי
  // baby_id_number אינה מגינה: משפחת לוק (15.09) הגישה ארבע בקשות על
  // אותו תינוק והקלידה בכל פעם מספר אחר — פעמיים את מספרי ההורים עצמם.
  // כל בקשה נראתה כתינוק חדש, ואחת מהן אושרה וכרטיס נטען.
  //
  // ⚠️ 9 חודשים: מרווח מינימלי בין הגשות, ולכן
  // בקשה שנייה בתוכו היא כמעט תמיד כפילות ולא לידה חדשה.
  // ─────────────────────────────────────────────────────────────────────────
  // גם כשהנולד מזוהה בדרכון (אף שההורים בת"ז) אין לו מספר יציב, ולכן אותו צינון.
  const isPassportFamily = ben.id_doc_type === 'passport' || ben.spouse_doc_type === 'passport' || normBabies.some(b => b.id_type === 'passport')
  if (isSilent || isPassportFamily) {
    const months = isSilent ? SILENT_BIRTH_COOLDOWN_MONTHS : PASSPORT_COOLDOWN_MONTHS
    const since = new Date()
    since.setMonth(since.getMonth() - months)
    let q = admin
      .from('maternity_aids')
      .select('id, created_at')
      .eq('beneficiary_id', String(beneficiary_id))
      .not('status', 'eq', 'cancelled')
      .gte('created_at', since.toISOString())
    // ⚠️ בלידה שקטה הצינון חל על לידות שקטות בלבד, כדי שלא יחסום לידה
    // רגילה שיש לה ת"ז ובדיקת כפילות משלה.
    if (isSilent) q = q.eq('birth_type', 'silent')
    const { data: recent } = await q
      .order('created_at', { ascending: false })
      .limit(1)
    if (recent?.length) {
      const last = new Date(recent[0].created_at as string)
      const next = new Date(last)
      next.setMonth(next.getMonth() + months)
      const fmtDate = (d: Date) => d.toLocaleDateString('he-IL')
      return NextResponse.json({
        error: `כבר הוגשה בקשה מסוג זה בתאריך ${fmtDate(last)}. ניתן להגיש בקשה נוספת החל מ-${fmtDate(next)}. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד.`,
        duplicate: 'cooldown',
      }, { status: 409 })
    }
  }

  // מניעת כפילויות — בודקים כל אחת מתעודות הזהות של הנולדים (בלידה שקטה אין ת.ז)
  for (const b of normBabies) {
    const idNorm = b.id_number as string
    // ⚠️ בקשות קודמות עשויות היו לשמור את baby_id_number בלי padding (למשל
    // "12345678" מול "012345678"). בדיקה לפי הערך המנורמל בלבד פספסה אותן,
    // ואז המערכת אישרה בקשה כפולה על אותו תינוק. בודקים את שתי הצורות.
    const idVariants = Array.from(new Set([idNorm, idNorm.replace(/^0+/, '')].filter(Boolean)))

    // ─────────────────────────────────────────────────────────────────────
    // 🔴 מספר הנולד אינו יכול להיות מספר של אדם קיים במערכת.
    //
    // ⚠️ משפחת לוק (15.09) הזינה אצל התינוק את מספרי הדרכון של ההורים
    // עצמם, וזה עבר. בת"ז ישראלית ספרת הביקורת חוסמת מספר מומצא, אבל
    // בדרכון אין מה לבדוק — ולכן הבדיקה היחידה האפשרית היא שהמספר אינו
    // שייך כבר למישהו אחר.
    //
    // ⚠️ נבדק מול שני השדות: המוטב ובן/בת הזוג. מספר של אח שכבר רשום
    // כמוטב בעצמו ייחסם גם הוא — וזה נכון: אותו מספר אינו יכול לשמש
    // שני אנשים.
    // ─────────────────────────────────────────────────────────────────────
    // ⚠️ שתי שאילתות `in` ולא `.or()` עם מחרוזת בנויה: ערך הדרכון מגיע
    // מהמשתמש כפי שהוא, ופסיק או נקודה בתוכו שוברים את תחביר ה-or —
    // או גרוע מכך, משנים את משמעות התנאי. ראו ביקורת האבטחה מ-02.09.
    const [{ data: asSelf }, { data: asSpouse }] = await Promise.all([
      admin.from('beneficiaries').select('id').in('id_number', idVariants).limit(1),
      admin.from('beneficiaries').select('id').in('spouse_id_number', idVariants).limit(1),
    ])
    const belongsToAdult = [...(asSelf ?? []), ...(asSpouse ?? [])]
    if (belongsToAdult.length) {
      return NextResponse.json({
        error: 'מספר הזיהוי שהוזן עבור הנולד שייך כבר לאדם אחר הרשום במערכת. ' +
          'יש להזין את מספר הדרכון או תעודת הזהות של הנולד עצמו.',
        duplicate: 'belongs_to_adult',
      }, { status: 409 })
    }
    // ⚠️ מניעת בקשה חוזרת על *אותו תינוק* (לפי ת"ז) — לתמיד. אם כבר הוגשה בקשת
    // לידה על ת"ז זו, אי אפשר להגיש עליה שוב, בכל סטטוס (כולל אחרי אישור):
    //   • אושרה (active) → "הבקשה ללידה זו כבר אושרה".
    //   • בתהליך (pending/deep_review) → "כבר הגשתם בקשה, הבקשה בטיפול".
    // כך תאומים/לידה חדשה עם ת"ז שונה עדיין מותרים — רק לא כפילות על אותו ילד.
    const { data: existingAid } = await admin
      .from('maternity_aids')
      .select('id, status')
      .in('baby_id_number', idVariants)
      .not('status', 'eq', 'cancelled')   // בקשה שנדחתה — לא חוסמת הגשה מחדש
      .limit(1)
    if (existingAid?.length) {
      const approved = existingAid[0].status === 'active' || existingAid[0].status === 'completed'
      return NextResponse.json({
        error: approved
          ? 'הבקשה ללידה זו כבר אושרה.'
          : 'כבר הגשתם בקשה ללידה זו, הבקשה בטיפול ותקבלו על כך עדכון בהקדם.',
        duplicate: 'in_progress',
      }, { status: 409 })
    }

    // ─────────────────────────────────────────────────────────────────────
    // 🔴 שער שני: אותה משפחה + אותו תאריך לידה.
    //
    // ⚠️ הבדיקה לפי מספר התינוק לבדה אינה מספיקה, כי המספר עצמו עשוי
    // להיות שגוי. לוק (15.09) הגישו ארבע פעמים על אותו תינוק והקלידו
    // בכל פעם מספר אחר — פעמיים את ת"ז ההורים עצמם — ולכן כל בקשה
    // נראתה כתינוק חדש. אחת מהן כבר אושרה וכרטיס נטען.
    //
    // ⚠️ תאומים נולדים באותו יום ולכן היו נחסמים — אבל הם מוגשים
    // כבקשה אחת (is_twins/babies), ולא כשתי בקשות נפרדות.
    //
    // ⚠️ cancelled אינו חוסם, כמו בשער הראשון: בקשה שנדחתה ניתן להגיש
    // מחדש אחרי תיקון.
    // ─────────────────────────────────────────────────────────────────────
    const { data: sameBirth } = await admin
      .from('maternity_aids')
      .select('id, status')
      .eq('beneficiary_id', ben.id)
      .eq('birth_date', String(birth_date))
      .not('status', 'eq', 'cancelled')
      .limit(1)
    if (sameBirth?.length) {
      const approved = sameBirth[0].status === 'active' || sameBirth[0].status === 'completed'
      return NextResponse.json({
        error: approved
          ? 'הבקשה ללידה זו כבר אושרה. אם מדובר בלידה אחרת, אנא פנו למשרד.'
          : 'כבר הגשתם בקשה ללידה בתאריך זה, הבקשה בטיפול ותקבלו על כך עדכון בהקדם.',
        duplicate: 'same_birth_date',
      }, { status: 409 })
    }
    // ⚠️ החסימה היחידה כאן היא על *בקשת לידה כפולה* (נבדקה למעלה מול maternity_aids).
    // בעבר חסמנו גם אם הת"ז קיימת כ"ילד רשום" (children) או כמוטב — וזה חסם
    // בטעות יולדות שרשמו את ילדיהן ברישום (כולל התינוק החדש) ואז ניסו להגיש
    // בקשת לידה עליו. חלון ההגשה (30 יום מהלידה) ממילא מגן מפני שימוש לרעה,
    // ולכן ילד רשום שאין עליו בקשת לידה — מותר להגיש עליו.
  }

  const { error } = await admin.from('maternity_aids').insert({
    beneficiary_id: String(beneficiary_id),
    birth_date: String(birth_date),
    baby_name: (!isSilent && primary?.name) ? primary.name : null,
    // "עדיין אין שם" — מסומן כשהיולדת סימנה זאת מפורשות, או (תאימות לאחור) כשאין שם
    // בלידה רגילה. baby_name נשאר NULL; הדגל מבדיל בין "אין שם עדיין" ל-NULL סתם.
    baby_name_pending: !isSilent && !primary?.name && (body.baby_name_pending === true || body.baby_name_pending === undefined),
    baby_gender: (!isSilent && primary?.gender) ? primary.gender : null,
    baby_id_number: primary?.id_number ?? null,
    baby_id_type: primary ? primary.id_type : null,
    is_twins: twins,
    babies: (!isSilent && normBabies.length) ? normBabies : null,
    recovery_eligibility_days: defaultRecoveryDays(twins),
    birth_certificate_url: birth_certificate_url ? String(birth_certificate_url) : null,
    // ⚠️ רק בתאומים: לידה רגילה לעולם אינה שולחת שדה זה, כדי שלא יישאר
    // ערך ישן דבוק לאחר מעבר בין "תאומים" ל"לידה רגילה" באותו טופס.
    birth_certificate_url_2: (twins && birth_certificate_url_2) ? String(birth_certificate_url_2) : null,
    recovery_home: recoveryHomeVal || null,
    wants_food_card: wantsFoodCard,
    wants_recovery: wantsRecovery,
    card_center_id: cardCenterId,
    notes: notes ? String(notes).trim() : null,
    birth_type: isSilent ? 'silent' : 'live',
    status: 'pending',
    source: 'portal',   // אופן הגשה — האתר (הממשק הדיגיטלי)
  })

  if (error) {
    console.error('[birth-request] שמירת הבקשה נכשלה', error.code, error.message)
    return NextResponse.json({ error: 'שגיאה בשמירת הבקשה. אנא נסה שוב.' }, { status: 500 })
  }

  // אישור קבלה לצאצא (לא חוסם את הבקשה אם המייל נכשל) — כולל פרטי המבקש, פרטי הלידה והמסמך
  if (ben.email) {
    const benEmail = ben.email
    const genderLbl = (g?: string | null) => g === 'male' ? 'בן' : g === 'female' ? 'בת' : ''
    const certUrl = birth_certificate_url ? String(birth_certificate_url) : ''
    // בתאומים יש שני אישורי לידה נפרדים — מצטרפים שניהם למייל.
    const certUrl2 = (twins && birth_certificate_url_2) ? String(birth_certificate_url_2) : ''
    // שורות פרטי התינוקות למייל — בתאומים מפורטות לכל תינוק בנפרד
    const babyRows: [string, string][] = twins
      ? normBabies.flatMap((b, i): [string, string][] => [
          [`תינוק ${i + 1} — שם`, b.name || '(יושלם בהמשך)'],
          [`תינוק ${i + 1} — מין`, genderLbl(b.gender)],
          [`תינוק ${i + 1} — ${b.id_type === 'passport' ? 'דרכון' : 'ת.ז'}`, b.id_number ?? ''],
        ])
      : [
          [primary?.gender === 'female' ? 'שם הנולדת' : 'שם הנולד', primary?.name || ''],
          ['מין', genderLbl(primary?.gender)],
          [primary?.id_type === 'passport' ? 'דרכון הנולד/ת' : 'ת.ז הנולד/ת', primary?.id_number ?? ''],
        ]
    void (async () => {
      const mail = requestReceivedEmail({
        type: 'birth', firstTime: ben.eligibility_status !== 'approved', beneficiary: ben,
        requestRows: isSilent
          ? [
              ['סוג בקשה', 'לאחר לידה שקטה'],
              ['תאריך לידה', String(birth_date)],
              ['בית החלמה', recovery_home ? String(recovery_home).trim() : ''],
            ]
          : [
              ...(twins ? [['סוג לידה', 'תאומים'] as [string, string]] : []),
              ...babyRows,
              ['תאריך לידה', String(birth_date)],
              ['בית החלמה', recovery_home ? String(recovery_home).trim() : ''],
            ],
        documents: certUrl2
          ? [
              { name: 'אישור לידה — תינוק 1', url: await signedDocUrl(admin, certUrl) },
              { name: 'אישור לידה — תינוק 2', url: await signedDocUrl(admin, certUrl2) },
            ]
          : [{ name: 'אישור לידה', url: certUrl ? await signedDocUrl(admin, certUrl) : undefined }],
      })
      const attachments = (await Promise.all([
        certUrl ? urlToAttachment(certUrl, certUrl2 ? 'אישור-לידה-1' : 'אישור-לידה') : null,
        certUrl2 ? urlToAttachment(certUrl2, 'אישור-לידה-2') : null,
      ])).filter((a): a is NonNullable<typeof a> => !!a)
      await deliverMail(benEmail, mail.subject, mail.html, attachments.length ? attachments : undefined, mailFor('igud'))
    })().catch(() => {})
  }

  return NextResponse.json({ ok: true })
}
