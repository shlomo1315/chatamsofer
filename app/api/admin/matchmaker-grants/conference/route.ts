import { NextResponse } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS, type ConfRegistration } from '@/lib/matchmaker/conference'
import { TL_SETTING_KEY, VOICES_SETTING_KEY, parseTlState, parseVoiceMap } from '@/lib/matchmaker/conferenceVoices'
import { isTranscribing, kickConferenceTranscribe } from '@/lib/matchmaker/conferenceTranscribe'
import { readAttendState } from '@/lib/matchmaker/conferenceAttend'

export const dynamic = 'force-dynamic'

// הנרשמים לכנס (טלפון) והקלטות המערכת שהועלו. צפייה: כל מי שיש לו גישה למחלקת השדכנים.
// העלאה והחלפה של הקלטות: voices/[id]. תמלול: transcribe.
// נרשם שעוד לא תומלל (ובלי תקלה קודמת) מתומלל ברקע כבר בכניסה למסך — ריפוי עצמי אם התמלול
// אחרי השיחה לא רץ (פריסה באמצע, תקלה ב-ElevenLabs).
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const [s, r, t, attend] = await Promise.all([
    db.from('app_settings').select('value').eq('key', VOICES_SETTING_KEY).maybeSingle(),
    db.from('matchmaker_conference_registrations').select(REG_COLS).order('created_at', { ascending: false }).limit(5000),
    db.from('app_settings').select('value').eq('key', TL_SETTING_KEY).maybeSingle(),
    readAttendState(db).catch(() => ({ open: false })),
  ])
  if (s.error || r.error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const regs = (r.data ?? []) as unknown as ConfRegistration[]
  if (regs.some((x) => !x.transcribed_at && !x.transcribe_error)) kickConferenceTranscribe()
  return NextResponse.json({
    voices: parseVoiceMap(s.data?.value), tl: parseTlState(t.data?.value), registrations: regs, transcribing: isTranscribing(), attend,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
