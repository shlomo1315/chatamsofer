// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (15.12, שלמה: "תאשר בעצמך את 28 הבקשות התקועות")
//
// בקשות תיקון שנעצרו ב"יש להכריע ידנית בעץ" — שני צמתים כפולים באותו דור. מאז
// #1052 applyChain בוחר את הכפול שהמשפחה כבר מחוברת אליו. כאן כל בקשה כזו מאושרת
// *בדיוק כמו כפתור האישור במסך הבקשות* (app/api/admin/lineage/requests): applyChain,
// סימון "אושר", ובסוף בדיקת שחרור מבדיקה מעמיקה. הסטטוס של המשפחה לא משתנה.
//
// ⚠️ כדי לא לדרוס תיקון מאוחר יותר:
//   • משפחה עם כמה בקשות תקועות — מוחלת רק האחרונה; הקודמות מסומנות "נכללה באחרונה".
//   • יש למשפחה בקשה מאוחרת יותר שאינה תקועה — לא נוגעים (לדוח).
//   • סדר הדורות השתנה מאז הבקשה — לא נוגעים (לדוח), אלא אם הוא כבר זהה למבוקש.
//   • עדיין מעורפל (אף כפול אינו של המשפחה) — נשאר ממתין (לדוח).
//
// POST עם Authorization: Bearer <CRON_SECRET>. ברירת המחדל: בדיקה יבשה. ?apply=1 — מבצע.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { extractProposedChain, extractChainBefore, normalizeName, proposedWithSelfName } from '@/lib/lineageChainDiff'
import { applyChain } from '@/app/api/admin/lineage/requests/route'
import { autoReleaseDeepReview } from '@/lib/deepReviewAutoRelease'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { beneficiaryNodeName, type BeneficiaryForNode } from '@/lib/beneficiaryNode'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const STUCK = 'יש להכריע ידנית בעץ'
type Sug = { id: string; beneficiary_id: string | null; created_at: string; status: string; payload: Record<string, unknown> | null }
type Ch = { generation?: unknown; name?: unknown }[]

