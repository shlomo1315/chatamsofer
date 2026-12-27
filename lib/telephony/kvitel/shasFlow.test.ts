import { describe, expect, it } from 'vitest'
import type { ShasCommitment, ShasCycle, ShasLearner, ShasSettings } from '@/lib/shas/data'
import type { DafRange } from '@/lib/shas/rules'
import type { TlParams, TlResponse, TlResult } from '../types'
import { shasTurn, type ShasDeps, type ShasState } from './shasFlow'
import { topTurn } from './line'
import { validateResult } from '../schema'
import { closestCities, commonCities } from '@/lib/shas/cities'

const CITIES = ['בני ברק', 'בני דרום', 'ירושלים', 'בית שמש', 'אלעד', 'מודיעין עילית', 'מודיעין-מכבים-רעות', 'ביתר עילית', 'אשדוד', 'פתח תקווה', 'צפת', 'חיפה', 'קרית גת', 'קרית אתא', 'קרית ים']

const CYCLE: ShasCycle = { id: 'c1', hebrew_year: 5788, label: 'תשפ״ח', yahrzeit_date: '2027-10-26', current_round: 1 }
const ID = '000000018' // ת"ז תקינה (ספרת ביקורת)
const CALLER = '0501234567'

function fakeDeps(o: { open?: boolean; testers?: string[]; learner?: Partial<ShasLearner> | null; taken?: Record<string, DafRange[]>; heard?: string | ((kind: string, take: number) => string); descendant?: { who: string; name: string } } = {}) {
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
    hear: async (_r, kind, take) => ({
      text: typeof o.heard === 'function' ? o.heard(kind, take) : o.heard ?? (kind === 'first' ? 'משה' : kind === 'last' ? 'כהן' : 'בני ברג'),
      audio: `shas/calls/x/${kind}-${take}.mp3`,
    }),
    joinAudio: async (paths) => paths.join('+'),
    findDescendant: async () => o.descendant ?? null,
    matchCities: async (t) => closestCities(t, CITIES, 9),
    cityMenu: async () => commonCities(CITIES),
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
      ID, { record: 'f1' }, '1', { record: 'f1b' }, '1', // ת"ז, שם פרטי, אישור, שם משפחה, אישור
      '1', { record: 'f2' }, '1', // הטלפון שלי, עיר, אישור
      '1', '1', // זרעים (ברכות — מסכת יחידה), כל המסכת
    ])
    expect(heard[1]).toContain('את השם הפרטי בלבד')
    expect(heard[2]).toContain('שמעתי: משה')
    expect(heard[3]).toContain('את שם המשפחה בלבד')
    expect(heard[4]).toContain('שמעתי: כהן')
    expect(heard[5]).toContain('מספר הטלפון שלכם הוא')
    expect(heard[7]).toContain('עיר המגורים: בני ברק')
    expect(heard[8]).toContain('להשלמת הרישום יש לבחור מה ללמוד. בחרו סדר')
    expect(heard[8]).toContain('הפרטים נשמרו')
    expect(heard[8]).not.toContain('הקישו 9')
    expect(heard[9]).toContain('בסדר זרעים יש מסכת אחת, מסכת ברכות')
    expect(heard[9]).toContain('לקבלת המסכת כולה הקישו 1')
    expect(heard[10]).toContain('מסכת ברכות כולה')
    expect(registered[0]).toMatchObject({
      idNumber: ID, fullName: 'משה כהן', nameTranscript: 'משה כהן', phone: CALLER, city: 'בני ברק', isTest: false,
      nameAudio: 'shas/calls/x/first-1.mp3+shas/calls/x/last-1.mp3', notes: null,
    })
    expect(last(out.result)?.name).toBeTruthy()
    const done = await call(d, [ID, '1', '1', '1'])
    expect(done.all).toContain('נרשם בהצלחה')
    expect(commitments).toHaveLength(1)
    expect(commitments[0]).toMatchObject({ tractate: 'berachot', from_daf: 2, to_daf: 64 })
  })

  it('לומד מוכר שומע מה קיבל, ובוחר טווח דפים במסכת שבת', async () => {
    const { d, commitments } = fakeDeps({ learner: {} })
    const r = await call(d, [ID, '2', '1', '2', '10', '20', '1'])
    expect(r.heard[1]).toContain('שלום משה כהן')
    expect(r.heard[2]).toContain('שבת 1')
    expect(r.heard[6]).toContain('מסכת שבת מדף 10 עד דף 20')
    expect(r.heard[6]).toContain('סך הכל 11 דפים')
    expect(r.heard[7]).toContain('נרשם בהצלחה')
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
    const r = await call(d, [ID, '2', '1', '2', '10', '20', '1', '1', '2', '1', '2', '15', '16'])
    expect(r.heard[7]).toContain('קיבלתם על עצמכם מסכת שבת מדף 10 עד דף 20. סך הכל 11 דפים.')
    expect(calls).toEqual([{ learnerId: 'L1', isNew: false }])
    expect(conflicts).toEqual([['L1', 'shabbat', 15, 16]])
  })

  it('דף שלא קיים במסכת נדחה (ברכות היא 2–64)', async () => {
    const { d } = fakeDeps({ learner: {} })
    const r = await call(d, [ID, '1', '2', '70'])
    expect(r.heard[4]).toContain('במסכת ברכות יש דפים 2 עד 64 בלבד')
  })

  it('דפים תפוסים: מוקראים הפנויים, ואי אפשר לקחת את התפוס', async () => {
    const { d, commitments } = fakeDeps({ learner: {}, taken: { berachot: [{ from: 2, to: 10 }] } })
    const r = await call(d, [ID, '1', '2', '5', '12'])
    expect(r.heard[2]).toContain('חלק מהדפים כבר נלקחו')
    expect(r.heard[2]).toContain('מדף 11 עד דף 64')
    expect(r.heard[5]).toContain('חלק מהדפים האלה כבר נלקחו')
    expect(commitments).toHaveLength(0)
  })

  it('מסכת שנלקחה כולה — חוזרים לבחירת סדר', async () => {
    const { d } = fakeDeps({ learner: {}, taken: { berachot: [{ from: 2, to: 64 }] } })
    const r = await call(d, [ID, '1'])
    expect(r.heard[2]).toContain('כל דפי מסכת ברכות כבר נלקחו')
    expect(r.heard[2]).toContain('בחרו סדר')
  })

  it('ביטול — רק מהטלפון הרשום', async () => {
    const { d, commitments } = fakeDeps({ learner: {} })
    await call(d, [ID, '1', '1', '1'])
    expect(commitments).toHaveLength(1)
    const foreign = await call(d, [ID, '2'], '0529999999')
    expect(foreign.heard[2]).toContain('ביטול לימוד אפשרי רק מהטלפון שרשום')
    const own = await call(d, [ID, '2', '1', '1'])
    expect(own.heard[4]).toContain('הלימוד בוטל')
    expect(commitments[0].cancelled_at).toBeTruthy()
  })

  it('🔴 27.12: בלי דפים אין סיום ואין "חזרה", ומי שניתק ממשיך בשיחה הבאה מבחירת הסדר', async () => {
    const { d, commitments } = fakeDeps({ learner: {} })
    const r = await call(d, [ID, '9', '0', 'ERROR'])
    expect(r.heard[1]).toContain('להשלמת הרישום יש לבחור מה ללמוד')
    expect(r.heard[1]).not.toContain('הקישו 0')
    expect(r.heard[2]).toContain('הבחירה שגויה')
    expect(r.heard[4]).toContain('הרישום לא הושלם')
    expect(ended(r.out.result)).toBe(true)
    expect(commitments).toHaveLength(0)
    const again = await call(d, [ID, '1', '1', '1', '2'])
    expect(again.heard[1]).toContain('בחרו סדר')
    expect(again.heard[4]).toContain('נרשם בהצלחה')
    expect((await call(d, [ID])).heard[1]).toContain('לסיום הקישו 9')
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
    await call(d, [ID, { record: 'f1' }, '1', { record: 'f1b' }, '1', '1', { record: 'f2' }, '1'], '0529999999')
    expect(registered[0]).toMatchObject({ isTest: true })
  })

  it('22.12: ת"ז במאגר הצאצאים — "האם לרשום את הרב...", 1 = בלי הקלטת שם', async () => {
    const { d, registered } = fakeDeps({ learner: null, descendant: { who: 'הרב דוד יונה נויהויז', name: 'דוד יונה נויהויז' } })
    const r = await call(d, [ID, '1', '1', { record: 'f2' }, '1'])
    expect(r.heard[1]).toContain('האם ברצונכם לרשום את הרב דוד יונה נויהויז?')
    expect(r.heard[1]).toContain('לרישום שם אחר הקישו 2')
    expect(r.heard[2]).toContain('מספר הטלפון שלכם הוא')
    expect(registered[0]).toMatchObject({ fullName: 'דוד יונה נויהויז', nameTranscript: null, nameAudio: null })
  })

  it('22.12: ת"ז במאגר הצאצאים — 2 = רישום שם אחר בהקלטה', async () => {
    const { d, registered } = fakeDeps({ learner: null, descendant: { who: 'הרב דוד כהן', name: 'דוד כהן' } })
    const r = await call(d, [ID, '2', { record: 'f1' }, '1', { record: 'f1b' }, '1', '1', { record: 'f2' }, '1'])
    expect(r.heard[2]).toContain('את השם הפרטי בלבד')
    expect(registered[0]).toMatchObject({ fullName: 'משה כהן' })
  })

  it('22.12: 2 = הקלטה מחדש עד 5 פעמים, ורק אחרי החמישית ממשיכים — ואומרים שהמזכירות תשלים', async () => {
    const { d, registered } = fakeDeps({ learner: null, heard: (k, t) => (k === 'first' ? `ניסיון ${t}` : k === 'last' ? 'כהן' : 'בני ברג') })
    const takes = [1, 2, 3, 4].flatMap(() => [{ record: 'f' }, '2'])
    const r = await call(d, [ID, ...takes, { record: 'f' }])
    expect(r.heard.at(-1)).toContain('שמעתי: ניסיון 5')
    const more = await call(d, [ID, ...takes, { record: 'f' }, '2', { record: 'l' }, '1', '1', { record: 'c' }, '1'])
    expect(more.heard[11]).toContain('ההקלטה נשמרה, והמזכירות תשלים את השם')
    expect(more.heard[11]).toContain('את שם המשפחה בלבד')
    expect(registered.at(-1)).toMatchObject({ fullName: 'ניסיון 5 כהן' })
    expect((registered.at(-1) as { notes: string }).notes).toContain('להשלמה: השם')
  })

  it('22.12: שם שלא זוהה בכלל — מקליטים שוב מיד, בלי "להמשך בכל זאת"', async () => {
    const { d } = fakeDeps({ learner: null, heard: (k, t) => (k === 'first' && t === 1 ? '' : k === 'first' ? 'משה' : 'כהן') })
    const r = await call(d, [ID, { record: 'f1' }, { record: 'f1' }])
    expect(r.heard[2]).toContain('לא הצלחנו לזהות את השם הפרטי')
    expect(r.heard[2]).toContain('את השם הפרטי בלבד')
    expect(r.heard[2]).not.toContain('להמשך בכל זאת')
    expect(r.heard[3]).toContain('שמעתי: משה')
  })

  // 27.12 (שלמה): תמיד נבחרת עיר קיימת. אין עיר ריקה ואין השלמה במשרד
  const toCity = [ID, { record: 'f' }, '1', { record: 'l' }, '1', '1']
  const says = (city: string | ((t: number) => string)) => (k: string, t: number) =>
    (k === 'first' ? 'משה' : k === 'last' ? 'כהן' : typeof city === 'string' ? city : city(t))

  it('עיר לא ברורה: מציעים את הקרובות מהרשימה, ובוחרים בהקשה', async () => {
    const { d, registered } = fakeDeps({ learner: null, heard: says('קרית משהו') })
    const r = await call(d, [...toCity, { record: 'c' }])
    expect(r.heard[7]).toMatch(/קרית \S+ 1\./)
    expect(registered).toHaveLength(0)
    const done = await call(d, [...toCity, { record: 'c' }, '1'])
    expect(done.heard.at(-1)).toContain('הפרטים נשמרו')
    const reg = registered[0] as { city: string; notes: string | null }
    expect(CITIES).toContain(reg.city)
    expect(reg.notes).toBeNull()
  })

  it('זוהתה עיר אחרת: 2 פותח בחירה, בלי העיר שנדחתה', async () => {
    const { d } = fakeDeps({ learner: null, heard: says('בני ברג') })
    const r = await call(d, [...toCity, { record: 'c' }, '2'])
    expect(r.heard[7]).toContain('עיר המגורים: בני ברק')
    expect(r.heard[8]).toContain('בני דרום 1.')
    expect(r.heard[8]).not.toContain('בני ברק')
  })

  it('לא נשמע כלום פעמיים: רשימת ערים בהקשה, עם עוד ערים ב-9', async () => {
    const { d, registered } = fakeDeps({ learner: null, heard: says('') })
    const r = await call(d, [...toCity, { record: 'c' }, { record: 'c' }, '9', '2'])
    expect(r.heard[7]).toContain('לא שמענו את שם העיר')
    expect(r.heard[8]).toContain('בני ברק 1. ירושלים 2.')
    expect(r.heard[9]).not.toContain('ירושלים')
    expect(registered).toHaveLength(1)
    expect(CITIES).toContain((registered[0] as { city: string }).city)
  })

  it('🔴 בלי בחירת עיר אין רישום', async () => {
    const { d, registered } = fakeDeps({ learner: null, heard: says('קרית משהו') })
    const r = await call(d, [...toCity, { record: 'c' }, 'ERROR', 'ERROR', 'ERROR'])
    expect(ended(r.out.result)).toBe(true)
    expect(registered).toHaveLength(0)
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
