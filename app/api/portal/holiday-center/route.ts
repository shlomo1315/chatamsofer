import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { recipientDeadlineState, effectiveDeadline } from '@/lib/centerDeadline'
import {
  evaluatePick, groupByRegion, centerLabel, pickMessage,
  FINAL_WARNING, REGIONS, type CenterRow,
} from '@/lib/holidayCenterPick'
import { loadOpenCenters } from '@/lib/holidayCenterIvr'
import { firstEnabled } from '@/lib/distributionEnabled'
import { ensureCenterOpening } from '@/lib/centerOpeningRow'
import { citiesByNumber } from '@/lib/holidayCityMenu'
import { getDistRules } from '@/lib/holidayDistRules'

// 🔴 בחירת המוקד נעשית בטלפון בלבד (שלוחת החגים), לפי סדר אקסל המוקדים.
// באתר המשפחה רואה את המוקד שבחרה, אבל אינה יכולה לבחור.
// ⚠️ false מחזיר את הבחירה באתר כמו שהייתה.
const CENTER_PICK_PHONE_ONLY: boolean = true
const PHONE_ONLY_ERROR = 'בחירת מוקד החלוקה נעשית בטלפון בלבד, בשלוחת החגים.'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// בחירת מוקד חלוקה מהממשק הדיגיטלי.
//
// 🔴 אותם כללים בדיוק כמו בשלוחה — evaluatePick משותפת לשניהם. שני ערוצים
// שכל אחד אוכף כללים משלו נפרדים ברגע שמשנים אחד מהם, והמשפחה מגלה
// שהטלפון מאפשר מה שהמסך חוסם.
//
// 🔴 הרשומה נקשרת לסשן הפורטל, ולא נלקחת מהפרמטר כמות שהיא.
//
// ⚠️ קודם היה כתוב כאן "אין כאן אימות משלנו — הוא נעשה במסלול הכניסה
// לפורטל". זה לא היה נכון: recipient_id הגיע מהבקשה, והנתיב פנה איתו
// דרך service client שעוקף RLS. מי שהחזיק מזהה של משפחה אחרת יכול היה
// לקרוא את המוקד שלה — וגרוע מכך, *לקבוע לה* מוקד. הקביעה ננעלת
// לצמיתות (`.is('center_id', null)`), והמשפחה הייתה מגיעה לעיר הלא נכונה
// בלי שום דרך לתקן.
//
// ⚠️ מזהה שאינו ניתן לניחוש אינו הרשאה. הוא מגיע ללוגים, להיסטוריית
// דפדפן ולשיתופי מסך — ומרגע שדלף הוא הופך לגישת כתיבה.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * מאתר את רשומת החלוקה ומוודא שהיא של המשפחה המחוברת.
 *
 * ⚠️ ההשוואה היא מול beneficiary_id שבסשן החתום — אותו דפוס בדיוק
 * שנעשה ב-holiday-voucher ובשאר נתיבי הפורטל.
 */
export const REJECTED_ERROR = 'הרישום שלכם במערכת אינו מאושר, ולכן לא ניתן לבחור מוקד. לבירור ניתן לפנות למשרד.'

async function loadOwnRecipient(
  db: NonNullable<ReturnType<typeof getServiceClient>>,
  request: NextRequest,
  recipientId: string,
) {
  const sessionId = getPortalBeneficiaryId(request)
  if (!sessionId) return { error: 'נדרש אימות', status: 401 as const, rec: null }

  const { data } = await db.from('distribution_recipients')
    .select('id, center_id, distribution_id, approval_status, beneficiary_id, source, deadline_extended')
    .eq('id', recipientId).maybeSingle()
  const rec = data as {
    id: string; center_id: string | null; distribution_id: string
    approval_status: string | null; beneficiary_id: string | null
    // ⚠️ למועד המוארך — ראו lib/centerDeadline.
    source: string | null; deadline_extended: boolean | null
  } | null

  // ⚠️ אותה תשובה בדיוק לרשומה שאינה קיימת ולרשומה של משפחה אחרת:
  // הבחנה ביניהן הייתה הופכת את הנתיב לכלי לגילוי מזהים תקפים.
  if (!rec || rec.beneficiary_id !== sessionId) {
    return { error: 'הרשומה לא נמצאה', status: 404 as const, rec: null }
  }
  // 🔴 02.12: "נדחה" בצאצאים — אין בחירת מוקד, גם לא צפייה במוקד שנבחר.
  const { data: ben } = await db.from('beneficiaries').select('eligibility_status').eq('id', sessionId).maybeSingle()
  if ((ben as { eligibility_status?: string | null } | null)?.eligibility_status === 'rejected') {
    return { error: REJECTED_ERROR, status: 403 as const, rec: null }
  }
  return { error: null, status: 200 as const, rec }
}

/** החלוקה האחרונה. ⚠️ distributions ולא holiday_distributions — ראו FK. */
async function latestDistribution(db: NonNullable<ReturnType<typeof getServiceClient>>) {
  // 🔴 חלוקה מושבתת מדולגת, כאילו אינה קיימת ('*' — ראו lib/distributionEnabled.ts).
  const { data } = await db.from('distributions')
    .select('*')
    .order('created_at', { ascending: false }).limit(20)
  return firstEnabled(data as { id: string; centers_open: boolean; centers_deadline: string | null; centers_deadline_extended: string | null }[] | null)
}

