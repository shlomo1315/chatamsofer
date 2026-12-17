import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireMailAccess, unauthorized, allowedMailboxKeys } from '@/lib/apiAuth'
import { DEPARTMENTS } from '@/lib/departments'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { PER_USER_READ_SINCE, allSeenByUser, countUnseen, perUserWindowStart } from '@/lib/mailReadState'

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// מחזיר { byDepartment: { [deptKey]: count }, total: number }
export async function GET() {
  const staff = await requireMailAccess()
  if (!staff) return unauthorized()

  const admin = getAdminClient()

  // משתמש מוגבל רואה ספירות רק לתיבות שהוקצו לו
  const allowed = allowedMailboxKeys(staff)
  // ⚠️ תיבות noReply מדולגות לגמרי: הן אוטומטיות ואיש אינו עונה בהן, ואלפי
  // ההודעות שנצברו בהן ניפחו את "כל המחלקות" והסתירו את מה שבאמת ממתין.
  // גם חוסך שאילתת count אחת בכל סקר (רץ כל 3 דקות לכל מנהל מחובר).
  const deps = Object.values(DEPARTMENTS)
    .filter(dep => !dep.noReply)
    .filter(dep => allowed === null || allowed.includes(dep.key))

  // ספירה בצד ה-DB לכל תיבה במקביל (head:true — מחזיר count בלבד, בלי להעביר שורות).
  // מחליף משיכה של כל השורות הלא-נקראות וספירתן ב-JS — חוסך העברת מאות/אלפי שורות בכל קריאה.
  // 🔴 17.12.2026: "נקרא" אישי (lib/mailReadState). מיילים ישנים — המצב המשותף;
  // חדשים — מה שהמשתמש הזה עדיין לא פתח (בחלון של PER_USER_WINDOW_DAYS).
  const windowStart = perUserWindowStart()
  const emails = deps.map(d => d.email)
  const [legacy, fresh, seen] = await Promise.all([
    Promise.all(deps.map(async dep => {
      const { count, error } = await admin
        .from('inbound_emails')
        .select('*', { count: 'exact', head: true })
        .eq('is_read', false)
        .eq('is_spam', false)
        .eq('to_email', dep.email)
        .lt('received_at', PER_USER_READ_SINCE)
      return { key: dep.key, count: error ? 0 : (count ?? 0) }
    })),
    emails.length
      ? fetchAllRows<{ id: string; to_email: string | null }>((from, to) => admin.from('inbound_emails')
        .select('id, to_email').eq('is_spam', false).in('to_email', emails).gte('received_at', windowStart)
        .order('received_at', { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: { id: string; to_email: string | null }[] | null; error: { message: string } | null }>)
      : Promise.resolve({ rows: [] as { id: string; to_email: string | null }[], error: null }),
    staff.userId ? allSeenByUser(admin, staff.userId, PER_USER_READ_SINCE) : Promise.resolve(new Set<string>()),
  ])
  const freshByEmail = countUnseen(fresh.rows, seen)
  const results = legacy.map(r => ({ key: r.key, count: r.count + (freshByEmail[DEPARTMENTS[r.key as keyof typeof DEPARTMENTS].email] ?? 0) }))

  const byDepartment: Record<string, number> = {}
  let total = 0
  for (const r of results) {
    byDepartment[r.key] = r.count
    total += r.count
  }

  return NextResponse.json({ byDepartment, total })
}
