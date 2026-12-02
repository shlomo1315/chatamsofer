import { NextResponse } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS } from '@/lib/matchmaker/conference'
import { TL_SETTING_KEY, VOICES_SETTING_KEY, parseTlState, parseVoiceMap } from '@/lib/matchmaker/conferenceVoices'

export const dynamic = 'force-dynamic'

// הנרשמים לכנס (טלפון) והקלטות המערכת שהועלו. צפייה: כל מי שיש לו גישה למחלקת השדכנים.
// העלאה והחלפה של הקלטות: voices/[id].
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const [s, r, t] = await Promise.all([
    db.from('app_settings').select('value').eq('key', VOICES_SETTING_KEY).maybeSingle(),
    db.from('matchmaker_conference_registrations').select(REG_COLS).order('created_at', { ascending: false }).limit(5000),
    db.from('app_settings').select('value').eq('key', TL_SETTING_KEY).maybeSingle(),
  ])
  if (s.error || r.error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ voices: parseVoiceMap(s.data?.value), tl: parseTlState(t.data?.value), registrations: r.data ?? [] }, { headers: { 'Cache-Control': 'no-store' } })
}
