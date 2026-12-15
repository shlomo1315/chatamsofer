// טעינת הנתונים ללשונית "היסטוריית פעילות" בכרטסת הצאצא.
//
// ⚠️ נקרא רק מתוך הדף, אחרי guardPage('beneficiaries') — בדיקת ההרשאה בשרת.
// כל הטבלאות נקראות בלקוח המחובר (מדיניות staff_all, כמו שאר הכרטסת), חוץ
// מ-recovery_receipts שה-RLS שלה פתוח לשירות בלבד: בלקוח המחובר היא הייתה
// מחזירה 0 שורות *בשקט*. היא נשלפת בלקוח השירות ורק לתיקי הלידה של המשפחה.
//
// 🔴 שגיאה בשאילתה אחת לא מפילה את הכרטסת ולא נבלעת: היא נרשמת ב-warnings
// ומוצגת בלשונית, כדי שמחלקה חסרה לא תיראה כמו "אין הטבות".
import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/apiAuth'
import { getLegacyLoansFor } from '@/lib/legacyLoans'
import { buildBenefitsHistory, type BenefitsHistoryData, type BuildInput, type PastBenefits } from '@/lib/benefitsHistory'

export type BenefitsRows = Omit<BuildInput, 'registeredAt' | 'legacyLoans' | 'pastBenefits'> & { warnings: string[] }

/** כל השורות לפי beneficiary_id — רץ במקביל לשאר שאילתות הכרטסת. */
export async function getBenefitsRows(id: string): Promise<BenefitsRows> {
  const supabase = await createClient()
  const warnings: string[] = []
  const take = <T,>(label: string, res: { data: unknown; error: { message: string } | null }): T[] => {
    if (res.error) { console.error(`[benefitsHistory] ${label}:`, res.error.message); warnings.push(label); return [] }
    return (res.data ?? []) as T[]
  }
  const [dist, mat, loans, aid, wp, wr] = await Promise.all([
    supabase.from('distribution_recipients')
      .select('id, amount, source, approval_status, load_status, registered_at, approved_at, card_linked_at, loaded_at, received_at, email_sent_at, card_number, rejected_reason, distribution_id, distribution:distributions(name, year, amount_per_family), center:holiday_centers(name, city)')
      .eq('beneficiary_id', id),
    supabase.from('maternity_aids')
      .select('id, status, created_at, approved_at, birth_date, baby_name, babies, baby_gender, baby_id_number, baby_id_type, is_twins, wants_food_card, wants_recovery, card_number, card_load_status, card_load_amount, card_loaded_at, card_unloaded_amount, card_expires_at, recovery_home, recovery_nights, recovery_stay_from, recovery_stay_to, recovery_amount, recovery_amount_status, recovery_amount_at, rejection_reason')
      .eq('beneficiary_id', id),
    supabase.from('loans')
      .select('id, status, amount, approved_amount, installments, monthly_payment, purpose, created_at, approved_at, note_sent_at, disbursed_at, rejected_at, rejection_reason')
      .eq('beneficiary_id', id).neq('status', 'awaiting_rabbi_form'),
    supabase.from('financial_aid_requests')
      .select('id, status, reason, aid_type, amount, requested_amount, amount_currency, created_at, sent_to_decision_at, decision_replied_at, final_message_sent_at')
      .eq('beneficiary_id', id),
    supabase.from('widow_support_payments').select('id, amount, paid_at, type, note').eq('beneficiary_id', id),
    supabase.from('widow_requests').select('id, request_type, description, amount, status, reviewed_at, created_at').eq('beneficiary_id', id),
  ])
  const maternity = take<NonNullable<BuildInput['maternity']>[number]>('יולדות', mat)

  let receipts: NonNullable<BuildInput['receipts']> = []
  const aidIds = maternity.map(m => m.id)
  const db = getServiceClient()
  if (aidIds.length && db) {
    receipts = take('קבלות בית החלמה', await db.from('recovery_receipts').select('aid_id, amount, home').in('aid_id', aidIds))
  }

  return {
    distributions: take('חלוקות חגים', dist),
    maternity,
    receipts,
    loans: take('הלוואות', loans),
    aid: take('מחלקת סיוע', aid),
    widowPayments: take('תשלומי אלמנות', wp),
    widowRequests: take('בקשות אלמנות', wr),
    warnings,
  }
}

/** השלמה אחרי שיש את פרטי הצאצא: קובץ הגמ"ח לפי ת"ז (שלו ושל בת הזוג) + הטופס. */
export async function finishBenefitsHistory(
  rows: BenefitsRows,
  b: { created_at?: string | null; id_number?: string | null; spouse_id_number?: string | null; past_benefits?: unknown },
): Promise<BenefitsHistoryData & { warnings: string[] }> {
  const supabase = await createClient()
  const legacy = await getLegacyLoansFor(supabase, [b.id_number, b.spouse_id_number])
  const { warnings, ...input } = rows
  return {
    ...buildBenefitsHistory({
      ...input,
      registeredAt: b.created_at,
      legacyLoans: legacy.loans,
      pastBenefits: (b.past_benefits ?? null) as PastBenefits | null,
    }),
    warnings,
  }
}
