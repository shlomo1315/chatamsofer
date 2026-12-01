// ─────────────────────────────────────────────────────────────────────────────
// "בדוק מצב תיקון" — תיק אחד לפי ת.ז. או דרכון: מה המשפחה שמרה בקישור התיקון,
// האם 5 הדורות הראשונים שם תואמים לקובץ המאושר, ומה עונים לה.
//
// 🔴 ההכרעה היא earlyOk — אותו תנאי בדיוק שבו saveChainFromLink מחליט אם התיקון
// מעביר ל"ממתין לאישור ראשוני". כאן רק פורסים אותו לשורות לפי דור.
// ⚠️ אין כאן כתיבה למסד ואין שליחה. את הפעולות מבצע
// app/api/admin/lineage-fix-status, ורק בלחיצה של המזכירות על תיק אחד.
// ─────────────────────────────────────────────────────────────────────────────
import { earlyOk, mismatchReason, FIX_MISMATCH_PREFIX } from './lineageChainSave'
import { rel, type ChainStep } from './lineageChainEdit'
import { EARLY_DEPTH } from './lineageDeviation'
import { escapeHtml, shell } from './emailTemplates'
import { FIX_BOLD_WARNING, splitBold } from './lineageFixSenders'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'

/**
 * הצורות שבהן המספר יכול להיות שמור: ת.ז. עם ובלי אפסים מובילים, או דרכון
 * כמו שהוקלד. מחזיר [] לקלט לא תקין — ⚠️ הערכים נכנסים ל-.or() של PostgREST,
 * ולכן מותרים רק ספרות ואותיות לטיניות.
 */
export function docCandidates(raw: string): string[] {
  const t = String(raw ?? '').trim()
  if (/^[\d\s-]+$/.test(t)) {
    const digits = t.replace(/\D/g, '')
    if (digits.length < 3 || digits.length > 12) return []
    const unpadded = digits.replace(/^0+/, '')
    return [...new Set([digits, digits.padStart(9, '0'), unpadded].filter(Boolean))]
  }
  if (!/^[A-Za-z0-9]{3,20}$/.test(t)) return []
  return [...new Set([t, t.toUpperCase()])]
}

/** כתובת מייל תקינה לחיפוש (בלי רווחים, אותיות קטנות), או null אם זה לא מייל. */
export function emailCandidate(raw: string): string | null {
  const t = String(raw ?? '').trim().toLowerCase()
  return t.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null
}

export interface LinkSubmission {
  at: string
  token: string | null
  root_node_id: string | null
  reviewer_name: string | null
  chain: ChainStep[]
}

type SuggestionRow = {
  created_at: string
  token?: string | null
  root_node_id?: string | null
  reviewer_name?: string | null
  payload?: unknown
}

/** התיקון האחרון שהמשפחה שמרה בקישור (עם שרשרת). null = עוד לא שמרה. */
export function latestLinkSubmission(rows: SuggestionRow[]): LinkSubmission | null {
  const subs = rows
    .map(r => {
      const p = (r.payload ?? {}) as { source?: unknown; chain?: unknown }
      if (p.source !== 'lineage_link_editor' || !Array.isArray(p.chain)) return null
      const chain = p.chain
        .map(e => ({
          generation: Number((e as { generation?: unknown })?.generation),
          name: String((e as { name?: unknown })?.name ?? '').trim(),
          relation: rel((e as { relation?: unknown })?.relation),
        }))
        .filter(e => Number.isFinite(e.generation) && e.generation >= 1)
        .sort((a, b) => a.generation - b.generation)
      if (!chain.length) return null
      return { at: r.created_at, token: r.token ?? null, root_node_id: r.root_node_id ?? null, reviewer_name: r.reviewer_name ?? null, chain }
    })
    .filter((s): s is LinkSubmission => !!s)
    .sort((a, b) => b.at.localeCompare(a.at))
  return subs[0] ?? null
}

export interface LinkCheckRow {
  generation: number
  name: string
  /** null = לא נבדק (דור 1, אחרי הדור הכושל, או מעבר לדור 5). */
  ok: boolean | null
  /** בדור הכושל: השמות שהקובץ המאושר מכיר בדור הזה תחת האב שנבחר. */
  expected: string[]
}

export interface LinkCheck {
  ok: boolean
  failedGeneration: number | null
  /** הסיבה במילים, כמו שהיא נשמרת בתיק (mismatchReason). */
  reason: string | null
  rows: LinkCheckRow[]
}

const MAX_EXPECTED = 8

export function checkLinkChain(
  chain: ChainStep[],
  refRows: { name: string; generation: number }[],
  approved: ApprovedRefTreeLookup,
): LinkCheck {
  const early = earlyOk(chain, approved)
  const failed = early.ok ? null : early.generation
  const last = chain[chain.length - 1]?.generation ?? 1
  const rows: LinkCheckRow[] = []
  for (let g = 1; g <= Math.min(last, EARLY_DEPTH + 1); g++) {
    const here = chain.find(c => c.generation === g)
    const parent = chain.find(c => c.generation === g - 1)
    let ok: boolean | null = null
    if (g >= 2 && g <= EARLY_DEPTH) ok = failed == null || g < failed ? true : g === failed ? false : null
    // המשפחה עצמה בתוך 5 הדורות — אין "שם מצופה", חסרים דורות לפניה
    const expected = g === failed && parent && g < last
      ? [...new Set(refRows.filter(r => Number(r.generation) === g && approved(r.name, g, parent.name)).map(r => r.name))].slice(0, MAX_EXPECTED)
      : []
    rows.push({ generation: g, name: here?.name ?? '', ok, expected })
  }
  return { ok: early.ok, failedGeneration: failed, reason: failed == null ? null : mismatchReason(chain, failed), rows }
}

