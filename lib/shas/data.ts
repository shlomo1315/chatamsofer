// חלוקת הש"ס — שכבת המסד. נקודת כניסה אחת לכל הערוצים (טלפון, נדרים פלוס, מסך הניהול):
// לומד שנרשם בנדרים מוכר מיד בטלפון וההפך, כי שניהם קוראים וכותבים כאן.
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { validateIsraeliId } from '@/lib/validation'
import { TRACTATES, rangeLabel, tractateByKey } from './catalog'
import { checkRange, currentCycle, freeSegments, takenCount, type DafRange } from './rules'
import { logShasEvent } from './events'

export type ShasSource = 'phone' | 'nedarim' | 'admin'

export interface ShasCycle { id: string; hebrew_year: number; label: string; yahrzeit_date: string; current_round: number }

export interface ShasLearner {
  id: string
  id_number: string
  full_name: string | null
  phone: string | null
  city: string | null
  name_audio: string | null
  city_audio: string | null
  name_transcript: string | null
  city_transcript: string | null
  source: ShasSource
  is_test: boolean
  notes: string | null
  created_at: string
  updated_at: string
}

export interface ShasCommitment {
  id: string
  cycle_id: string
  round: number
  learner_id: string
  tractate: string
  from_daf: number
  to_daf: number
  source: ShasSource
  created_at: string
  cancelled_at: string | null
}

// ── הגדרות: פתוח לציבור, או רק לבודקים ──

export const SETTINGS_KEY = 'shas_settings'

export interface ShasSettings {
  /** false = רק הבודקים (ת"ז או טלפון ברשימה) יכולים להירשם, בטלפון ובנדרים */
  open: boolean
  /** ת"ז או מספרי טלפון של בודקים */
  testers: string[]
}

const DEFAULT_SETTINGS: ShasSettings = { open: false, testers: [] }

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** טלפון לשמירה ולהשוואה: 0 מוביל, בלי 972. */
export function cleanPhone(raw: unknown): string {
  const d = digits(raw).replace(/^972/, '')
  if (!d) return ''
  return d.startsWith('0') ? d : `0${d}`
}

export const isValidPhone = (v: string) => /^0\d{8,9}$/.test(v)

/** ת"ז ל-9 ספרות (אפסים מובילים), או null כשאינה תקינה. */
export function cleanIdNumber(raw: unknown): string | null {
  const d = digits(raw)
  if (!d || d.length > 9) return null
  const id = d.padStart(9, '0')
  return validateIsraeliId(id) ? id : null
}

export function parseSettings(raw: unknown): ShasSettings {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!v || typeof v !== 'object') return { ...DEFAULT_SETTINGS }
    const o = v as Record<string, unknown>
    const testers = Array.isArray(o.testers) ? o.testers.map((x) => String(x).trim()).filter(Boolean).slice(0, 100) : []
    return { open: o.open === true, testers }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function getShasSettings(db: SupabaseClient): Promise<ShasSettings> {
  const { data } = await db.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
  return parseSettings(data?.value)
}

