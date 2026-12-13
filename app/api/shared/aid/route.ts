import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyAidPortalToken, AID_PORTAL_COOKIE } from '@/lib/aidPortalAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { aidPersonName, displayStatus, REASON_LABEL, sourceLabel, type AidRowForMail } from '@/lib/aidDepartmentV2'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// קישור צפייה בבקשות הסיוע — API לקריאה בלבד. אין כאן שום כתיבה.
// יוצאות רק העמודות שברשימה למטה, לא השורה המלאה (בלי סיפור הבקשה, משפחה,
// הכנסות, מסמכים או הערות פנימיות).
// ─────────────────────────────────────────────────────────────────────────────

type Row = AidRowForMail & {
  status: string; amount?: number | null; decision_reply?: string | null
  applicant_phone?: string | null; claimed_descendant?: boolean | null
  sent_to_decision_at?: string | null; final_message_sent_at?: string | null
  beneficiary?: (AidRowForMail['beneficiary'] & { phone?: string | null }) | null
}

export async function GET(req: NextRequest) {
  if (!(await verifyAidPortalToken(req.cookies.get(AID_PORTAL_COOKIE)?.value))) {
    return NextResponse.json({ error: 'נדרשת כניסה' }, { status: 401 })
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  // 🔴 fetchAllRows: Supabase חותך בשקט ב-1000 שורות
  const { rows, error } = await fetchAllRows<Row>((from, to) => admin
    .from('financial_aid_requests')
    .select('*, beneficiary:beneficiaries(full_name, family_name, id_number, phone, city)')
    .order('created_at', { ascending: false })
    .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>)
  if (error) return NextResponse.json({ error: 'שגיאה בטעינת הנתונים' }, { status: 500 })

  const requests = rows.map(r => {
    const ben = (Array.isArray(r.beneficiary) ? r.beneficiary[0] : r.beneficiary) ?? null
    const row = { ...r, beneficiary: ben }
    const st = displayStatus(row)
    const bank = (r.applicant_details?.bank ?? null) as { bankCode?: string; bankName?: string; branchCode?: string; branchName?: string; account?: string } | null
    return {
      id: r.id,
      no: r.request_no ?? null,
      name: aidPersonName(row),
      idNumber: ben?.id_number || r.applicant_id_number || '',
      phone: ben?.phone || r.applicant_phone || '',
      city: ben?.city || r.applicant_city || '',
      type: REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע',
      source: sourceLabel(row),
      createdAt: r.created_at,
      requested: r.requested_amount ?? null,
      status: st,
      approved: st === 'approved' ? (r.amount ?? null) : null,
      currency: r.amount_currency === 'USD' ? 'USD' : 'ILS',
      sentToManagerAt: r.sent_to_decision_at ?? null,
      answeredAt: r.final_message_sent_at ?? null,
      bank: bank?.bankName ? `${bank.bankName} (${bank.bankCode})` : '',
      branch: bank?.branchCode ? [bank.branchCode, bank.branchName].filter(Boolean).join(' ') : '',
      account: bank?.account ?? '',
    }
  })
  return NextResponse.json({ requests }, { headers: { 'Cache-Control': 'no-store' } })
}
