import { israelDayStart, recipientNameOf, type FaultRow } from '@/lib/lineageFaultNotice'

type PlanRow = FaultRow & { lineage_link_sent_at?: string | null }

// "שלח לכולם" ב"בדוק מצב תיקון": מי יקבל את נוסח המענה ומי לא, ולמה.
// הבחירה זהה להודעה המרוכזת על תקלה (lib/lineageFaultPlan), ובנוסף:
// מי שקיבל מייל תיקון או קישור היום (שעון ישראל) לא מקבל שוב.

export const FIX_BULK_BATCH = 10

export type BulkPerson = { id: string; name: string; email: string | null }
export type FixBulkPlanInput = {
  toSend: PlanRow[]; noEmail: PlanRow[]; noLineage: PlanRow[]; alreadySent: PlanRow[]
  otherReason: PlanRow[]; chainOk: PlanRow[]
}

const person = (r: PlanRow): BulkPerson => ({ id: r.id, name: recipientNameOf(r), email: r.email })

export function splitFixBulk(plan: FixBulkPlanInput, now = new Date()) {
  const dayStart = Date.parse(israelDayStart(now))
  const today = (r: PlanRow) => !!r.lineage_link_sent_at && Date.parse(r.lineage_link_sent_at) >= dayStart
  const toSend = plan.toSend.filter(r => !today(r))
  const sentToday = [...plan.alreadySent, ...plan.toSend.filter(today)]
  return {
    toSendRows: toSend,
    toSend: toSend.map(person),
    skipped: {
      noEmail: [...plan.noEmail, ...plan.noLineage].map(person),
      chainOk: plan.chainOk.map(person),
      otherReason: plan.otherReason.map(person),
      sentToday: sentToday.map(person),
    },
  }
}
