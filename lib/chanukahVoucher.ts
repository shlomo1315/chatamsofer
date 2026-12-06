// ─────────────────────────────────────────────────────────────────────────────
// שובר חנוכה — "כרטיס יוקרתי" בשחור-לבן (אושר במוקאפ 02.12.2026).
//
// 🔴 נבדל משובר היולדות (כחול-זהב, פס כותרת) ומשובר תשרי (ירוק, מסגרת
// מקווקוות) גם בלי צבע: גוש שחור עם "חנוכה" ענקי, חנוכייה, טבלת פרטים
// בקו כפול וספח לגזירה. שחור-לבן בלבד ⇒ אותו שובר להדפסה, למייל ולפקס.
//
// ⚠️ התוכן זהה לשובר החגים (lib/holidayVoucher.ts): אזהרת הימים והשעות,
// חובת ההדפסה, "רק במוקד זה" והוראות ההפעלה. שינוי העיצוב לא מוריד אף
// הנחיה. תעודת זהות **אינה** נדרשת — ולכן אינה מוזכרת.
// ─────────────────────────────────────────────────────────────────────────────

import { PDFDocument, LineCapStyle, rgb, type RGB } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { HEEBO_TTF_B64 } from './assets/heeboFont'
import { W, H, type Ctx, hebrewDate, loadLogo, logoBox, isoNum } from './maternityVoucher'
import type { HolidayVoucherData } from './holidayVoucher'

const BLACK = rgb(0, 0, 0)
const WHITE = rgb(1, 1, 1)

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 06.12: שתי גרסאות מאותו קוד — שחור-לבן (להדפסה ולפקס) וצבעונית (כחול
// עמוק וזהב על רקע שמנת). הפריסה והתוכן זהים; רק ערכת הצבעים מתחלפת.
// ⚠️ P נקבעת בתחילת הציור (אחרי כל ה-await), והציור עצמו סינכרוני — שתי
// הפקות במקביל אינן מערבבות ערכות.
// ─────────────────────────────────────────────────────────────────────────────
export interface ChanukahPalette {
  ink: RGB; frame: RGB; block: RGB; onBlock: RGB; blockLine: RGB; headline: RGB
  menorah: RGB; accent: RGB; paper: RGB | null; cornerFill: RGB
}
const BW: ChanukahPalette = {
  ink: BLACK, frame: BLACK, block: BLACK, onBlock: WHITE, blockLine: WHITE, headline: WHITE,
  menorah: WHITE, accent: BLACK, paper: null, cornerFill: WHITE,
}
const NAVY = rgb(0.067, 0.145, 0.318)
const GOLD = rgb(0.80, 0.62, 0.24)
const COLOR: ChanukahPalette = {
  ink: rgb(0.09, 0.13, 0.24), frame: GOLD, block: NAVY, onBlock: WHITE, blockLine: GOLD, headline: rgb(0.98, 0.86, 0.55),
  menorah: GOLD, accent: GOLD, paper: rgb(1, 0.985, 0.95), cornerFill: rgb(1, 0.985, 0.95),
}
let P: ChanukahPalette = BW

/** האם החלוקה היא חלוקת חנוכה (לפי השם: "חנוכה" / "חלוקת חנוכה תשפ״ז"). */
export function isChanukahDistribution(name?: string | null): boolean {
  return /חנוכה/.test(String(name ?? ''))
}

export const CHANUKAH_TEXTS = {
  kicker: 'שובר מענק',
  headline: 'חנוכה',
  intro: 'שובר זה מזכה את המשפחה בקבלת כרטיס מענק חנוכה, במוקד החלוקה הרשום מטה בלבד.',
  footer: 'בברכת חנוכה שמח · איגוד הצאצאים שעל ידי היכל החתם סופר',
  centerTitle: 'מוקד החלוקה שלכם',
  centerOnly: 'האיסוף אך ורק במוקד זה — לא ניתן לאסוף במוקד אחר',
  timesStrict: [
    'בשום אופן אין לבוא בימים ושעות אחרות!',
    'הדבר פוגע במשפחות המוקדים שפתחו את ביתם וליבם עבורכם בהתנדבות.',
    'בסיום ימי החלוקה יבוטלו הכרטיסים שלא נאספו,',
    'ולא תהיה שום אפשרות לאוספם לאחר מכן!',
  ],
  rules: [
    { n: 'א׳', t: 'חובה להדפיס את השובר ולהציגו במוקד. ללא השובר לא ניתן לאסוף את הכרטיס.' },
    { n: 'ב׳', t: 'מגיעים רק למוקד הרשום, ורק בימים ובשעות שנקבעו לו.' },
    { n: 'ג׳', t: 'לאחר קבלת הכרטיס חובה להפעילו בטלפון 02-376-6363 שלוחה 1' },
    { n: 'ד׳', t: 'הזיהוי אוטומטי לפי הטלפון — ההפעלה רק מהמספרים הרשומים.' },
  ],
  stub: 'ספח · נשאר במוקד',
}

// ── מידות (נקודות PDF). top = מרחק מראש הדף. ──
const MX = 36
const CW = W - MX * 2
const yOf = (top: number) => H - top

// ── עזרי טקסט ──
/**
 * 🔴 טקסט בלי אות עברית (סכום, טלפון, שעה) מצויר כמו שהוא.
 * ⚠️ isoNum הפך מספר שעומד לבדו: "250 ₪" יצא "052" וטלפון יצא "0000000-20".
 */
const vis = (s: string) => (/[֐-׿]/.test(s) ? isoNum(s) : s)
function textW(c: Ctx, s: string, size: number) {
  return c.font.widthOfTextAtSize(vis(s), size)
}
/** טקסט; align: נקודת העיגון x היא קצה ימין / מרכז / קצה שמאל. weight = עובי מדומה. */
function txt(c: Ctx, s: string, x: number, top: number, size: number,
  { align = 'right', color = P.ink, weight = 0 }: { align?: 'right' | 'center' | 'left'; color?: RGB; weight?: number } = {}) {
  const t = vis(s)
  const w = c.font.widthOfTextAtSize(t, size)
  const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
  const y = yOf(top) - size * 0.78 // top = ראש האותיות
  // ⚠️ Heebo מוטמע במשקל אחד: הדגשה = ציור חוזר בהיסטים זעירים.
  const steps = Math.max(0, Math.round(weight / 0.3))
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      c.page.drawText(t, { x: x0 + i * 0.3, y: y - j * 0.3, size, font: c.font, color })
    }
  }
}
/** כתובית במרווח רחב בין האותיות. */
const spaced = (s: string) => s.split(' ').map(w => w.split('').join(' ')).join('   ')

