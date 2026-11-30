import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

describe('טופס הסיוע הציבורי: מקור הקוד', () => {
  const wizard = read('app/medical/AidWizard.tsx')
  const route = read('app/api/medical/submit/route.ts')

  it('אין כתובת אופיס בטופס ואין שליחת מייל לאופיס בהגשה', () => {
    expect(wizard).not.toMatch(/office@/i)
    expect(route).not.toMatch(/office@/i)
    expect(route).not.toMatch(/resend|sendEmail|sendMail/i)
  })

  it('אין בטופס מסלול הגשה עבור אחר', () => {
    expect(wizard).not.toContain('עבור מישהו אחר')
    expect(wizard).not.toContain('פרטי המגיש')
    expect(wizard).not.toMatch(/for_who['"],\s*['"]other/)
    expect(wizard).not.toContain('submitter_')
  })
})
