// ─────────────────────────────────────────────────────────────────────────────
// רישום הודעות יוצאות: שיחות (שורה לכל מספר) ומיילים ששליחתם נכשלה.
//
// 🔴 (26.12) שמרלר שאל אם משפחה קיבלה שיחה בזמנה, ולא היה איך לדעת: בצינתוק
// לכל הנרשמים נשמר רק מספר השיחות הכולל.
//
// ⚠️ קוד אימות לעולם אינו נרשם: ל-kind 'code' אין body.
// ⚠️ הרישום אינו חוסם ואינו זורק. כשל בו לא עוצר שיחה או מייל.
// ─────────────────────────────────────────────────────────────────────────────
import { createClient } from '@supabase/supabase-js'

export const OUTGOING_TABLE = 'outgoing_messages'
export type CallKind = 'voice' | 'recording' | 'ring' | 'code' | 'call'

export interface OutgoingRow {
  channel: 'call' | 'email'
  address: string
  kind: CallKind | 'email'
  body: string | null
  ok: boolean
  error: string | null
  source: string | null
}

/** מספר בצורה מקומית, כמו ב-telephony/client, אך בלי לפסול: גם מספר שגוי שנוסה נרשם. */
export function callAddress(raw: string): string {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^(00)?972/, '')
  return d && !d.startsWith('0') ? `0${d}` : d
}

export function callRows(input: {
  phones: unknown; kind: CallKind; body?: string | null; ok: boolean; error?: string | null; source?: string | null
}): OutgoingRow[] {
  const list = Array.isArray(input.phones) ? input.phones : []
  const phones = [...new Set(list.map(p => callAddress(String(p))).filter(Boolean))]
  return phones.map(address => ({
    channel: 'call', address, kind: input.kind,
    body: input.kind === 'code' ? null : (input.body?.trim().slice(0, 1000) || null),
    ok: input.ok, error: input.ok ? null : (input.error ?? null), source: input.source ?? null,
  }))
}

/** שדה phones כפי שנשלח לטכנוליין: מערך, או JSON של מערך (שליחה עם קובץ שמע). */
export function phonesOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String)
  if (typeof v !== 'string') return []
  try { const p = JSON.parse(v); return Array.isArray(p) ? p.map(String) : [] } catch { return [] }
}

export async function logOutgoing(rows: OutgoingRow[]): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!rows.length || !url || !key) return
  try {
    const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from(OUTGOING_TABLE).insert(rows.slice(i, i + 500))
      if (error) { console.error('[outgoing-log]', error.message); return }
    }
  } catch (e) {
    console.error('[outgoing-log]', e instanceof Error ? e.message : e)
  }
}