/** גלישת שורות לפי רוחב. */
function wrap(c: Ctx, s: string, size: number, maxW: number): string[] {
  const out: string[] = []
  let line = ''
  // ⚠️ פיצול ברווח רגיל בלבד: רווח קשיח ( ) מחבר "שלוחה 1" לשורה אחת.
  for (const word of s.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (line && textW(c, next, size) > maxW) { out.push(line); line = word } else line = next
  }
  if (line) out.push(line)
  // ⚠️ הרווח הקשיח רק מדביק בזמן הגלישה; בציור הוא שבר את הכיווניות
  // ("1 שלוחה 02-376-6363"), ולכן מוחזר לרווח רגיל.
  return out.map(l => l.replace(/ /g, ' '))
}
/** מקטין גופן עד שהטקסט נכנס לרוחב. */
function fit(c: Ctx, s: string, size: number, maxW: number, min = 8) {
  let z = size
  while (z > min && textW(c, s, z) > maxW) z -= 0.5
  return z
}

function rect(c: Ctx, x: number, top: number, w: number, h: number,
  o: { fill?: RGB; border?: RGB; bw?: number } = {}) {
  c.page.drawRectangle({
    x, y: yOf(top + h), width: w, height: h,
    ...(o.fill ? { color: o.fill } : {}),
    ...(o.border ? { borderColor: o.border, borderWidth: o.bw ?? 1 } : {}),
  })
}
/** מסגרת בקו כפול: קו ראשי + קו שערה במרחק gap מבחוץ. */
function doubleFrame(c: Ctx, x: number, top: number, w: number, h: number, bw = 1.8, gap = 3.2) {
  rect(c, x, top, w, h, { border: P.ink, bw })
  rect(c, x - gap, top - gap, w + gap * 2, h + gap * 2, { border: P.accent, bw: 0.55 })
}
function hline(c: Ctx, x1: number, x2: number, top: number, thickness = 0.6, dash?: number[]) {
  c.page.drawLine({ start: { x: x1, y: yOf(top) }, end: { x: x2, y: yOf(top) }, thickness, color: P.ink, ...(dash ? { dashArray: dash } : {}) })
}
function diamond(c: Ctx, cx: number, ctop: number, r: number, fill: RGB, border?: RGB) {
  c.page.drawSvgPath(`M0 ${-r} L${r} 0 L0 ${r} L${-r} 0 Z`, {
    x: cx, y: yOf(ctop), color: fill, ...(border ? { borderColor: border, borderWidth: 1 } : {}),
  })
}

