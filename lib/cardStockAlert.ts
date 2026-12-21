import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { getAlertSettings } from '@/lib/cardStock'
import { lowStockEmail } from '@/lib/maternityStaticEmails'

// התראת "נשארו מעט כרטיסים במלאי". נשלחת כשהמלאי יורד לסף שהוגדר (ברירת מחדל 5) או פחות.
// כדי לא להציף — שולחים פעם אחת בכל "ירידה" מתחת לסף: סמן last_alerted_at_or_below נשמר
// ב-app_settings, ומתאפס ברגע שהמלאי חוזר מעל הסף (הוספת מלאי חדש).
// הנוסח עצמו ב-lib/maternityStaticEmails (lowStockEmail).

const STATE_KEY = 'card_stock_alert_state'

// זוכרים את הסף האחרון שכברהתרענו עליו (או null). כך מתריעים פעם אחת לכל חצייה של סף,
// וכשמוסיפים מלאי מעל כל הספים — מתאפס, וחצייה הבאה תתריע שוב.
async function readLastAlerted(admin: SupabaseClient): Promise<number | null> {
  const { data } = await admin.from('app_settings').select('value').eq('key', STATE_KEY).maybeSingle()
  if (data?.value) { try { const v = JSON.parse(data.value); return typeof v?.lastAlerted === 'number' ? v.lastAlerted : null } catch { /* ignore */ } }
  return null
}
async function writeLastAlerted(admin: SupabaseClient, lastAlerted: number | null): Promise<void> {
  await admin.from('app_settings').upsert(
    { key: STATE_KEY, value: JSON.stringify({ lastAlerted }), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  )
}

// נקרא אחרי כל ניכוי כרטיס. בודק אם המלאי חצה כלפי מטה סף כלשהו שעוד לא התרענו עליו.
export async function maybeSendLowStockAlert(admin: SupabaseClient, balance: number): Promise<void> {
  try {
    const { thresholds, emails } = await getAlertSettings(admin)
    // הסף הגבוה ביותר שהמלאי נמצא כעת ברמתו או מתחתיו (thresholds ממוין יורד)
    const crossed = thresholds.find(t => balance <= t)
    if (crossed == null) return                       // מעל כל הספים — אין התראה

    const last = await readLastAlerted(admin)
    // כבר התרענו על סף זה או על סף נמוך יותר (כלומר כבר עדכנו בירידה הזו) → לא שולחים שוב
    if (last != null && crossed >= last) return

    if (emails.length === 0) { await writeLastAlerted(admin, crossed); return }
    const { subject, html } = lowStockEmail(balance, crossed)
    for (const to of emails) await deliverMail(to, subject, html, undefined, mailFor('maternity'))
    await writeLastAlerted(admin, crossed)
  } catch (e) {
    console.error('[cardStockAlert] low stock alert failed:', e)
  }
}

// נקרא אחרי הוספת מלאי. אם המלאי חזר מעל כל הספים — מאפס כדי שחצייה הבאה תתריע שוב.
export async function resetAlertIfAboveThreshold(admin: SupabaseClient, balance: number): Promise<void> {
  try {
    const { thresholds } = await getAlertSettings(admin)
    const maxT = Math.max(...thresholds, 0)
    if (balance > maxT) await writeLastAlerted(admin, null)
  } catch { /* best-effort */ }
}