export type RecheckPlan =
  | { kind: 'apply' }
  | { kind: 'reason'; reason: string }
  | { kind: 'none'; why: string }

/**
 * מה "בדוק שוב" יעשה בתיק:
 *   apply  — התיקון בקישור תואם: מחילים אותו (saveChainFromLink) → ממתין לאישור ראשוני.
 *   reason — לא תואם: נשאר בבדיקה מעמיקה, והסיבה מתעדכנת לדור ולשם.
 *   none   — אין מה לעשות (לא בבדיקה מעמיקה, או שלא נשמר תיקון).
 */
export function planRecheck(status: string | null, sub: LinkSubmission | null, check: LinkCheck | null): RecheckPlan {
  if (!sub || !check) return { kind: 'none', why: 'המשפחה עוד לא שמרה תיקון בקישור' }
  if (status !== 'deep_review') return { kind: 'none', why: 'התיק אינו בבדיקה מעמיקה, ולכן הבדיקה לא משנה בו דבר' }
  if (check.ok) return { kind: 'apply' }
  return { kind: 'reason', reason: `${FIX_MISMATCH_PREFIX}: ${check.reason}` }
}

const SIGN = 'בברכה, איגוד צאצאי החתם סופר'

/** נוסח מענה למשפחה על התיקון ששמרה בקישור (טקסט פשוט, להעתקה ולמייל). */
export function linkReplyText(sub: LinkSubmission | null, check: LinkCheck | null): string {
  if (!sub || !check) {
    return `שלום רב,\nעדיין לא התקבל אצלנו תיקון של סדר הדורות מהקישור שנשלח אליכם. נא להיכנס לקישור, לבחור מתוך הרשימה את חמשת הדורות הראשונים מהחתם סופר, ולהשלים משם את הדורות עד אליכם.\n${SIGN}`
  }
  if (check.ok) {
    return `שלום רב,\nבדקנו את התיקון ששלחתם בקישור, וחמשת הדורות הראשונים תואמים את הרשימה המאושרת. התיק מועבר לאישור ראשוני.\n${SIGN}`
  }
  const g = check.failedGeneration as number
  const bad = check.rows.find(r => r.generation === g)
  const parent = sub.chain.find(c => c.generation === g - 1)
  let body = `${check.reason}.`
  if (bad?.expected.length) {
    body += `\nברשימה המאושרת מופיעים בדור ${g}${parent?.name ? ` אחרי ${parent.name}` : ''}: ${bad.expected.join(', ')}.`
  }
  return `שלום רב,\nבדקנו את התיקון ששלחתם בקישור. ${body}\n**${FIX_BOLD_WARNING}**\nנא להיכנס לקישור המצורף, לתקן ולשמור.\n${SIGN}`
}

/** מייל אישי לתיק אחד: הסיבה במילים + כפתור לקישור תיקון חדש. */
export function fixStatusEmail(opts: { recipientName: string; text: string; link: string; contact?: string }): { subject: string; html: string } {
  const contact = opts.contact ?? 'igud@chasamsofer.info'
  // השורה הראשונה ("שלום רב,") והחתימה מוחלפות בפתיח ובחתימה של התבנית
  const lines = opts.text.split('\n').filter(l => l.trim() && l !== 'שלום רב,' && l !== SIGN)
  const body = `
    <p style="margin:0 0 14px;font-size:16px;">שלום רב למשפחת ${escapeHtml(opts.recipientName)},</p>
    ${lines.map(l => `<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">${splitBold(l).map(p => (p.bold ? `<strong>${escapeHtml(p.text)}</strong>` : escapeHtml(p.text))).join('')}</p>`).join('')}
    <div style="text-align:center;margin:8px 0 18px;">
      <a href="${escapeHtml(opts.link)}" style="display:inline-block;background:#4f46e5;color:#fff;font-size:16px;font-weight:800;text-decoration:none;border-radius:12px;padding:14px 32px;">
        לתיקון סדר הדורות
      </a>
    </div>
    <p style="margin:0;color:#94a3b8;font-size:12px;">הקישור אישי ותקף ל-30 יום.</p>
    <p style="margin:10px 0 0;color:#cbd5e1;font-size:11px;">לפניות: <a href="mailto:${escapeHtml(contact)}" style="color:#a5b4fc;text-decoration:none;">${escapeHtml(contact)}</a></p>
  `
  return {
    subject: `סדר הדורות שלכם — מה צריך לתקן (${opts.recipientName})`,
    html: shell({ preheader: 'בדקנו את התיקון ששלחתם בקישור', accent: '#4f46e5', title: 'בדיקת תיקון סדר הדורות', subtitle: 'איגוד צאצאי החתם סופר', body }),
  }
}
