// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (13.12, שלמה: "מה שצבעתי ידני — שייכנס אוטומטי לעץ הדורות המאושר")
//
// עד 13.12 "סמן ידנית" בכרטסת היה צבע בלבד (lineage_manual_marks). כאן כל סימון
// ירוק הופך לאישור אמיתי — דרך אותו אישור אחיד של כל המסכים
// (lib/lineageApproveUnified): הדור וכל מי שמעליו מאושרים בעץ, דורות 2–5 נכנסים
// לקובץ המאושר, ובסוף שחרור מבדיקה מעמיקה. הסימון הירוק של שלמה הוא האישור
// המפורש של מנהל (confirmOutside). דור שנפסל בשרשרת — חוסם, ונשאר בדוח.
//
// סימון אדום אינו "אישור", ולכן לא נוגעים בו — מדווח בלבד.
// סימון שהומר בהצלחה נמחק מהכרטסת (הצבע מעכשיו הוא המצב האמיתי).
//
// POST עם Authorization: Bearer <CRON_SECRET>. ברירת המחדל: בדיקה יבשה.
// ?apply=1 — מבצע. ?limit=N — כמה סימונים בהרצה (ברירת מחדל 6).
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { previewUnifiedApproval, runUnifiedApproval } from '@/lib/lineageApproveUnified'
import { logActivity } from '@/lib/activityLog'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Row = { id: string; id_number: string | null; family_name: string | null; full_name: string | null; lineage_manual_marks: Record<string, string> | null }

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  const limit = Math.min(Math.max(Number(sp.get('limit')) || 6, 1), 30)

  const { rows, error } = await fetchAllRows<Row>((f, t) => db.from('beneficiaries')
    .select('id, id_number, family_name, full_name, lineage_manual_marks')
    .not('lineage_manual_marks', 'is', null).order('id').range(f, t))
  if (error) return NextResponse.json({ error: 'beneficiaries' }, { status: 500 })

  const green: { ben: Row; generation: number }[] = []
  const red: { tz: string | null; name: string; generation: number }[] = []
  for (const b of rows) {
    for (const [g, v] of Object.entries(b.lineage_manual_marks ?? {})) {
      const generation = Number(g)
      if (!Number.isInteger(generation)) continue
      if (v === 'green') green.push({ ben: b, generation })
      else if (v === 'red') red.push({ tz: b.id_number, name: `${b.family_name ?? ''} ${b.full_name ?? ''}`.trim(), generation })
    }
  }

  const results: Record<string, unknown>[] = []
  for (const { ben, generation } of green.slice(0, limit)) {
    const who = { tz: ben.id_number, name: `${ben.family_name ?? ''} ${ben.full_name ?? ''}`.trim(), generation }
    if (!apply) {
      const p = await previewUnifiedApproval(db, { beneficiaryId: ben.id, generation }, { isAdmin: true })
      results.push({
        ...who, node: p.steps.find(s => s.isSelf)?.name ?? p.refMissing.find(m => m.isSelf)?.name ?? null, startId: p.startId,
        approve: p.steps.map(s => `${s.generation}:${s.name}`), toRef: p.refMissing.map(m => `${m.generation}:${m.name}`),
        rejected: p.rejected.map(r => r.name), already: p.alreadyApproved,
      })
      continue
    }
    const r = await runUnifiedApproval(db, { beneficiaryId: ben.id, generation }, {
      userId: null, isAdmin: true, confirmOutside: true, from: 'manual-mark', beneficiaryId: ben.id,
    })
    const done = r.ok || r.code === 'already'
    if (done) {
      // הסימון הומר — נמחק מהכרטסת (רק הדור הזה).
      const left = { ...(ben.lineage_manual_marks ?? {}) }
      delete left[String(generation)]
      await db.from('beneficiaries').update({ lineage_manual_marks: Object.keys(left).length ? left : null }).eq('id', ben.id)
      ben.lineage_manual_marks = left
    }
    results.push({ ...who, ok: r.ok, code: r.code ?? null, error: r.ok ? null : r.error, approved: r.approved.length, refAdded: r.refAdded, released: r.after?.released ?? 0 })
  }

  if (apply && results.length) {
    await logActivity(db, {
      userId: null, action: 'lineage_manual_marks_converted', entityType: 'beneficiary',
      details: { results },
    })
  }
  return NextResponse.json({ apply, greenTotal: green.length, processed: results.length, remaining: Math.max(green.length - results.length, 0), results, red })
}
