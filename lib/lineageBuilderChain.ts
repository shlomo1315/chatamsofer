// המרות בין הבורר של הרישום (LineageBuilder) לבין שרשרת השמירה של קישור התיקון.
// הלוגיקה כאן בלבד, כדי שתיבדק בלי רכיב.

import type { ChainStep, ChainRelation } from './lineageChainEdit'
import { ROOT_NAME, rel } from './lineageChainEdit'

interface BuilderLike {
  valid: boolean
  ancestors: { name: string; relation: ChainRelation }[]
  selfRelation: ChainRelation
  selfIsExisting: boolean
}

/**
 * השרשרת לשמירה מתוך תוצאת הבורר: רבינו החתם סופר, האבות, והנמען בסוף.
 * ⚠️ כשהנמען סימן שהוא כבר קיים בעץ (selfIsExisting) האחרון בשרשרת הוא הוא,
 * ולכן לא מוסיפים אותו שוב — אחרת הוא היה מופיע פעמיים.
 */
export function chainFromBuilder(result: BuilderLike, selfName: string): ChainStep[] | null {
  if (!result.valid) return null
  const anc = result.ancestors.filter(a => a.name?.trim())
  if (!anc.length) return null
  const steps: ChainStep[] = [
    { generation: 1, name: ROOT_NAME, relation: null },
    ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: rel(a.relation) })),
  ]
  if (!result.selfIsExisting) {
    if (!selfName.trim()) return null
    steps.push({ generation: anc.length + 2, name: selfName.trim(), relation: rel(result.selfRelation) })
  }
  return steps
}

/**
 * השרשרת שנטענת מראש לבורר: בלי הנמען עצמו. הבורר מוסיף אותו בעצמו ("זה אני"),
 * והשרשרת השמורה בקישור (כמו בכרטסת) מסתיימת בו.
 */
export function prefillForBuilder<T extends { name?: string | null }>(chain: T[]): T[] {
  return chain.length > 1 ? chain.slice(0, -1) : []
}
