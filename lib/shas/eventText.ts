// חלוקת הש"ס — ניסוח אירועי היומן בעברית (טהור, בלי מסד; בטוח לדפדפן).
import { rangeLabel, tractateByKey } from './catalog'

export type ShasEventKind = 'registered' | 'took' | 'cancelled' | 'details_changed' | 'call' | 'login' | 'taken_conflict'
export type ShasEventSource = 'phone' | 'nedarim' | 'admin' | 'system'

export const EVENT_SOURCE_LABEL: Record<ShasEventSource, string> = { phone: 'טלפון', nedarim: 'נדרים', admin: 'מנהל', system: 'מערכת' }

/** הסינון בלשונית "פעילות": קבוצות של סוגים. */
export const EVENT_GROUPS = [
  { key: 'registered', label: 'מילאו פרטים', kinds: ['registered'] },
  { key: 'took', label: 'קיבלו על עצמם', kinds: ['took'] },
  { key: 'cancelled', label: 'ביטולים', kinds: ['cancelled'] },
  { key: 'changed', label: 'שינוי פרטים', kinds: ['details_changed'] },
  { key: 'calls', label: 'שיחות וכניסות', kinds: ['call', 'login'] },
  { key: 'conflict', label: 'ניסו דפים תפוסים', kinds: ['taken_conflict'] },
] as const satisfies readonly { key: string; label: string; kinds: readonly ShasEventKind[] }[]

export const FIELD_LABEL: Record<string, string> = { full_name: 'השם', phone: 'הטלפון', city: 'העיר', notes: 'ההערות' }

export interface EventLike { kind: ShasEventKind; source: ShasEventSource; actor: string | null; details: Record<string, unknown> }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** "שבת י׳–כ׳" מתוך details (tractate, from, to). */
export function eventRange(d: Record<string, unknown>): string {
  const tr = tractateByKey(String(d.tractate ?? ''))
  const from = num(d.from)
  const to = num(d.to)
  if (!tr || from === null || to === null) return String(d.tractate ?? '')
  return rangeLabel(tr, from, to)
}

const dafCount = (d: Record<string, unknown>): number | null => {
  const from = num(d.from)
  const to = num(d.to)
  return from !== null && to !== null ? to - from + 1 : null
}

const dafimText = (n: number | null) => (n === null ? '' : n === 1 ? 'דף אחד' : `${n} דפים`)

/** כותרת ושורת פירוט לאירוע. */
export function eventText(e: EventLike): { title: string; sub: string } {
  const d = e.details ?? {}
  const by = e.actor && e.source === 'admin' ? `על ידי ${e.actor}` : ''
  switch (e.kind) {
    case 'registered':
      return { title: `מילא פרטים ב${EVENT_SOURCE_LABEL[e.source] ?? 'מערכת'}`, sub: d.isTest ? 'בזמן מצב הניסיון' : '' }
    case 'took':
      return { title: `קיבל על עצמו ${eventRange(d)}`, sub: dafimText(dafCount(d)) }
    case 'cancelled': {
      const reason = typeof d.reason === 'string' && d.reason ? `סיבה: ${d.reason}` : ''
      const note = typeof d.note === 'string' && d.note ? d.note : ''
      return { title: `בוטל: ${eventRange(d)}`, sub: [by || (e.actor ? `בוטל ב${e.actor}` : ''), reason, note].filter(Boolean).join(' · ') }
    }
    case 'details_changed': {
      const changes = Array.isArray(d.changes) ? d.changes as { field?: string; before?: unknown; after?: unknown }[] : []
      const parts = changes.map((c) => {
        const label = FIELD_LABEL[String(c.field)] ?? String(c.field)
        if (c.field === 'notes') return `${label} עודכנו`
        return `${label}: "${c.before ?? '—'}" ← "${c.after ?? '—'}"`
      })
      return { title: parts.length ? `שינוי פרטים — ${parts.join(' · ')}` : 'שינוי פרטים', sub: by }
    }
    case 'call':
      return { title: 'התקשר לקו', sub: d.isNew ? 'שיחה ראשונה' : typeof d.phone === 'string' ? `מהמספר ${d.phone}` : '' }
    case 'login':
      return d.ok === true
        ? { title: 'נכנס לטופס נדרים', sub: '' }
        : { title: 'ניסיון כניסה כושל לטופס נדרים', sub: 'הטלפון שהוקלד אינו תואם' }
    case 'taken_conflict':
      return { title: `ניסה לקחת ${eventRange(d)} — הדפים כבר תפוסים`, sub: 'הוצעו לו הדפים הפנויים' }
  }
}
