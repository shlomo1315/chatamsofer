import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireMailAccess, unauthorized } from '@/lib/apiAuth'
import { filterAccessibleInboundIds } from '@/lib/mailAccess'
import { isPerUser, setSeen } from '@/lib/mailReadState'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const staff = await requireMailAccess()
  if (!staff) return unauthorized()

  // read=false מסמן כלא-נקרא. ברירת המחדל true — תאימות לאחור עם קוראים
  // קיימים ששולחים רק id.
  const { id, ids, read } = await request.json()

  const requested: string[] = Array.isArray(ids) ? ids.filter(Boolean) : (id ? [id] : [])
  if (!requested.length) return NextResponse.json({ error: 'missing id' }, { status: 400 })

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )

  // מסננים למיילים שהמשתמש מורשה להם בלבד — מונע שינוי מצב-קריאה חוצה-מחלקות
  // (וכן תמרון מוני ה-unread של מחלקות אחרות).
  const targets = await filterAccessibleInboundIds(admin, staff, requested)
  if (!targets.length) return NextResponse.json({ ok: true, updated: 0 })

  const isRead = read === false ? false : true
  // 🔴 17.12.2026: "נקרא" אישי (lib/mailReadState). מייל חדש — רק אצל המשתמש הזה;
  // פתיחה אצל מנהל או מזכירה אחרת לא מסמנת אותו כנקרא אצל בעל התיבה.
  // is_read המשותף ממשיך להתעדכן (= "מישהו פתח") ונשאר הקובע למיילים ישנים.
  const { data: dated } = await admin.from('inbound_emails').select('id, received_at').in('id', targets)
  const personal = ((dated ?? []) as { id: string; received_at: string | null }[])
    .filter(r => isPerUser(r.received_at)).map(r => r.id)
  if (personal.length && staff.userId) await setSeen(admin, staff.userId, personal, isRead)
  await admin.from('inbound_emails').update({ is_read: isRead }).in('id', targets)

  return NextResponse.json({ ok: true, updated: targets.length, is_read: isRead })
}
