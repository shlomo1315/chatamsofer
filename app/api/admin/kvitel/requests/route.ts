import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { KVITEL_STATUSES, type KvitelStatus } from '@/lib/kvitel'
import { loadKvitelRequests, parseKvitelFilters } from '@/lib/kvitelQuery'
import { encodeKvitelPayload } from '@/lib/kvitelPayload'
import { updateKvitelRequests } from '@/lib/kvitelStatusUpdate'
import { saveNamesOfApprovedPhone } from '@/lib/kvitelSavedNames'

// עדכון סטטוס לבקשה אחת או לכמה יחד (app/admin/kvitel).
// PATCH { ids: uuid[], status } — "נשלח לציון" (done) רושם מתי ומי; חזרה ממנו מנקה.
//
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 5000   // המזהים בגוף הבקשה; העדכון עצמו מפוצל לקבוצות

// רשימת הבקשות למסך, בערבול (lib/kvitelPayload): טקסט הבקשות לא נשלח גלוי ל-HTML כדי שנטפרי לא יחסום את הדף.
export async function GET(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'view')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const filters = parseKvitelFilters(Object.fromEntries(request.nextUrl.searchParams.entries()))
  const { rows, error } = await loadKvitelRequests(db, { ...filters, status: 'all' })
  if (error) return NextResponse.json({ error: 'שליפת הבקשות נכשלה' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  return NextResponse.json(encodeKvitelPayload(rows), { headers: { 'Cache-Control': 'no-store' } })
}

export async function PATCH(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  let body: Record<string, unknown> | null = null
  try { body = await request.json() } catch { /* נבדק מיד */ }
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'גוף בקשה שגוי' }, { status: 400 })

  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)))] : []
  const status = String(body.status ?? '') as KvitelStatus
  if (!ids.length || ids.length > MAX_IDS) return NextResponse.json({ error: 'לא נבחרו בקשות' }, { status: 400 })
  if (!(status in KVITEL_STATUSES)) return NextResponse.json({ error: 'סטטוס לא תקין' }, { status: 400 })

  const done = status === 'done'
  // ⚠️ בקבוצות: .in() עם מאות מזהים החזיר 414 מהשער (lib/kvitelStatusUpdate)
  const res = await updateKvitelRequests(db, ids, { status, done_at: done ? new Date().toISOString() : null, done_by: done ? staff.userId : null })
  const updated = res.ids.length
  // 21.12: אישור קוויטל שהוקלט בטלפון שומר את שמותיו לפעם הבאה שהפונה יתקשר
  if (status === 'pending' && updated) await saveNamesOfApprovedPhone(db, res.ids)
  if (updated) {
    await logActivity(db, {
      userId: staff.userId, action: 'kvitel_status', entityType: 'kvitel_request',
      entityId: ids.length === 1 ? ids[0] : null, details: { status, count: updated, ids: res.ids, ...(res.error ? { partial: true } : {}) },
    })
  }
  if (res.error) {
    console.error('[kvitel] status update failed:', res.error)
    const error = updated ? `העדכון נכשל באמצע: עודכנו ${updated} מתוך ${ids.length}. נסו שוב` : 'העדכון נכשל'
    return NextResponse.json({ error, updated }, { status: 500 })
  }
  return NextResponse.json({ ok: true, updated })
}
