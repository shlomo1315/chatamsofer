import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission } from '@/lib/apiAuth'
import { pickNextPending, pickNextPendingAfter, type BucketAid } from '@/lib/maternityBuckets'

export const dynamic = 'force-dynamic'

// טבלאות מותרות לחיפוש "הבקשה הממתינה הבאה"
const ALLOWED: Record<string, string> = {
  loans: 'pending',
  maternity_aids: 'pending',
  financial_aid_requests: 'pending',
  widow_requests: 'pending', // טבלה ישנה, נשארת לקריאה בלבד
}

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// מחזיר את מזהה הבקשה הממתינה הבאה (לפי סדר כניסה), או null אם אין.
export async function GET(request: NextRequest) {
  if (!(await requirePermission('beneficiaries', 'view'))) return NextResponse.json({ error: 'לא מורשה' }, { status: 401 })
  const url = new URL(request.url)
  const table = url.searchParams.get('table') ?? ''
  const currentId = url.searchParams.get('currentId') ?? ''
  const pendingParam = url.searchParams.get('pending')
  if (!(table in ALLOWED)) return NextResponse.json({ error: 'טבלה לא נתמכת' }, { status: 400 })

  const pendingValues = pendingParam ? pendingParam.split(',').map(s => s.trim()).filter(Boolean) : [ALLOWED[table]]
  // בתור הסיוע בקשה חדשה מהקישור ממתינה בסטטוס "בדיקה מעמיקה"
  if (table === 'financial_aid_requests' && pendingValues.includes('pending') && !pendingValues.includes('deep_review')) pendingValues.push('deep_review')

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ id: null })

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 תיק שנשלח אליו בירור וטרם נענה — אינו "הבא בתור".
  //
  // ⚠️ הבחירה הייתה לפי status בלבד, והתיק נשאר deep_review גם אחרי
  // שנשלחה למשפחה שאלה. התוצאה: המנהל אישר תיק, קפץ אוטומטית לתיק שכבר
  // מחכה לתשובה מהמשפחה — ולא היה לו מה לעשות איתו. הוא חזר ונתקע באותו
  // תיק בכל סבב, כי הוא הוותיק ביותר בתור.
  //
  // ⚠️ נשלף מעט יותר מאחד ומסננים בקוד: הקשר "ההודעה האחרונה בכל תיק"
  // אינו ניתן לביטוי ב-PostgREST בשאילתה אחת, וריבוי קריאות היה מאט את
  // הקפיצה שאמורה להיות מיידית.
  // ─────────────────────────────────────────────────────────────────────────
  // ליולדות נשלפים גם השדות של "ממתין לתיקונים" (שם / מסמכים) — ראו pickNextPending.
  const cols = table === 'maternity_aids'
    ? 'id, created_at, status, baby_name, baby_name_pending, babies, beneficiary:beneficiaries(eligibility_status)'
    : 'id'
  // ⚠️ ליולדות נשלף כל התור (ולא 100 הוותיקים) — הבחירה לפי מקום התיק ברשימה,
  // ומגבלה מהצד הוותיק הייתה חותכת דווקא את התיקים שמתחתיו.
  let q = admin.from(table).select(cols).in('status', pendingValues)
    .order('created_at', { ascending: true }).limit(table === 'maternity_aids' ? 1000 : 100)
  if (currentId) q = q.neq('id', currentId)
  const { data } = await q
  const rows = (data ?? []) as unknown as (BucketAid & { id: string; created_at?: string | null })[]
  const ids = rows.map(r => String(r.id))
  if (!ids.length) {
    return NextResponse.json({ id: null }, { headers: { 'Cache-Control': 'no-store' } })
  }

  // רק ליולדות יש מנגנון בירור. שאר הטבלאות מדלגות על הבדיקה.
  if (table !== 'maternity_aids') {
    return NextResponse.json({ id: ids[0] }, { headers: { 'Cache-Control': 'no-store' } })
  }

  const { data: msgs } = await admin
    .from('maternity_messages')
    .select('aid_id, direction, created_at')
    .in('aid_id', ids)

  // ⚠️ "ממתין לתשובה" = ההודעה **האחרונה** בתיק היא מהצוות. תשובה של
  // המשפחה ('applicant') אחריה מחזירה את התיק לתור, כי אז יש מה להכריע.
  //
  // ⚠️ ממוין בקוד ולא בשאילתה — אותו שיקול בדיוק כמו ב-lib/maternityCounts:
  // הספירה לא תסתמך על סדר שהמסד עשוי לשנות.
  const sorted = [...((msgs ?? []) as { aid_id: string; direction: string; created_at: string }[])]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const lastDir = new Map<string, string>()
  for (const m of sorted) if (!lastDir.has(m.aid_id)) lastDir.set(m.aid_id, m.direction)

  const withDir = rows.map(r => ({ ...r, inquiryLastDirection: lastDir.get(String(r.id)) ?? null }))
  // 🔴 E: התיק שמתחת לנוכחי בסדר הרשימה (חדש→ישן), ולא הוותיק ביותר בתור.
  const { data: cur } = currentId
    ? await admin.from('maternity_aids').select('id, created_at').eq('id', currentId).maybeSingle()
    : { data: null }
  const next = cur
    ? pickNextPendingAfter(withDir, cur as { id: string; created_at: string | null })
    : pickNextPending(withDir)
  return NextResponse.json({ id: next }, { headers: { 'Cache-Control': 'no-store' } })
}
