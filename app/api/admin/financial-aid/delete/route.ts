import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { storagePath } from '@/lib/docUrl'

export const dynamic = 'force-dynamic'

// מחיקת בקשת סיוע: המסמכים (cascade + הקבצים עצמם), ההתכתבות בכרטסת וכתובות התשובה.
// נרשם ביומן עם תמצית הבקשה.
export async function POST(request: NextRequest) {
  const staff = await requirePermission('financial_aid', 'edit')
  if (!staff) return forbidden()
  const body = await request.json().catch(() => ({}))
  const id = String(body.id ?? '')
  if (!id) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: req } = await admin
    .from('financial_aid_requests')
    .select('id, request_no, status, aid_type, applicant_name, applicant_id_number, beneficiary_id')
    .eq('id', id).maybeSingle()
  if (!req) return NextResponse.json({ error: 'הבקשה לא נמצאה' }, { status: 404 })

  const { data: docs } = await admin.from('financial_aid_documents').select('file_url').eq('request_id', id)
  const { error } = await admin.from('financial_aid_requests').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'שגיאה במחיקה' }, { status: 500 })
  // 🔴 14.12.2026: בלי זה נשארו בכרטסת הודעות יתומות ותשובות שנקלטו לבקשה שאינה קיימת
  await admin.from('aid_messages').delete().eq('request_id', id)
  await admin.from('reply_tokens').delete().eq('entity_table', 'financial_aid_requests').eq('entity_id', id)
  // רק קבצים שהועלו בטופס. צרופות מייל שנוספו למסמכי הבקשה משותפות לתיבת המייל, ונשארות.
  const paths = (docs ?? []).map(d => storagePath(String((d as { file_url?: string }).file_url ?? ''))).filter(p => p.startsWith('public-medical/'))
  if (paths.length) await admin.storage.from('documents').remove(paths).catch(() => null)

  await logActivity(admin, {
    userId: staff.userId,
    action: 'financial_aid_deleted',
    entityType: 'financial_aid_request',
    entityId: id,
    details: { request: req },
  })
  return NextResponse.json({ ok: true })
}
