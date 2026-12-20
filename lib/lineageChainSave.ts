// ─────────────────────────────────────────────────────────────────────────────
// שמירת סדר דורות שנערך בעורך המשותף (components/lineage/LineageChainEditor).
//
// 🔴 השמירה עוברת *דרך העץ* (applyChain) ולא בכתיבה חופשית ל-lineage_chain:
// הטריגר sync_lineage_chain בונה את השרשרת מחדש מהמסלול בעץ, ולכן כתיבה
// ישירה הייתה נדרסת בסנכרון הבא. applyChain מתאימה כל דור לצומת קיים תחת
// אותו אב (בלי כפילויות), יוצרת רק את החסרים (pending), ומשייכת את הכרטסת
// — גם משפחה שלא הייתה משויכת לעץ כלל.
//
// ⚠️ lineage_manual מתאפס: כל הדורות נמצאים עכשיו בעץ, ודור ידני שנשאר היה
// מוצג פעמיים (displayChain מצרף אותו בסוף).
//
// שני מסלולים:
//   saveChainByStaff — מזכירות/מנהל. מוחל מיד, הסטטוס לא משתנה.
//   saveFamilyChain — המשפחה עצמה (האזור האישי, טפסי הבקשה, קישור התיקון).
//     הכללים ב-lib/familyLineageEdit (15.12). saveChainFromLink עוטפת אותה.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { earlyGenerationsCheck } from './lineageFixApply'
import { EARLY_DEPTH } from './lineageDeviation'
import { chainHasGap, type ChainNode } from './lineageChainHealth'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import type { ChainStep } from './lineageChainEdit'
import type { GateInput, GateResult } from './earlyLineageGate'
import { generationsStatus, registrantGeneration, tooFewGenerations, tooFewReason } from './minGenerations'
import { FIX_PENDING_PREFIX, FIX_MISMATCH_PREFIX, isAutoDeepReason } from './earlyLineageGate'
import { familyCanEditLineage, familyEditLockedMessage, earlyGenerationsTouched, familyEarlyEditReason, isFamilyEarlyEditReason } from './familyLineageEdit'
import { OUT_OF_REF_FAMILY_TEXT, OUT_OF_REF_NODE_REASON, outOfRefReason } from './outOfRefReason'
import { isSpecialFamily, SPECIAL_NO_LINEAGE_MESSAGE } from './specialNoLineage'
import { addsSpouseOnly } from './lineageSpouse'

type ApplyChain = (admin: SupabaseClient, beneficiaryId: string, chain: ChainStep[]) => Promise<{ createdNodes: number; movedTo: string | null }>
type TreeNode = ChainNode & { name: string; relation?: string | null }

export interface SaveDeps {
  applyChain: ApplyChain
  /** הנתיב של הצומת מהשורש — לעדכון סימון בן/חתן ולבדיקת דילוג דורות. */
  loadNodes: (admin: SupabaseClient) => Promise<TreeNode[]>
  logActivity: (admin: SupabaseClient, entry: Record<string, unknown>) => Promise<unknown>
  invalidate: () => void
  /** השער המלא (שם, דור והורה) — לחישוב הסטטוס ו-deep_review_reason אחרי השמירה. */
  gate?: (admin: SupabaseClient, ben: GateInput, approved?: ApprovedRefTreeLookup | null) => Promise<GateResult>
  /** רענון השרשרת השמורה של משפחות תחת צומת ששמו תוקן. */
  resyncSubtree?: (admin: SupabaseClient, nodes: TreeNode[], nodeId: string) => Promise<unknown>
  /** האם כרטסת אחרת (לא זו) משויכת לאחד מהצמתים האלה. חסר = מניחים שכן (שמרני). */
  otherFamiliesAt?: (admin: SupabaseClient, nodeIds: string[], benId: string) => Promise<boolean>
}

