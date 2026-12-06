// ─────────────────────────────────────────────────────────────────────────────
// כתובת מייל להקראה בטלפון — מוסתרת: שלושת התווים הראשונים והדומיין בלבד.
// "4363773@gmail.com" ⇒ "4, 3, 6, ומסתיימת ב: שטרודל, ג'ימייל נקודה קום"
//
// 🔴 לעולם לא הכתובת המלאה: הת"ז אינה סוד, וכל מי שמקיש אותה שומע את ההקראה.
// ─────────────────────────────────────────────────────────────────────────────

const LETTERS: Record<string, string> = {
  a: 'אֵיי', b: 'בִּי', c: 'סִי', d: 'דִי', e: 'אִי', f: 'אֶף', g: "ג'ִי", h: "אֵייץ'", i: 'אַיי', j: "ג'ֵיי",
  k: 'קֵיי', l: 'אֶל', m: 'אֶם', n: 'אֶן', o: 'אוֹ', p: 'פִּי', q: 'קְיוּ', r: 'אַר', s: 'אֶס', t: 'טִי',
  u: 'יוּ', v: 'וִי', w: 'דַאבֶּל יוּ', x: 'אֶקְס', y: 'וַוי', z: 'זֶד',
}
const SYMBOLS: Record<string, string> = { '.': 'נקודה', '_': 'קו תחתון', '-': 'מקף', '+': 'פלוס' }

/** דומיינים נפוצים — מילה שנשמעת טבעית במקום איות. */
const DOMAINS: Record<string, string> = {
  'gmail.com': "ג'ימייל נקודה קום",
  'yahoo.com': 'יאהו נקודה קום',
  'hotmail.com': 'הוטמייל נקודה קום',
  'outlook.com': 'אאוטלוק נקודה קום',
  'walla.co.il': 'וואלה נקודה קו נקודה איל',
  'walla.com': 'וואלה נקודה קום',
  'netvision.net.il': 'נטוויז\'ן נקודה נט נקודה איל',
  'bezeqint.net': 'בזקינט נקודה נט',
  'icloud.com': 'איי קלאוד נקודה קום',
}

const spellChar = (ch: string) => {
  const c = ch.toLowerCase()
  if (/\d/.test(c)) return c
  return LETTERS[c] ?? SYMBOLS[c] ?? c
}

/** דומיין שאינו ברשימה: מילים כפי שהן, "נקודה" בין החלקים. */
const spokenDomain = (domain: string) =>
  DOMAINS[domain] ?? domain.split('.').filter(Boolean).join(' נקודה ')

/** תחילת הכתובת והדומיין להקראה, או null כשאין כתובת תקינה. */
export function spokenEmailHint(email: string | null | undefined): string | null {
  const e = String(email ?? '').trim().toLowerCase()
  const at = e.indexOf('@')
  if (at < 1 || at === e.length - 1) return null
  const local = e.slice(0, at)
  const domain = e.slice(at + 1)
  const head = [...local.slice(0, 3)].map(spellChar).join(', ')
  return `${head}, ומסתיימת ב: שטרודל, ${spokenDomain(domain)}`
}
