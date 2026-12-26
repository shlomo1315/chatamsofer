import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { clientIpOrNull, rateLimit } from '@/lib/rateLimit'
import { addTester, isTesterLinkKey, type AddTesterResult } from '@/lib/shas/testers'

// דף פרטי למפתחי הטופס בנדרים: ?key=<מפתח> — מוסיפים בעצמם ת"ז לבדיקות. ראו lib/shas/testers.
// בלי המפתח → 404, כאילו הדף לא קיים.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MESSAGES: Record<AddTesterResult, { ok: boolean; text: string }> = {
  added: { ok: true, text: 'תעודת הזהות נוספה. אפשר להתחיל לבדוק.' },
  exists: { ok: true, text: 'תעודת הזהות כבר ברשימת הבודקים.' },
  invalid: { ok: false, text: 'מספר תעודת הזהות לא תקין. בדקו והקישו שוב.' },
  open: { ok: true, text: 'הטופס כבר פתוח לציבור, ואין צורך להוסיף תעודת זהות.' },
  full: { ok: false, text: 'רשימת הבודקים מלאה. פנו אלינו כדי לפנות מקום.' },
  error: { ok: false, text: 'השמירה נכשלה. נסו שוב בעוד רגע.' },
}

function page(result?: AddTesterResult, status = 200): Response {
  const m = result ? MESSAGES[result] : null
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>חלוקת הש"ס: הוספת בודק</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:#f7f4ec;color:#1c2430;font:17px/1.6 Heebo,Arial,sans-serif}
main{width:100%;max-width:430px;background:#fff;border:1px solid #e4ddcb;border-radius:16px;padding:28px}
h1{margin:0 0 6px;font-size:23px;line-height:1.3;color:#17365c}p{margin:0 0 18px;color:#4a5565}label{display:block;font-weight:700;margin-bottom:6px}
input{width:100%;height:50px;border:1px solid #b9c2cf;border-radius:10px;padding:0 14px;font:inherit;font-size:20px;letter-spacing:1px;text-align:left}
button{width:100%;height:50px;margin-top:14px;border:0;border-radius:10px;background:#17365c;color:#fff;font:inherit;font-weight:700;cursor:pointer}
input:focus-visible,button:focus-visible{outline:3px solid #c9a24b;outline-offset:2px}
.msg{margin:0 0 18px;padding:11px 14px;border-radius:10px;font-weight:700}.ok{background:#e8f5ec;color:#175c33}.no{background:#fdecec;color:#96201f}
</style></head><body><main><h1>הוספת תעודת זהות לבדיקות</h1><p>טופס חלוקת הש"ס עדיין סגור לציבור. תעודת זהות שתוסיפו כאן תוכל להיכנס לטופס ולבדוק אותו. אפשר להוסיף כמה, אחת בכל פעם.</p>
${m ? `<div class="msg ${m.ok ? 'ok' : 'no'}" role="status">${m.text}</div>` : ''}
<form method="post"><label for="id">תעודת זהות (9 ספרות)</label><input id="id" name="id_number" dir="ltr" inputmode="numeric" autocomplete="off" maxlength="11" required autofocus><button>הוספה</button></form></main></body></html>`
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}

const blocked = (request: NextRequest): Response | null => {
  if (!rateLimit(`shas-testers:${clientIpOrNull(request) ?? 'unknown'}`, 40, 10 * 60_000)) return new Response('Too many requests', { status: 429 })
  return isTesterLinkKey(request.nextUrl.searchParams.get('key')) ? null : new Response('Not found', { status: 404 })
}

export async function GET(request: NextRequest) {
  return blocked(request) ?? page()
}

export async function POST(request: NextRequest) {
  const no = blocked(request)
  if (no) return no
  const db = getServiceClient()
  if (!db) return page('error', 500)
  const id = await request.formData().then((f) => f.get('id_number')).catch(() => null)
  const result = await addTester(db, id)
  if (result === 'added') {
    await logActivity(db, { userId: null, action: 'shas_tester_added_by_link', entityType: 'shas_settings', details: { last4: String(id).replace(/\D/g, '').slice(-4) } })
  }
  return page(result, result === 'error' ? 500 : result === 'invalid' ? 400 : 200)
}