/**
 * האינדקס הראשון במסלול שממנו והלאה אף צומת אינו משותף: אין לו ענף צד, ואף
 * כרטסת אחרת אינה משויכת אליו. תיקון תואר בצמתים האלה נוגע במשפחה הזו בלבד.
 * Infinity = אין כאלה.
 */
export async function exclusiveSuffixStart(
  admin: SupabaseClient, deps: SaveDeps, nodes: { id: string; parent_id: string | null }[],
  path: { id: string }[], benId: string,
): Promise<number> {
  if (!deps.otherFamiliesAt || !path.length) return Infinity
  const kids = new Map<string, number>()
  for (const n of nodes) if (n.parent_id) kids.set(n.parent_id, (kids.get(n.parent_id) ?? 0) + 1)
  // הולכים מהסוף: נעצרים בצומת הראשון שיש לו ענף צד (יותר מילד אחד, או ילד שאינו הבא במסלול)
  let start = path.length
  for (let i = path.length - 1; i >= 1; i--) {
    const limit = i === path.length - 1 ? 0 : 1
    if ((kids.get(path[i].id) ?? 0) > limit) break
    start = i
  }
  if (start >= path.length) return Infinity
  const shared = await deps.otherFamiliesAt(admin, path.slice(start).map(n => n.id), benId).catch(() => true)
  return shared ? Infinity : start
}

export type SaveResult =
  | { ok: true; applied: true; chain: unknown[]; status?: string }
  | { ok: true; applied: false; reason: string; status?: string }
  | { ok: false; error: string; locked?: boolean }

// הקידומות FIX_PENDING_PREFIX ו-FIX_MISMATCH_PREFIX מוגדרות ב-earlyLineageGate
// (כדי ש-isAutoDeepReason יכיר אותן בלי תלות מעגלית), ומיוצאות מכאן כמו קודם.
export { FIX_PENDING_PREFIX, FIX_MISMATCH_PREFIX }

/** "דור 3 (רבי פלוני) אינו ..." — הדור שנכשל והשם שהמשפחה שלחה בו. */
export function mismatchReason(chain: ChainStep[], generation: number): string {
  const name = chain.find(c => c.generation === generation)?.name?.trim()
  const last = chain[chain.length - 1]?.generation ?? 1
  if (generation === last && last <= EARLY_DEPTH) return `המשפחה עצמה רשומה בדור ${generation}, בתוך חמשת הדורות הראשונים`
  return `דור ${generation}${name ? ` ("${name}")` : ''} אינו תואם את סדר הדורות המאושר`
}

interface BenRow {
  id: string
  lineage_chain: unknown[] | null
  lineage_chain_before_fix: unknown[] | null
  lineage_node_id: string | null
  eligibility_status: string | null
  deep_review_reason?: string | null
  rejection_reason?: string | null
  is_special?: boolean | null
}

async function loadBen(admin: SupabaseClient, id: string): Promise<BenRow | null> {
  const { data } = await admin.from('beneficiaries')
    .select('id, lineage_chain, lineage_chain_before_fix, lineage_node_id, eligibility_status, deep_review_reason, rejection_reason, is_special')
    .eq('id', id).maybeSingle()
  return (data as BenRow | null) ?? null
}

function pathOf(nodes: { id: string; parent_id: string | null }[], id: string | null) {
  const map = new Map(nodes.map(n => [n.id, n]))
  const out: typeof nodes = []
  const seen = new Set<string>()
  let cur = id ? map.get(id) : undefined
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur); cur = cur.parent_id ? map.get(cur.parent_id) : undefined }
  return out
}

/**
 * כותבת לצמתי המסלול את סימון בן/חתן שהמשפחה מסרה (path[i] מול chain[i]).
 * ⚠️ משותפת לכל מסלולי השמירה, כולל תיקון מהאזור האישי: applyChain מתאימה
 * צומת קיים לפי שם בלבד, ובלי זה תיקון של בן↔חתן בלבד נראה למשפחה כנקלט
 * והעץ נשאר כמות שהיה.
 */