export async function saveShasSettings(db: SupabaseClient, s: ShasSettings): Promise<boolean> {
  // ⚠️ app_settings.value היא עמודת text — אובייקט גולמי נשמר כ"[object Object]" בשקט
  const { error } = await db.from('app_settings').upsert(
    { key: SETTINGS_KEY, value: JSON.stringify(parseSettings(s)), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  )
  return !error
}

/** האם מותר להירשם: פתוח לציבור, או שהת"ז / הטלפון ברשימת הבודקים. */
export function isAllowed(s: ShasSettings, who: { idNumber?: string | null; phone?: string | null }): boolean {
  if (s.open) return true
  const id = who.idNumber ? cleanIdNumber(who.idNumber) : null
  const phone = who.phone ? cleanPhone(who.phone) : ''
  return s.testers.some((t) => {
    const td = digits(t)
    if (!td) return false
    return (!!id && cleanIdNumber(td) === id) || (!!phone && cleanPhone(td) === phone)
  })
}

// ── מחזור ──

/** המחזור הנוכחי (עד כ"ה תשרי הקרוב). נוצר אוטומטית בפעם הראשונה. */
export async function ensureCycle(db: SupabaseClient, today: Date = new Date()): Promise<ShasCycle | null> {
  const c = currentCycle(today)
  const cols = 'id, hebrew_year, label, yahrzeit_date, current_round'
  const { data } = await db.from('shas_cycles').select(cols).eq('hebrew_year', c.hebrewYear).maybeSingle()
  if (data) return data as ShasCycle
  const { data: created, error } = await db.from('shas_cycles')
    .insert({ hebrew_year: c.hebrewYear, label: c.label, yahrzeit_date: c.yahrzeitIso })
    .select(cols).single()
  if (created) return created as ShasCycle
  // 23505 = פנייה מקבילה יצרה אותו ראשונה
  if (error?.code === '23505') {
    const { data: again } = await db.from('shas_cycles').select(cols).eq('hebrew_year', c.hebrewYear).maybeSingle()
    return (again as ShasCycle) ?? null
  }
  console.error('[shas] יצירת מחזור נכשלה:', error?.message)
  return null
}

// ── לומדים ──

const LEARNER_COLS = 'id, id_number, full_name, phone, city, name_audio, city_audio, name_transcript, city_transcript, source, is_test, notes, created_at, updated_at'

export async function findLearner(db: SupabaseClient, idNumber: string): Promise<ShasLearner | null> {
  const id = cleanIdNumber(idNumber)
  if (!id) return null
  const { data } = await db.from('shas_learners').select(LEARNER_COLS).eq('id_number', id).maybeSingle()
  return (data as ShasLearner) ?? null
}

export interface LearnerInput {
  idNumber: string
  fullName?: string | null
  phone?: string | null
  city?: string | null
  nameAudio?: string | null
  cityAudio?: string | null
  nameTranscript?: string | null
  cityTranscript?: string | null
  source: ShasSource
  isTest?: boolean
  notes?: string | null
}

const trimTo = (v: unknown, max: number): string | null => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/**
 * רישום לומד. ת"ז קיימת — מחזיר את הקיים בלי לדרוס (existing: true).
 * 🔴 23505 = רישום מקביל של אותה ת"ז (טלפון ונדרים באותו רגע) — מחזירים את מי שנרשם.
 */
export async function registerLearner(db: SupabaseClient, input: LearnerInput):
  Promise<{ ok: true; learner: ShasLearner; existing: boolean } | { ok: false; error: string }> {
  const id = cleanIdNumber(input.idNumber)
  if (!id) return { ok: false, error: 'מספר תעודת זהות לא תקין' }
  const found = await findLearner(db, id)
  if (found) return { ok: true, learner: found, existing: true }
  const phone = cleanPhone(input.phone)
  const { data, error } = await db.from('shas_learners').insert({
    id_number: id,
    full_name: trimTo(input.fullName, 120),
    phone: phone && isValidPhone(phone) ? phone : null,
    city: trimTo(input.city, 80),
    name_audio: trimTo(input.nameAudio, 500),
    city_audio: trimTo(input.cityAudio, 500),
    name_transcript: trimTo(input.nameTranscript, 300),
    city_transcript: trimTo(input.cityTranscript, 300),
    source: input.source,
    is_test: input.isTest === true,
    notes: trimTo(input.notes, 1000),
  }).select(LEARNER_COLS).single()
  if (data) {
    const learner = data as ShasLearner
    await logShasEvent(db, { learnerId: learner.id, kind: 'registered', source: input.source, details: learner.is_test ? { isTest: true } : {} })
    return { ok: true, learner, existing: false }
  }
  if (error?.code === '23505') {
    const again = await findLearner(db, id)
    if (again) return { ok: true, learner: again, existing: true }
  }
  console.error('[shas] רישום לומד נכשל:', error?.message)
  return { ok: false, error: 'שמירת הרישום נכשלה' }
}

/** עדכון פרטים. כל שינוי נרשם ביומן: מה היה, מה נהיה ומי שינה. */
export async function updateLearner(db: SupabaseClient, learnerId: string,
  patch: { fullName?: string | null; phone?: string | null; city?: string | null; notes?: string | null },
  by?: { source: ShasSource; actor?: string | null }): Promise<boolean> {
  const { data: before } = await db.from('shas_learners').select('full_name, phone, city, notes').eq('id', learnerId).maybeSingle()
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.fullName !== undefined) row.full_name = trimTo(patch.fullName, 120)
  if (patch.city !== undefined) row.city = trimTo(patch.city, 80)
  if (patch.notes !== undefined) row.notes = trimTo(patch.notes, 1000)
  if (patch.phone !== undefined) {
    const p = cleanPhone(patch.phone)
    row.phone = p && isValidPhone(p) ? p : null
  }
  const { error } = await db.from('shas_learners').update(row).eq('id', learnerId)
  if (error) return false
  const prev = (before ?? {}) as Record<string, string | null>
  const changes = (['full_name', 'phone', 'city', 'notes'] as const)
    .filter((k) => k in row && (row[k] ?? null) !== (prev[k] ?? null))
    .map((k) => ({ field: k, before: prev[k] ?? null, after: (row[k] as string | null) ?? null }))
  if (changes.length) {
    await logShasEvent(db, { learnerId, kind: 'details_changed', source: by?.source ?? 'admin', actor: by?.actor, details: { changes } })
  }
  return true
}

