import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסד דמה: רושם את המסנן והנתונים שנכנסו, בלי נתונים חיים
const DIST = '123e4567-e89b-42d3-a456-426614174000'
let eqCalls: [string, unknown][]
let inserted: Record<string, unknown> | null

vi.mock('@/lib/apiAuth', async () => {
  const { NextResponse } = await import('next/server')
  return {
    requirePermission: async () => ({ userId: 'u1' }),
    forbidden: () => NextResponse.json({ error: 'אין הרשאה' }, { status: 403 }),
    getServiceClient: () => ({
      from: (table: string) => {
        if (table === 'campaign_recipients') return { select: () => ({ in: async () => ({ data: [] }) }) }
        const chain = {
          select: () => chain,
          eq: (col: string, val: unknown) => { eqCalls.push([col, val]); return chain },
          order: () => chain,
          limit: async () => ({ data: [{ id: 'c1', name: 'תזכורת' }], error: null }),
          insert: (row: Record<string, unknown>) => {
            inserted = row
            return { select: () => ({ single: async () => ({ data: { id: 'new1' }, error: null }) }) }
          },
        }
        return chain
      },
    }),
  }
})

import { GET, POST } from '@/app/api/admin/campaigns/route'

const get = (qs: string) =>
  GET({ nextUrl: new URL(`http://x/api/admin/campaigns${qs}`) } as never)
const post = (body: unknown) => POST({ json: async () => body } as never)

beforeEach(() => { eqCalls = []; inserted = null })

describe('קמפיינים של חלוקת חגים', () => {
  it('GET בלי distributionId לא מסנן', async () => {
    const res = await get('')
    expect(res.status).toBe(200)
    expect(eqCalls).toEqual([])
  })

  it('GET עם distributionId מסנן לפי הקהל של החלוקה', async () => {
    const res = await get(`?distributionId=${DIST}`)
    expect(res.status).toBe(200)
    expect(eqCalls).toEqual([['segment->>distributionId', DIST]])
  })

  it('GET דוחה מזהה שאינו UUID', async () => {
    const res = await get('?distributionId=1,or(x.eq.1)')
    expect(res.status).toBe(400)
    expect(eqCalls).toEqual([])
  })

  it('POST עם distributionId יוצר קמפיין עם קהל נעול לחלוקה', async () => {
    const res = await post({ name: 'תזכורת', distributionId: DIST })
    expect(res.status).toBe(200)
    expect(inserted!.segment).toEqual({ source: 'distribution', distributionId: DIST })
  })

  it('POST בלי distributionId לא קובע קהל', async () => {
    await post({ name: 'כללי' })
    expect(inserted).not.toHaveProperty('segment')
  })

  it('POST דוחה distributionId לא תקין ולא כותב למסד', async () => {
    const res = await post({ name: 'x', distributionId: 'abc' })
    expect(res.status).toBe(400)
    expect(inserted).toBeNull()
  })
})