export async function GET(request: NextRequest) {
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const recipientId = request.nextUrl.searchParams.get('recipient_id') ?? ''
  if (!recipientId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const dist = await latestDistribution(db)
  if (!dist) return NextResponse.json({ open: false, centers: [] })

  // ⚠️ approval_status נשלף במפורש — הוא שער הבחירה, לא קישוט.
  // 🔒 הקשירה לסשן — ראו loadOwnRecipient.
  const own = await loadOwnRecipient(db, request, recipientId)
  if (!own.rec) return NextResponse.json({ error: own.error }, { status: own.status })
  const rec = own.rec

  const { centers, taken } = await loadOpenCenters(db, rec.distribution_id)

  // המוקד שכבר נבחר — ⚠️ נשלף גם אם אינו פתוח עוד: השובר מצביע עליו,
  // והמשפחה חייבת לראות לאן להגיע.
  let chosen: CenterRow | null = null
  if (rec.center_id) {
    chosen = centers.find(c => c.id === rec.center_id) ?? (
      (await db.from('holiday_centers')
        .select('id, city, name, region, sort_order').eq('id', rec.center_id).maybeSingle()).data as CenterRow | null
    )
  }

  const { data: caps } = await db.from('holiday_centers').select('id, capacity')
  const capacities: Record<string, number | null> = {}
  for (const r of (caps ?? []) as { id: string; capacity: number | null }[]) capacities[r.id] = r.capacity

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 קיבוץ לפי *ערים* ולא לפי אזורים — כמו בשלוחה.
  //
  // ⚠️ המבנה נשאר "regions" בשם השדה כדי לא לשבור את הממשק שכבר עובד,
  // אבל בפועל יש קבוצה אחת שמכילה את כל הערים. שכבת האזור הוסרה: מתוך
  // 18 הערים, 15 הן מוקד יחיד, והיא הוסיפה להן מדרג מיותר.
  //
  // ⚠️ מוקד מלא נשלח עם סימון ולא מוסתר: "המוקד שלי נעלם" מבלבל יותר
  // מ"המוקד מלא".
  // ─────────────────────────────────────────────────────────────────────────
  const regions = [{
    key: 'all' as const,
    label: '',
    cities: citiesByNumber(centers).map(g => ({
      city: g.city,
      number: g.number,
      centers: g.centers.map(c => ({
        id: c.id, name: c.name, city: c.city,
        full: capacities[c.id] != null && (taken[c.id] ?? 0) >= (capacities[c.id] as number),
      })),
    })),
  }]

  // 🔴 אותם שערים בדיוק כמו בשמירה: המסך אינו רשאי להציג בחירה
  // שה-POST ידחה. פער כזה נראה למשפחה כתקלה ולא ככלל.
  // ⚠️ המועד לפי השורה: מי שנוסף ידנית (או סומן) מקבל את המועד המוארך,
  // והספירה שהוא רואה היא למועד *שלו*. ראו lib/centerDeadline.
  const dl = recipientDeadlineState(
    dist.centers_deadline ?? null, dist.centers_deadline_extended ?? null, rec,
  )
  const approved = rec.approval_status === 'approved'

  return NextResponse.json({
    // ⚠️ "פתוח" = המתג פתוח **וגם** מאושר **וגם** המועד לא חלף,
    // ובחירה בטלפון בלבד סוגרת את האתר תמיד (CENTER_PICK_PHONE_ONLY).
    open: !CENTER_PICK_PHONE_ONLY && !!dist.centers_open && approved && !dl.closed,
    // הסיבה נשלחת בנפרד — המסך אומר *למה* סגור ולא רק שסגור.
    // ⚠️ phone_only רק כשהבחירה פתוחה בפועל בטלפון; אחרת הסיבה האמיתית,
    // כדי שמשפחה לא תתקשר לשלוחה שתגיד לה שהבחירה סגורה.
    closedReason: !dist.centers_open ? 'closed'
      : !approved ? 'not_approved'
      : dl.closed ? 'deadline'
      : CENTER_PICK_PHONE_ONLY ? 'phone_only'
      : null,
    phoneNumber: (await getDistRules(dist.id)).phoneNumber || null,
    locked: !!rec.center_id,
    chosen: chosen ? { id: chosen.id, label: centerLabel(chosen) } : null,
    warning: FINAL_WARNING.portal,
    // 🔴 הספירה לאחור. ⚠️ נשלח msLeft ולא טקסט מוכן: הטקסט מתיישן
    // בשנייה שאחרי, והמסך מעדכן אותו בעצמו כל דקה.
    // ⚠️ המועד *של המשפחה* ולא הכללי — אחרת מי שקיבל הארכה רואה ספירה
    // לשעה שאינה חלה עליו, וזו בדיוק הטעות שההארכה באה למנוע.
    deadline: effectiveDeadline(
      dist.centers_deadline ?? null, dist.centers_deadline_extended ?? null, rec,
    ),
    msLeft: dl.msLeft,
    /** האם חלה על המשפחה הזו הארכה — כדי שהמסך יוכל לומר זאת במפורש. */
    deadlineExtended: dl.extended,
    regions,
  })
}

export async function POST(request: NextRequest) {
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const b = await request.json().catch(() => ({})) as { recipient_id?: string; center_id?: string }
  const recipientId = String(b.recipient_id ?? '')
  const centerId = String(b.center_id ?? '')
  if (!recipientId || !centerId) return NextResponse.json({ error: 'חסרים פרטים' }, { status: 400 })
  // 🔴 בחירה בטלפון בלבד — גם בקשה ישירה ל-API נדחית.
  if (CENTER_PICK_PHONE_ONLY) {
    return NextResponse.json({ error: PHONE_ONLY_ERROR, reason: 'phone_only' }, { status: 403 })
  }

  const dist = await latestDistribution(db)
  if (!dist) return NextResponse.json({ error: pickMessage('closed') }, { status: 400 })

  // 🔴 approval_status — שער הבחירה. בלעדיו כאן, ה-POST היה ממשיך
  // לשמור בחירות של משפחות שאינן מאושרות בזמן שה-GET כבר חוסם אותן.
  //
  // 🔒 הקשירה לסשן קריטית דווקא כאן: זו הכתיבה, והיא בלתי הפיכה.
  const own = await loadOwnRecipient(db, request, recipientId)
  if (!own.rec) return NextResponse.json({ error: own.error }, { status: own.status })
  const rec = own.rec

  const { data: centerRow } = await db.from('holiday_centers')
    .select('id, city, name, region, sort_order, capacity, is_active').eq('id', centerId).maybeSingle()
  const center = centerRow as (CenterRow & { capacity: number | null; is_active: boolean }) | null

  const { data: openRow } = await db.from('holiday_center_openings')
    .select('center_id').eq('distribution_id', rec.distribution_id).eq('center_id', centerId).maybeSingle()

  const { data: countRows } = await db.rpc('holiday_center_counts', { dist_id: rec.distribution_id })
    .then(r => r, () => ({ data: null }))
  let taken = 0
  for (const r of (countRows ?? []) as { center_id: string; n: number }[]) {
    if (r.center_id === centerId) taken = Number(r.n)
  }

  const verdict = evaluatePick({
    centersOpen: !!dist.centers_open,
    // 🔴 רק משפחה מאושרת בוחרת מוקד.
    approved: rec.approval_status === 'approved',
    // ⚠️ אותו מועד בדיוק כמו בשלוחה — מקור אחד, שני ערוצים.
    // ⚠️ לפי השורה: מי שקיבל הארכה נשמר גם אחרי המועד הכללי. אילו כאן
    // נשאר המועד הכללי, המסך היה מציג בחירה פתוחה וה-POST היה דוחה אותה.
    deadlinePassed: recipientDeadlineState(
      dist.centers_deadline ?? null, dist.centers_deadline_extended ?? null, rec,
    ).closed,
    currentCenterId: rec.center_id,
    centerExists: !!center && center.is_active,
    centerIsOpenInDistribution: !!openRow,
    centerTaken: taken,
    centerCapacity: center?.capacity ?? null,
  }, centerId)

  if (!verdict.ok) {
    // ⚠️ הודעת הנעילה כוללת את שם המוקד שנבחר — היא אישור, לא שגיאה.
    let label: string | null = null
    if (verdict.reason === 'locked' && rec.center_id) {
      const { data: cur } = await db.from('holiday_centers')
        .select('id, city, name, region, sort_order').eq('id', rec.center_id).maybeSingle()
      label = centerLabel(cur as CenterRow | null)
    }
    return NextResponse.json(
      { error: pickMessage(verdict.reason, label), reason: verdict.reason },
      { status: 409 },
    )
  }

  // 🔴 התנאי is('center_id', null) הוא מה שמונע דריסה של בחירה שנשמרה
  // בשלוחה בין רגע הבדיקה לרגע השמירה.
  const { data: updated, error } = await db.from('distribution_recipients').update({
    center_id: centerId,
    center_chosen_at: new Date().toISOString(),
    center_source: 'portal',
  }).eq('id', rec.id).is('center_id', null).select('id')

  if (error) {
    console.error('[portal/holiday-center] שמירה נכשלה:', error.message)
    return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
  }
  if (!updated?.length) {
    // מרוץ: מישהו הקדים אותנו (למשל בטלפון) בין הבדיקה לשמירה.
    return NextResponse.json({ error: pickMessage('locked'), reason: 'locked' }, { status: 409 })
  }

  // ⚠️ אחרי השמירה ובכוונה: הבחירה כבר נשמרה, וכשל כאן אינו כשל בבחירה.
  await ensureCenterOpening(db, rec.distribution_id, centerId)

  console.log(`[portal/holiday-center] נבחר מוקד: rec=${rec.id} → ${centerId}`)
  return NextResponse.json({ ok: true, label: centerLabel(center) })
}
