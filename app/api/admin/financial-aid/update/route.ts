import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { parseBank, BANK_REQUIRED_MSG } from '@/lib/aidBank'
import { REASONS } from '@/lib/aidDepartmentV2'
import type { BankBranch } from '@/lib/israelBanks'
import BANK_BRANCHES from '@/lib/data/israelBankBranches.json'

export const dynamic = 'force-dynamic'

// שדות פרטי המבקש שהמזכירות רשאית לתקן (רשימה סגורה, כל השאר נדחה)
const EDITABLE_FIELDS = [
  'applicant_name', 'applicant_id_number',
  'applicant_phone', 'applicant_email', 'applicant_address', 'applicant_city',
] as const

export async function POST(request: NextRequest) {
  const staff = await requirePermission('financial_aid', 'edit')
  if (!staff) return forbidden()
  const body = await request.json().catch(() => ({}))
  const id = String(body.id ?? '')
  if (!id) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const fields = (body.fields ?? {}) as Record<string, unknown>
  const update: Record<string, unknown> = {}
  for (const k of EDITABLE_FIELDS) {
    if (!(k in fields)) continue
    const v = String(fields[k] ?? '').trim().slice(0, 200)
    update[k] = v || null
  }
  // נכד החת"ס או לא: המזכירות מסמנת (בעיקר לבקשות ישנות בלי תשובה בטופס). קובע אם צריך אישור משפחה
  if (typeof body.claimed_descendant === 'boolean') update.claimed_descendant = body.claimed_descendant
  // 🔴 14.12.2026 (בקשת המשתמש): עריכת הבקשה עצמה — סוג, סכום, סיפור, רב ממליץ ובנק
  const req = (body.request ?? {}) as Record<string, unknown>
  if ('aid_type' in req) {
    const t = String(req.aid_type ?? '')
    if (!REASONS.some(([k]) => k === t)) return NextResponse.json({ error: 'סוג בקשה לא מוכר' }, { status: 400 })
    update.aid_type = t
  }
  if ('requested_amount' in req) {
    const raw = String(req.requested_amount ?? '').replace(/[^\d.]/g, '')
    const n = raw ? Number(raw) : null
    if (n != null && (!Number.isFinite(n) || n < 0 || n > 10_000_000)) return NextResponse.json({ error: 'סכום לא תקין' }, { status: 400 })
    update.requested_amount = n
  }
  if ('reason' in req) update.reason = String(req.reason ?? '').trim().slice(0, 5000) || null
  if ('referrer' in req) update.referrer = String(req.referrer ?? '').trim().slice(0, 200) || null
  let bank: Record<string, unknown> | null = null
  if (req.bank !== undefined) {
    const b = parseBank(JSON.stringify(req.bank ?? {}))
    if (!b) return NextResponse.json({ error: BANK_REQUIRED_MSG }, { status: 400 })
    const row = (BANK_BRANCHES as unknown as Record<string, BankBranch[]>)[b.bankCode]?.find(r => String(r[0]) === b.branchCode)
    bank = { ...b, branchName: row ? [row[1], row[2]].filter(Boolean).join(', ') : '' }
  }
  if (!Object.keys(update).length && !bank) return NextResponse.json({ error: 'אין מה לשמור' }, { status: 400 })
  if (typeof update.applicant_email === 'string' && update.applicant_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(update.applicant_email)) {
    return NextResponse.json({ error: 'כתובת מייל לא תקינה' }, { status: 400 })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: before } = await admin.from('financial_aid_requests').select([...EDITABLE_FIELDS, 'claimed_descendant', 'aid_type', 'requested_amount', 'reason', 'referrer', 'applicant_details'].join(', ')).eq('id', id).maybeSingle()
  if (!before) return NextResponse.json({ error: 'הבקשה לא נמצאה' }, { status: 404 })
  if (bank) {
    const det = ((before as { applicant_details?: Record<string, unknown> | null }).applicant_details ?? {}) as Record<string, unknown>
    update.applicant_details = { ...det, bank }
  }

  const { error } = await admin.from('financial_aid_requests')
    .update({ ...update, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return NextResponse.json({ error: 'שגיאה בשמירה' }, { status: 500 })

  await logActivity(admin, {
    userId: staff.userId,
    action: 'financial_aid_edited',
    entityType: 'financial_aid_request',
    entityId: id,
    details: { before, after: update },
  })
  return NextResponse.json({ ok: true })
}
