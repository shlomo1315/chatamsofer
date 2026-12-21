import { describe, expect, it } from 'vitest'
import type { ShasCommitment, ShasCycle, ShasLearner, ShasSettings } from '@/lib/shas/data'
import type { DafRange } from '@/lib/shas/rules'
import type { TlParams, TlResponse, TlResult } from '../types'
import { shasTurn, type ShasDeps, type ShasState } from './shasFlow'
import { topTurn } from './line'
import { validateResult } from '../schema'

const CYCLE: ShasCycle = { id: 'c1', hebrew_year: 5788, label: 'תשפ״ח', yahrzeit_date: '2027-10-26', current_round: 1 }
const ID = '000000018' // ת"ז תקינה (ספרת ביקורת)
const CALLER = '0501234567'

function fakeDeps(o: { open?: boolean; testers?: string[]; learner?: Partial<ShasLearner> | null; taken?: Record<string, DafRange[]>; heard?: string } = {}) {
  const commitments: ShasCommitment[] = []
  const taken: Record<string, DafRange[]> = { ...(o.taken ?? {}) }
  let learner: ShasLearner | null = o.learner === undefined || o.learner === null ? null : {
    id: 'L1', id_number: ID, full_name: 'משה כהן', phone: CALLER, city: 'בני ברק', name_audio: null, city_audio: null,
    name_transcript: null, city_transcript: null, source: 'phone', is_test: false, notes: null, created_at: '', updated_at: '', ...o.learner,
  }
  const registered: unknown[] = []
  const settings: ShasSettings = { open: o.open ?? true, testers: o.testers ?? [] }
  const d: ShasDeps = {
    settings: async () => settings,
    findLearner: async () => learner,
    register: async (input) => {
      registered.push(input)
      learner = { id: 'L1', id_number: ID, full_name: input.fullName ?? null, phone: input.phone ?? null, city: input.city ?? null,
        name_audio: null, city_audio: null, name_transcript: null, city_transcript: null, source: 'phone', is_test: !!input.isTest,
        notes: null, created_at: '', updated_at: '' }
      return { ok: true, learner }
    },
    cycle: async () => CYCLE,
    commitments: async () => commitments.filter((c) => !c.cancelled_at),
    taken: async (_c, tr) => [...(taken[tr] ?? []), ...commitments.filter((c) => c.tractate === tr && !c.cancelled_at).map((c) => ({ from: c.from_daf, to: c.to_daf }))],
    take: async (a) => {
      const all = await d.taken(CYCLE, a.tractate)
      if (all.some((r) => r.from <= a.to && r.to >= a.from)) return { ok: false, reason: 'taken', error: 'תפוס' }
      const c: ShasCommitment = { id: `C${commitments.length + 1}`, cycle_id: 'c1', round: 1, learner_id: 'L1', tractate: a.tractate,
        from_daf: a.from, to_daf: a.to, source: 'phone', created_at: '', cancelled_at: null }
      commitments.push(c)
      return { ok: true, commitment: c, existing: false }
    },
    cancel: async (id) => { const c = commitments.find((x) => x.id === id); if (c) c.cancelled_at = 'now'; return !!c },
    hear: async (_r, kind) => ({ text: o.heard ?? (kind === 'name' ? 'משה כהן' : 'בני ברג'), audio: `shas/calls/x/${kind}-1.mp3` }),
    matchCity: async (t) => (t.startsWith('בני') ? 'בני ברק' : ''),
  }
  return { d, commitments, registered }
}

const list = (r: TlResult): TlResponse[] => (Array.isArray(r) ? r : [r])
const text = (r: TlResult) => list(r).flatMap((x) => ('files' in x && x.files ? x.files : [])).map((f) => ('text' in f ? f.text : 'digits' in f ? f.digits : '')).join(' ')
const last = (r: TlResult) => list(r).find((x) => 'name' in x) as (TlResponse & { name: string }) | undefined
const ended = (r: TlResult) => list(r).some((x) => x.type === 'hangup')

/** שיחה מדומה: כל תשובה נכנסת לשם המשתנה של השאלה האחרונה, וה-REQUEST מצטבר כמו בטכנוליין. */
async function call(d: ShasDeps, answers: (string | { record: string })[], caller = CALLER) {
  let state: ShasState = { seq: 0, tries: 0 }
  const params: TlParams = {}
  let out = await shasTurn(state, params, { callerPhone: caller, callId: 'call1' }, d)
  const heard: string[] = [text(out.result)]
  for (const a of answers) {
    state = out.state
    const q = last(out.result)
    if (!q) throw new Error(`השיחה הסתיימה לפני "${JSON.stringify(a)}": ${heard.at(-1)}`)
    if (typeof a === 'string') params[q.name] = a
    else { params[q.name] = '17791'; params[`FILEID_${q.name}`] = a.record }
    out = await shasTurn(state, params, { callerPhone: caller, callId: 'call1' }, d)
    const ok = validateResult(out.result)
    if (!ok.ok) throw new Error(`תשובה לא תקינה לטכנוליין: ${ok.error}`)
    heard.push(text(out.result))
  }
  return { out, heard, all: heard.join(' | ') }
}

