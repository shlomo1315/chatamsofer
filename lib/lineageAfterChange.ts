// ─────────────────────────────────────────────────────────────────────────────
// 🔴 הסנכרון שאחרי כל שינוי בעץ הדורות (13.12, החלטת שלמה: "מערכת אחידה").
//
// הבעיה: כל מסך עדכן משהו אחר. מיזוג במרכז המיזוגים לא שחרר מבדיקה מעמיקה,
// אישור מהכרטסת לא נכנס לקובץ המאושר, והסיבה בכרטסת נשארה "תקוע בדור 4" אחרי
// שדור 4 אושר. כאן נקודה אחת שכל פעולה על העץ קוראת לה בסופה:
//
//   1. הקובץ המאושר עוקב אחרי העץ: צומת שהיה בקובץ והשם שלו השתנה (עריכה או
//      בחירת שם במיזוג), או שנבלע במיזוג בצומת אחר, לא "נופל" מהקובץ. שורת
//      הקובץ שלו עוברת לשם של הצומת שנשאר. (ההתאמה לקובץ היא לפי שם+דור+אב.)
//   2. שרשראות הדורות השמורות בכרטסות שמתחת לצמתים שהשתנו מתרעננות.
//   3. כל המטמונים מתנקים (העץ, הקובץ, מסך "המאושרים בעץ").
//   4. (23.12) משפחה שנדחתה אוטומטית ואין יותר דור נדחה מעליה יוצאת מ"נדחה".
//   5. שחרור מבדיקה מעמיקה + חישוב הסיבות מחדש, והתשובה מחכה לזה.
//
// ⚠️ best-effort: כשל כאן נרשם ללוג ואינו מפיל את הפעולה שכבר בוצעה.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { computeApproved, refKeyOf, type ApprovedTreeNode, type RefRowLite } from './lineageApprovedTree'
import {
  bumpApprovedTreeCache, loadApprovedTreeData, REF_MAX_GENERATION, REF_MIN_GENERATION,
  type RefNodeRow,
} from './lineageApprovedRefInsert'
import { buildApprovedRefTree, invalidateApprovedRef } from './lineageApprovedRef'
import { invalidateLineageCache, NODE_SELECT, resyncSubtree, type TreeNodeRow } from './lineageSync'
import { autoReleaseDeepReview } from './deepReviewAutoRelease'
import { releaseAutoRejected } from './autoRejectRelease'
import { logActivity } from './activityLog'

/** צומת → מפתח שורת הקובץ שהוא תופס, לכל צומת בדורות 2–5 שבקובץ. */
export type RefSnapshot = Map<string, string>

export function snapshotFrom(nodes: RefNodeRow[], refs: RefRowLite[], tree?: ApprovedTreeNode[]): RefSnapshot {
  const t = tree ?? computeApproved(nodes, refs)
  const byId = new Map(t.map(n => [n.id, n]))
  const out: RefSnapshot = new Map()
  for (const n of t) {
    if (!n.ok || n.generation < REF_MIN_GENERATION || n.generation > REF_MAX_GENERATION) continue
    const parentName = n.parent_id ? (byId.get(n.parent_id)?.name ?? null) : null
    const key = refKeyOf(n, parentName, refs)
    if (key) out.set(n.id, key)
  }
  return out
}

/** צילום מצב לפני שינוי. null = הטעינה נכשלה (אז לא עוקבים, ולא נופלים). */
export async function snapshotRef(db: SupabaseClient): Promise<RefSnapshot | null> {
  try {
    const { nodes, refs, tree } = await loadApprovedTreeData(db)
    return snapshotFrom(nodes, refs, tree)
  } catch (e) {
    console.error('[lineageAfterChange] snapshot failed:', e instanceof Error ? e.message : e)
    return null
  }
}

export interface RefFollowUpdate { key: string; name: string; parent_key: string | null; nodeId: string; prevName: string }

/**
 * טהור: אילו שורות בקובץ צריכות לעבור לשם החדש כדי שצמתים שהיו בקובץ יישארו בו.
 *
 * mergedInto: צומת שנמחק במיזוג → הצומת שבלע אותו (שרשור נפתר עד הסוף).
 * לא נוגעים בצומת שעבר דור (העברה בין דורות היא שינוי מהותי ולא תיקון שם),
 * ולא בשורה שכבר תפוסה ע"י צומת אחר שעדיין בקובץ.
 */
export function planRefFollow(
  before: RefSnapshot,
  nodes: RefNodeRow[],
  refs: RefRowLite[],
  mergedInto: Record<string, string> = {},
): RefFollowUpdate[] {
  const live = refs.map(r => ({ ...r }))
  const byKey = new Map(live.map(r => [r.key, r]))
  const resolve = (id: string) => {
    let cur = id
    for (let i = 0; i < 200 && mergedInto[cur]; i++) cur = mergedInto[cur]
    return cur
  }
  const nodeById = new Map(nodes.map(n => [n.id, n]))
  const wanted = new Map<string, string>() // key → nodeId (הצומת שאמור לתפוס אותה עכשיו)
  for (const [id, key] of before) {
    const target = nodeById.has(id) ? id : resolve(id)
    if (!nodeById.has(target) || wanted.has(key)) continue
    wanted.set(key, target)
  }

  const out: RefFollowUpdate[] = []
  // מלמעלה למטה: שם האב בקובץ מתעדכן לפני שבודקים את הילד.
  const order = [...wanted.entries()].sort((a, b) =>
    (nodeById.get(a[1])?.generation ?? 0) - (nodeById.get(b[1])?.generation ?? 0))
  let lookup = buildApprovedRefTree(live)
  for (const [key, id] of order) {
    const row = byKey.get(key)
    const n = nodeById.get(id)
    if (!row || !n || n.generation !== row.generation) continue
    const parent = n.parent_id ? nodeById.get(n.parent_id) : undefined
    // אותה בדיקה כמו computeApproved: עדיין בקובץ → אין מה לעשות.
    if (lookup(n.name, n.generation, parent?.name ?? null)) continue
    const grand = parent?.parent_id ? nodeById.get(parent.parent_id) : undefined
    const parentKey = parent && n.generation > REF_MIN_GENERATION ? refKeyOf(parent, grand?.name ?? null, live) : row.parent_key
    const upd: RefFollowUpdate = { key, name: n.name, parent_key: parentKey ?? row.parent_key, nodeId: id, prevName: row.name }
    row.name = upd.name
    row.parent_key = upd.parent_key
    out.push(upd)
    lookup = buildApprovedRefTree(live)
  }
  return out
}

