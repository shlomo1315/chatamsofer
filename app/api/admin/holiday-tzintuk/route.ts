import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { logActivity } from '@/lib/activityLog'
import { campaignApi, campaignRunWithAudio } from '@/lib/telephony/interaction'
import { localPhone } from '@/lib/telephony/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// ─────────────────────────────────────────────────────────────────────────────
// 06.12 (שלמה, חנוכה) — שיחות יוצאות מהקו הראשי:
//   mode 'ring'  — צינתוק (RH: צלצול בלי הודעה) לכל הנרשמים המאושרים בחלוקה.
//                  מי שחוזר לקו שומע מיד את ההודעה הזמנית (temp_notice) ואז התפריט.
//   mode 'audio' — שיחה רגילה עם קובץ WAV מצורף (audio_b64) למספרים שנמסרו (בעלי המוקדים).
// 🔴 confirm:true חובה. 'ring' לכל החלוקה רץ פעם אחת בלבד (force לחזרה).
// test_phone ⇒ למספר אחד בלבד.
// ─────────────────────────────────────────────────────────────────────────────

type Ben = { phone: string | null; phone2: string | null; eligibility_status: string | null }
type Row = { approval_status: string | null; beneficiary: Ben | Ben[] | null }
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v)

async function registrantPhones(db: NonNullable<ReturnType<typeof getServiceClient>>, dist: string): Promise<string[]> {
  const { rows } = await fetchAllRows<Row>((from, to) => db.from('distribution_recipients')
    .select('approval_status, beneficiary:beneficiaries(phone, phone2, eligibility_status)')
    .eq('distribution_id', dist).order('id').range(from, to))
  const out = new Set<string>()
  for (const r of rows) {
    const b = one(r.beneficiary)
    if (r.approval_status !== 'approved' || !b || b.eligibility_status === 'rejected') continue
    const p = localPhone(String(b.phone ?? '')) ?? localPhone(String(b.phone2 ?? ''))
    if (p) out.add(p)
  }
  return [...out]
}

export async function GET(req: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  const dist = req.nextUrl.searchParams.get('distribution_id') ?? ''
  if (!db || !dist) return NextResponse.json({ error: 'חסר distribution_id' }, { status: 400 })
  const phones = await registrantPhones(db, dist)
  const { data } = await db.from('app_settings').select('value').eq('key', `holiday_tzintuk:${dist}`).maybeSingle()
  return NextResponse.json({ phones: phones.length, sent: data?.value ?? null })
}

export async function POST(req: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'אין חיבור למסד' }, { status: 500 })
  const body = await req.json().catch(() => ({})) as {
    distribution_id?: string; confirm?: boolean; mode?: 'ring' | 'audio'; test_phone?: string
    phones?: string[]; audio_b64?: string; title?: string; force?: boolean
  }
  if (!body.confirm) return NextResponse.json({ error: 'נדרש confirm:true' }, { status: 400 })

  if (body.mode === 'audio') {
    const phones = [...new Set((body.test_phone ? [body.test_phone] : body.phones ?? []).map(p => localPhone(String(p))).filter((p): p is string => !!p))]
    if (!phones.length || !body.audio_b64) return NextResponse.json({ error: 'חסרים מספרים או קובץ' }, { status: 400 })
    const bytes = Uint8Array.from(Buffer.from(body.audio_b64, 'base64'))
    const res = await campaignRunWithAudio('main', {
      phones: JSON.stringify(phones), title: body.title || 'הודעה למוקדים', callLength: '30', dialRetries: '2', betweenRetries: '5',
    }, { bytes, name: 'message.wav' })
    await logActivity(db, { action: 'holiday_audio_campaign', entityType: 'distribution', entityId: body.distribution_id ?? null, details: { phones: phones.length, ok: res.ok, error: res.ok ? null : res.error } }).catch(() => {})
    return NextResponse.json(res.ok ? { ok: true, phones: phones.length, data: res.data } : { ok: false, error: res.error }, { status: res.ok ? 200 : 502 })
  }

  const dist = body.distribution_id ?? ''
  if (!dist) return NextResponse.json({ error: 'חסר distribution_id' }, { status: 400 })
  const key = `holiday_tzintuk:${dist}`
  let phones: string[]
  if (body.test_phone) {
    const p = localPhone(body.test_phone)
    if (!p) return NextResponse.json({ error: 'מספר לא תקין' }, { status: 400 })
    phones = [p]
  } else {
    const { data } = await db.from('app_settings').select('value').eq('key', key).maybeSingle()
    if (data?.value && !body.force) return NextResponse.json({ error: 'הצינתוק כבר נשלח', sent: data.value }, { status: 409 })
    phones = await registrantPhones(db, dist)
  }
  if (!phones.length) return NextResponse.json({ error: 'אין מספרים' }, { status: 400 })

  // ⚠️ בלי callId: ברירת המחדל היא מספר המערכת — כך מי שחוזר מגיע לקו הראשי.
  const res = await campaignApi('main', 'campaignRun', { phones, messagesType: 'RH', title: body.title || 'צינתוק חנוכה' }, { kind: 'ring', body: body.title || 'צינתוק חנוכה' })
  if (res.ok && !body.test_phone) {
    await db.from('app_settings').upsert({ key, value: JSON.stringify({ at: new Date().toISOString(), phones: phones.length, by: staff.email ?? null }), updated_at: new Date().toISOString() })
  }
  await logActivity(db, { action: 'holiday_tzintuk', entityType: 'distribution', entityId: dist, details: { phones: phones.length, test: !!body.test_phone, ok: res.ok, error: res.ok ? null : res.error } }).catch(() => {})
  return NextResponse.json(res.ok ? { ok: true, phones: phones.length, data: res.data } : { ok: false, error: res.error }, { status: res.ok ? 200 : 502 })
}
