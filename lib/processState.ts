// ─────────────────────────────────────────────────────────────────────────────
// 🔴 23.12 — מצב אחד לכל התהליך, גם כשהקוד נארז פעמיים.
//
// Next אורז מודול משותף בנפרד לנתיבי ה-API (chunks/) ולדפים (chunks/ssr/), ולכן
// `let _cache` ברמת המודול הוא בפועל *שני* מטמונים. פסילה מתוך נתיב API לא הגיעה
// לכרטסת: דור שאושר הוצג "נדחה" עד שהעותק של הדפים פג (דויטש 032197733).
// ─────────────────────────────────────────────────────────────────────────────
export function processState<T extends object>(key: string, init: () => T): T {
  const store = globalThis as unknown as Record<symbol, T | undefined>
  const k = Symbol.for(`chasamsofer.${key}`)
  return (store[k] ??= init())
}
