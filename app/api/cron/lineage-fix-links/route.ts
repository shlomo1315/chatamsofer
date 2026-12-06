import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { loadBenForLink, sendLineageFixLink } from '@/lib/lineageInquiry'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// שליחה חד-פעמית של קישור לתיקון סדר הדורות לרשימת תעודות זהות (07.12, שלמה).
// אותה פעולה כמו הכפתור "שלח קישור לתיקון" בכרטסת (sendLineageFixLink), כולל מי
// שאינו משויך לעץ: השורש נלקח מהשרשרת השמורה.
//
// מי שבבדיקה מעמיקה וקיבל קישור = "ממתין לתיקון" (lib/awaitingFix): חסום מכל
// הגשה עד שיתקן. נדחה בגלל פחות משבעה דורות מקבל את נוסח "חסרים דורות" וחוזר
// מעצמו לממתין כשהתיקון תקין.
//
// POST עם Authorization: Bearer <CRON_SECRET>. ?tz=1,2,3 — ברירת המחדל בדיקה יבשה;
// ?apply=1 שולח.
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  const tz = [...new Set((sp.get('tz') ?? '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 50)
  if (!tz.length) return NextResponse.json({ error: 'חסר tz' }, { status: 400 })

  const { data, error } = await db.from('beneficiaries').select('id, id_number, eligibility_status, email').in('id_number', tz)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const rows = (data ?? []) as { id: string; id_number: string; eligibility_status: string | null; email: string | null }[]
  const missing = tz.filter(t => !rows.some(r => r.id_number === t))
  if (!apply) return NextResponse.json({ apply, found: rows, missing })

  const results: { tz: string; ok: boolean; sentTo?: string; error?: string }[] = []
  for (const r of rows) {
    const ben = await loadBenForLink(db, r.id)
    if (!ben) { results.push({ tz: r.id_number, ok: false, error: 'לא נמצא' }); continue }
    const res = await sendLineageFixLink(db, ben, { userId: null })
    if (!res.ok) results.push({ tz: r.id_number, ok: false, error: res.error })
    else if (res.mailError) results.push({ tz: r.id_number, ok: false, error: `המייל נכשל: ${res.mailError}` })
    else results.push({ tz: r.id_number, ok: true, sentTo: res.sentTo })
  }
  return NextResponse.json({ apply, results, missing })
}
