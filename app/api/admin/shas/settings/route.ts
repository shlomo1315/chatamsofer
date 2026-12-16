import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { getShasSettings, saveShasSettings } from '@/lib/shas/data'
import { parseTesters } from '@/lib/shas/admin'

// חלוקת הש"ס — הגדרות: פתוח לציבור, או סגור (רק הבודקים ברשימה שומעים את השלוחה ויכולים להירשם בנדרים).
// GET  → { open, testers }
// POST { open: boolean, testers: string[] | string } → נשמר. ערך שאינו ת"ז ואינו טלפון → 400 עם invalid.
// ⚠️ app_settings.value היא text — saveShasSettings כבר עושה JSON.stringify.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  return NextResponse.json(await getShasSettings(db), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  let body: Record<string, unknown> | null = null
  try { body = await request.json() } catch { /* נבדק מיד */ }
  if (!body || typeof body !== 'object' || typeof body.open !== 'boolean') {
    return NextResponse.json({ error: 'הגדרות לא תקינות' }, { status: 400 })
  }
  const raw = Array.isArray(body.testers) ? body.testers.map(String).join('\n') : typeof body.testers === 'string' ? body.testers : ''
  if (raw.length > 5000) return NextResponse.json({ error: 'רשימת הבודקים ארוכה מדי' }, { status: 400 })
  const { testers, invalid } = parseTesters(raw)
  if (invalid.length) {
    return NextResponse.json({ error: `ערכים לא תקינים ברשימת הבודקים: ${invalid.slice(0, 5).join(', ')}`, invalid }, { status: 400 })
  }

  const before = await getShasSettings(db)
  const ok = await saveShasSettings(db, { open: body.open, testers })
  if (!ok) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })

  await logActivity(db, {
    userId: staff.userId, action: 'shas_settings_update', entityType: 'app_settings', entityId: null,
    details: { open: body.open, wasOpen: before.open, testers: testers.length },
  })
  return NextResponse.json({ ok: true, open: body.open, testers })
}