async function mergedIntoOfBatch(db: SupabaseClient, batchId: string): Promise<Record<string, string>> {
  const { data } = await db.from('lineage_merge_log').select('keep_id, merged_id').eq('batch_id', batchId)
  const out: Record<string, string> = {}
  for (const r of (data ?? []) as { keep_id: string; merged_id: string }[]) out[r.merged_id] = r.keep_id
  return out
}

/** מנקה את כל המטמונים שקשורים לעץ ולקובץ המאושר. */
export function invalidateAllLineageCaches(): void {
  invalidateApprovedRef()
  invalidateLineageCache()
  bumpApprovedTreeCache()
}

export interface AfterChangeResult { refFollowed: number; chainsResynced: number; released: number; reasonsUpdated: number; unrejected: number }

/**
 * לקרוא בסוף *כל* פעולה שמשנה את העץ: אישור, החזרה לממתין, דחייה, עריכת שם,
 * העברה, מיזוג (מכל מסך) וביטול.
 *
 * snapshot — צילום שנלקח לפני השינוי (snapshotRef). בלעדיו אין מעקב קובץ.
 * batchId / mergedInto — למיזוגים: מי נבלע במי.
 * resyncIds — צמתים שהשרשרת השמורה בכרטסות שמתחתם צריכה להתרענן.
 */
export async function afterLineageChange(
  db: SupabaseClient,
  opts: {
    userId?: string | null
    source: string
    snapshot?: RefSnapshot | null
    batchId?: string | null
    mergedInto?: Record<string, string>
    resyncIds?: string[]
  },
): Promise<AfterChangeResult> {
  const res: AfterChangeResult = { refFollowed: 0, chainsResynced: 0, released: 0, reasonsUpdated: 0, unrejected: 0 }
  invalidateAllLineageCaches()

  let mergedInto = opts.mergedInto ?? {}
  try {
    if (opts.batchId) mergedInto = { ...(await mergedIntoOfBatch(db, opts.batchId)), ...mergedInto }
  } catch (e) { console.error('[lineageAfterChange] merge log:', e) }

  // ── 1) הקובץ המאושר עוקב אחרי העץ ──
  if (opts.snapshot && opts.snapshot.size) {
    try {
      const { nodes, refs } = await loadApprovedTreeData(db)
      const updates = planRefFollow(opts.snapshot, nodes, refs, mergedInto)
      for (const u of updates) {
        const { error } = await db.from('lineage_approved_ref').update({ name: u.name, parent_key: u.parent_key }).eq('key', u.key)
        if (!error) res.refFollowed++
      }
      if (res.refFollowed) {
        invalidateAllLineageCaches()
        await logActivity(db, {
          userId: opts.userId ?? null, action: 'lineage_approved_ref_followed', entityType: 'lineage_approved_ref',
          details: { source: opts.source, updates: updates.map(u => ({ key: u.key, from: u.prevName, to: u.name, nodeId: u.nodeId })) },
        })
      }
    } catch (e) { console.error('[lineageAfterChange] ref follow:', e instanceof Error ? e.message : e) }
  }

  // ── 2) השרשרות השמורות בכרטסות ──
  const resync = new Set([...(opts.resyncIds ?? []), ...Object.values(mergedInto)])
  if (resync.size) {
    try {
      const fresh = await fetchAllRows<TreeNodeRow>((f, t) => db.from('lineage_nodes').select(NODE_SELECT).range(f, t))
      if (!fresh.error) {
        const ids = new Set(fresh.rows.map(n => n.id))
        for (const id of resync) {
          if (!ids.has(id)) continue
          res.chainsResynced += await resyncSubtree(db, fresh.rows, id).catch(() => 0)
        }
      }
    } catch (e) { console.error('[lineageAfterChange] resync:', e) }
  }

  // ── 3–5) מטמונים, יציאה מדחייה אוטומטית, שחרור וסיבות ──
  res.unrejected = (await releaseAutoRejected(db, { userId: opts.userId ?? null, source: opts.source })).families
  invalidateAllLineageCaches()
  const rel = await autoReleaseDeepReview(db, { userId: opts.userId ?? null, source: opts.source, refreshReasons: true })
  res.released = rel.released
  res.reasonsUpdated = rel.reasonsUpdated ?? 0
  return res
}

/** כמו afterLineageChange, בלי לעכב את התשובה (לפעולות המוניות). */
export function afterLineageChangeInBackground(db: SupabaseClient, opts: Parameters<typeof afterLineageChange>[1]): void {
  void afterLineageChange(db, opts)
    .then(r => { if (r.released || r.refFollowed) console.log(`[lineageAfterChange] ${opts.source}:`, r) })
    .catch(e => console.error('[lineageAfterChange]', e))
}
