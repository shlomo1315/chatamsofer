import { bankByCode } from '@/lib/israelBanks'

// פרטי חשבון הבנק בטופס בקשת הסיוע. נשמרים בתוך applicant_details.bank, בלי עמודות חדשות.
export interface AidBank {
  bankCode: string
  branchCode: string
  /** שם הסניף כפי שנבחר מהרשימה. ריק כשהוקלד מספר סניף שאינו ברשימה */
  branchName: string
  account: string
}

export const EMPTY_BANK: AidBank = { bankCode: '', branchCode: '', branchName: '', account: '' }

export type BankField = 'bank' | 'branch' | 'account'

export const BANK_REQUIRED_MSG = 'יש להשלים את פרטי חשבון הבנק: בנק, סניף ומספר חשבון.'

const digits = (v: string) => v.replace(/\D/g, '')

export function bankErrors(b: AidBank): Partial<Record<BankField, string>> {
  const bad: Partial<Record<BankField, string>> = {}
  if (!bankByCode(b.bankCode)) bad.bank = 'יש לבחור בנק מהרשימה.'
  if (!/^\d{1,3}$/.test(b.branchCode.trim())) bad.branch = b.bankCode ? 'יש לבחור סניף מהרשימה או להקליד את מספרו.' : 'יש לבחור קודם בנק.'
  if (!/^\d{4,13}$/.test(digits(b.account))) bad.account = 'מספר החשבון צריך להכיל 4 עד 13 ספרות.'
  return bad
}

// נקרא בשרת מהטופס (JSON). שם הבנק נקבע לפי הקוד ולא לפי מה שנשלח.
export function parseBank(raw: string): (AidBank & { bankName: string }) | null {
  let o: Record<string, unknown> = {}
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') o = j as Record<string, unknown> } catch { /* ריק */ }
  const b: AidBank = {
    bankCode: String(o.bankCode ?? '').trim().slice(0, 3),
    // בלי חיתוך לשלוש ספרות: "5321" צריך להידחות, לא להפוך לסניף 532
    branchCode: digits(String(o.branchCode ?? '')).slice(0, 10),
    branchName: String(o.branchName ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    account: digits(String(o.account ?? '')).slice(0, 20),
  }
  if (Object.keys(bankErrors(b)).length) return null
  return { ...b, bankName: bankByCode(b.bankCode)!.name }
}
