import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { runRefDupMerge } from '@/lib/refDupMerge'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה): איחוד כפולים בדורות 2–5 — עותקים ממתינים של אדם שמאושר בעץ
// ונמצא בקובץ (lib/refDupMerge). POST עם Bearer <CRON_SECRET>.
// ברירת מחדל — בדיקה יבשה. ?apply=1 — מבצע. ביטול: /api/admin/lineage/merge/undo עם ה-batchId.
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const apply = new URL(request.url).searchParams.get('apply') === '1'
  try {
    return NextResponse.json(await runRefDupMerge(db, { apply }))
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
