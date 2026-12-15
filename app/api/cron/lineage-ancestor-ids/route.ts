import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { runAncestorIdCleanup } from '@/lib/ancestorIdCleanup'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// 🔴 15.12: הסרת ת"ז של משפחה מצומת אב קדמון בדורות 1–5 (lib/ancestorIdCleanup).
// POST עם Bearer <CRON_SECRET>. ברירת מחדל — יבש. ?apply=1 — מבצע.
export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  try {
    return NextResponse.json(await runAncestorIdCleanup(db, { apply: new URL(request.url).searchParams.get('apply') === '1' }))
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
