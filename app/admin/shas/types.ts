// טיפוסי התגובות של /api/admin/shas/* כפי שהמסך מקבל אותם.
import type { AdminCommitment, AdminLearner } from '@/lib/shas/adminData'
import type { ShasCycle, ShasSettings, TractateCoverage } from '@/lib/shas/data'

export type { AdminCommitment, AdminLearner }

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
