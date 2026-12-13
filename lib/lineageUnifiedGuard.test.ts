// 🔴 (13.12) שומר: "מערכת אחידה" נשברת ברגע שנתיב חדש כותב לעץ בלי הסנכרון.
// כך זה קרה עד היום: כל מסך עדכן משהו אחר (אישור בכרטסת בלי קובץ, מיזוג בלי
// שחרור מבדיקה מעמיקה). הבדיקה הזו נכשלת אם:
//   • נתיב חדש מסמן "מאושר" בעץ במקום לעבור דרך האישור האחיד;
//   • נתיב שממזג (או מבטל מיזוג) לא קורא לסנכרון האחיד בסופו.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// סריקת קבצים — בדיסק איטי היא עוברת את 5 השניות של ברירת המחדל.
vi.setConfig({ testTimeout: 60_000 })

const ROOT = join(__dirname, '..')
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p)
  }
  return out
}
const files = [...walk(join(ROOT, 'app', 'api')), ...walk(join(ROOT, 'lib'))]
const rel = (p: string) => relative(ROOT, p).replace(/\\/g, '/')

describe('מערכת אחידה — אין עקיפה של האישור והסנכרון', () => {
  it('סימון "מאושר" בעץ — רק במנוע האישור ובכלים המותרים', () => {
    // מותרים: מנוע האישור החכם (שהאישור האחיד קורא לו), המיזוג (שורד מקבל את
    // הסטטוס הגבוה), הריפוי השעתי, יישור הקובץ, ייבוא, רישום ציבורי, ותיקון
    // "חוליה חוסמת" (צומת יחיד שילדיו מאושרים; מסתיים בסנכרון האחיד).
    const allowed = new Set([
      'lib/lineageSmartApproveRun.ts', 'lib/lineageMerge.ts', 'lib/lineageRefHeal.ts', 'lib/lineageRefAlign.ts',
      'app/api/admin/lineage/import/route.ts', 'app/api/portal/public-register/route.ts',
      'app/api/admin/lineage/approve-link/route.ts',
    ])
    const offenders = files.filter(p => /\.update\(\{\s*status:\s*'verified'/.test(readFileSync(p, 'utf8'))).map(rel)
      .filter(p => !allowed.has(p))
    expect(offenders, 'אישור בעץ חייב לעבור דרך lib/lineageApproveUnified').toEqual([])
  })

  it('כל נתיב שממזג או מבטל מיזוג מסתיים בסנכרון האחיד', () => {
    const merging = files.filter(p => p.includes(join('app', 'api')))
      .filter(p => /\b(mergeWithCascade|executeGenerationMerge|undoMergeBatch)\(/.test(readFileSync(p, 'utf8')))
    expect(merging.length).toBeGreaterThan(0)
    const missing = merging.filter(p => !readFileSync(p, 'utf8').includes('afterLineageChange')).map(rel)
    expect(missing, 'אחרי מיזוג: afterLineageChange (lib/lineageAfterChange)').toEqual([])
  })

  it('נתיבי אישור בעץ עוברים דרך האישור האחיד', () => {
    for (const f of ['app/api/admin/approve-lineage/route.ts', 'app/api/admin/lineage/new-tree/route.ts', 'app/api/admin/lineage/route.ts']) {
      expect(readFileSync(join(ROOT, f), 'utf8'), f).toContain('runUnifiedApproval')
    }
  })
})
