import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסד דמה בזיכרון — בלי נתונים חיים ובלי מייל אמיתי.
let benRow: Record<string, unknown> = {}
const inserts: { table: string; value: unknown }[] = []

function query(table: string) {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: table === 'beneficiaries' ? benRow : null, error: null }),
    insert: async (value: unknown) => { inserts.push({ table, value }); return { error: null } },
  }
  return q
}

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: query }) }))
vi.mock('@/lib/portalSession', () => ({ getPortalBeneficiaryId: () => 'b1' }))
vi.mock('@/lib/departmentGates', () => ({
  isDepartmentAccessible: async () => true,
  closedMessageFor: async () => 'סגור',
}))
vi.mock('@/lib/emailTextsStore', () => ({ ensureEmailTexts: async () => {} }))
vi.mock('@/lib/openLoanGuard', () => ({ findOpenLoan: async () => null, openLoanMessageFor: () => '' }))
vi.mock('@/lib/rejectedRequestMail', () => ({ notifyRejectedRequest: () => {} }))
vi.mock('@/lib/sendMail', () => ({ deliverMail: async () => {}, urlToAttachment: async () => null }))
vi.mock('@/lib/docUrl', () => ({ signedDocUrl: async (_a: unknown, u: string) => u }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/portal/loan-request/route'
import { LOAN_DECLARATIONS } from '@/lib/emailRequestForms'

const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ generation: i + 1, name: `שם${i + 1}` }))
let seq = 0

function req() {
  const body = { beneficiary_id: 'b1', amount: 1000, installments: 10, purpose: 'חתונה', declaration: LOAN_DECLARATIONS[0] }
  return new NextRequest('http://localhost/api/portal/loan-request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.${++seq}` },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  inserts.length = 0
})

describe('הלוואה: שער סדר הדורות', () => {
  it('סדר דורות שגוי (5 דורות) נדחה ולא נשמר', async () => {
    benRow = { id: 'b1', eligibility_status: 'pending', lineage_chain: chain(5), email: null }
    const res = await POST(req())
    expect(res.status).toBe(403)
    expect((await res.json()).lineageInvalid).toBe(true)
    expect(inserts).toHaveLength(0)
  })

  it('סדר דורות תקין (7 דורות) נקלט', async () => {
    benRow = { id: 'b1', eligibility_status: 'pending', lineage_chain: chain(7), email: null }
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(inserts.filter(i => i.table === 'loans')).toHaveLength(1)
  })
})
