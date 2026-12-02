// הבנקים בישראל לפי קוד בנק ישראל. הסניפים עצמם ב-lib/data/israelBankBranches.json
// (נוצר מהמאגר הרשמי "סניפי בנקים פיזיים" ב-data.gov.il, סניפים פעילים בלבד).
// בנק הדואר אינו במאגר הסניפים: מקלידים את מספר הסניף.

export interface IsraelBank { code: number; name: string }

export const ISRAEL_BANKS: IsraelBank[] = [
  { code: 12, name: 'בנק הפועלים' },
  { code: 10, name: 'בנק לאומי' },
  { code: 11, name: 'בנק דיסקונט' },
  { code: 20, name: 'בנק מזרחי טפחות' },
  { code: 31, name: 'הבנק הבינלאומי' },
  { code: 17, name: 'בנק מרכנתיל' },
  { code: 14, name: 'בנק אוצר החייל' },
  { code: 4, name: 'בנק יהב' },
  { code: 52, name: 'בנק פועלי אגודת ישראל' },
  { code: 46, name: 'בנק מסד' },
  { code: 54, name: 'בנק ירושלים' },
  { code: 26, name: 'יובנק' },
  { code: 18, name: 'וואן זירו - הבנק הדיגיטלי' },
  { code: 9, name: 'בנק הדואר' },
  { code: 22, name: 'סיטיבנק' },
  { code: 23, name: 'HSBC' },
  { code: 39, name: 'בנק המדינה של הודו (SBI)' },
]

/** סניף: [קוד, שם, עיר (כשאינה כלולה בשם)] */
export type BankBranch = [number, string, string?]

export const bankByCode = (code: string | number) => ISRAEL_BANKS.find(b => String(b.code) === String(code).trim())
export const bankLabel = (b: IsraelBank) => `${b.code} - ${b.name}`
export const branchLabel = (r: BankBranch) => `${r[0]} - ${r[1]}${r[2] ? `, ${r[2]}` : ''}`

// השוואה סלחנית: בלי גרשיים, מקפים ורווחים כפולים
export const normalizeBankText = (s: string) => s.replace(/["'״׳]/g, '').replace(/[-–־]/g, ' ').replace(/\s+/g, ' ').trim()
