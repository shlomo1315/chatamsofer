// ─────────────────────────────────────────────────────────────────────────────
// מייל דוגמה של המענה האוטומטי — מהתיבה של האגף עצמה, לכתובות שצוינו.
//
// 🔴 קיים כי "מייל הבדיקה" במסך ההגדרות נשלח רק למשתמש המחובר, ולא מהתיבה
// של האגף. כאן הדוגמה יוצאת בדיוק במסלול של המענה האמיתי (אותה תיבה, אותו
// נוסח חי מהמסד, בלי מאגר Gmail) — עם פס "דוגמה" בראשו ובנושא.
//
// ⚠️ מוגן ב-CRON_SECRET ונכשל-סגור. עד 5 נמענים — זו דוגמה, לא דיוור.
//   ?dept=maternity&to=a@x.com,b@y.com
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { getAutoReplyConfig } from '@/lib/autoReplyConfig'
import { renderAutoReply } from '@/lib/autoReplySender'
import { mailForAsync, type DepartmentKey } from '@/lib/departments'
import { deliverMail } from '@/lib/sendMail'

export const dynamic = 'force-dynamic'

const MAX_TO = 5
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }

async function run(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'לא מורשה' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const dept = (sp.get('dept') || '') as DepartmentKey
  const to = (sp.get('to') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!dept || !to.length || to.length > MAX_TO || to.some(e => !EMAIL_RE.test(e))) {
    return NextResponse.json({ error: `dept חובה; to — 1 עד ${MAX_TO} כתובות תקינות` }, { status: 400 })
  }

  const config = await getAutoReplyConfig(db)
  const settings = config[dept]
  if (!settings) return NextResponse.json({ error: 'תיבה לא מוכרת' }, { status: 400 })

  const mail = renderAutoReply(dept, settings)
  const from = await mailForAsync(db, dept)
  const banner = `<div style="background:#1b3256;color:#ffffff;text-align:center;padding:14px 16px;font-family:'Heebo',Arial,sans-serif;direction:rtl;">
  <div style="font-size:22px;font-weight:900;letter-spacing:1px;">דוגמה</div>
  <div style="font-size:13px;color:#f3e9cf;margin-top:4px;">כך ייראה המענה האוטומטי שיקבל כל מי שפונה למייל ${from.fromEmail}</div>
</div>`
  const html = mail.html.replace(/(<body[^>]*>)/, `$1\n${banner}`)

  const results: { to: string; ok: boolean; error?: string }[] = []
  for (const addr of to) {
    const res = await deliverMail(addr, `דוגמה — ${mail.subject}`, html, undefined, {
      ...from, tracking: false, gmailPriority: 'never',
    })
    results.push({ to: addr, ok: res.ok, error: res.error })
  }
  return NextResponse.json({ from: from.fromEmail, subject: mail.subject, results })
}
