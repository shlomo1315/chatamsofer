import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { resolveSegment, type SegmentDef } from '@/lib/newsletter/segments'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { loadLists } from '@/lib/gilyonotLists'

// מונה קהל חי — כמה נמענים יוצאים מהמסננים שנבחרו.
// מוצג במסך בונה הקהל ומתעדכן בכל שינוי.
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('newsletter', 'view')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  let def: SegmentDef
  try { def = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }

  const { recipients, stats } = await resolveSegment(db, def)

  // הרשימה המלאה — המשתמש רואה בדיוק למי הוא שולח, ויכול להסיר מי שלא רוצה.
  // תקרה של 5,000 כדי שהדפדפן לא ייחנק; מעבר לזה הרשימה גדולה מדי לעריכה ידנית.
  const MAX_LIST = 5000
  const manualEmails = new Set((def.manual ?? []).map(m => m.email.toLowerCase().trim()))

  return NextResponse.json({
    total: stats.total,
    noEmail: stats.noEmail,
    suppressed: stats.suppressed,
    excluded: stats.excluded,
    truncated: recipients.length > MAX_LIST,
    recipients: recipients.slice(0, MAX_LIST).map(r => ({
      email: r.email,
      name: r.mergeData['שם_מלא'] || '',
      city: r.mergeData['עיר'] ?? '',
      isManual: manualEmails.has(r.email),
    })),
  })
}

// GET — ערכי המסננים הקיימים בפועל.
// כל הערכים נגזרים מהנתונים האמיתיים ב-DB (select distinct), ולא מרשימה
// מקודדת בקוד — כדי שלא יוצגו אפשרויות שאין להן אף רשומה.
export async function GET() {
  const ctx = await requirePermission('newsletter', 'view')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // 🔴 fetchAllRows ולא await: אותה תקרה שקטה שחתכה את הקהל עצמו.
  // כאן היא חתכה את *רשימת המסננים* — ערים שכל המוטבים שלהן נמצאים
  // מעבר לשורה ה-1000 פשוט לא הופיעו כאפשרות סינון, בלי שום סימן.
  const { rows: data } = await fetchAllRows<{
    city?: string | null
    community_affiliation?: string | null
    marital_status?: string | null
    eligibility_status?: string | null
  }>((from, to) => db
    .from('beneficiaries')
    .select('city, community_affiliation, marital_status, eligibility_status')
    // ⚠️ סדר יציב — בלעדיו הדפים חופפים ושורות נעלמות.
    .order('id', { ascending: true })
    .range(from, to))

  const cities = new Set<string>()
  const communities = new Set<string>()
  const maritalStatuses = new Set<string>()
  const eligibilityStatuses = new Set<string>()

  for (const r of (data ?? []) as {
    city?: string | null
    community_affiliation?: string | null
    marital_status?: string | null
    eligibility_status?: string | null
  }[]) {
    if (r.city?.trim()) cities.add(r.city.trim())
    if (r.community_affiliation?.trim()) communities.add(r.community_affiliation.trim())
    if (r.marital_status?.trim()) maritalStatuses.add(r.marital_status.trim())
    if (r.eligibility_status?.trim()) eligibilityStatuses.add(r.eligibility_status.trim())
  }

  // כל האפשרויות שהמערכת תומכת בהן (זהה ל-MARITAL_OPTIONS בטופס המוטב),
  // מאוחדות עם ערכים שכבר קיימים ב-DB — כך מוצגות כל האפשרויות גם אם
  // אין עדיין אף רשומה מסוג מסוים.
  const MARITAL_OPTIONS = ['נשואים', 'גרוש', 'גרושה', 'אלמן', 'אלמנה']
  for (const m of MARITAL_OPTIONS) maritalStatuses.add(m)

  const ELIGIBILITY_OPTIONS = ['pending', 'approved', 'rejected', 'review', 'docs_pending']
  for (const e of ELIGIBILITY_OPTIONS) eligibilityStatuses.add(e)

  // ── חלוקות חגים ומוקדיהן — למקור הנמענים "חלוקת חגים" ──
  // ⚠️ נשלפות כאן ולא בנתיב נפרד: הבונה כבר קורא לנתיב הזה בטעינה,
  // ובקשה שנייה הייתה מוסיפה הבהוב בלי שום צורך.
  const { rows: dists } = await fetchAllRows<{ id: string; name: string; distribution_date: string | null }>(
    (from, to) => db.from('distributions')
      .select('id, name, distribution_date')
      .order('distribution_date', { ascending: false, nullsFirst: false })
      .range(from, to))

  const { rows: centers } = await fetchAllRows<{ id: string; city: string | null; name: string | null }>(
    (from, to) => db.from('holiday_centers').select('id, city, name').range(from, to))

  // ── רשימות התפוצה של הגיליון — למקור "מקבלי הגיליון השבועי" ──
  const gilyonotLists = await loadLists(db).catch(() => [])

  return NextResponse.json({
    gilyonotLists: gilyonotLists.filter(l => l.active)
      .map(l => ({ id: l.id, name: l.name, preselected: l.preselected })),
    distributions: (dists ?? []).map(d => ({
      id: d.id, name: d.name, date: d.distribution_date,
    })),
    // ⚠️ אותה נוסחה כמו בטבלת הנרשמים: עיר ששמה זהה לשם המוקד אינה
    // מוצגת פעמיים — כך הוזנו רוב הערים.
    centers: (centers ?? []).map(c => {
      const city = (c.city ?? '').trim()
      const nm = (c.name ?? '').trim()
      return { id: c.id, label: !city ? nm : !nm || city === nm ? city : `${city} · ${nm}` }
    }).sort((a, b) => a.label.localeCompare(b.label, 'he')),
    cities: [...cities].sort((a, b) => a.localeCompare(b, 'he')),
    communities: [...communities].sort((a, b) => a.localeCompare(b, 'he')),
    // סדר קבוע ועקבי (לא אלפביתי) — כמו בטופס
    maritalStatuses: MARITAL_OPTIONS.filter(m => maritalStatuses.has(m))
      .concat([...maritalStatuses].filter(m => !MARITAL_OPTIONS.includes(m))),
    eligibilityStatuses: ELIGIBILITY_OPTIONS.filter(e => eligibilityStatuses.has(e)),
  })
}