// ── התחייבויות ──

const COMMIT_COLS = 'id, cycle_id, round, learner_id, tractate, from_daf, to_daf, source, created_at, cancelled_at'

/** ההתחייבויות הפעילות של לומד במחזור, לפי סדר הש"ס. */
export async function learnerCommitments(db: SupabaseClient, learnerId: string, cycleId: string): Promise<ShasCommitment[]> {
  const { data } = await db.from('shas_commitments').select(COMMIT_COLS)
    .eq('learner_id', learnerId).eq('cycle_id', cycleId).is('cancelled_at', null)
  return sortCommitments((data ?? []) as ShasCommitment[])
}

const ORDER = new Map(TRACTATES.map((t, i) => [t.key, i]))
export const sortCommitments = <T extends Pick<ShasCommitment, 'tractate' | 'from_daf'>>(rows: T[]): T[] =>
  [...rows].sort((a, b) => (ORDER.get(a.tractate) ?? 99) - (ORDER.get(b.tractate) ?? 99) || a.from_daf - b.from_daf)

export const commitmentLabel = (c: Pick<ShasCommitment, 'tractate' | 'from_daf' | 'to_daf'>): string => {
  const tr = tractateByKey(c.tractate)
  return tr ? rangeLabel(tr, c.from_daf, c.to_daf) : c.tractate
}

/** הדפים שנלקחו במסכת, בסבב הנוכחי. */
export async function takenRanges(db: SupabaseClient, cycle: ShasCycle, tractate: string): Promise<DafRange[]> {
  const { data } = await db.from('shas_commitments').select('from_daf, to_daf')
    .eq('cycle_id', cycle.id).eq('round', cycle.current_round).eq('tractate', tractate).is('cancelled_at', null)
  return (data ?? []).map((r: { from_daf: number; to_daf: number }) => ({ from: r.from_daf, to: r.to_daf }))
}

export type TakeResult =
  | { ok: true; commitment: ShasCommitment; existing: boolean }
  | { ok: false; reason: 'invalid' | 'taken' | 'error'; error: string; free?: DafRange[] }

/**
 * קבלת דפים על עצמו. הבדיקה כאן נותנת הודעה ברורה ("תפוס, הפנויים הם..."),
 * והאילוץ במסד (EXCLUDE) הוא ההגנה האמיתית מפני שתי שיחות שבוחרות את אותו דף באותו רגע.
 * אותו לומד שבוחר שוב בדיוק אותו טווח (נדרים שולחים פעמיים) — מקבל את הקיים.
 */