const key = (c: unknown) => (Array.isArray(c) ? (c as Ch) : [])
  .filter(r => Number(r?.generation) > 1)
  .sort((a, b) => Number(a.generation) - Number(b.generation))
  .map(r => `${Number(r.generation)}:${normalizeName(String(r?.name ?? ''))}`).join('|')

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  // only = רק המשפחות האלה (קידומות מזהה) · force = להחיל גם כשהשרשרת השתנתה מאז הבקשה
  const list = (k: string) => String(sp.get(k) ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const only = list('only'), force = list('force')
  const hit = (arr: string[], id: string) => arr.some(p => id.startsWith(p))
  const NOTE = 'אושרה 15.12 אחרי תיקון הכפולים בעץ (#1052), באישור שלמה'

  const { data: stuckRows, error } = await db.from('lineage_review_suggestions')
    .select('id, beneficiary_id, created_at, status, payload').eq('status', 'pending').like('payload->>text', `%${STUCK}%`)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const stuck = (stuckRows ?? []) as Sug[]
  const benIds = [...new Set(stuck.map(s => s.beneficiary_id).filter(Boolean))] as string[]
  const { data: allRows } = await db.from('lineage_review_suggestions')
    .select('id, beneficiary_id, created_at, status, payload').in('beneficiary_id', benIds)
  const { data: bens } = await db.from('beneficiaries')
    .select('id, id_number, full_name, spouse_name, family_name, gender, lineage_chain, eligibility_status').in('id', benIds)
  type Ben = BeneficiaryForNode & { lineage_chain: unknown; eligibility_status: string }
  const benById = new Map((bens ?? []).map(b => [b.id as string, b as Ben]))

  const report: Record<string, unknown>[] = []
  for (const bid of benIds) {
    if (only.length && !hit(only, bid)) continue
    const mine = stuck.filter(s => s.beneficiary_id === bid).sort((a, b) => a.created_at.localeCompare(b.created_at))
    const target = mine[mine.length - 1]
    const older = mine.slice(0, -1)
    const ben = benById.get(bid)
    const row: Record<string, unknown> = { ben: bid, status: ben?.eligibility_status, request: target.id, older: older.length }
    report.push(row)
    if (!ben) { row.result = 'skip: הכרטסת לא נמצאה'; continue }
    const later = ((allRows ?? []) as Sug[]).find(s => s.beneficiary_id === bid && s.created_at > target.created_at && !String(s.payload?.text ?? '').includes(STUCK))
    if (later) { row.result = `skip: יש בקשה מאוחרת יותר (${later.status})`; continue }
    // השם של המשפחה עצמה נלקח מהעץ (lib/lineageChainDiff proposedWithSelfName)
    let proposed = proposedWithSelfName(extractProposedChain(target.payload), ben.lineage_chain)
    // 🔴 המשפחה מוסיפה את עצמה כדור חדש (השרשרת שלה נגמרת באב): הצומת שלה נוצר
    // בניסוח האחיד של העץ ("רבי X ומרת Y משפחה"), לא "משפחה שם" מהקישור הישן.
    {
      const topOf = (c: unknown) => (Array.isArray(c) ? c : []).reduce((m: number, r: { generation?: unknown }) => Math.max(m, Number(r?.generation) || 0), 0)
      const pTop = topOf(proposed)
      const selfName = ben.full_name ? beneficiaryNodeName(ben) : ''
      if (selfName && pTop > topOf(ben.lineage_chain)) proposed = proposed.map(r => Number(r.generation) === pTop ? { ...r, name: selfName } : r)
    }
    if (!proposed.length) { row.result = 'skip: אין שרשרת בבקשה'; continue }
    const before = extractChainBefore(target.payload)
    const changed = before != null && key(before) !== key(ben.lineage_chain)
    const already = key(proposed) === key(ben.lineage_chain)
    if (changed && !already && !hit(force, bid)) { row.result = 'skip: סדר הדורות השתנה מאז הבקשה'; continue }

    if (!apply) {
      row.result = already ? 'would-mark (כבר זהה למבוקש)' : 'would-apply'
      if (!already) {
        try {
          const dry = await applyChain(db, bid, proposed, { dryRun: true })
          row.plan = (dry.plan ?? []).map(p => `${p.generation}:${p.existingId ? '' : 'NEW '}${p.name}`)
        } catch (e) { row.result = `still-stuck: ${e instanceof Error ? e.message : String(e)}` }
      }
      continue
    }
    try {
      // דור 2–5 חדש (מחוץ לקובץ המאושר) ⇒ בדיקה מעמיקה, כמו בכל תיקון אחר
      const pre = already ? null : await applyChain(db, bid, proposed, { dryRun: true })
      const early = (pre?.plan ?? []).find(p => !p.existingId && p.generation >= 2 && p.generation <= 5)
      const applied = already ? null : await applyChain(db, bid, proposed)
      if (early && ben.eligibility_status === 'pending') {
        await db.from('beneficiaries').update({
          eligibility_status: 'deep_review', deep_review_reason: `דור 2–5 אינו בקובץ המאושר (דור ${early.generation}: ${early.name})`,
        }).eq('id', bid)
        row.toDeepReview = early.generation
      }
      const done = new Date().toISOString()
      await db.from('lineage_review_suggestions').update({ status: 'approved', resolved_at: done, staff_note: NOTE, touched_at: done }).eq('id', target.id)
      for (const o of older) {
        await db.from('lineage_review_suggestions').update({
          status: 'approved', resolved_at: done, touched_at: done,
          staff_note: `${NOTE}. נכללה בבקשה המאוחרת של אותה משפחה (${target.id}), לא הוחלה בנפרד.`,
        }).eq('id', o.id)
      }
      await logActivity(db, {
        action: 'lineage_request_approved', entityType: 'beneficiary', entityId: bid,
        details: { suggestionId: target.id, superseded: older.map(o => o.id), source: 'cron/lineage-stuck-requests', ...(applied ?? { already: true }) },
      }).catch(() => {})
      row.result = already ? 'marked (כבר היה זהה)' : 'applied'
      row.movedTo = applied?.movedTo ?? null
      row.createdNodes = applied?.createdNodes ?? 0
    } catch (e) {
      row.result = `still-stuck: ${e instanceof Error ? e.message : String(e)}`
    }
  }
  if (apply) {
    invalidateLineageCache()
    const rel = await autoReleaseDeepReview(db, { source: 'cron/lineage-stuck-requests' }).catch(() => null)
    report.push({ autoRelease: rel })
  }
  const count = (p: string) => report.filter(r => String(r.result ?? '').startsWith(p)).length
  return NextResponse.json({
    apply, requests: stuck.length, families: benIds.length,
    summary: { apply: count(apply ? 'applied' : 'would-apply'), mark: count(apply ? 'marked' : 'would-mark'), skip: count('skip'), stillStuck: count('still-stuck') },
    report,
  })
}