export async function syncPathRelations(
  admin: SupabaseClient,
  path: { id: string; name: string; relation?: string | null }[],
  chain: ChainStep[],
  mode: 'all' | 'fill' | 'none',
  /** ⚠️ מהאינדקס הזה ועד סוף המסלול הצמתים שייכים למשפחה הזו בלבד — תואר סותר נכתב בהם (מצב fill). */
  exclusiveFrom: number = Infinity,
) {
  const conflicts: { generation: number; name: string; relation: string; current: string }[] = []
  let updated = false
  if (mode === 'none') return { conflicts, updated }
  for (let i = 1; i < path.length && i < chain.length; i++) {
    const want = chain[i].relation
    if (!want || path[i].relation === want) continue
    const own = (i === path.length - 1 && i === chain.length - 1) || i >= exclusiveFrom
    if (mode === 'fill' && path[i].relation && !own) {
      conflicts.push({ generation: chain[i].generation, name: path[i].name, relation: want, current: path[i].relation! })
      continue
    }
    await admin.from('lineage_nodes').update({ relation: want }).eq('id', path[i].id)
    path[i].relation = want
    updated = true
  }
  return { conflicts, updated }
}

/** מחילה ומחזירה את השרשרת השמורה החדשה (כפי שהעץ בנה אותה). */
async function applyAndRefresh(
  admin: SupabaseClient, deps: SaveDeps, ben: BenRow, chain: ChainStep[], extra: Record<string, unknown>,
  opts: { relations: 'all' | 'fill' | 'none'; renameAll: boolean },
) {
  const res = await deps.applyChain(admin, ben.id, chain)
  const nodes = await deps.loadNodes(admin)
  const path = pathOf(nodes, res.movedTo) as TreeNode[]

  // 🔴 סימון בן/חתן לדור שכבר קיים בעץ — applyChain מתאימה לפי שם בלבד ולא
  // מעדכנת את הקשר.
  //   all  — עורך עץ: כל דור.
  //   fill — קישור המשפחה: סימון שחסר בצומת, והדור של המשפחה עצמה (האחרון).
  //          סימון שסותר סימון קיים בצומת משותף לא נדרס; הוא חוזר ב-conflicts
  //          ונכנס לתור המזכירות. (הבאג של גולדשטיין 25.11: קודם הסימון נזרק
  //          בשקט, המשפחה קיבלה "התקבל" ובכניסה חוזרת הסימון היה חסר.)
  //          צמתים שייכים למשפחה הזו בלבד (אין ענף צד ואין כרטסת אחרת) — גם
  //          סימון סותר נכתב בהם, כי אין משפחה אחרת שייפגע.
  const exclusiveFrom = opts.relations === 'fill' ? await exclusiveSuffixStart(admin, deps, nodes, path, ben.id) : Infinity
  const { conflicts } = await syncPathRelations(admin, path, chain, opts.relations, exclusiveFrom)

  // 🔴 תיקון שם בדור קיים (הבאג של 25.11): applyChain מתאימה גם לפי שם הבעל
  // בלבד, ולכן "רבי עזרא ומרת gyhk rcev זלצמן" ← "רבי עזרא ומרת רחל זלצמן"
  // נמצא כאותו צומת והשם החדש נזרק. השרשרת נבנתה מחדש מהצומת עם השם הישן,
  // והתיקון "לא נקלט". כאן השם שנשלח נכתב לצומת עצמו.
  // ⚠️ צומת קיים משותף למשפחות אחרות: עורך עץ מתקן כל דור, ובשאר המקרים
  // (מזכירות, קישור המשפחה) רק את הדור של המשפחה עצמה — האחרון בשרשרת.
  // ⚠️ רק שם שהמשתמש שינה בפועל מול השרשרת השמורה — שרשרת שמורה ישנה לא
  // מחזירה לאחור שם שתוקן בעץ בינתיים.
  const before = new Map((Array.isArray(ben.lineage_chain) ? ben.lineage_chain as { generation?: unknown; name?: unknown }[] : [])
    .map(e => [Number(e?.generation), String(e?.name ?? '').trim()]))
  const renamed: string[] = []
  for (let i = 1; i < path.length && i < chain.length; i++) {
    const want = chain[i].name.trim()
    const own = i === path.length - 1 && i === chain.length - 1
    if (!want || path[i].name === want || before.get(chain[i].generation) === want) continue
    // 🔴 17.12 (שלמה): הוספת שם בן/בת זוג בלבד (שם הבעל לא משתנה) מותרת בכל דור,
    // גם לצוות בלי עריכת עץ וגם למשפחה — lib/lineageSpouse.
    const spouseOnly = addsSpouseOnly(path[i].name, want)
    // 🔴 18.12: דורות 2–5 (אזור הקובץ המאושר) לא משנים שם משמירת שרשרת של משפחה
    // אחת, גם לא לעורך עץ. עורך שכתב "אברהם שמואל בנימין בעל הכתב סופר..." בלי
    // "רבי" בכרטסת אחת — applyChain זיהה את צומת הכתב סופר לפי שם הבעל, השם נכתב
    // לצומת המשותף, 4,285 שרשרות התרעננו והשם כבר לא תאם לקובץ ⇒ דור 2 אדום
    // אצל כל צאצאי הכתב סופר. שינוי שם בדורות האלה — רק בעץ עצמו.
    const earlyGen = path[i].generation != null && path[i].generation! >= 2 && path[i].generation! <= EARLY_DEPTH
    if (earlyGen && !own && !spouseOnly) continue
    // 🔴 20.12: צומת *מאושר* בדורות 2–5 הוא שורת הקובץ המאושר ומשותף לאלפי משפחות —
    // גם הוספת בן/בת זוג לא נכתבת אליו משמירת שרשרת. פעמיים זה שבר את דור 2:
    // "ומרת חוה לאה" לכתב סופר (17.12, 4,373 משפחות) ו"ומרת גיטל" למרת גיטל
    // קורניצר (19.12, 244 משפחות). השלמה כזו — רק בעץ עצמו. צומת ממתין עדיין מתעדכן.
    if (earlyGen && !own && (path[i] as { status?: string | null }).status === 'verified') continue
    if (!opts.renameAll && !own && !spouseOnly) continue
    await admin.from('lineage_nodes').update({ name: want }).eq('id', path[i].id)
    path[i].name = want
    renamed.push(path[i].id)
  }
  if (renamed.length && deps.resyncSubtree) {
    const byId = new Map(path.map(n => [n.id, n]))
    const fresh = nodes.map(n => byId.get(n.id) ?? n)
    await deps.resyncSubtree(admin, fresh, renamed[0]).catch(() => {})
  }

  const fresh = path.map(n => ({ generation: n.generation, name: n.name, relation: n.relation ?? null }))
  await admin.from('beneficiaries').update({
    ...(ben.lineage_chain_before_fix == null ? { lineage_chain_before_fix: ben.lineage_chain ?? [] } : {}),
    ...(fresh.length ? { lineage_chain: fresh } : {}),
    lineage_manual: [],
    updated_at: new Date().toISOString(),
    ...extra,
  }).eq('id', ben.id)
  deps.invalidate()
  const gap = res.movedTo ? chainHasGap(res.movedTo, new Map(nodes.map(n => [n.id, n]))) : false
  return { nodeId: res.movedTo, chain: fresh, gap, conflicts }
}

