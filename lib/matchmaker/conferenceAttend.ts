// אישור השתתפות בכינוס (16.12): הודעה קולית לכל הנרשמים, הקשה 1 = מגיע, 2 = לא מגיע.
//   • שיחה יוצאת (campaignRun עם ההקלטה שאושרה) — ההקשה מגיעה לשלוחת webhook "attend".
//   • התקשרות חזרה לקו — נרשם שומע את אותה הודעה ומקיש (conference.ts). מי שלא נרשם עובר לרישום.
// 🔴 שום דבר לא יוצא אוטומטית: שליחה רק מהמסך, באישור מפורש. ההתקשרות חזרה נפתחת רק בשליחה לכולם.
import type { SupabaseClient } from '@supabase/supabase-js'
import { campaignRunWithAudio } from '@/lib/telephony/interaction'
import { accountConfig, getSystem } from '@/lib/telephony/systems'
import { webhookUrl } from '@/lib/telephony/tree'
import { VOICES_BUCKET, VOICES_DIR, VOICES_SETTING_KEY, parseVoiceMap } from './conferenceVoices'
import type { AttendVia } from './conference'

const TABLE = 'matchmaker_conference_registrations'
export const ATTEND_SETTING_KEY = 'kenes_attend'
export const ATTEND_EXT = 'attend'
const MOBILE_RE = /^05\d{8}$/

export type AttendState = {
  /** ההתקשרות חזרה משמיעה את ההודעה (נפתח בשליחה הראשונה לכולם) */
  open: boolean
  sentAt?: string
  sentBy?: string
  phones?: number
  /** שיחת הניסיון האחרונה */
  testAt?: string
  testPhone?: string
}

export function parseAttendState(v: string | null | undefined): AttendState {
  try {
    const j = JSON.parse(v ?? '')
    if (j && typeof j === 'object' && !Array.isArray(j)) return { ...j, open: j.open === true } as AttendState
  } catch { /* ריק */ }
  return { open: false }
}

export async function readAttendState(db: SupabaseClient): Promise<AttendState> {
  const { data } = await db.from('app_settings').select('value').eq('key', ATTEND_SETTING_KEY).maybeSingle()
  return parseAttendState(data?.value as string | undefined)
}

