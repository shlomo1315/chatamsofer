import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { runOutOfRef, remindOutOfRef } from '@/lib/outOfRefRejection'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה): ניקוי דורות 2–5 שאינם בקובץ המאושר (lib/outOfRefRejection).
//   POST, Authorization: Bearer <CRON_SECRET>
//   ברירת מחדל — בדיקה יבשה (רשימות ומספרים בלבד).
//   ?apply=1 — דוחה את הצמתים ואת המשפחות שתחתם ושולח לכל משפחה קישור לתיקון.
//   ?mode=remind[&hours=12] — תזכורת למי שעדיין לא תיקן (בלי apply = יבש).
//   ?force=id,id — לכלול גם צמתים מסומנים מאושרים שאינם בקובץ (החלטה מפורשת).
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  try {
    if (sp.get('mode') === 'remind') {
      const hours = Number(sp.get('hours') ?? '12')
      return NextResponse.json(await remindOutOfRef(db, { apply, minHours: Number.isFinite(hours) ? hours : 12 }))
    }
    // ?force=id,id — צמתים מסומנים מאושרים שהוחלט במפורש לדחות (אינם בקובץ).
    const force = (sp.get('force') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 20)
    return NextResponse.json(await runOutOfRef(db, { apply, force }))
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
