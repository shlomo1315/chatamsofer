import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import {
  VOICES_BUCKET, VOICES_DIR, VOICES_SETTING_KEY, isVoiceId, parseVoiceMap, type VoiceMap,
} from '@/lib/matchmaker/conferenceVoices'
import { MAX_WAV_BYTES, checkWav } from '@/lib/matchmaker/wav'
import { syncConferenceVoices } from '@/lib/matchmaker/conferenceVoiceSync'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }
type Db = NonNullable<ReturnType<typeof getServiceClient>>

const err = (error: string, status: number) => NextResponse.json({ error }, { status })

async function readMap(db: Db): Promise<VoiceMap | null> {
  const { data, error } = await db.from('app_settings').select('value').eq('key', VOICES_SETTING_KEY).maybeSingle()
  return error ? null : parseVoiceMap(data?.value)
}

async function writeMap(db: Db, map: VoiceMap): Promise<boolean> {
  const { error } = await db.from('app_settings').upsert(
    { key: VOICES_SETTING_KEY, value: JSON.stringify(map), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return !error
}

// העלאה או החלפה של הקלטת הודעה: גוף הבקשה הוא קובץ WAV (מונו 8000Hz 16 ביט, הדפדפן ממיר). עריכה בלבד.
export async function PUT(request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const { id } = await params
  if (!isVoiceId(id)) return err('הודעה לא מוכרת', 404)
  if (Number(request.headers.get('content-length') ?? 0) > MAX_WAV_BYTES) return err('הקובץ גדול מדי (עד 5MB, כארבע דקות)', 413)
  const buf = new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0)))
  const check = checkWav(buf)
  if (!check.ok) return err(check.error, 400)

  const db = getServiceClient()
  if (!db) return err('שגיאת שרת', 500)
  const map = await readMap(db)
  if (!map) return err('שגיאת שרת', 500)

  // שם חדש בכל העלאה: ההגשה נשמרת במטמון לצמיתות, ולכן החלפה חייבת כתובת חדשה
  const file = `${id}-${randomBytes(6).toString('hex')}.wav`
  const up = await db.storage.from(VOICES_BUCKET).upload(`${VOICES_DIR}/${file}`, Buffer.from(buf), { contentType: 'audio/wav', upsert: false })
  if (up.error) return err('שמירת הקובץ נכשלה', 500)
  const old = map[id]
  if (!(await writeMap(db, { ...map, [id]: file }))) {
    await db.storage.from(VOICES_BUCKET).remove([`${VOICES_DIR}/${file}`])
    return err('שגיאת שרת', 500)
  }
  if (old) await db.storage.from(VOICES_BUCKET).remove([`${VOICES_DIR}/${old}`])
  // העלאה לטכנוליין מיד (ברקע): רק קובץ שנמצא שם מושמע בשיחה
  void syncConferenceVoices().catch(() => {})
  return NextResponse.json({ id, file, seconds: Math.round(check.seconds * 10) / 10 })
}

// מחיקת ההקלטה: ההודעה חוזרת לטקסט הזמני. עריכה בלבד.
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const { id } = await params
  if (!isVoiceId(id)) return err('הודעה לא מוכרת', 404)
  const db = getServiceClient()
  if (!db) return err('שגיאת שרת', 500)
  const map = await readMap(db)
  if (!map) return err('שגיאת שרת', 500)
  const old = map[id]
  if (!old) return NextResponse.json({ ok: true })
  const rest = Object.fromEntries(Object.entries(map).filter(([k]) => k !== id)) as VoiceMap
  if (!(await writeMap(db, rest))) return err('שגיאת שרת', 500)
  await db.storage.from(VOICES_BUCKET).remove([`${VOICES_DIR}/${old}`])
  return NextResponse.json({ ok: true })
}
