import type { WidowRequest, WidowRequestStatus } from '@/types'

// בקשות אלמנות ויתומים נשמרות בתור הסיוע. כאן הן ממופות לצורה שבה תיק המשפחה מציג בקשות.
export interface AidRowLite {
  id: string; beneficiary_id: string | null; aid_type?: string | null; reason?: string | null
  amount?: number | null; requested_amount?: number | null; status: string; created_at: string; updated_at?: string
}

export const WIDOW_AID_TYPES = ['widow', 'orphans']

export function aidStatusToWidow(status: string): WidowRequestStatus {
  if (status === 'approved' || status === 'rejected') return status
  if (status === 'inquiry' || status === 'awaiting_decision') return 'in_progress'
  return 'pending'
}

export function aidRowToWidowRequest(r: AidRowLite): WidowRequest {
  return {
    id: r.id,
    beneficiary_id: r.beneficiary_id ?? '',
    request_type: 'financial',
    description: r.reason ?? undefined,
    amount: (r.amount ?? r.requested_amount ?? undefined) || undefined,
    status: aidStatusToWidow(r.status),
    created_at: r.created_at,
    updated_at: r.updated_at ?? r.created_at,
    aidHref: `/admin/financial-aid/${r.id}`,
    aidType: r.aid_type === 'orphans' ? 'orphans' : 'widow',
  }
}