describe('חלוקת הש"ס בטלפון', () => {
  it('נרשם חדש: ת"ז → שם → טלפון המתקשר → עיר → רישום → ברכות כולה', async () => {
    const { d, commitments, registered } = fakeDeps({ learner: null })
    const { out, heard } = await call(d, [
      ID, { record: 'f1' }, '1', '1', { record: 'f2' }, '1', // ת"ז, שם, אישור, הטלפון שלי, עיר, אישור
      '1', '1', '1', // הוספה, זרעים (ברכות — מסכת יחידה), כל המסכת
    ])
    expect(heard[1]).toContain('אמרו אחרי הצליל את שמכם')
    expect(heard[2]).toContain('שמעתי: משה כהן')
    expect(heard[3]).toContain('מספר הטלפון שלכם הוא')
    expect(heard[6]).toContain('הרישום נקלט בהצלחה')
    expect(heard[6]).toContain('עדיין לא בחרתם')
    expect(heard[8]).toContain('לקבלת המסכת כולה הקישו 1')
    expect(heard[9]).toContain('מסכת ברכות כולה')
    expect(registered[0]).toMatchObject({ idNumber: ID, fullName: 'משה כהן', phone: CALLER, city: 'בני ברק', isTest: false })
    expect(last(out.result)?.name).toBeTruthy()
    const done = await call(d, [ID, '1', '1', '1', '1'])
    expect(done.all).toContain('נרשם בהצלחה')
    expect(commitments).toHaveLength(1)
    expect(commitments[0]).toMatchObject({ tractate: 'berachot', from_daf: 2, to_daf: 64 })
  })

  it('לומד מוכר שומע מה קיבל, ובוחר טווח דפים במסכת שבת', async () => {
    const { d, commitments } = fakeDeps({ learner: {} })
    const r = await call(d, [ID, '1', '2', '1', '2', '10', '20', '1'])
    expect(r.heard[1]).toContain('שלום משה כהן')
    expect(r.heard[3]).toContain('שבת 1')
    expect(r.heard[7]).toContain('מסכת שבת מדף 10 עד דף 20')
    expect(r.heard[7]).toContain('סך הכל 11 דפים')
    expect(r.heard[8]).toContain('נרשם בהצלחה')
    expect(commitments[0]).toMatchObject({ tractate: 'shabbat', from_daf: 10, to_daf: 20 })
    const again = await call(d, [ID])
    expect(again.heard[1]).toContain('קיבלתם על עצמכם ללמוד: מסכת שבת מדף 10 עד דף 20')
  })

  it('אחרי קבלה — הקראת סיכום, והשיחה נרשמת ביומן פעם אחת', async () => {
    const { d } = fakeDeps({ learner: {} })
    const calls: { learnerId: string; isNew: boolean }[] = []
    const conflicts: unknown[] = []
    d.logCall = async (learnerId, info) => { calls.push({ learnerId, ...info }) }
    d.noteConflict = async (...a) => { conflicts.push(a) }
    const r = await call(d, [ID, '1', '2', '1', '2', '10', '20', '1', '1', '2', '1', '2', '15', '16'])
    expect(r.heard[8]).toContain('קיבלתם על עצמכם מסכת שבת מדף 10 עד דף 20. סך הכל 11 דפים.')
    expect(calls).toEqual([{ learnerId: 'L1', isNew: false }])
    expect(conflicts).toEqual([['L1', 'shabbat', 15, 16]])
  })

  it('דף שלא קיים במסכת נדחה (ברכות היא 2–64)', async () => {
    const { d } = fakeDeps({ learner: {} })
    const r = await call(d, [ID, '1', '1', '2', '70'])
    expect(r.heard[5]).toContain('במסכת ברכות יש דפים 2 עד 64 בלבד')
  })

  it('דפים תפוסים: מוקראים הפנויים, ואי אפשר לקחת את התפוס', async () => {
    const { d, commitments } = fakeDeps({ learner: {}, taken: { berachot: [{ from: 2, to: 10 }] } })
    const r = await call(d, [ID, '1', '1', '2', '5', '12'])
    expect(r.heard[3]).toContain('חלק מהדפים כבר נלקחו')
    expect(r.heard[3]).toContain('מדף 11 עד דף 64')
    expect(r.heard[6]).toContain('חלק מהדפים האלה כבר נלקחו')
    expect(commitments).toHaveLength(0)
  })

  it('מסכת שנלקחה כולה — חוזרים לבחירת סדר', async () => {
    const { d } = fakeDeps({ learner: {}, taken: { berachot: [{ from: 2, to: 64 }] } })
    const r = await call(d, [ID, '1', '1'])
    expect(r.heard[3]).toContain('כל דפי מסכת ברכות כבר נלקחו')
    expect(r.heard[3]).toContain('בחרו סדר')
  })

  it('ביטול — רק מהטלפון הרשום', async () => {
    const { d, commitments } = fakeDeps({ learner: {} })
    await call(d, [ID, '1', '1', '1', '1'])
    expect(commitments).toHaveLength(1)
    const foreign = await call(d, [ID, '2'], '0529999999')
    expect(foreign.heard[2]).toContain('ביטול לימוד אפשרי רק מהטלפון שרשום')
    const own = await call(d, [ID, '2', '1', '1'])
    expect(own.heard[4]).toContain('הלימוד בוטל')
    expect(commitments[0].cancelled_at).toBeTruthy()
  })

  it('ת"ז שגויה 3 פעמים — סיום', async () => {
    const { d } = fakeDeps()
    const r = await call(d, ['123', '456', '789'])
    expect(r.heard[1]).toContain('מספר תעודת הזהות שהוקש שגוי')
    expect(ended(r.out.result)).toBe(true)
  })

  it('סגור לציבור: ת"ז שאינה בבודקים שומעת "תיפתח בקרוב"', async () => {
    const { d } = fakeDeps({ open: false, testers: [] })
    const r = await call(d, [ID], '0529999999')
    expect(r.heard[1]).toContain('תיפתח בקרוב')
    expect(ended(r.out.result)).toBe(true)
  })

  it('סגור לציבור: בודק (לפי ת"ז) נכנס, והרישום מסומן כניסיון', async () => {
    const { d, registered } = fakeDeps({ open: false, testers: [ID], learner: null })
    await call(d, [ID, { record: 'f1' }, '1', '1', { record: 'f2' }, '1'], '0529999999')
    expect(registered[0]).toMatchObject({ isTest: true })
  })

  it('שם שלא זוהה — אפשר להמשיך בכל זאת, וההקלטה נשמרת', async () => {
    const { d, registered } = fakeDeps({ learner: null, heard: '' })
    const r = await call(d, [ID, { record: 'f1' }, '1', '1', { record: 'f2' }, '1'])
    expect(r.heard[2]).toContain('לא הצלחנו לזהות את השם')
    expect(registered[0]).toMatchObject({ fullName: null, nameAudio: 'shas/calls/x/name-1.mp3' })
  })
})