async function writeAttendState(db: SupabaseClient, s: AttendState) {
  const { error } = await db.from('app_settings').upsert(
    { key: ATTEND_SETTING_KEY, value: JSON.stringify(s), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
}

export type Registered = { id: string; phone: string; attend?: string | null; attend_via?: string | null; attend_at?: string | null }

/** הנרשם לפי הנייד: קודם הנייד שנרשם, ואחר כך הנייד שממנו התקשר בהרשמה. */
export async function findRegistered(db: SupabaseClient, phone: string): Promise<Registered | null> {
  if (!MOBILE_RE.test(phone)) return null
  const own = await db.from(TABLE).select('id, phone, attend, attend_via, attend_at').eq('phone', phone).maybeSingle()
  if (own.data) return own.data as Registered
  const viaCaller = await db.from(TABLE).select('id, phone, attend, attend_via, attend_at').eq('caller_phone', phone).order('created_at', { ascending: true }).limit(1)
  return (viaCaller.data?.[0] as Registered | undefined) ?? null
}

/** שמירת התשובה. מחזיר false אם לא נמצא נרשם או שהשמירה נכשלה. */
export async function saveAttend(db: SupabaseClient, id: string, answer: 'yes' | 'no', via: AttendVia): Promise<boolean> {
  const now = new Date().toISOString()
  const { error } = await db.from(TABLE).update({ attend: answer, attend_at: now, attend_via: via, updated_at: now }).eq('id', id)
  if (error) console.error('[kenes/attend] שמירה נכשלה:', id, error.message)
  return !error
}

/** ההקלטה המלאה שאושרה (WAV 8kHz) כפי שהועלתה להודעה attend_msg. */
async function attendAudio(db: SupabaseClient): Promise<Uint8Array | null> {
  const { data } = await db.from('app_settings').select('value').eq('key', VOICES_SETTING_KEY).maybeSingle()
  const file = parseVoiceMap(data?.value as string | undefined).attend_msg
  if (!file) return null
  const dl = await db.storage.from(VOICES_BUCKET).download(`${VOICES_DIR}/${file}`)
  return dl.data ? new Uint8Array(await dl.data.arrayBuffer()) : null
}

/** גוף השליחה (בלי הקובץ). טהור, לבדיקות. */
export function attendCampaignFields(site: string, phones: string[], test: boolean): Record<string, string> | null {
  const cfg = getSystem('matchmakers')
  if (!cfg.secret) return null
  const action = `apiUrl-${webhookUrl(site, 'matchmakers', cfg.secret, ATTEND_EXT)}`
  return {
    phones: JSON.stringify(phones),
    title: test ? 'אישור השתתפות בכינוס (ניסיון)' : 'אישור השתתפות בכינוס',
    ...(cfg.callerId ? { callId: cfg.callerId } : {}),
    callLength: '60', dialRetries: '1', betweenRetries: '10',
    'keysAction-1': action,
    'keysAction-2': action,
  }
}

export type SendResult = { ok: true; phones: number } | { ok: false; error: string; status: number }

/**
 * שליחה: ניסיון למספר אחד, או לכל הנרשמים שעוד לא ענו (onlyUnanswered) / לכל הנרשמים.
 * שליחה לכולם פותחת את ההודעה גם בהתקשרות חזרה ומסמנת מי נכלל (attend_called_at).
 */
export async function sendAttend(
  db: SupabaseClient, site: string, opts: { testPhone?: string; onlyUnanswered?: boolean; by?: string },
): Promise<SendResult> {
  if (!getSystem('matchmakers').apiKey) return { ok: false, error: 'חסר מפתח API למערכת השדכנים', status: 500 }
  if (!accountConfig().outboundEnabled) return { ok: false, error: 'שיחות יוצאות כבויות (TECHNOLINE_OUTBOUND_ENABLED)', status: 409 }
  const audio = await attendAudio(db)
  if (!audio) return { ok: false, error: 'ההקלטה של אישור ההשתתפות לא הועלתה', status: 409 }

  let phones: string[]
  let ids: string[] = []
  if (opts.testPhone) {
    if (!MOBILE_RE.test(opts.testPhone)) return { ok: false, error: 'מספר נייד לא תקין', status: 400 }
    phones = [opts.testPhone]
  } else {
    let q = db.from(TABLE).select('id, phone, attend').limit(5000)
    if (opts.onlyUnanswered) q = q.eq('attend', '')
    const { data, error } = await q
    if (error) return { ok: false, error: 'שליפת הנרשמים נכשלה', status: 500 }
    const rows = (data ?? []) as Registered[]
    phones = [...new Set(rows.map((r) => r.phone).filter((p) => MOBILE_RE.test(p)))]
    ids = rows.map((r) => r.id)
  }
  if (!phones.length) return { ok: false, error: 'אין למי לשלוח', status: 400 }

  const fields = attendCampaignFields(site, phones, !!opts.testPhone)
  if (!fields) return { ok: false, error: 'חסר סוד למערכת השדכנים', status: 500 }
  const res = await campaignRunWithAudio('matchmakers', fields, { bytes: audio, name: 'kenes-attend.wav' })
  if (!res.ok) return { ok: false, error: res.error, status: 502 }

  const now = new Date().toISOString()
  const prev = await readAttendState(db)
  if (opts.testPhone) {
    await writeAttendState(db, { ...prev, testAt: now, testPhone: opts.testPhone })
  } else {
    for (let i = 0; i < ids.length; i += 200) {
      await db.from(TABLE).update({ attend_called_at: now }).in('id', ids.slice(i, i + 200))
    }
    await writeAttendState(db, { ...prev, open: true, sentAt: now, sentBy: opts.by, phones: phones.length })
  }
  return { ok: true, phones: phones.length }
}
