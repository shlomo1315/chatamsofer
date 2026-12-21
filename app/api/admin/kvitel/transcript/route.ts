import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { saveNamesOfApprovedPhone } from '@/lib/kvitelSavedNames'
import { cleanTranscript, withTranscript } from '@/lib/kvitelView'
import { namesFromTranscript, transcribeRecording } from '@/lib/kvitelTranscribe'

// תמלול הקלטה של בקשת קוויטל (השורה המורחבת ברשימה), בטלפון ובמייל.
// POST { id } — מתמלל את ההקלטה ב-ElevenLabs, שומר את התמלול ומחזיר { text, names } (השמות שזוהו בטקסט).
// PUT { id, text, approve? } — שומר את התמלול שנערך. approve: השמות שזוהו בטקסט מחליפים את שורות הבקשה,
//   והבקשה עוברת מ"לבדיקה" ל"טרם נשלח". בבקשת מייל התמלול נשמר אחרי גוף המייל ולא דורס אותו.
//
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json()
    return b && typeof b === 'object' ? b as Record<string, unknown> : null
  } catch { return null }
}

const idOf = (body: Record<string, unknown>) => typeof body.id === 'string' && UUID_RE.test(body.id) ? body.id : null

export async function POST(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const body = await readBody(request)
  const id = body && idOf(body)
  if (!id) return NextResponse.json({ error: 'מזהה בקשה לא תקין' }, { status: 400 })

  const { data: row } = await db.from('kvitel_requests').select('id, recording_url, channel, raw_text').eq('id', id).maybeSingle()
  if (!row?.recording_url) return NextResponse.json({ error: 'לבקשה אין הקלטה' }, { status: 400 })

  const res = await transcribeRecording(db, row.recording_url)
  if ('error' in res) return NextResponse.json({ error: res.error }, { status: 422 })
  const text = cleanTranscript(res.text) ?? res.text.slice(0, 4000)

  const { error } = await db.from('kvitel_requests').update({ raw_text: withTranscript(row.raw_text, row.channel, text) }).eq('id', id)
  if (error) console.error('[kvitel] transcript store failed:', error)
  await logActivity(db, {
    userId: staff.userId, action: 'kvitel_transcribe', entityType: 'kvitel_request', entityId: id,
    details: { chars: text.length },
  })
  return NextResponse.json({ ok: true, text, names: await namesFromTranscript(text) })
}

export async function PUT(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const body = await readBody(request)
  if (!body) return NextResponse.json({ error: 'גוף בקשה שגוי' }, { status: 400 })
  const id = idOf(body)
  const text = cleanTranscript(body.text ?? '')
  if (!id) return NextResponse.json({ error: 'מזהה בקשה לא תקין' }, { status: 400 })
  if (text === undefined) return NextResponse.json({ error: 'התמלול ארוך מדי' }, { status: 400 })

  const { data: row } = await db.from('kvitel_requests').select('id, recording_url, channel, raw_text, status').eq('id', id).maybeSingle()
  if (!row?.recording_url) return NextResponse.json({ error: 'לבקשה אין הקלטה' }, { status: 400 })
  const approve = body.approve === true

  let names = 0
  if (approve) {
    const lines = text ? await namesFromTranscript(text) : []
    const { data: old } = await db.from('kvitel_request_lines').select('id').eq('request_id', id)
    const oldIds = (old ?? []).map(o => o.id as string)
    if (!lines.length && !oldIds.length) {
      return NextResponse.json({ error: 'לא זוהו שמות בטקסט. כתבו "פלוני בן פלונית" בכל שורה, או הוסיפו שמות ב«תיקון».' }, { status: 400 })
    }
    if (lines.length) {
      // קודם מוסיפים את החדשות ורק אחר כך מוחקים את הישנות, כדי שכשל באמצע לא ימחק שמות.
      const { error: insErr } = await db.from('kvitel_request_lines').insert(lines.map((l, i) => ({
        request_id: id, position: i, name: l.name, relation: l.relation, parent_name: l.parentName,
        request_type: l.requestType, request_note: l.requestNote ?? null, flagged: false, flag_reason: null,
      })))
      if (insErr) {
        console.error('[kvitel] transcript lines insert failed:', insErr)
        return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
      }
      if (oldIds.length) {
        const { error: delErr } = await db.from('kvitel_request_lines').delete().in('id', oldIds)
        if (delErr) {
          console.error('[kvitel] transcript lines delete failed:', delErr)
          return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
        }
      }
      names = lines.length
    }
  }

  const update: Record<string, unknown> = { raw_text: withTranscript(row.raw_text, row.channel, text) }
  if (approve && row.status === 'review') update.status = 'pending'
  const { error } = await db.from('kvitel_requests').update(update).eq('id', id)
  if (error) {
    console.error('[kvitel] transcript save failed:', error)
    return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
  }
  // 21.12: אישור קוויטל שהוקלט בטלפון שומר את שמותיו לפעם הבאה שהפונה יתקשר
  if (update.status === 'pending') await saveNamesOfApprovedPhone(db, [id])
  await logActivity(db, {
    userId: staff.userId, action: 'kvitel_transcript', entityType: 'kvitel_request', entityId: id,
    details: { approved: approve, names },
  })
  return NextResponse.json({ ok: true, names })
}
