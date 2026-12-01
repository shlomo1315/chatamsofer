// ─────────────────────────────────────────────────────────────────────────────
// פירוט אישי במייל "תקלה בסדר הדורות" (שלמה, 1.12): לכל משפחה סדר הדורות
// כפי שהוא רשום אצלנו, דור בכל שורה, מה בדיוק לא תקין, ומה עושים הלאה.
//
// ⚠️ אין כאן חישוב חדש: הכול נגזר מ-explainLineageFault (אותו שער של
// classifyLineage, אותו כרטיס "מה התקלה"). כאן רק הנוסח וה-HTML.
// 🔴 כל טקסט שמגיע מהמסד עובר escapeHtml. הבלוק נבנה אחרי ניקוי הגוף.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from './emailTemplates'
import { FIX_BOLD_WARNING, FIX_DEFAULT_SENDER } from './lineageFixSenders'
import type { GapKind } from './deepReviewGaps'
import type { FaultExplanation } from './lineageFaultExplain'

export interface FaultDetail {
  kind: GapKind | null
  failedGeneration: number | null
  /** סדר הדורות השמור, מהחתם סופר (דור 1) ועד האב העמוק ביותר. */
  path: { generation: number; name: string }[]
  /** בדור הכושל: מה שהקובץ המאושר מכיר שם תחת ההורה. */
  expected: string[]
}

export function faultDetailOf(x: FaultExplanation): FaultDetail {
  const g = x.failedGeneration
  return {
    kind: x.finding?.kind ?? null,
    failedGeneration: g,
    path: x.path,
    expected: g != null ? x.rows.find(r => r.generation === g)?.expected ?? [] : [],
  }
}

/** דוגמה לתצוגה המקדימה כשאין משפחה אמיתית ברשימה. */
export const SAMPLE_FAULT_DETAIL: FaultDetail = {
  kind: 'not_in_ref',
  failedGeneration: 5,
  path: [
    { generation: 1, name: 'החתם סופר' },
    { generation: 2, name: 'הכתב סופר' },
    { generation: 3, name: 'השבט סופר' },
    { generation: 4, name: 'ר׳ עקיבא' },
    { generation: 5, name: 'ר׳ משה' },
    { generation: 6, name: 'ר׳ יוסף' },
  ],
  expected: ['ר׳ שמעון', 'ר׳ אברהם'],
}

const KINDS: GapKind[] = ['not_in_ref', 'too_shallow', 'gen_gap', 'broken_node', 'no_node', 'no_lineage']

/** פירוט שהגיע מהמסך (תצוגה חיה): רק המבנה הצפוי, בגבולות סבירים. */
export function normalizeFaultDetail(raw: unknown): FaultDetail | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const str = (v: unknown) => String(v ?? '').trim().slice(0, 120)
  const g = Number(r.failedGeneration)
  return {
    kind: KINDS.includes(r.kind as GapKind) ? (r.kind as GapKind) : null,
    failedGeneration: Number.isInteger(g) && g >= 1 && g <= 60 ? g : null,
    path: (Array.isArray(r.path) ? r.path : []).slice(0, 60)
      .map(e => ({ generation: Number((e as { generation?: unknown })?.generation), name: str((e as { name?: unknown })?.name) }))
      .filter(e => Number.isInteger(e.generation) && e.generation >= 1),
    expected: (Array.isArray(r.expected) ? r.expected : []).slice(0, 8).map(str).filter(Boolean),
  }
}

