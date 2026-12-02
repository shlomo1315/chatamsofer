// טעינת JSON עם ניסיון חוזר לכל כשל זמני (ניתוק או שגיאת שרת 5xx), ואחריו זורקת שגיאה בעברית.
// שגיאות 4xx מוחזרות מיד כשגיאה, כי ניסיון חוזר לא יעזור להן.
export const LOAD_FAILED_MESSAGE = 'טעינת הנתונים נכשלה. ייתכן שהחיבור לשרת נקטע לרגע.'

export async function fetchJsonRetry<T>(
  url: string,
  retries = 2,
  delayMs = 1000,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchFn(url, { cache: 'no-store' })
      if (res.ok) return (await res.json()) as T
      if (res.status < 500 || attempt >= retries) throw new Error(LOAD_FAILED_MESSAGE)
    } catch (e) {
      if (attempt >= retries || (e instanceof Error && e.message === LOAD_FAILED_MESSAGE)) {
        throw new Error(LOAD_FAILED_MESSAGE)
      }
    }
    await new Promise(r => setTimeout(r, delayMs))
  }
}
