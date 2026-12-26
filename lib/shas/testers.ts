// הוספת ת"ז בודק בקישור פרטי (27.12, שלמה): נדרים מוסיפים בעצמם את הת"ז שלהם לבדיקת הטופס, בלי לחכות לנו.
// 🔴 בקוד נשמר רק hash של המפתח; המפתח עצמו נמצא רק בקישור שנשלח לנדרים. החלפת ה-hash מבטלת את הקישור.
// 🔴 הקישור רק מוסיף ת"ז, ורק כשהחלוקה סגורה לציבור. הוא לא מציג את הרשימה, לא מוחק ולא משנה "פתוח לציבור".
import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeEqual } from '@/lib/svix'
import { SETTINGS_KEY, cleanIdNumber, isAllowed, parseSettings } from './data'

const LINK_KEY_HASH = 'cbff1e3c6dbdbb6e2ab4ce4430ff0e3b86bd8ce1a258f0c70ec257714bc0e3b4'
export const MAX_LINK_TESTERS = 50

export const isTesterLinkKey = (key: unknown, hash = LINK_KEY_HASH): boolean =>
  typeof key === 'string' && key.length > 0 && safeEqual(createHash('sha256').update(key).digest('hex'), hash)

export type AddTesterResult = 'added' | 'exists' | 'invalid' | 'open' | 'full' | 'error'

export async function addTester(db: SupabaseClient, rawId: unknown): Promise<AddTesterResult> {
  const id = cleanIdNumber(rawId)
  if (!id) return 'invalid'
  for (let i = 0; i < 3; i++) {
    const { data, error } = await db.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
    if (error) return 'error'
    const settings = parseSettings(data?.value)
    if (settings.open) return 'open'
    if (isAllowed(settings, { idNumber: id })) return 'exists'
    if (settings.testers.length >= MAX_LINK_TESTERS) return 'full'
    // ⚠️ רק אם הערך לא השתנה מאז הקריאה: אחרת היינו דורסים פתיחה לציבור או עריכה שנעשו באותו רגע
    const row = { value: JSON.stringify({ ...settings, testers: [...settings.testers, id] }), updated_at: new Date().toISOString() }
    if (!data) {
      // עוד אין שורת הגדרות. אם מישהו יצר אותה בינתיים ההוספה נכשלת, וקוראים שוב
      const { error: e1 } = await db.from('app_settings').insert({ key: SETTINGS_KEY, ...row })
      if (!e1) return 'added'
      continue
    }
    const { data: saved, error: e2 } = await db.from('app_settings')
      .update(row)
      .eq('key', SETTINGS_KEY).eq('value', data.value).select('key')
    if (e2) return 'error'
    if (saved?.length) return 'added'
  }
  return 'error'
}
