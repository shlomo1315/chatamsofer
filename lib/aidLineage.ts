// סדר הדורות במכתב לגורם המאשר (בקשת שמרלר, 14.12.2026):
// "להלן סדר הדורות שלנו עד החתם סופר:" ואחריו רשימה ממוספרת שמתחילה ב"1. החתם סופר".
//
// מקור השמות: אותו כלל כמו בכל המסכים (lib/lineageDisplayChain) — השרשרת
// שהמשפחה בחרה קודמת, והעץ רק בהיעדרה.
import { displayChain, type ChainEntry } from '@/lib/lineageDisplayChain'

const ROOT = 'החתם סופר'
const isChatamSofer = (n: string) => /חת"ס|חת״ס|חתם\s+סופר/.test(n)

/** שמות הדורות לתצוגה במכתב: דור 1 תמיד "החתם סופר". ריק = אין שרשרת. */
export function aidLineageNames(names: readonly string[]): string[] {
  const clean = names.map(n => String(n ?? '').trim()).filter(Boolean)
  if (!clean.length) return []
  const rest = isChatamSofer(clean[0]) ? clean.slice(1) : clean
  if (!rest.length) return []
  return [ROOT, ...rest]
}

type BenLineage = {
  lineage_node_id?: string | null
  lineage_chain?: unknown
  lineage_manual?: unknown
} | null | undefined

/** סדר הדורות של הצאצא המשויך לבקשה. לעולם לא זורק — מכתב בלי שרשרת עדיף על מכתב שלא נשלח. */
export async function loadAidLineage(ben: BenLineage): Promise<string[]> {
  if (!ben) return []
  try {
    const saved = Array.isArray(ben.lineage_chain) ? (ben.lineage_chain as ChainEntry[]) : []
    const manual = Array.isArray(ben.lineage_manual) ? (ben.lineage_manual as string[]) : null
    let tree: ChainEntry[] = []
    if (!saved.length && ben.lineage_node_id) {
      const { getLineagePath } = await import('@/lib/maternityLineage')
      tree = (await getLineagePath(ben.lineage_node_id, null)).map((name, i) => ({ generation: i + 1, name }))
    }
    return aidLineageNames(displayChain(saved, tree, manual).map(c => c.name))
  } catch (e) {
    console.error('aid lineage load failed:', e)
    return []
  }
}
