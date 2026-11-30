// הודעת שגיאה מובנת לצוות כששליחה דרך Gmail נכשלת.
// invalid_grant = גוגל פסלה את אסימון החיבור השמור (פג, בוטל או שהסיסמה שונתה),
// וכל שליחה מהאתר תיכשל עד שמנהל יחבר את החשבון מחדש.
export const GMAIL_RECONNECT_MESSAGE =
  'החיבור לחשבון ה-Gmail של המשרד פג, ולכן אי אפשר לשלוח מיילים מהאתר. מנהל צריך לחבר אותו מחדש בכתובת chasamsofer.co.il/api/auth/gmail ואז לנסות שוב.'

export function isGmailAuthExpired(e: unknown): boolean {
  const err = e as { message?: unknown; response?: { data?: { error?: unknown } } } | null
  const text = [err?.message, err?.response?.data?.error].filter(v => typeof v === 'string').join(' ')
  return /invalid_grant|Gmail not connected/.test(text)
}

export function gmailErrorMessage(e: unknown, fallback: string): string {
  if (isGmailAuthExpired(e)) return GMAIL_RECONNECT_MESSAGE
  return e instanceof Error && e.message ? e.message : fallback
}