export async function saveChainByStaff(
  admin: SupabaseClient, deps: SaveDeps, beneficiaryId: string, chain: ChainStep[], userId: string | null,
  /** ⚠️ צומת קיים משותף למשפחות אחרות — שינוי בן/חתן בו רק למי שעורך את העץ. */
  opts: { canEditTree: boolean } = { canEditTree: true },
): Promise<SaveResult> {
  const ben = await loadBen(admin, beneficiaryId)
  if (!ben) return { ok: false, error: 'הכרטסת לא נמצאה' }
  // 🔴 16.12 (שלמה): לחריג אין שום קשר לסדר הדורות ולעץ, גם לא בשמירה של הצוות (lib/specialNoLineage).
  if (isSpecialFamily(ben)) return { ok: false, error: SPECIAL_NO_LINEAGE_MESSAGE, locked: true }
  let out
  try {
    out = await applyAndRefresh(admin, deps, ben, chain, {}, { relations: opts.canEditTree ? 'all' : 'none', renameAll: opts.canEditTree })
  } catch (e) {
    // מצב מעורפל (שני צמתים באותו שם תחת אותו אב) — הודעה ברורה, בלי כתיבה.
    return { ok: false, error: e instanceof Error ? e.message : 'שמירת סדר הדורות נכשלה' }
  }
  // 🔴 כרטסת בבדיקה מעמיקה: השער המלא מוחל מחדש על השרשרת המתוקנת (כמו בדף
  // העריכה, lib/lineageEditRecheck). משתחררת ל"ממתין" רק כשהיא עוברת; אחרת
  // הסיבה מתעדכנת למצב הנוכחי. סטטוס אחר לא משתנה בעריכת צוות.
  let status: string | undefined
  // 🔴 שבעה דורות לפחות (lib/minGenerations) — גם בעריכת צוות.
  const byRule = await generationsStatus(
    { status: ben.eligibility_status, reason: ben.deep_review_reason },
    registrantGeneration(out.chain),
    async () => {
      const g = deps.gate ? await deps.gate(admin, { lineage_node_id: out.nodeId, lineage_chain: out.chain, lineage_manual: [] }) : null
      return { deep: out.gap || !!g?.deep, reason: g?.reason ?? (out.gap ? 'דילוג דורות' : null) }
    },
  )
  if (byRule) {
    await admin.from('beneficiaries').update(byRule).eq('id', ben.id)
    status = byRule.eligibility_status
  } else if (ben.eligibility_status === 'deep_review' && deps.gate) {
    const gate = await deps.gate(admin, { lineage_node_id: out.nodeId, lineage_chain: out.chain, lineage_manual: [] })
    const extra = !gate.deep && !out.gap
      ? { eligibility_status: 'pending', deep_review_reason: null }
      : { deep_review_reason: gate.reason ?? 'דילוג דורות' }
    await admin.from('beneficiaries').update(extra).eq('id', ben.id)
    if ('eligibility_status' in extra) status = extra.eligibility_status
  }
  await deps.logActivity(admin, {
    userId, action: 'lineage_chain_edited', entityType: 'beneficiary', entityId: ben.id,
    details: {
      before: { chain: ben.lineage_chain ?? null, node_id: ben.lineage_node_id, eligibility_status: ben.eligibility_status },
      after: { chain: out.chain, node_id: out.nodeId, eligibility_status: status ?? ben.eligibility_status },
    },
  }).catch(() => {})
  return { ok: true, applied: true, chain: out.chain, ...(status ? { status } : {}) }
}

