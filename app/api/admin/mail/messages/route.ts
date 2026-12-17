import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireMailAccess, unauthorized, allowedMailboxKeys } from '@/lib/apiAuth'
import { DEPARTMENTS, type DepartmentKey } from '@/lib/departments'
import { readFor, isPerUser, seenByUser } from '@/lib/mailReadState'

export const dynamic = 'force-dynamic'

// ⚠️ ניטרול תווים שמורים של מסנן .or() ושל תבנית ilike. בלעדיו פסיק או סוגר
// בקלט החיפוש מוסיפים תנאי מסנן משלהם (filter injection). סינון המחלקה נאכף
// כתנאי AND נפרד ואינו ניתן לעקיפה מכאן, ולכן החשיפה מוגבלת — אבל אין סיבה
// לאפשר את זה בכלל. אותו ניטרול כמו ב-beneficiary-search.
const safeLike = (q: string) => q.replace(/[,()*%_\\"']/g, ' ').trim()

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// המרת גוף טקסט-בלבד ל-HTML לתצוגה נאמנה: בריחה מתווי HTML, שמירת שורות ורווחים,
// והפיכת קישורים ללחיצים — כדי שמייל ייראה כמו מייל רגיל ולא כגוש טקסט אחד.
function plainToHtml(s: string): string {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const linked = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
  return linked.replace(/\r\n|\r|\n/g, '<br>')
}

// גוף מוכן-לתצוגה: HTML אמיתי אם קיים, אחרת טקסט שהומר ל-HTML עם שמירת שורות.
function displayBody(html: string | null, plain: string | null): string {
  if (html && html.trim()) return html
  if (plain && plain.trim()) return plainToHtml(plain)
  return ''
}

// טעינת מיילים מ-Supabase (החליף את Gmail). תומך בסינון לפי מחלקה ובחיפוש.
export async function GET(request: NextRequest) {
  const staff = await requireMailAccess()
  if (!staff) return unauthorized()

  const folder = request.nextUrl.searchParams.get('folder') ?? 'INBOX'
  // מנטרלים תווים שמורים של מסנן PostgREST .or() ושל תבנית ilike (% _ * , ( ) \ " ')
  // כדי למנוע "פריצה" של המסנן והרצת תנאים נוספים (filter injection)
  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().replace(/[,()*%_\\"']/g, ' ').trim()
  const department = request.nextUrl.searchParams.get('department') ?? ''

  // דפדוף: 50 לעמוד. מושכים PAGE_SIZE+1 כדי לדעת אם קיים עמוד הבא בלי ספירה נפרדת.
  const PAGE_SIZE = 50
  const page = Math.max(0, parseInt(request.nextUrl.searchParams.get('page') ?? '0', 10) || 0)
  const rangeFrom = page * PAGE_SIZE
  const rangeTo = rangeFrom + PAGE_SIZE // כולל — שורה עודפת אחת לזיהוי hasMore

  const admin = getAdminClient()
  const nowIso = new Date().toISOString()

  // אכיפת תיבות מורשות: null = ללא הגבלה; [] = ללא גישה; אחרת רשימת מפתחות מותרים.
  // אם המשתמש ביקש תיבה מסוימת והיא מותרת — מסננים אליה; אחרת מסננים לכלל המותרות.
  const allowed = allowedMailboxKeys(staff)
  const reqIsAllowed = !!department && (allowed === null || allowed.includes(department))
  const effectiveKeys: string[] | null = allowed === null
    ? (department ? [department] : null)
    : (reqIsAllowed ? [department] : allowed)
  const effectiveEmails = (effectiveKeys ?? [])
    .map(k => DEPARTMENTS[k as DepartmentKey]?.email)
    .filter((e): e is string => !!e)
  const blocked = allowed !== null && allowed.length === 0  // mail_only ללא תיבות
  if (blocked) return NextResponse.json({ messages: [] })

  // תוויות לכל מייל — נשמרות ב-app_settings (messageId → labelId[])
  const labelsFor = async (): Promise<Record<string, string[]>> => {
    const { data } = await admin.from('app_settings').select('value').eq('key', 'mail_label_assignments').maybeSingle()
    try { return data?.value ? JSON.parse(data.value as string) : {} } catch { return {} }
  }

  // ── דואר יוצא / מתוזמן ──
  if (folder === 'SENT' || folder === 'SCHEDULED') {
    const assignments = await labelsFor()
    let query = admin.from('sent_emails').select('*').range(rangeFrom, rangeTo)
    if (folder === 'SCHEDULED') {
      query = query.gt('scheduled_at', nowIso).order('scheduled_at', { ascending: true })
    } else {
      // בדואר יוצא לא מציגים מיילים שעדיין ממתינים לתזמון
      query = query.or(`scheduled_at.is.null,scheduled_at.lte.${nowIso}`).order('sent_at', { ascending: false })
    }
    if (effectiveKeys && effectiveKeys.length === 1) query = query.eq('department', effectiveKeys[0])
    else if (effectiveKeys && effectiveKeys.length > 1) query = query.in('department', effectiveKeys)
    if (q) { const s = safeLike(q); query = query.or(`subject.ilike.%${s}%,to_email.ilike.%${s}%`) }
    const { data, error } = await query
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    // השורה ה-51 (אם קיימת) מציינת שיש עמוד הבא — חותכים אותה ומחזירים hasMore.
    const rows = data ?? []
    const hasMore = rows.length > PAGE_SIZE
    const messages = rows.slice(0, PAGE_SIZE).map(m => ({
      id: m.id,
      threadId: m.id,
      subject: m.subject ?? '',
      from: `${m.from_name ?? 'היכל החתם סופר'} <${m.reply_to ?? 'noreply@chasamsofer.info'}>`,
      fromEmail: m.reply_to ?? 'noreply@chasamsofer.info',
      to: m.to_email,
      toEmail: m.to_email,
      snippet: (m.html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120),
      date: m.sent_at,
      isRead: true,
      body: m.html ?? '',
      attachments: m.attachments ?? [],
      labelIds: assignments[m.id] ?? [],
      scheduledAt: m.scheduled_at ?? null,
    }))
    return NextResponse.json({ messages, page, pageSize: PAGE_SIZE, hasMore })
  }

  // ── דואר נכנס / ספאם / ארכיון (LEGACY) ──
  const assignments = await labelsFor()
  const isLegacy = folder === 'LEGACY'
  let query = admin.from('inbound_emails').select('*').order('received_at', { ascending: false }).range(rangeFrom, rangeTo)
  if (isLegacy) {
    query = query.eq('source', 'legacy')
    // תשובות צ'אט (בירורי הלוואה) אינן חלק מהארכיון — מוצאות גם כאן, כמו בדואר הרגיל.
    query = query.eq('is_chat', false)
    const sub = request.nextUrl.searchParams.get('sub')
    if (sub === 'assigned') query = query.not('beneficiary_id', 'is', null)
    else if (sub === 'unassigned') query = query.is('beneficiary_id', null)
    // ארכיון מסונן לפי המחלקות המורשות (effectiveKeys), בדיוק כמו הדואר היוצא —
    // ולא לפי פרמטר department גולמי מהלקוח (שאיפשר קריאת ארכיון של מחלקה זרה).
    if (effectiveKeys && effectiveKeys.length === 1) query = query.eq('department', effectiveKeys[0])
    else if (effectiveKeys && effectiveKeys.length > 1) query = query.in('department', effectiveKeys)
  } else {
    query = folder === 'SPAM' ? query.eq('is_spam', true) : query.eq('is_spam', false)
    // תוית "צ'אט" — תשובות לבירורי הלוואה. הן מוצגות בשרשור שבתיק ההלוואה,
    // ולכן מוצאות מהדואר הנכנס ומקבלות תיקייה משלהן.
    query = query.eq('is_chat', folder === 'CHAT')
    query = query.eq('source', 'resend')
    // דואר נכנס רגיל — המחלקה נגזרת מכתובת הנמען
    if (effectiveEmails.length === 1) query = query.eq('to_email', effectiveEmails[0])
    else if (effectiveEmails.length > 1) query = query.in('to_email', effectiveEmails)
  }
  if (q) { const s = safeLike(q); query = query.or(`subject.ilike.%${s}%,from_email.ilike.%${s}%,from_name.ilike.%${s}%`) }
  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // השורה ה-51 (אם קיימת) מסמנת שיש עמוד הבא — חותכים אותה ומחזירים hasMore.
  const rows = data ?? []
  const hasMore = rows.length > PAGE_SIZE
  // 🔴 17.12.2026: "נקרא" אישי לכל משתמש (lib/mailReadState)
  const pageRows = rows.slice(0, PAGE_SIZE)
  const personalIds = pageRows.filter(m => isPerUser(m.received_at)).map(m => m.id as string)
  const seen = personalIds.length && staff.userId ? await seenByUser(admin, staff.userId, personalIds) : new Set<string>()
  const messages = pageRows.map(m => ({
    id: m.id,
    threadId: m.id,
    subject: m.subject ?? '',
    from: m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email,
    fromEmail: m.from_email,
    to: m.to_email,
    toEmail: m.to_email,
    snippet: (m.plain_text ?? m.html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120),
    date: m.received_at,
    isRead: readFor(m, seen),
    body: displayBody(m.html, m.plain_text),
    bodyText: (m.plain_text ?? '').trim() || null,
    attachments: m.attachments ?? [],
    labelIds: assignments[m.id] ?? [],
    isSpam: !!m.is_spam,
    followUpAt: m.follow_up_at ?? null,
    beneficiaryId: m.beneficiary_id ?? null,
  }))

  // מיילים שסומנו לטיפול וזמנם הגיע — קופצים לראש הרשימה (העדכני-ביותר-לטיפול ראשון)
  if (folder !== 'SPAM') {
    messages.sort((a, b) => {
      const aDue = a.followUpAt && a.followUpAt <= nowIso
      const bDue = b.followUpAt && b.followUpAt <= nowIso
      if (aDue && !bDue) return -1
      if (!aDue && bDue) return 1
      if (aDue && bDue) return (a.followUpAt as string) < (b.followUpAt as string) ? -1 : 1
      return a.date < b.date ? 1 : -1
    })
  }

  return NextResponse.json({ messages, page, pageSize: PAGE_SIZE, hasMore })
}
