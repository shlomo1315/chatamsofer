// ─────────────────────────────────────────────────────────────────────────────
// מה שנשמע בטלפון על מוקד — מקור אמת יחיד.
//
// 🔴 המתקשר צריך לדעת *לאן ללכת ומתי*, לא רק את שם המוקד. הכתובת והשעות
// כבר מוגדרות בטבלת המוקדים והן מה שמופיע בשובר — וזה בדיוק מה שצריך
// להישמע בקו, מאותו מקור.
//
// ⚠️ הפונקציה הזו משמשת גם את השלוחה וגם את התצוגה למנהל ("כך זה יישמע"),
// כדי שמה שהמנהל בודק יהיה מה שהמתקשר שומע. שני מימושים נפרדים היו
// נפרדים זה מזה בשקט ברגע שאחד מהם משתנה.
// ─────────────────────────────────────────────────────────────────────────────

export interface SpeakableCenter {
  city?: string | null
  name?: string | null
  address?: string | null
  hours?: string | null
}

/**
 * שם המוקד להקראה.
 *
 * ⚠️ פסיק ולא "·" (המפריד של centerLabel): המפריד הגרפי נועד למסך,
 * וב-TTS הוא נקרא כרעש או נבלע. פסיק מייצר הפסקה טבעית.
 *
 * ⚠️ עיר ששמה זהה לשם המוקד לא תיאמר פעמיים.
 */
export function spokenCenterName(c: SpeakableCenter | null | undefined): string {
  const city = (c?.city ?? '').trim()
  const name = (c?.name ?? '').trim()
  if (city && name && city !== name) return `${city}, ${name}`
  return name || city || ''
}

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 06.12 (חנוכה): בטלפון — ימים בשבוע ושעות בלבד, בלי התאריך העברי
// ("כ"ח וכ"ט כסלו"). השדה hours נשאר כפי שהוא (עם התאריכים) לשובר ולמייל.
// ─────────────────────────────────────────────────────────────────────────────

const MONTHS = 'תשרי|חשון|חשוון|כסלו|כסליו|טבת|שבט|אדר|ניסן|אייר|סיון|סיוון|תמוז|אלול'
// תאריך עברי: כ"ח · כ''ח · כ״ח · ל' · ל׳ · ט"ו — עם ו' החיבור אם יש.
const HEB_DAY = `ו?[א-ת]{1,2}(?:["״]|''|[׳'])[א-ת]?`

/** שעות הפתיחה בלי התאריכים העבריים — "שלישי ורביעי, משעה 13:00 עד 15:00". */
export function spokenWeekdayHours(hours: string | null | undefined): string {
  let s = String(hours ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return ''
  // רצף תאריכים + שם החודש ("כ"ח וכ"ט כסלו", "כ''ט ל' כסליו", "כ''ו וכ'ז כסליו")
  s = s.replace(new RegExp(`(?:${HEB_DAY}\\s*(?:ו|,|-)?\\s*)+(?:${MONTHS})`, 'g'), ' ')
  // שם חודש שנשאר לבד
  s = s.replace(new RegExp(`(^|\\s)(?:${MONTHS})(?=\\s|,|$)`, 'g'), ' ')
  // תאריך בודד בלי חודש, אחרי יום בשבוע ("שני ושלישי - כ''ז כ''ח ,")
  s = s.replace(new RegExp(`(^|\\s|-)(?:${HEB_DAY})(?=\\s|,|$|-)`, 'g'), ' ')
  s = s.replace(new RegExp(`(^|\\s|-)(?:${HEB_DAY})(?=\\s|,|$|-)`, 'g'), ' ')
  return s
    .replace(/\s*-\s*/g, ', ')
    .replace(/\s*,\s*(?:,\s*)+/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/\s+/g, ' ')
    .replace(/^[,\s]+|[,.\s]+$/g, '')
    .trim()
}

/**
 * 🔴 מקש 2 בשלב "החלוקה פתוחה": המוקד שהמשפחה משובצת אליו, הכתובת והימים בשבוע.
 * משפט אחד לכל מוקד — נוצר מראש בקול המוקלט (collectCenterSegments), ולכן חייב
 * להיות זהה תו בתו בשיחה ובהפקה.
 */
export function assignedCenterVars(c: SpeakableCenter | null | undefined): { center: string; address: string; hours: string } {
  return {
    center: spokenCenterName(c),
    address: (c?.address ?? '').replace(/\s+/g, ' ').trim() || 'תימסר בהמשך',
    hours: spokenWeekdayHours(c?.hours) || 'יימסרו בהמשך',
  }
}

/**
 * המשפט המלא: היכן המוקד ומתי הוא פתוח.
 *
 * ⚠️ כל חלק נוסף רק אם הוא קיים. משפט עם חור באמצע ("הכתובת היא , השעות")
 * נשמע כתקלה, ומוקד בלי כתובת הוא מצב אמיתי במערכת.
 *
 * ⚠️ נקודות בין החלקים — הן ההפסקה שמאפשרת לרשום כתובת תוך כדי שמיעה.
 */
export function spokenCenterDetails(c: SpeakableCenter | null | undefined): string {
  const parts: string[] = []
  const nm = spokenCenterName(c)
  if (nm) parts.push(nm)

  const address = (c?.address ?? '').trim()
  if (address) parts.push(`הכתובת: ${address}`)

  const hours = (c?.hours ?? '').trim()
  if (hours) parts.push(`שעות הפתיחה: ${hours}`)

  return parts.join('. ')
}