/**
 * 🔴 החנוכייה: שמונה קנים בקשתות מעוגלות, שמונה הנרות בשורה אחת בגובה
 * שווה, והשמש מוגבה באמצע. (אושרה במוקאפ — אין להחליפה בצורה אחרת.)
 * הקואורדינטות ב-viewBox של 200×150, y כלפי מטה (כמו SVG).
 */
export function drawMenorah(c: Ctx, x: number, top: number, width: number, color: RGB) {
  const s = width / 200
  const T = 62, cx = 100, sh = 34
  const at = { x, y: yOf(top), scale: s }
  for (const d of [20, 40, 60, 80]) {
    c.page.drawSvgPath(`M${cx - d} ${T} A${d} ${(d * 0.62).toFixed(1)} 0 0 0 ${cx + d} ${T}`,
      { ...at, borderColor: color, borderWidth: 3.4, borderLineCap: LineCapStyle.Round })
  }
  c.page.drawSvgPath(`M${cx} ${sh} V124`, { ...at, borderColor: color, borderWidth: 3.4, borderLineCap: LineCapStyle.Round })
  const cup = (px: number, py: number) => `M${px - 6} ${py - 1} Q${px} ${py + 7} ${px + 6} ${py - 1} Z`
  const flame = (px: number, py: number) =>
    `M${px} ${py} C${px + 5.5} ${py + 8} ${px + 5.5} ${py + 14} ${px} ${py + 16} C${px - 5.5} ${py + 14} ${px - 5.5} ${py + 8} ${px} ${py} Z`
  for (const px of [20, 40, 60, 80, 120, 140, 160, 180]) {
    c.page.drawSvgPath(cup(px, T), { ...at, color })
    c.page.drawSvgPath(flame(px, T - 22), { ...at, color })
  }
  c.page.drawSvgPath(cup(cx, sh), { ...at, color })
  c.page.drawSvgPath(flame(cx, sh - 22), { ...at, color })
  for (const k of [T + 14, T + 38]) {
    c.page.drawSvgPath(`M${cx - 3.6} ${k} A3.6 3.6 0 1 0 ${cx + 3.6} ${k} A3.6 3.6 0 1 0 ${cx - 3.6} ${k} Z`, { ...at, color })
  }
  c.page.drawSvgPath(`M${cx - 30} 142 Q${cx - 30} 124 ${cx} 122 Q${cx + 30} 124 ${cx + 30} 142 Z`, { ...at, color })
  c.page.drawSvgPath(`M${cx - 38} 141 H${cx + 38} V146 H${cx - 38} Z`, { ...at, color })
}

/** ⚠️ ה-top האחרון שנוצל — נחשף לבדיקות (גלישה מתחתית המסגרת). */
export let lastChanukahBottom = 0
/** המסגרת הפנימית של הדף — התוכן חייב להסתיים מעליה. */
export const CHANUKAH_BOTTOM_LIMIT = H - 24

