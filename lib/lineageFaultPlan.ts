import type { SupabaseClient } from '@supabase/supabase-js'
import { LINEAGE_FAULT_ACTION, israelDayStart, planLineageFaultNotice, type FaultRow } from '@/lib/lineageFaultNotice'
import { loadApprovedRefStrict } from '@/lib/earlyLineageGate'
import { linkSentRecently } from '@/lib/lineageInquiry'
import { planDeepReviewRecheck, type RecheckBen } from '@/lib/deepReviewRecheck'
import type { GapNode } from '@/lib/deepReviewGaps'

// מי בבדיקה מעמיקה ומי מקבל הודעה מרוכזת. משותף להודעת "תקלה בסדר הדורות"
// ול"שלח לכולם" של נוסח המענה ב"בדוק מצב תיקון".

export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

// 🔴 מי מקבל (בסבב הראשון ובתזכורת): רק מי שבבדיקה מעמיקה *וגם* סדר הדורות
// שלו נכשל עכשיו באותו שער כמו ברישום (planDeepReviewRecheck).
//   • סדר הדורות תקין (chainOk) → לא מקבל. הסטטוס לבד לא מספיק: ב-24.11 18:25
//     המייל נשלח לפי הסטטוס בלבד, וקיבלו אותו גם משפחות שהשרשרת שלהן תקינה.
//   • סיבה שהמזכירות הקלידה (otherReason) → בדיקה מעמיקה מסיבה אחרת, לא מקבל.
//   • כשל בטעינת הקובץ המאושר → לא נשלח לאף אחד.
// סבב חוזר (resend): נחסם רק מי שקיבל *היום* (שעון ישראל), ולא כל מי שקיבל אי פעם.
export type PlanRow = FaultRow & RecheckBen & { lineage_link_sent_at?: string | null }

export async function loadPlan(admin: SupabaseClient, resend: boolean) {
  const approved = await loadApprovedRefStrict(admin)
  if (!approved) throw new Error('הקובץ המאושר לא נטען, ולכן אי אפשר לוודא מי באמת עם תקלה בסדר הדורות. לא נשלח שום מייל.')
  const [all, nodes] = await Promise.all([
    fetchAll<PlanRow>((a, b) => admin.from('beneficiaries')
      .select('id, id_number, full_name, family_name, spouse_name, marital_status, email, eligibility_status, lineage_node_id, lineage_chain, lineage_manual, deep_review_reason, lineage_link_sent_at')
      .eq('eligibility_status', 'deep_review').order('id').range(a, b)),
    fetchAll<GapNode>((a, b) => admin.from('lineage_nodes').select('id, name, parent_id, generation').range(a, b)),
  ])
  const check = planDeepReviewRecheck(all, new Map(nodes.map(n => [n.id, n])), approved)
  const faulty = new Set<PlanRow>([...check.reasonUpdate.map(r => r.ben as PlanRow), ...(check.unchanged as PlanRow[])])
  const rows = all.filter(r => faulty.has(r))
  const sent = await fetchAll<{ entity_id: string | null }>((a, b) => {
    let q = admin.from('activity_log').select('entity_id').eq('action', LINEAGE_FAULT_ACTION)
    if (resend) q = q.gte('created_at', israelDayStart())
    return q.order('created_at').range(a, b)
  })
  // בסבב הראשון: מי שכבר קיבל קישור בתוקף (אישי או אוטומטי, ראו lib/lineageInquiry) נחשב "כבר קיבל".
  // 🔴 בתזכורת לא: הקישור תקף 30 יום, והוא חסם כ"קיבלו היום" את כל מי שקיבל ב-24.11 (126 ב-26.11).
  const sentIds = new Set(sent.map(s => s.entity_id).filter((x): x is string => !!x))
  if (!resend) for (const r of rows) if (linkSentRecently(r.lineage_link_sent_at)) sentIds.add(r.id)
  return {
    ...planLineageFaultNotice(rows, sentIds),
    otherReason: check.manual as PlanRow[],
    chainOk: check.release as PlanRow[],
  }
}
