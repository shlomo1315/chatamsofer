// טיפוסי התגובות של /api/admin/shas/* כפי שהמסך מקבל אותם.
import type { AdminCommitment, AdminLearner } from '@/lib/shas/adminData'
import type { ShasCycle, ShasSettings, TractateCoverage } from '@/lib/shas/data'
import type { ShasEvent } from '@/lib/shas/events'
import { toHebrewDate } from '@/lib/hebrewDate'

export type { AdminCommitment, AdminLearner, ShasEvent }

export type BoardCommitment = AdminCommitment & {
  learner_name: string | null
  learner_id_number: string | null
  learner_phone: string | null
}

export interface Overview {
  cycle: ShasCycle
  settings: ShasSettings
  coverage: TractateCoverage[]
  totals: { taken: number; total: number; learners: number; commitments: number }
  commitments: BoardCommitment[]
}

/** קריאת JSON מה-API; שגיאה → Error עם ההודעה בעברית מהשרת. */
export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error ?? 'הפעולה נכשלה') as Error & { data?: unknown; status?: number }
    err.data = data
    err.status = res.status
    throw err
  }
  return data as T
}

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('he-IL') : '—')

/** "כ״ט כסלו תשפ״ז" */
export const hebDate = (iso: string | null | undefined) => toHebrewDate(iso ?? null) || '—'

/** "20.12" */
export const shortDate = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : `${d.getDate()}.${d.getMonth() + 1}`
}

/** "14:20" */
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

/** מפתח יום מקומי (לקיבוץ לפי ימים). */
export const dayKey = (iso: string) => new Date(iso).toDateString()

/** סיבות לביטול ממסך הניהול (סיבה חובה). */
export const CANCEL_REASONS = ['ביקש בטלפון למשרד', 'רישום כפול', 'טעות בהקשה', 'אחר'] as const

/** צבעי "פנוי" — ירוק אחד בכל המסך. */
export const FREE = {
  box: 'border-[#B9D8C2] bg-[#EAF4EC] text-[#2F6B4F]',
  text: 'text-[#2F6B4F]',
}