describe('תפריט הפתיחה של הקו', () => {
  it('21.12: כולם שומעים את הפתיחה של שלמה עם 1 ו-2', () => {
    const t = topTurn({}, {}, false)
    expect(text(t.result!)).toContain('שלום, הגעתם למערכת הטלפונית של היכל החתם סופר, בה תוכלו לשלוח קוויטל לציון הקדוש ולהצטרף לחלוקת הש"ס')
    expect(text(t.result!)).toContain('לשליחת קוויטל לציון הקדוש הקישו 1')
    expect(text(t.result!)).toContain('לחלוקת הש"ס הקישו 2')
    expect(topTurn(t.state, { top: '1' }, false)).toMatchObject({ lane: 'kv' })
  })
  it('סגור ולא בודק: מקש 2 = "תיפתח בקרוב" וחזרה לתפריט, בלי להיכנס לש"ס', () => {
    const t = topTurn({}, {}, false)
    const r = topTurn(t.state, { top: '2' }, false)
    expect(r.lane).toBeUndefined()
    expect(text(r.result!)).toContain('תיפתח בקרוב')
    expect(text(r.result!)).toContain('הקישו 1')
    expect(validateResult(r.result!).ok).toBe(true)
  })
  it('קבצים בקול Herzl מחליפים את הטקסט', () => {
    const p = { welcome: [{ fileName: 'mm_line_welcome_a' }], menu: [{ fileName: 'mm_line_menu_b' }], soon: [{ fileName: 'mm_line_shas_soon_c' }] }
    const t = topTurn({}, {}, false, p)
    expect(JSON.stringify(t.result)).toContain('mm_line_welcome_a')
    expect(JSON.stringify(t.result)).toContain('mm_line_menu_b')
    expect(JSON.stringify(topTurn(t.state, { top: '2' }, false, p).result)).toContain('mm_line_shas_soon_c')
  })
  it('פתוח — שואלים 1 או 2', () => {
    const t = topTurn({}, {}, true)
    expect(text(t.result!)).toContain('לחלוקת הש"ס')
    expect(topTurn(t.state, { top: '2' }, true)).toMatchObject({ lane: 'shas' })
    expect(topTurn(t.state, { top: '1' }, true)).toMatchObject({ lane: 'kv' })
  })
})