export interface LinkInvite { token: string; root_node_id: string | null; recipient_name: string | null; beneficiary_id: string }

/** 5 הדורות הראשונים תואמים לקובץ המאושר, והנמען אינו בדורות האלה. */
export function earlyOk(chain: ChainStep[], approved: ApprovedRefTreeLookup): { ok: true } | { ok: false; generation: number } {
  const early = earlyGenerationsCheck(chain.slice(0, EARLY_DEPTH), approved)
  if (!early.ok) return early
  const last = chain[chain.length - 1]?.generation ?? 1
  if (last <= EARLY_DEPTH) return { ok: false, generation: last }
  return { ok: true }
}

/** @deprecated 15.12: משפחה מאושרת כבר לא שולחת תיקון (familyCanEditLineage). נשאר לתאימות. */
export const APPROVED_FAMILY_REASON = 'המשפחה מאושרת — התיקון ממתין לאישור מנהל'

/** מי שולח את התיקון — המשפחה עצמה, מהאזור האישי או מהקישור האישי. */
export interface FamilyFixSource {
  beneficiary_id: string
  token: string | null
  root_node_id: string | null
  recipient_name: string | null
  source: 'portal_editor' | 'lineage_link_editor'
}

/**
 * 🔴 15.12 (שלמה) — שמירת תיקון של המשפחה עצמה. *הנתיב היחיד* לכל המסכים של
 * המשפחה: האזור האישי, טפסי הבקשה, וקישור התיקון. הכללים ב-lib/familyLineageEdit:
 *   • נעול למשפחה מאושרת (ולכל סטטוס שאינו ממתין / בדיקה מעמיקה).
 *   • התיקון נכנס מיד דרך העץ.
 *   • נגע באחד מחמשת הדורות הראשונים → בדיקה מעמיקה (רק מנהל משחרר).
 *     לא נגע → ממתין לאישור, אם השער הרגיל עובר (קובץ מאושר, דילוג, 7 דורות).
 *   • רק מצב מעורפל באמת (שני צמתים כפולים ואף אחד מהם אינו המסלול של
 *     המשפחה) נכנס לתור המזכירות.
 * staffReviewed — מנהל שמחיל תיקון שהמשפחה שלחה ("בדוק שוב"): לא נעול, וכלל
 * חמשת הדורות לא חל (המנהל הוא הבדיקה).
 */