export async function takeRange(db: SupabaseClient, args: {
  learner: Pick<ShasLearner, 'id'>; cycle: ShasCycle; tractate: unknown; from?: unknown; to?: unknown; source: ShasSource
}): Promise<TakeResult> {
  const conflict = (tractate: string, f: number, t: number) => logShasEvent(db, {
    learnerId: args.learner.id, kind: 'taken_conflict', source: args.source, details: { tractate, from: f, to: t },
  })
  const chk = checkRange(args.tractate, args.from, args.to)
  if (!chk.ok) return { ok: false, reason: 'invalid', error: chk.error }
  const { tractate: tr, from, to } = chk
  const { cycle } = args

  const { data: own } = await db.from('shas_commitments').select(COMMIT_COLS)
    .eq('learner_id', args.learner.id).eq('cycle_id', cycle.id).eq('round', cycle.current_round)
    .eq('tractate', tr.key).eq('from_daf', from).eq('to_daf', to).is('cancelled_at', null).maybeSingle()
  if (own) return { ok: true, commitment: own as ShasCommitment, existing: true }

  const taken = await takenRanges(db, cycle, tr.key)
  const busy = (): TakeResult => {
    const free = freeSegments(tr, taken)
    return {
      ok: false, reason: 'taken', free,
      error: free.length ? `חלק מהדפים שנבחרו במסכת ${tr.name} כבר נלקחו` : `כל דפי מסכת ${tr.name} כבר נלקחו`,
    }
  }
  if (taken.some((r) => r.from <= to && r.to >= from)) { await conflict(tr.key, from, to); return busy() }

  const { data, error } = await db.from('shas_commitments').insert({
    cycle_id: cycle.id, round: cycle.current_round, learner_id: args.learner.id,
    tractate: tr.key, from_daf: from, to_daf: to, source: args.source,
  }).select(COMMIT_COLS).single()
  if (data) {
    const c = data as ShasCommitment
    await logShasEvent(db, {
      learnerId: args.learner.id, commitmentId: c.id, kind: 'took', source: args.source,
      details: { tractate: c.tractate, from: c.from_daf, to: c.to_daf },
    })
    return { ok: true, commitment: c, existing: false }
  }
  // 23P01 = הפרת EXCLUDE: מישהו אחר לקח את הדפים ברגע זה
  if (error?.code === '23P01') {
    taken.splice(0, taken.length, ...(await takenRanges(db, cycle, tr.key)))
    await conflict(tr.key, from, to)
    return busy()
  }
  console.error('[shas] שמירת התחייבות נכשלה:', error?.message)
  return { ok: false, reason: 'error', error: 'השמירה נכשלה' }
}

/**
 * ביטול התחייבות (לא נמחקת — מסומנת, כדי שההיסטוריה תישמר). learnerId — רק של אותו לומד.
 * נרשם ביומן: מי ביטל, מאיזה ערוץ, וסיבה (חובה כשמנהל מבטל — נאכף בנתיב).
 */
export async function cancelCommitment(db: SupabaseClient, args: {
  id: string; by: string; source: ShasSource; learnerId?: string; reason?: string | null; note?: string | null
}): Promise<boolean> {
  let q = db.from('shas_commitments').update({ cancelled_at: new Date().toISOString(), cancelled_by: args.by.slice(0, 120) })
    .eq('id', args.id).is('cancelled_at', null)
  if (args.learnerId) q = q.eq('learner_id', args.learnerId)
  const { data, error } = await q.select('id, learner_id, tractate, from_daf, to_daf')
  const row = (data ?? [])[0] as Pick<ShasCommitment, 'id' | 'learner_id' | 'tractate' | 'from_daf' | 'to_daf'> | undefined
  if (error || !row) return false
  await logShasEvent(db, {
    learnerId: row.learner_id, commitmentId: row.id, kind: 'cancelled', source: args.source, actor: args.by,
    details: {
      tractate: row.tractate, from: row.from_daf, to: row.to_daf,
      ...(args.reason ? { reason: args.reason.slice(0, 120) } : {}),
      ...(args.note ? { note: args.note.slice(0, 500) } : {}),
    },
  })
  return true
}

// ── כיסוי (למסך הניהול ולנדרים) ──

export interface TractateCoverage { key: string; taken: number; total: number; free: DafRange[] }

/** כל ההתחייבויות הפעילות בסבב הנוכחי. ⚠️ fetchAllRows: תקרת 1,000 השורות של Supabase. */
export async function activeCommitments(db: SupabaseClient, cycle: ShasCycle, round = cycle.current_round) {
  return fetchAllRows<ShasCommitment>((a, b) => db.from('shas_commitments').select(COMMIT_COLS)
    .eq('cycle_id', cycle.id).eq('round', round).is('cancelled_at', null).order('id').range(a, b))
}

export function coverageOf(rows: readonly Pick<ShasCommitment, 'tractate' | 'from_daf' | 'to_daf'>[]): TractateCoverage[] {
  const by = new Map<string, DafRange[]>()
  for (const r of rows) by.set(r.tractate, [...(by.get(r.tractate) ?? []), { from: r.from_daf, to: r.to_daf }])
  return TRACTATES.map((tr) => {
    const taken = by.get(tr.key) ?? []
    return { key: tr.key, taken: takenCount(tr, taken), total: tr.lastDaf - tr.firstDaf + 1, free: freeSegments(tr, taken) }
  })
}
