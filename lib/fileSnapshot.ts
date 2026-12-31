// 🔴 31.12.2026: בקשת סיוע שהושלמה עד החתימה נפלה עם "אין חיבור לשרת", והשליחה לא הגיעה לשרת כלל.
// הדפדפן קורא קובץ שנבחר רק ברגע השליחה. אם בינתיים הקובץ נמחק, הועבר או שהכונן נותק,
// הדפדפן מבטל את כל השליחה (TypeError: Failed to fetch), וניסיון חוזר נופל שוב באותה צורה.
// לכן קוראים את הקובץ לזיכרון מיד בבחירה, ומי שהקובץ שלו לא נקרא יודע על כך במקום.

/** עותק של הקובץ בזיכרון, שאינו תלוי יותר בקובץ שבמחשב. null = לא ניתן לקרוא, או קובץ ריק. */
export async function snapshotFile(f: File): Promise<File | null> {
  try {
    const buf = await f.arrayBuffer()
    if (!buf.byteLength) return null
    return new File([buf], f.name, { type: f.type, lastModified: f.lastModified })
  } catch {
    return null
  }
}

export const unreadableFileMessage = (name: string) =>
  `לא הצלחנו לקרוא את הקובץ "${name}". שמרו אותו במחשב ובחרו אותו שוב.`

/** האם האתר עונה כרגע: מבדיל בין "אין אינטרנט" לבין שליחה שנעצרה בדרך. */
export async function siteReachable(doFetch: typeof fetch = fetch): Promise<boolean> {
  try {
    return (await doFetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(8000) })).ok
  } catch {
    return false
  }
}

export const sendFailedMessage = (reachable: boolean) => reachable
  ? 'השליחה נעצרה בדרך, אף שהאתר זמין. הפרטים נשארו בדף: לחצו שוב על כפתור השליחה. אם זה חוזר, נסו ממחשב או מחיבור אינטרנט אחר.'
  : 'אין כרגע חיבור לאינטרנט. הפרטים נשארו בדף: בדקו את החיבור ולחצו שוב על כפתור השליחה.'

/** רישום הכישלון ביומן השרת. בלי שמות קבצים ובלי פרטי המבקש. */
export function reportSendFailure(form: string, e: unknown, reachable: boolean, sizes: number[], doFetch: typeof fetch = fetch) {
  const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  const kb = Math.round(sizes.reduce((a, b) => a + b, 0) / 1024)
  void doFetch('/api/client-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: `send-failed ${form} · ${why} · reachable=${reachable} files=${sizes.length} kb=${kb}`, url: form }),
    keepalive: true,
  }).catch(() => {})
}

/** לשימוש ב-catch של שליחת טופס: בודק אם האתר זמין, רושם את הכישלון ומחזיר את ההודעה לפונה. */
export async function explainSendFailure(form: string, e: unknown, files: (File | null | undefined)[]): Promise<string> {
  const reachable = await siteReachable()
  reportSendFailure(form, e, reachable, files.flatMap(f => (f ? [f.size] : [])))
  return sendFailedMessage(reachable)
}