export async function saveFamilyChain(
  admin: SupabaseClient, deps: SaveDeps, who: FamilyFixSource, chain: ChainStep[], approved: ApprovedRefTreeLookup,
  opts: { staffReviewed?: boolean } = {},
): Promise<SaveResult> {
  const ben = await loadBen(admin, who.beneficiary_id)
  if (!ben) return { ok: false, error: 'הכרטסת לא נמצאה' }
  // 🔴 16.12 (שלמה): לחריג אין שום קשר לסדר הדורות, גם לא בתיקון של הצוות (lib/specialNoLineage).
  if (isSpecialFamily(ben)) return { ok: false, error: SPECIAL_NO_LINEAGE_MESSAGE, locked: true }
  if (!opts.staffReviewed && !familyCanEditLineage(ben.eligibility_status, ben.deep_review_reason, ben.rejection_reason)) {
    return { ok: false, error: familyEditLockedMessage(ben.eligibility_status), locked: true }
  }

  const queue = async (reason: string): Promise<SaveResult> => {
    const text = `בקשת תיקון סדר דורות (לא הוחלה אוטומטית — ${reason}):\n`
      + chain.map(c => `דור ${c.generation}: ${c.name}${c.relation ? ` (${c.relation === 'son' ? 'בן' : 'חתן'})` : ''}`).join('\n')
    const { error } = await admin.from('lineage_review_suggestions').insert({
      token: who.token, root_node_id: who.root_node_id ?? ben.lineage_node_id, kind: 'note', node_id: ben.lineage_node_id,
      beneficiary_id: ben.id,
      payload: { text, chain, chain_before: ben.lineage_chain ?? null, source: who.source },
      reviewer_name: who.recipient_name, status: 'pending',
    })
    if (error) return { ok: false, error: 'שמירת הבקשה נכשלה. אנא נסו שוב.' }
    if (ben.eligibility_status === 'deep_review') {
      await admin.from('beneficiaries').update({ deep_review_reason: `${FIX_MISMATCH_PREFIX}: ${reason}` }).eq('id', ben.id)
    }
    await deps.logActivity(admin, {
      action: 'lineage_review_queued', entityType: 'beneficiary', entityId: ben.id,
      details: {
        token: who.token, source: who.source, reason, proposed_chain: chain,
        before: { chain: ben.lineage_chain ?? null, node_id: ben.lineage_node_id, eligibility_status: ben.eligibility_status },
        after: { eligibility_status: ben.eligibility_status },
      },
    }).catch(() => {})
    return { ok: true, applied: false, reason }
  }

  let out
  try {
    out = await applyAndRefresh(admin, deps, ben, chain, {}, { relations: 'fill', renameAll: false })
  } catch (e) {
    return queue(e instanceof Error ? e.message : 'לא ניתן היה להחיל אוטומטית')
  }
  // סימון בן/חתן שסותר צומת משותף — לא נדרס, אבל גם לא נעלם: נכנס לתור המזכירות.
  if (out.conflicts.length) {
    const label = (r: string) => (r === 'son' ? 'בן' : 'חתן')
    const text = 'המשפחה סימנה בן/חתן שונה מהרשום בעץ (צומת משותף, לא עודכן אוטומטית):\n'
      + out.conflicts.map(c => `דור ${c.generation}: ${c.name}: ${label(c.relation)} (בעץ: ${label(c.current)})`).join('\n')
    await admin.from('lineage_review_suggestions').insert({
      token: who.token, root_node_id: who.root_node_id ?? out.nodeId, kind: 'note', node_id: out.nodeId,
      beneficiary_id: ben.id,
      payload: { text, chain, chain_before: ben.lineage_chain ?? null, source: who.source },
      reviewer_name: who.recipient_name, status: 'pending',
    })
  }

  // ── לאן המשפחה עוברת ──
  const gate = deps.gate
    ? await deps.gate(admin, { lineage_node_id: out.nodeId, lineage_chain: out.chain, lineage_manual: [] }, approved)
    : null
  const generation = registrantGeneration(out.chain)
  const tooFew = tooFewGenerations(generation)
  // 🔴 נגיעה בחמשת הדורות הראשונים: שם/צומת אחר, או בן/חתן אחר (גם כשנכנס לתור כסותר).
  const touched = opts.staffReviewed ? null
    : earlyGenerationsTouched(ben.lineage_chain, out.chain, chain)
      ?? (out.conflicts.find(c => c.generation <= EARLY_DEPTH)?.generation ?? null)
  const prevReason = ben.deep_review_reason ?? null
  const wasDeep = ben.eligibility_status === 'deep_review'
  // ⚠️ נגיעה קודמת שעוד לא נבדקה לא נמחקת בתיקון נוסף; גם הערה שהמזכירות הקלידה נשארת.
  const holdPrev = wasDeep && !!prevReason && !opts.staffReviewed
    && (isFamilyEarlyEditReason(prevReason) || !isAutoDeepReason(prevReason))
  const reason: string | null =
    tooFew ? tooFewReason(generation as number)
    : touched != null ? familyEarlyEditReason(touched, gate?.deep ? gate.reason : null)
    : gate?.deep ? (gate.reason ?? 'בדיקה מעמיקה')
    : holdPrev ? prevReason
    : out.gap ? 'דילוג דורות'
    : null
  const status = reason ? 'deep_review' : 'pending'
  // ⚠️ (15.12) נדחתה ותיקנה: סיבת הדחייה שהוצגה למשפחה ("סדר הדורות אינו תקין") כבר לא נכונה.
  await admin.from('beneficiaries').update({
    eligibility_status: status, deep_review_reason: reason,
    ...(ben.eligibility_status === 'rejected' ? { rejection_reason: null } : {}),
  }).eq('id', ben.id)
  // 🔴 16.12: השרשרת עדיין עוברת בדור 2–5 שנדחה כי אינו בקובץ המאושר. הטריגר
  // beneficiary_keep_rejected החזיר את הכרטסת ל-rejected, וסיבת "בדיקה מעמיקה"
  // שנכתבה למעלה הפכה אותה לדחייה ידנית נעולה: המשפחה לא יכלה לנסות שוב.
  // כאן היא נשארת "נדחה אוטומטית" (ניתנת לתיקון) ומקבלת הודעה מה עדיין שגוי.
  const blocker = await stillOutOfRef(admin, out.nodeId).catch(() => null)
  if (blocker) {
    // ⚠️ (16.12 ערב) הסטטוס במפורש: הטריגר מחזיר ל-rejected רק כשהצומת של המשפחה עצמו
    // צאצא של צומת שנדחה. בלי זה משפחה נשארה "בדיקה מעמיקה" עם סיבת "מחוץ לקובץ".
    await admin.from('beneficiaries').update({
      eligibility_status: 'rejected',
      deep_review_reason: outOfRefReason(blocker.generation, blocker.name),
      rejection_reason: OUT_OF_REF_FAMILY_TEXT,
    }).eq('id', ben.id)
  }
  const finalStatus = blocker ? 'rejected' : status
  const finalReason = blocker ? outOfRefReason(blocker.generation, blocker.name) : reason
  await deps.logActivity(admin, {
    action: 'lineage_review_applied', entityType: 'beneficiary', entityId: ben.id,
    details: {
      token: who.token, source: who.source, touched_generation: touched,
      before: { chain: ben.lineage_chain ?? null, node_id: ben.lineage_node_id, eligibility_status: ben.eligibility_status },
      after: { chain: out.chain, node_id: out.nodeId, eligibility_status: finalStatus, reason: finalReason },
    },
  }).catch(() => {})
  if (blocker) {
    return {
      ok: false,
      error: `השינויים נשמרו, אבל דור ${blocker.generation} ("${blocker.name}") עדיין אינו בייחוס המאושר. `
        + 'יש לבחור את הדור הנכון מתוך הרשימה. אם הדור שלכם אינו מופיע ברשימה, נא לפנות למשרד.',
    }
  }
  return { ok: true, applied: true, chain: out.chain, status }
}

