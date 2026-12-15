import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import LineageStairs from '@/components/lineage/LineageStairs'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — שומר: סדר הדורות מוצג בכל המערכת ברכיב אחד, בעיצוב אחד.
// שלמה: "תעשה אחידות מלאה בכל המערכת" — כל הצגה של סדר הדורות נראית בדיוק
// כמו החלק העליון של הכרטסת. הכרטסת ו-LineageStairs מציגים דרך LineageChainView,
// וכל מסך אחר דרך LineageStairs / BeneficiaryLineage / LineageSection.
// מסך חדש שמצייר שרשרת בעצמו (סגנון משלו או סרגל משלו) מפיל את הבדיקה.
// ─────────────────────────────────────────────────────────────────────────────
const ROOT = path.resolve(__dirname, '..')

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
const src = (rel: string) => files.find(f => f.rel === rel)?.src ?? ''

const users = (re: RegExp) => files.filter(f => re.test(f.src)).map(f => f.rel).sort()

describe('סדר הדורות — תצוגה אחת בכל המערכת', () => {
  it('רק הרכיב המשותף משתמש בסגנון של סדר הדורות', () => {
    expect(users(/LineageChainView\.module\.css/)).toEqual(['components/lineage/LineageChainView.tsx'])
  })

  it('הסגנונות והסרגל הישנים לא חוזרים למסכים', () => {
    expect(users(/LineageChainChips\.module\.css/)).toEqual(['app/admin/beneficiaries/[id]/LineageChainChips.tsx'])
    expect(users(/LineageRuler\.module\.css|from ['"].*\/LineageRuler['"]/))
      .toEqual(['app/admin/beneficiaries/[id]/LineageChainChips.tsx', 'components/lineage/LineageRuler.tsx'])
  })

  it('הכרטסת והתצוגה המשותפת מציגות דרך אותו רכיב', () => {
    expect(src('app/admin/beneficiaries/[id]/LineageCardView.tsx')).toMatch(/<LineageChainView\b/)
    expect(src('components/lineage/LineageStairs.tsx')).toMatch(/<LineageChainView\b/)
  })

  it('כל המסכים שמציגים סדר דורות עוברים דרך הרכיב המשותף', () => {
    const shared = /<(LineageStairs|BeneficiaryLineage|LineageSection|LineageChainView)\b/
    for (const rel of [
      'components/lineage/BeneficiaryLineage.tsx',
      'components/lineage/LineageSection.tsx',
      'components/lineage/LineageBuilder.tsx',
      'components/lineage/LineageChainEditor.tsx',
      'components/portal/PersonalArea.tsx',
      'components/portal/LineageCheckCard.tsx',
      'app/medical/AidWizard.tsx',
      'app/lineage-review/[token]/LineageReviewClient.tsx',
      'app/admin/lineage/QuickChainModal.tsx',
      'app/admin/loans/[id]/FamilySummary.tsx',
      'components/admin/FamilyApprovalGate.tsx',
      'components/admin/NameChangeAlert.tsx',
      'app/admin/maternity/[id]/FamilyLineageRequests.tsx',
      'app/admin/maternity/new/page.tsx',
      'app/admin/beneficiaries/[id]/LineageReliabilityView.tsx',
    ]) expect(src(rel), rel).toMatch(shared)
  })

  it('משפחות לא רואות את העץ ואת מפת המשפחה (הם חושפים משפחות אחרות)', () => {
    for (const rel of ['components/lineage/LineageChainView.tsx', 'components/lineage/LineageStairs.tsx', 'components/lineage/LineageSection.tsx']) {
      expect(src(rel), rel).not.toMatch(/card-tree|from ['"][^'"]*(LineageCardView|LineageBranchView)['"]/)
    }
  })
})

describe('LineageStairs — נראה כמו החלק העליון של הכרטסת', () => {
  const gens = [
    { generation: 1, name: 'מרן החתם סופר זיע"א', color: 'green' as const },
    { generation: 2, name: 'רבי אברהם ישראל ומרת שרה לוי', color: 'green' as const },
    { generation: 3, name: 'רבי יוסף דוד ומרת רחל כהן', color: 'orange' as const, relation: 'son_in_law' },
  ]
  const html = renderToStaticMarkup(createElement(LineageStairs, { gens }))

  it('המשפט, המקרא, הסרגל והרשימה', () => {
    expect(html).toContain('משפחה זו הינה ')
    expect(html).toContain('דור 3')
    expect(html).toContain('להלן סדר הדורות:')
    expect(html).toContain('ממתין לאישור')
    expect(html).toContain('הדורות, מלמעלה למטה')
    expect(html).toContain('חתן')
  })

  it('הנרשם מודגש, והשם המלא לא נחתך', () => {
    expect(html).toContain('הנרשם · הכרטסת הזאת')
    expect(html).toContain('יוסף דוד ומרת רחל כהן')
    expect(html).not.toContain('אביו:')
  })

  it('בלי צבע — בלי מקרא ובלי תווית סטטוס', () => {
    const plain = renderToStaticMarkup(createElement(LineageStairs, { gens: gens.map(g => ({ ...g, color: undefined })) }))
    expect(plain).not.toContain('ממתין לאישור')
    expect(plain).not.toContain('מאושר')
  })

  it('בלי סימון הנרשם — לא נאמר "משפחה זו"', () => {
    const noSelf = renderToStaticMarkup(createElement(LineageStairs, { gens, markSelf: false }))
    expect(noSelf).not.toContain('הנרשם · הכרטסת הזאת')
    expect(noSelf).toContain('סדר הדורות עד ')
  })
})
