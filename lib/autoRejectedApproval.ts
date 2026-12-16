import { isAutoRejection } from '@/lib/familyLineageEdit'

// 🔴 16.12.2026 (שלמה): אישור בחלוקה של משפחות שנדחו אוטומטית (סדר הדורות). ידני — לא נוגעים.
export type AutoRejRow = {
  id: string; approval_status: string | null; center_id: string | null; card_number: string | null
  eligibility_status: string | null; deep_review_reason: string | null; rejection_reason?: string | null
}

export function scopeAutoRejected(rows: AutoRejRow[]) {
  const auto = rows.filter(r => isAutoRejection(r.eligibility_status, r.deep_review_reason, r.rejection_reason))
  const manual = rows.filter(r => r.eligibility_status === 'rejected' && !isAutoRejection(r.eligibility_status, r.deep_review_reason, r.rejection_reason))
  const approved = auto.filter(r => r.approval_status === 'approved')
  const pending = auto.filter(r => r.approval_status !== 'approved' && r.approval_status !== 'rejected')
  const rowRejected = auto.filter(r => r.approval_status === 'rejected')
  return {
    pendingIds: pending.map(r => r.id),
    rowRejectedIds: rowRejected.map(r => r.id),
    counts: {
      auto: auto.length,
      alreadyApproved: approved.length,
      willApprove: pending.length,
      rowRejected: rowRejected.length,
      // בלי מוקד — גם אחרי האישור ישמעו בטלפון "אין מוקד"
      noCenter: [...approved, ...pending].filter(r => !r.center_id).length,
      withCard: auto.filter(r => !!r.card_number).length,
      manual: manual.length,
    },
  }
}