/** בונה שובר חנוכה יחיד. */
export async function buildChanukahVoucher(data: HolidayVoucherData, opts: { color?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(Buffer.from(HEEBO_TTF_B64, 'base64'), { subset: true })
  const page = doc.addPage([W, H])
  const logoBuf = loadLogo()
  const logo = logoBuf ? await doc.embedPng(logoBuf).catch(() => null) : null
  const c: Ctx = { page, font, logo }
  P = opts.color ? COLOR : BW
  const R = W - MX // קצה ימין של התוכן

  // ── מסגרת הדף: קו עבה + קו שערה, יהלום בכל פינה ──
  if (P.paper) rect(c, 0, 0, W, H, { fill: P.paper })
  rect(c, 15.5, 15.5, W - 31, H - 31, { border: P.frame, bw: 1.9 })
  rect(c, 20, 20, W - 40, H - 40, { border: P.frame, bw: 0.55 })
  for (const [dx, dt] of [[15.5, 15.5], [W - 15.5, 15.5], [15.5, H - 15.5], [W - 15.5, H - 15.5]]) {
    diamond(c, dx, dt, 7, P.cornerFill, P.frame)
  }

  // ── הגוש השחור ──
  const hTop = 37, hH = 112
  rect(c, MX, hTop, CW, hH, { fill: P.block })
  rect(c, MX + 6, hTop + 6, CW - 12, hH - 12, { border: P.blockLine, bw: 0.6 })
  txt(c, 'בס"ד', R - 14, hTop + 11, 8.5, { color: P.onBlock })
  const kick = spaced(CHANUKAH_TEXTS.kicker)
  txt(c, kick, R - 25, hTop + 24, 9.5, { color: P.onBlock })
  c.page.drawLine({ start: { x: R - 25 - textW(c, kick, 9.5) - 36, y: yOf(hTop + 28.5) }, end: { x: R - 25 - textW(c, kick, 9.5) - 8, y: yOf(hTop + 28.5) }, thickness: 0.6, color: P.blockLine })
  txt(c, CHANUKAH_TEXTS.headline, R - 25, hTop + 36, 62, { color: P.headline, weight: 1.5 })
  const subLine = [data.distributionName, 'איגוד הצאצאים'].filter(Boolean).join(' · ')
  txt(c, subLine, R - 25, hTop + 96, fit(c, subLine, 10.5, 250), { color: P.onBlock })
  // לוגו באריח לבן עם מסגרת שערה
  const tile = 78
  const tileX = MX + 22, tileTop = hTop + (hH - tile) / 2
  rect(c, tileX - 3.5, tileTop - 3.5, tile + 7, tile + 7, { border: P.blockLine, bw: 0.6 })
  rect(c, tileX, tileTop, tile, tile, { fill: WHITE })
  if (c.logo) {
    const box = logoBox(c.logo, tile * 0.86)
    const bw = Math.min(box.width, tile * 0.86)
    const bh = box.height * (bw / box.width)
    c.page.drawImage(c.logo, { x: tileX + (tile - bw) / 2, y: yOf(tileTop + (tile + bh) / 2), width: bw, height: bh })
  }
  drawMenorah(c, tileX + tile + 18, hTop + 14, 128, P.menorah)

  // ── שם המשפחה + הסכום ──
  let top = hTop + hH + 24
  txt(c, spaced('לכבוד'), R, top, 8.5)
  const amtW = 128, amtH = 52
  const famMax = CW - amtW - 30
  txt(c, data.familyName, R, top + 14, fit(c, data.familyName, 30, famMax, 16), { weight: 0.9 })
  if (data.amount != null) {
    const ax = MX + 4, aTop = top - 4
    doubleFrame(c, ax, aTop, amtW, amtH, 2.6, 3.4)
    txt(c, spaced('סכום המענק'), ax + amtW / 2, aTop + 7, 7.5, { align: 'center' })
    // סדר חזותי משמאל לימין: ₪ ואז הסכום (כמו במוקאפ).
    const amt = `₪ ${data.amount.toLocaleString('he-IL')}`
    txt(c, amt, ax + amtW / 2, aTop + 19, fit(c, amt, 30, amtW - 16), { align: 'center', weight: 1.2 })
  }
  top += 66

  // ── מפריד מעוטר ──
  hline(c, MX, W / 2 - 22, top, 0.6)
  hline(c, W / 2 + 22, R, top, 0.6)
  diamond(c, W / 2, top, 3.2, P.accent)
  for (const dx of [-10, 10]) {
    c.page.drawCircle({ x: W / 2 + dx, y: yOf(top), size: 1.5, color: P.accent })
  }
  hline(c, W / 2 - 18, W / 2 - 13, top, 0.6)
  hline(c, W / 2 + 13, W / 2 + 18, top, 0.6)
  top += 12

  // ── פתיח ──
  for (const ln of wrap(c, CHANUKAH_TEXTS.intro, 12, CW - 40)) {
    txt(c, ln, W / 2, top, 12, { align: 'center' })
    top += 17
  }
  top += 8

  // ── טבלת הפרטים (קו כפול) ──
  const tX = MX + 3, tW = CW - 6, tTop = top
  const centerH = 72
  rect(c, tX, tTop, tW, centerH, { fill: P.block })
  txt(c, spaced(CHANUKAH_TEXTS.centerTitle), W / 2, tTop + 9, 7.5, { align: 'center', color: P.onBlock })
  txt(c, data.centerLabel, W / 2, tTop + 22, fit(c, data.centerLabel, 22, tW - 30, 12), { align: 'center', color: P.onBlock, weight: 1 })
  // 🔴 "רק כאן" צמוד לשם המוקד — במבט אחד.
  c.page.drawLine({ start: { x: tX + 70, y: yOf(tTop + 51) }, end: { x: tX + tW - 70, y: yOf(tTop + 51) }, thickness: 0.4, color: P.blockLine })
  txt(c, CHANUKAH_TEXTS.centerOnly, W / 2, tTop + 56, 9.5, { align: 'center', color: P.onBlock })

  const cell = (label: string, value: string, xr: number, ctop: number, maxW: number) => {
    txt(c, spaced(label), xr - 14, ctop + 9, 7.5)
    txt(c, value || '—', xr - 14, ctop + 22, fit(c, value || '—', 13.5, maxW - 28, 9), { weight: 0.3 })
  }
  const rowH = 46
  let rTop = tTop + centerH
  // שורה רחבה: כתובת המוקד.
  // ⚠️ טלפון המוקד הוסר מהשובר בכוונה (06.12, לבקשת המשרד) — שלא יתקשרו לבתי המוקדים.
  cell('כתובת המוקד', data.centerAddress ?? '', tX + tW, rTop, tW)
  rTop += rowH
  hline(c, tX, tX + tW, rTop, 0.6)
  // שורה רחבה: ימים ושעות
  cell('ימי החלוקה ושעות הפתיחה', data.centerHours ?? '', tX + tW, rTop, tW)
  rTop += rowH
  hline(c, tX, tX + tW, rTop, 0.6)
  // שורה רחבה: הטלפונים להפעלה
  // ⚠️ המספרים מצוירים ב-drawText ישירות: ההקשר העברי היה הופך את סדרם.
  txt(c, spaced('הכרטיס יופעל רק מהטלפונים הרשומים'), tX + tW - 14, rTop + 9, 7.5)
  const phones = [...new Set((data.phones ?? []).map(p => String(p ?? '').trim()).filter(Boolean))]
  const joined = phones.length ? [...phones].reverse().join('   ·   ') : '—'
  const pz = Math.min(13.5, fit(c, joined, 13.5, tW - 28, 9))
  const pw = c.font.widthOfTextAtSize(joined, pz)
  for (const o of [0, 0.3]) c.page.drawText(joined, { x: tX + tW - 14 - pw + o, y: yOf(rTop + 22) - pz * 0.78, size: pz, font: c.font, color: P.ink })
  rTop += rowH
  doubleFrame(c, tX, tTop, tW, rTop - tTop, 1.8, 3.2)
  top = rTop + 16

  // ── אזהרת הימים והשעות — מיד אחרי פרטי המוקד ──
  const aLines = CHANUKAH_TEXTS.timesStrict
  const aH = aLines.length * 15 + 16
  doubleFrame(c, tX, top, tW, aH, 1.4, 3)
  diamond(c, tX + tW / 2, top, 4.5, P.cornerFill, P.accent)
  let aT = top + 9
  aLines.forEach((ln, i) => {
    txt(c, ln, W / 2, aT, 11, { align: 'center', weight: i === 0 || i === aLines.length - 1 ? 0.6 : 0.3 })
    aT += 15
  })
  top += aH + 18

  // ── ההוראות: ארבע עמודות, סימן שחור מעל כל אחת ──
  const gap = 12
  const colW = (CW - gap * 3) / 4
  let rulesBottom = top
  CHANUKAH_TEXTS.rules.forEach((r, i) => {
    const xr = R - i * (colW + gap)
    hline(c, xr - colW, xr, top, 0.6)
    rect(c, xr - 24, top - 2.3, 24, 4.6, { fill: P.accent })
    txt(c, r.n, xr, top + 8, 9, { weight: 0.6 })
    let lt = top + 21
    for (const ln of wrap(c, r.t, 9.5, colW)) { txt(c, ln, xr, lt, 9.5); lt += 13 }
    rulesBottom = Math.max(rulesBottom, lt)
  })
  top = rulesBottom + 10

  // ── שורת הסיום — מוצמדת לתחתית הדף ──
  // ⚠️ הספח ("נשאר במוקד") הוסר בכוונה (06.12, לבקשת המשרד).
  const footTop = H - 44
  // אם התוכן מעל ארוך מדי — שורת הסיום יורדת ולא נדרסת.
  const shift = Math.max(0, top - footTop)

  const foot = `${CHANUKAH_TEXTS.footer} · ${hebrewDate(new Date())}`
  txt(c, foot, W / 2, footTop + shift, fit(c, foot, 9, CW), { align: 'center' })
  lastChanukahBottom = footTop + shift + 9

  return doc.save()
}
