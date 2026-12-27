import { NextResponse } from 'next/server'
import { requireAdmin, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { createStatusKey, revokeStatusKey } from '@/lib/statusKey'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// יצירה וביטול של המפתח לדוח הקליטה (lib/statusKey). מנהל בלבד.
const noStore = { headers: { 'Cache-Control': 'no-store' } }

export async function POST() {
  if (!await requireAdmin()) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const key = await createStatusKey(db)
  return key ? NextResponse.json({ key }, noStore) : NextResponse.json({ error: 'שמירת המפתח נכשלה' }, { status: 500 })
}

export async function DELETE() {
  if (!await requireAdmin()) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  return await revokeStatusKey(db) ? NextResponse.json({ ok: true }, noStore) : NextResponse.json({ error: 'ביטול המפתח נכשל' }, { status: 500 })
}
