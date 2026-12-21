import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FIXED_PHRASES } from './fixedPhrases'

const root = __dirname
const files = [
  'main/centerLoad.ts', 'main/kvitel.ts', 'main/kvitelTexts.ts', 'main/otp.ts', 'main/maternity.ts', 'main/holidays.ts',
  'campaigns/hanukkah.ts', 'dispatcher.ts',
]
const sources = files.map((f) => readFileSync(join(root, f), 'utf8'))

describe('משפטים קבועים בקוד השלוחות', () => {
  it('כל משפט ברשימה קיים בקוד (בלי סטייה תו בתו)', () => {
    // הברכה "שלום" בפתיח ההקשת כרטיס נבנית מ-hello(name), ולכן בודקים רק את שאר המשפט
    const inCode = (p: string) => sources.some((s) => s.includes(p.replace(/^שלום(?=\. הטלפון)/, '')))
    const missing = FIXED_PHRASES.filter((p) => !inCode(p))
    expect(missing).toEqual([])
  })

  it('כל מחרוזת עברית קבועה בתוך goodbye / message / say מופיעה ברשימה', () => {
    const set = new Set(FIXED_PHRASES)
    const found: string[] = []
    for (const s of sources) {
      for (const m of s.matchAll(/\b(?:goodbye|message|say)\(\s*(['"])([^'"\n]*[א-ת][^'"\n]*)\1\s*[,)]/g)) found.push(m[2])
    }
    expect(found.length).toBeGreaterThan(10)
    expect(found.filter((t) => !set.has(t))).toEqual([])
  })

  it('אין כפילויות', () => {
    expect(new Set(FIXED_PHRASES).size).toBe(FIXED_PHRASES.length)
  })
})
