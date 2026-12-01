import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { allowedFixSender } from '@/lib/lineageFixSenders'
import { fixStatus, previewFixMail, sendFixMail } from '@/lib/lineageFixMail'
import { loadPlan } from '@/lib/lineageFaultPlan'
import { FIX_BULK_BATCH, splitFixBulk } from '@/lib/lineageFixBulk'
import { recipientNameOf } from '@/lib/lineageFaultNotice'

export const dynamic = 'force-dynamic'

// "שלח לכולם" ב"בדוק מצב תיקון": נוסח המענה האישי לכל משפחה בבדיקה מעמיקה.
//   POST { action: 'preview', sender } → מי יקבל ומי לא ולמה. קריאה בלבד.
//   POST { action: 'mail', id, sender } → המייל האישי של משפחה אחת לתצוגה. קריאה בלבד.
//   POST { action: 'send', ids, sender } → שולח עד FIX_BULK_BATCH בקריאה, כל אחד כמו שליחה בודדת
//        (קישור חדש, lineage_link_sent_at ורישום ביומן). המסך קורא שוב ושוב.
// 🔴 'send' שולח רק למי שנמצא ברשימת הנמענים בשרת ברגע השליחה, לא למה שהגיע מהמסך.

const err = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return err('שגיאת שרת', 500)

  let body: { action?: unknown; ids?: unknown; id?: unknown; sender?: unknown } = {}
  try { body = await req.json() } catch { /* נבדק מיד */ }
  const sender = allowedFixSender(body.sender)
  if (!sender) return err('כתובת שולח לא מותרת', 400)

  if (body.action === 'mail') {
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!id) return err('בקשה לא תקינה', 400)
    const s = await fixStatus(db, id)
    if (!s.ok) return err(s.error, s.status)
    const m = previewFixMail(s, sender)
    return NextResponse.json({ subject: m.subject, html: m.html, name: m.recipientName, to: s.ben.email ?? null })
  }

  let plan
  try { plan = splitFixBulk(await loadPlan(db, true)) } catch (e) { return err(e instanceof Error ? e.message : 'הטעינה נכשלה', 500) }

  if (body.action === 'preview') {
    return NextResponse.json({ sender, toSend: plan.toSend, skipped: plan.skipped }, { headers: { 'Cache-Control': 'no-store' } })
  }

  if (body.action === 'send') {
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, FIX_BULK_BATCH) : []
    if (!ids.length) return err('בקשה לא תקינה', 400)
    const allowed = new Map(plan.toSendRows.map(r => [r.id, r]))
    const results: { id: string; name: string; email: string | null; status: 'sent' | 'failed' | 'skipped'; error?: string }[] = []
    for (const id of ids) {
      const row = allowed.get(id)
      if (!row) { results.push({ id, name: '', email: null, status: 'skipped', error: 'לא ברשימת הנמענים' }); continue }
      const name = recipientNameOf(row)
      const s = await fixStatus(db, id)
      if (!s.ok) { results.push({ id, name, email: row.email, status: 'failed', error: s.error }); continue }
      const r = await sendFixMail(db, staff.userId, id, sender, s)
      results.push(r.ok
        ? { id, name, email: r.to, status: 'sent' }
        : { id, name, email: row.email, status: 'failed', error: r.error })
    }
    return NextResponse.json({ ok: true, results })
  }

  return err('בקשה לא תקינה', 400)
}
