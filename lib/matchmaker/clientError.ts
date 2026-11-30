// הודעת שגיאה ברורה לפורטל השדכנים, גם כשהתשובה לא הגיעה מהשרת שלנו
// (למשל חסימה של סינון בדרך) או שהגיעה בלי גוף JSON.
export function responseError(status: number, data: unknown): string {
  const msg = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined
  if (typeof msg === 'string' && msg.trim()) return msg
  if (status === 403 || status === 418) return 'הבקשה נחסמה בדרך (סינון האינטרנט או חומת ההגנה). נסו שוב, ואם זה חוזר פנו למשרד.'
  if (status === 429) return 'יותר מדי ניסיונות. נסו שוב מאוחר יותר.'
  if (status === 413) return 'הפרטים שנשלחו ארוכים מדי.'
  if (status >= 500) return `תקלה זמנית בשרת (${status}). נסו שוב בעוד רגע.`
  return `השליחה נכשלה (קוד ${status}). נסו שוב, ואם זה חוזר פנו למשרד.`
}
