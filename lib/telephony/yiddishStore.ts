// מבנה השמירה של היידיש (app_settings → phone_yiddish). בלי תלויות, כדי שגם
// mainVoiceUpload יוכל לקרוא אותו בלי מעגל ייבוא.
//
// מפתח: "<מקור>:<מפתח הנוסח>" (למשל "menu:welcome"). המשפט בעברית לא נוגע כאן —
// הוא נשאר במקומו (הנוסחים של המרכזייה), וכאן נשמר רק מה שנוצר ממנו.

export const YIDDISH_KEY = 'phone_yiddish'

export type YiddishPart = { he: string; yi: string; hash: string }

export type YiddishEntry = {
  /** הנוסח העברי שממנו נוצר הקול. נוסח עברי שהשתנה מאז ⇒ הקול לא מושמע. */
  hebrew: string
  /** נוסח היידיש שממנו נוצר הקול (כולל המשתנים, למשל {digits}). */
  yiddish: string
  /** קטע עברי קבוע ⇒ קובץ הקול ביידיש שמחליף אותו (phone-voice/<hash>.wav). */
  parts: YiddishPart[]
  at: string
}

export type YiddishStore = Record<string, YiddishEntry>

export function parseYiddishStore(raw: unknown): YiddishStore {
  if (typeof raw !== 'string' || !raw) return {}
  try {
    const v = JSON.parse(raw) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: YiddishStore = {}
    for (const [k, e] of Object.entries(v as Record<string, Partial<YiddishEntry>>)) {
      if (!e || typeof e.hebrew !== 'string' || typeof e.yiddish !== 'string' || !Array.isArray(e.parts)) continue
      const parts = e.parts.filter((p): p is YiddishPart =>
        !!p && typeof p.he === 'string' && typeof p.yi === 'string' && typeof p.hash === 'string' && /^[a-f0-9]{16}$/.test(p.hash))
      out[k] = { hebrew: e.hebrew, yiddish: e.yiddish, parts, at: typeof e.at === 'string' ? e.at : '' }
    }
    return out
  } catch {
    return {}
  }
}

/** כל קובצי היידיש השמורים — להעלאה לשלוחות בטכנוליין. */
export const yiddishHashes = (store: YiddishStore): string[] =>
  [...new Set(Object.values(store).flatMap((e) => e.parts.map((p) => p.hash)))]
