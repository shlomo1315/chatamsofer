// ─────────────────────────────────────────────────────────────────────────────
// סטטוס מסירה של מיילי השובר — נשאל ישירות מ-Resend (06.12).
//
// ⚠️ ה-webhook של אירועי Resend אינו מגיע אלינו מאז 16.08 (הגדרה בלוח Resend),
// ולכן לא מסתמכים עליו: שואלים את Resend על כל הודעה (GET /emails/{id}).
// ⚠️ ברקע ובקצב מתון (~4 בשנייה) — מגבלת הקצב של Resend משותפת לשליחה.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'

/** last_event של Resend ⇒ הסטטוס שלנו. opened/clicked = נמסר (את הפתיחה מודדים בעצמנו). */
export function mapResendEvent(ev: string | null | undefined): string | null {
  switch (String(ev ?? '')) {
    case 'delivered': case 'opened': case 'clicked': return 'delivered'
    case 'bounced': return 'bounced'
    case 'complained': return 'complained'
    case 'delivery_delayed': return 'delayed'
    case 'failed': case 'canceled': return 'failed'
    case 'sent': case 'queued': case 'scheduled': return 'sent'
    default: return null
  }
}

const statusKey = (distId: string) => `holiday_voucher_status_job:${distId}`

export async function readStatusJob(db: SupabaseClient, distId: string) {
  const { data } = await db.from('app_settings').select('value').eq('key', statusKey(distId)).maybeSingle()
  try { return data?.value ? JSON.parse(String(data.value)) as { state: string; done: number; total: number; heartbeat: string } : null } catch { return null }
}

/** מתחיל רענון ברקע לכל ההודעות שעוד לא הגיעו לסטטוס סופי. */
export async function startStatusRefresh(db: SupabaseClient, distId: string): Promise<{ ok: boolean; total?: number; error?: string }> {
  const prev = await readStatusJob(db, distId)
  if (prev?.state === 'running' && Date.now() - Date.parse(prev.heartbeat) < 2 * 60_000) return { ok: false, error: 'רענון כבר רץ' }
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY חסר' }
  const { rows } = await fetchAllRows<{ id: string; voucher_mail_id: string }>((from, to) => db.from('distribution_recipients')
    .select('id, voucher_mail_id').eq('distribution_id', distId).not('voucher_mail_id', 'is', null)
    .in('voucher_mail_status', ['sent', 'delayed']).order('id').range(from, to))
  const write = (v: object) => db.from('app_settings').upsert({ key: statusKey(distId), value: JSON.stringify(v), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  const st = { state: 'running', done: 0, total: rows.length, heartbeat: new Date().toISOString() }
  await write(st)
  void (async () => {
    try {
      for (const r of rows) {
        try {
          const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(r.voucher_mail_id)}`, { headers: { Authorization: `Bearer ${apiKey}` } })
          if (res.status === 429) { await new Promise(x => setTimeout(x, 2000)); continue }
          if (res.ok) {
            const j = await res.json() as { last_event?: string }
            const s = mapResendEvent(j.last_event)
            if (s && s !== 'sent') {
              await db.from('distribution_recipients').update({ voucher_mail_status: s, voucher_mail_status_at: new Date().toISOString() }).eq('id', r.id)
            }
          }
        } catch { /* הודעה אחת שנכשלה אינה עוצרת את השאר */ }
        st.done++
        if (st.done % 50 === 0) { st.heartbeat = new Date().toISOString(); await write(st) }
        await new Promise(x => setTimeout(x, 250))
      }
      st.state = 'done'
    } catch { st.state = 'failed' }
    st.heartbeat = new Date().toISOString()
    await write(st)
    console.log(`[voucher-status] dist=${distId} ${st.state}: ${st.done}/${st.total}`)
  })()
  return { ok: true, total: rows.length }
}