/** משפט התקלה, בטקסט פשוט. */
export function faultSentence(d: FaultDetail): string {
  const g = d.failedGeneration
  const at = (n: number) => d.path.find(p => p.generation === n)?.name ?? ''
  if (d.kind === 'no_lineage' || !d.path.length) return 'שימו לב, לא נרשם אצלנו סדר דורות כלל.'
  if (d.kind === 'gen_gap') return 'שימו לב, בסדר הדורות שנרשם חסרים דורות בין אחד הדורות לאביו.'
  if (d.kind === 'broken_node') return 'שימו לב, סדר הדורות שנרשם אינו מגיע עד החתם סופר.'
  if (g == null) return 'שימו לב, סדר הדורות שנרשם אינו תואם את הרשימה המאושרת במערכת שלנו.'
  if (d.kind === 'too_shallow') {
    return `שימו לב, לפי מה שנרשם המשפחה שלכם יושבת בדור ${g}, כלומר בתוך חמשת הדורות הראשונים מהחתם סופר. כנראה חסרים דורות בין הדור האחרון שבחרתם לבין המשפחה.`
  }
  const parent = at(g - 1)
  const name = at(g)
  let s = name
    ? `שימו לב, בדור ${g} בחרתם "${name}"${parent ? ` כבן של ${parent}` : ''}, ודור זה אינו מופיע במערכת שלנו בסדר הזה.`
    : `שימו לב, בדור ${g} לא נבחר שם${parent ? ` אחרי ${parent}` : ''}.`
  if (d.expected.length) s += ` ברשימה המאושרת מופיעים בדור ${g}${parent ? ` אחרי ${parent}` : ''}: ${d.expected.join(', ')}.`
  return s
}

const P = 'margin:0 0 12px;color:#475569;font-size:15px;line-height:1.8;'

/** בלוק ה-HTML האישי שנכנס לגוף המייל במקום CHAIN_TOKEN. */
export function faultDetailHtml(d: FaultDetail): string {
  const g = d.failedGeneration
  const rows = d.path.map(p => {
    const bad = p.generation === g
    return `<tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;white-space:nowrap;color:#64748b;font-size:14px;${bad ? 'background-color:#fee2e2;' : ''}">דור ${p.generation}</td>`
      + `<td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:15px;${bad ? 'background-color:#fee2e2;color:#991b1b;font-weight:800;' : 'color:#0f172a;'}">${escapeHtml(p.name || '(לא נבחר)')}${bad ? ' &larr; כאן התקלה' : ''}</td></tr>`
  })
  // דור כושל שלא נבחר בו שם בכלל: שורה ריקה מסומנת, כדי שיראו איפה החסר
  if (g != null && d.kind !== 'too_shallow' && !d.path.some(p => p.generation === g) && d.path.length) {
    rows.push(`<tr><td style="padding:6px 10px;background-color:#fee2e2;color:#64748b;font-size:14px;">דור ${g}</td><td style="padding:6px 10px;background-color:#fee2e2;color:#991b1b;font-weight:800;font-size:15px;">(לא נבחר) &larr; כאן התקלה</td></tr>`)
  }
  const table = rows.length
    ? `<p style="margin:0 0 6px;color:#0f172a;font-size:15px;font-weight:800;">סדר הדורות כפי שהוא רשום אצלנו במערכת:</p>`
      + `<table role="presentation" dir="rtl" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 14px;border:1px solid #e2e8f0;border-radius:8px;">${rows.join('')}</table>`
    : ''
  const t = escapeHtml(FIX_DEFAULT_SENDER)
  return table
    + `<p style="margin:0 0 12px;padding:12px 14px;background-color:#fef2f2;border-right:4px solid #dc2626;border-radius:8px;color:#7f1d1d;font-size:15px;font-weight:700;line-height:1.8;">${escapeHtml(faultSentence(d))}</p>`
    + `<p style="${P}">ייתכן שבעת הרישום פשוט לא נבחר סדר הדורות התקין מתוך הרשימה. יש לבחור כל דור מתוך הרשימה שבמערכת, ואסור להזין ידנית דור שכבר קיים בה.</p>`
    + `<p style="${P}"><strong style="color:#0f172a;">${escapeHtml(FIX_BOLD_WARNING)}</strong></p>`
    + `<p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">אם הדור שרשום אצלכם אכן קיים ואינו מופיע ברשימה, נא השיבו למייל זה (לכתובת <a href="mailto:${t}" style="color:#4f46e5;">${t}</a>) עם סדר הדורות המלא והמדויק, מהחתם סופר ועד אליכם.</p>`
}
