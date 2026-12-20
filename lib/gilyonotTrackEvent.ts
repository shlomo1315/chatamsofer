import type { SupabaseClient } from '@supabase/supabase-js'
import { machineReason, parseUserAgent } from './newsletter/tracking'

// ─────────────────────────────────────────────────────────────────────────────
// רישום פתיחה, הקלקה או הורדה של גיליון (lib נפרד לנתיבים /api/gilyonot/o,c,d).
// כל אירוע נרשם ב-gilyonot_events עם תוכנת המייל והמכשיר. אירוע של מכונה
// (אפל שטוענת תמונות מראש, סורקי אבטחה, HEAD, הקלקה בתוך 2 דקות מהשליחה)
// נרשם ולא נספר. הכללים שתלויים בזמן השליחה נבדקים במסד: gilyonot_track_event.
// אם המיגרציה 20261220_gilyonot_true_opens עוד לא רצה: הרישום הישן, כדי לא לאבד פתיחות.
// ─────────────────────────────────────────────────────────────────────────────

export type GilyonEventKind = 'open' | 'click' | 'download'

export interface GilyonEventInput {
  token: string
  kind: GilyonEventKind
  ua: string | null
  method?: string
  link?: string | null
}

/** פרמטרי ה-RPC. טהור, כדי שאפשר לבדוק את הסיווג. */
export function gilyonEventParams(input: GilyonEventInput) {
  // הורדה היא לחיצה של אדם על כפתור, ולכן נבדקת כמו הקלקה (סורקים, HEAD)
  const machine = machineReason({ ua: input.ua, method: input.method, kind: input.kind === 'open' ? 'open' : 'click' })
  const info = parseUserAgent(input.ua)
  return {
    p_token: input.token, p_kind: input.kind, p_link: input.link ?? null, p_ua: input.ua ?? '',
    p_client: info.client, p_device: info.device, p_os: info.os,
    p_machine: !!machine, p_reason: machine,
  }
}

/** מחזיר את מזהה הגיליון (גם כשהאירוע של מכונה), או null כשהטוקן לא קיים. */
export async function recordGilyonEvent(db: SupabaseClient, input: GilyonEventInput): Promise<string | null> {
  const params = gilyonEventParams(input)
  const { data, error } = await db.rpc('gilyonot_track_event', params)
  if (!error) return (data as string | null) ?? null

  console.error('[gilyonot] gilyonot_track_event נכשל, רישום ישן:', error.message)
  // מכונה לא נספרת גם ברישום הישן. הורדה ממשיכה, כי הנתיב צריך את מזהה הגיליון כדי להגיש את הקובץ
  if (params.p_machine && input.kind !== 'download') return null
  const old = input.kind === 'click'
    ? await db.rpc('gilyonot_track_click', { p_token: input.token, p_url: input.link ?? '' })
    : await db.rpc('gilyonot_track', { p_token: input.token, p_kind: input.kind })
  if (old.error) console.error('[gilyonot] רישום נכשל:', old.error.message)
  return (old.data as string | null) ?? null
}
