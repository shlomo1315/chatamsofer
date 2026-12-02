// ─────────────────────────────────────────────────────────────────────────────
// שעות פעילות בטקסט עברי: "א׳–ה׳ 10:00–14:00".
//
// ⚠️ ב-RTL טווח שעות שלא מבודד מתהפך ומוצג "14:00–10:00". לכן כל טווח
// שעות נחתך לקטע נפרד שהתצוגה עוטפת ב-direction:ltr (ראו HolidayVoucherCard).
// ב-DB השדה hours הוא טקסט חופשי, אז חותכים לפי תבנית ולא לפי מבנה.
// ─────────────────────────────────────────────────────────────────────────────

export interface HoursPart { text: string; ltr: boolean }

const RANGE = /(\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2})/

export function splitHours(hours: string): HoursPart[] {
  return hours
    .split(RANGE)
    .filter(Boolean)
    .map(text => ({ text, ltr: RANGE.test(text) }))
}
