import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — שומר: סדר הדורות מוצג בכל המערכת ברכיב אחד, בעיצוב אחד.
// שלמה: "חייב שבכל מקום שיש הצגה של סדר הדורות שזה יוצג בעיצוב ובסגנון
// שעשינו עכשיו ... משהו אחיד ומסודר". מסך חדש שמצייר שרשרת בעצמו (סגנון משלו,
// או סרגל משלו) מפיל את הבדיקה. מציגים דרך LineageStairs / BeneficiaryLineage /
// LineageChainChips בלבד.
// ─────────────────────────────────────────────────────────────────────────────
const ROOT = path.resolve(__dirname, '..')
const ALLOWED_STYLE = new Set([
  'app/admin/beneficiaries/[id]/LineageChainChips.tsx',
  'components/lineage/LineageStairs.tsx',
  'components/lineage/LineageSection.tsx',
  'components/lineage/LineageRuler.tsx',
])

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx|ts)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p)
  }
  return out
}

const files = ['app', 'components'].flatMap(d => walk(path.join(ROOT, d)))
  .map(f => ({ rel: path.relative(ROOT, f).split(path.sep).join('/'), src: fs.readFileSync(f, 'utf8') }))

describe('סדר הדורות — תצוגה אחת בכל המערכת', () => {
  it('רק הרכיבים המאושרים משתמשים בסגנון של סדר הדורות ובסרגל', () => {
    const offenders = files
      .filter(f => /LineageChainChips\.module\.css|LineageRuler\.module\.css|from ['"].*\/LineageRuler['"]/.test(f.src))
      .map(f => f.rel)
      .filter(rel => !ALLOWED_STYLE.has(rel))
    expect(offenders).toEqual([])
  })

  it('הסרגל מופיע בכרטסת ובתצוגה המשותפת', () => {
    const src = (rel: string) => files.find(f => f.rel === rel)?.src ?? ''
    expect(src('app/admin/beneficiaries/[id]/LineageChainChips.tsx')).toMatch(/<LineageRuler\b/)
    expect(src('components/lineage/LineageStairs.tsx')).toMatch(/<LineageRuler\b/)
  })
})
