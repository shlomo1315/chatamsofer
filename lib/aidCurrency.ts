// 🔴 13.12.2026 (שלמה): הגורם המאשר עונה לפעמים בדולרים ("מאושר 1000$").
// המטבע נקבע מהתשובה ונשמר עם הסכום (financial_aid_requests.amount_currency),
// ומוצג בכל מקום — בכרטסת, ברשימה, באקסל ובמייל למבקש. ברירת המחדל: שקלים.

export type AidCurrency = 'ILS' | 'USD'

export const normCurrency = (v: unknown): AidCurrency => (String(v ?? '').toUpperCase() === 'USD' ? 'USD' : 'ILS')

/** דולר בתשובה ⇒ USD; שקל מפורש ⇒ ILS; אחרת null (לא צוין). */
export function detectCurrency(text: string | null | undefined): AidCurrency | null {
  const t = String(text ?? '')
  if (/\$|דולר|dollar|\busd\b/i.test(t)) return 'USD'
  if (/₪|ש"ח|ש״ח|שח\b|שקל|\bnis\b|\bils\b/i.test(t)) return 'ILS'
  return null
}

export const currencySymbol = (c: unknown) => (normCurrency(c) === 'USD' ? '$' : '₪')
export const currencyName = (c: unknown) => (normCurrency(c) === 'USD' ? 'דולר' : 'ש״ח')

/** "1,000 ₪" / "1,000 $" */
export function aidMoney(n: number | null | undefined, c?: unknown): string {
  return `${Math.round(Number(n ?? 0)).toLocaleString('en-US')} ${currencySymbol(c)}`
}
