// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (15.12, שלמה: "כן, תמזג את הכפולים ותאשר") — בקשות תיקון שנעצרו כי באותו
// דור יש כמה צמתים כפולים (AmbiguousChainError). כאן הכפולים נמזגים *בדיוק כמו
// מסך המיזוג* (mergeWithCascade + afterLineageChange), ואז הבקשה ניתנת לאישור
// בכלי lineage-stuck-requests.
//
// ⚠️ לא ממזגים כשזה עלול להיות שני אנשים / שני נישואים:
//   • שמות נשים שונים ולא מתיישבים (רמה D ב-lineageDupGroups) — נשאר לדוח.
//   • זוג שהוכרע "לא כפול" (lineage_not_duplicates) — נשאר לדוח.
// הצומת שנשאר: זה עם שם האישה המלא ביותר (החלטת שלמה: הניסוח המלא נשמר).
//
// POST עם Authorization: Bearer <CRON_SECRET>, ?only=<קידומות מזהי כרטסות>.
// ברירת המחדל: בדיקה יבשה (המיזוג הראשון של כל משפחה). ?apply=1 — מבצע.
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { extractProposedChain, proposedWithSelfName, AmbiguousChainError, normalizeName } from '@/lib/lineageChainDiff'
import { applyChain } from '@/app/api/admin/lineage/requests/route'
import { mergeWithCascade } from '@/lib/lineageMerge'
import { afterLineageChange, snapshotRef } from '@/lib/lineageAfterChange'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { wifeName, pairKey } from '@/lib/lineageDupGroups'
import { loadNotDupSet } from '@/lib/lineageNotDup'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const STUCK = 'יש להכריע ידנית בעץ'
type Sug = { id: string; beneficiary_id: string | null; created_at: string; status: string; payload: Record<string, unknown> | null }
type Cand = { id: string; name: string }

/** האם שמות הנשים מתיישבים (אחד ריק, זהים, או אחד מכיל את השני). */
function wivesCompatible(c: Cand[]): boolean {
  const wives = [...new Set(c.map(x => normalizeName(wifeName(x.name))).filter(Boolean))]
  return wives.every(a => wives.every(b => a === b || a.includes(b) || b.includes(a)))
}

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  const only = String(sp.get('only') ?? '').split(',').map(s => s.trim()).filter(Boolean)

  const { data: stuckRows, error } = await db.from('lineage_review_suggestions')
    .select('id, beneficiary_id, created_at, status, payload').eq('status', 'pending').like('payload->>text', `%${STUCK}%`)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const stuck = ((stuckRows ?? []) as Sug[]).filter(s => s.beneficiary_id && (!only.length || only.some(p => s.beneficiary_id!.startsWith(p))))
  const benIds = [...new Set(stuck.map(s => s.beneficiary_id as string))]
  const { data: bens } = await db.from('beneficiaries').select('id, lineage_chain').in('id', benIds)
  const chainOf = new Map((bens ?? []).map(b => [b.id as string, (b as { lineage_chain: unknown }).lineage_chain]))
  const notDup = await loadNotDupSet(db)

  const snapshot = apply ? await snapshotRef(db) : null
  const batchId = randomUUID()
  let merged = 0
  const report: Record<string, unknown>[] = []
  for (const bid of benIds) {
    const mine = stuck.filter(s => s.beneficiary_id === bid).sort((a, b) => a.created_at.localeCompare(b.created_at))
    const target = mine[mine.length - 1]
    const proposed = proposedWithSelfName(extractProposedChain(target.payload), chainOf.get(bid))
    const row: Record<string, unknown> = { ben: bid, merges: [] as unknown[] }
    report.push(row)
    // עד 6 סבבים: ייתכנו כפולים בכמה דורות באותה שרשרת.
    for (let round = 0; round < 6; round++) {
      try {
        const dry = await applyChain(db, bid, proposed, { dryRun: true })
        row.result = 'clear'
        row.plan = (dry.plan ?? []).map(p => `${p.generation}:${p.existingId ? '' : 'NEW '}${p.name}`)
        break
      } catch (e) {
        if (!(e instanceof AmbiguousChainError)) { row.result = `error: ${e instanceof Error ? e.message : String(e)}`; break }
        const c = e.candidates
        const blockedPair = c.some(a => c.some(b => a.id < b.id && notDup.has(pairKey(a.id, b.id))))
        if (blockedPair) { row.result = `stop: דור ${e.generation} — הוכרע "לא כפול"`; row.candidates = c.map(x => x.name); break }
        if (!wivesCompatible(c)) { row.result = `stop: דור ${e.generation} — שמות נשים שונים, ייתכן שני נישואים`; row.candidates = c.map(x => x.name); break }
        // נשאר: שם האישה הארוך ביותר, ואחריו השם הארוך ביותר
        const keep = [...c].sort((a, b) => wifeName(b.name).length - wifeName(a.name).length || b.name.length - a.name.length || a.id.localeCompare(b.id))[0]
        const mergeIds = c.filter(x => x.id !== keep.id).map(x => x.id)
        ;(row.merges as unknown[]).push({ generation: e.generation, keep: keep.name, merge: c.filter(x => x.id !== keep.id).map(x => x.name) })
        if (!apply) { row.result = 'would-merge'; break }
        await mergeWithCascade(db, {
          keepId: keep.id, mergeIds, batchId, names: { [keep.id]: keep.name },
          cascadeDown: true, cascadeUp: true, cascadeUpApprox: false,
        })
        merged += mergeIds.length
        invalidateLineageCache()
      }
    }
  }
  let released = 0
  if (apply && merged) {
    await logActivity(db, {
      action: 'lineage_nodes_merged', entityType: 'lineage_node', entityId: batchId,
      details: { batchId, requested: merged, source: 'cron/lineage-stuck-merge' },
    }).catch(() => {})
    const after = await afterLineageChange(db, { source: 'lineage_merge', snapshot: snapshot ?? undefined, batchId })
    released = after.released
  }
  return NextResponse.json({ apply, batchId: apply && merged ? batchId : null, merged, released, report })
}