/**
 * הדור הראשון בדורות 2–5 שנדחה במסלול כי אינו בקובץ המאושר (OUT_OF_REF_NODE_REASON),
 * או null. דחייה אחרת של צומת (ידנית של המשרד) אינה נחשבת כאן ונשארת נעולה.
 */
export async function stillOutOfRef(admin: SupabaseClient, nodeId: string | null | undefined): Promise<{ generation: number; name: string } | null> {
  const path: { generation: number | null; name: string; status: string | null; rejection_reason: string | null }[] = []
  let id = nodeId ?? null
  for (let i = 0; id && i < 60; i++) {
    const { data } = await admin.from('lineage_nodes')
      .select('id, parent_id, name, generation, status, rejection_reason').eq('id', id).maybeSingle()
    if (!data) break
    path.unshift(data as (typeof path)[number])
    id = (data as { parent_id: string | null }).parent_id
  }
  const first = path.find(n => n.status === 'rejected')
  if (!first || first.generation == null || first.generation < 2 || first.generation > EARLY_DEPTH) return null
  if (first.rejection_reason !== OUT_OF_REF_NODE_REASON) return null
  return { generation: first.generation, name: first.name }
}

/** קישור התיקון — אותה שמירה בדיוק (saveFamilyChain). */
export async function saveChainFromLink(
  admin: SupabaseClient, deps: SaveDeps, inv: LinkInvite, chain: ChainStep[], approved: ApprovedRefTreeLookup,
  opts: { staffReviewed?: boolean } = {},
): Promise<SaveResult> {
  return saveFamilyChain(admin, deps, {
    beneficiary_id: inv.beneficiary_id, token: inv.token || null, root_node_id: inv.root_node_id,
    recipient_name: inv.recipient_name, source: 'lineage_link_editor',
  }, chain, approved, opts)
}
