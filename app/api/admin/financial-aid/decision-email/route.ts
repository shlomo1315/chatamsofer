import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff, requirePermission, forbidden } from '@/lib/apiAuth'

export const dynamic = 'force-dynamic'
const KEY = 'financial_aid_decision_email'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

export async function GET() {
  if (!(await requireStaff())) return NextResponse.json({ error: 'לא מורשה' }, { status: 401 })
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ email: '' })
  const { data } = await admin.from('app_settings').select('value').eq('key', KEY).maybeSingle()
  return NextResponse.json({ email: data?.value ?? '' }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'edit'))) return forbidden()
  const { email } = await request.json()
  const clean = (email ?? '').trim()
  if (clean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return NextResponse.json({ error: 'כתובת מייל לא תקינה' }, { status: 400 })
  }
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { error } = await admin.from('app_settings').upsert({ key: KEY, value: clean, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // 🔴 16.12.2026 (שלמה): שינוי המייל חל גם על כל הבקשות הפתוחות שכבר נשלחו לכתובת הקודמת
  // (תזכורת, הודעת המשך ושליחה מחדש יוצאות לכתובת החדשה). בקשה שהוכרעה נשארת כמו שהייתה.
  let moved = 0
  if (clean) {
    const { data: upd } = await admin.from('financial_aid_requests')
      .update({ decision_email: clean })
      .not('decision_email', 'is', null).neq('decision_email', clean)
      .not('status', 'in', '(approved,rejected)')
      .select('id')
    moved = upd?.length ?? 0
  }
  return NextResponse.json({ ok: true, email: clean, moved })
}
