import { describe, it, expect } from 'vitest'
import { lineageGateError } from './lineageGate'

const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ generation: i + 1, name: `שם${i + 1}` }))

describe('lineageGateError', () => {
  it('דוחה סדר דורות עם פחות משבעה דורות', () => {
    const msg = lineageGateError({ lineage_chain: chain(5) })
    expect(msg).toContain('סדר הדורות')
    expect(msg).toContain('הבקשה לא נקלטה')
  })
  it('מקבל סדר דורות תקין (שבעה דורות)', () => {
    expect(lineageGateError({ lineage_chain: chain(7) })).toBeNull()
  })
  it('בלי שרשרת אין קביעה ולכן לא חוסם', () => {
    expect(lineageGateError({ lineage_chain: null })).toBeNull()
  })
})
