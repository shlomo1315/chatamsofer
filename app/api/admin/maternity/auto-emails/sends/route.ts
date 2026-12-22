import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { journeyEntry, subjectPatterns } from '@/lib/maternityEmailJourney'
import { ensureEmailTexts, textFor } from '@/lib/emailTextsStore'
import { getAutoReplyConfig } from '@/lib/autoReplyConfig'

// ─────────────────────────────────────────────────────────────────────────────
// השליחות האחרונות של מייל אחד מלשונית "מיילים אוטומטיים" ביולדות.
//
// ⚠️ ההתאמה לפי נושא ולא לפי מחלקה: "אישור קבלת בקשה" ו"נדרשת השלמת
// מסמכים" יוצאים מתיבת igud@ ונרשמים במחלקת igud, ולא ב-maternity. ביומן
// אין מזהה תבנית, ולכן הנושא (האפקטיבי, כולל עריכה) הוא המפתח.
//
// ⚠️ תקרת 1000 השורות: הספירה ב-count exact + head (בלי שורות), והרשימה
// מוגבלת ל-20 — כך שהתקרה לא חלה על אף אחת מהן.
// ─────────────────────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const LIMIT = 20

interface SendRow { at: string; to: string; subject: string; attachments: number }

export async function GET(request: NextRequest) {
  const staff = await requirePermission('maternity', 'view')
  if (!staff) return forbidden('אין הרשאה לצפות במיילי היולדות')

  const entry = journeyEntry(request.nextUrl.searchParams.get('key') ?? '')
  if (!entry) return NextResponse.json({ error: 'מייל לא מוכר' }, { status: 404 })

  if (entry.log === 'none') {
    return NextResponse.json({ logged: false, note: entry.logNote ?? null, count: null, rows: [] })
  }

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // ── המענה האוטומטי: נרשם ביומן המענים בלבד ──
  if (entry.log === 'auto_reply_log') {
    const s = (await getAutoReplyConfig(db)).maternity
    const subjects = [s?.subject, s?.tempSubject].map(x => (x ?? '').trim()).filter(Boolean)
    if (!subjects.length) return NextResponse.json({ logged: true, note: entry.logNote ?? null, count: 0, rows: [] })
    const [cnt, list] = await Promise.all([
      db.from('auto_reply_log').select('id', { count: 'exact', head: true }).in('subject', subjects),
      db.from('auto_reply_log').select('to_email, subject, created_at').in('subject', subjects)
        .order('created_at', { ascending: false }).limit(LIMIT),
    ])
    if (cnt.error || list.error) {
      return NextResponse.json({ error: (cnt.error ?? list.error)!.message }, { status: 500 })
    }
    const rows: SendRow[] = (list.data ?? []).map(r => ({
      at: String(r.created_at), to: String(r.to_email ?? ''), subject: String(r.subject ?? ''), attachments: 0,
    }))
    return NextResponse.json({ logged: true, note: entry.logNote ?? null, count: cnt.count ?? 0, rows })
  }

  // ── יומן המיילים (sent_emails) ──
  await ensureEmailTexts()
  const patterns = subjectPatterns(entry, textFor)

  // הדפוסים זרים זה לזה (נושאים שונים), ולכן סכום הספירות הוא הספירה הכוללת.
  const results = await Promise.all(patterns.map(async p => {
    const [cnt, list] = await Promise.all([
      db.from('sent_emails').select('id', { count: 'exact', head: true }).ilike('subject', p),
      db.from('sent_emails').select('to_email, subject, sent_at, attachments').ilike('subject', p)
        .order('sent_at', { ascending: false }).limit(LIMIT),
    ])
    return { cnt, list }
  }))
  const failed = results.find(r => r.cnt.error || r.list.error)
  if (failed) {
    return NextResponse.json({ error: (failed.cnt.error ?? failed.list.error)!.message }, { status: 500 })
  }

  const count = results.reduce((n, r) => n + (r.cnt.count ?? 0), 0)
  const rows: SendRow[] = results
    .flatMap(r => r.list.data ?? [])
    .map(r => ({
      at: String(r.sent_at),
      to: String(r.to_email ?? ''),
      subject: String(r.subject ?? ''),
      attachments: Array.isArray(r.attachments) ? r.attachments.length : 0,
    }))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, LIMIT)

  return NextResponse.json({ logged: true, note: entry.logNote ?? null, count, rows })
}
