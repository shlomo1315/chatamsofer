// זרימת חלוקת הש"ס בטלפון (קו הקוויטלאך, מקש 2).
//
// ת"ז → לומד חדש: במאגר הצאצאים? "לרשום את הרב...?" (1 כן / 2 שם אחר)
//      → שם פרטי, ואחריו שם משפחה (כל אחד: הקלטה + תמלול שמושמע מיד + אישור, עד 5 הקלטות)
//      → טלפון → עיר (תמיד מרשימת היישובים: אישור, בחירה מהקרובות או מרשימת ערים) → רישום
//      → 27.12: אין לו עדיין דפים? ישר לבחירת לימוד, בלי אפשרות לסיים. הרישום הושלם רק כשנבחרו דפים
//      → לומד מוכר: "קיבלתם על עצמכם..." → 1 הוספה / 2 ביטול / 3 שמיעה חוזרת / 9 סיום
// הוספה: סדר → מסכת → כל המסכת או טווח דפים (רק דפים שקיימים במסכת ופנויים) → אישור → שמירה.
//
// 🔴 מצב השיחה נשמר במסד (shas_call_sessions), וכל שאלה מקבלת שם משתנה חדש (q<seq>):
// ב-Module API ה-REQUEST מצטבר לאורך השיחה, ובלי זה תשובה ישנה הייתה נקראת שוב ומדלגת על שאלה.
// התלויות (מסד, תמלול) מוזרקות — כך הזרימה נבדקת בלי מסד ובלי טכנוליין.
import { SEDARIM, sederByDigit, tractateByKey, tractatesOf, type SederKey } from '@/lib/shas/catalog'
import { checkRange, freeSegments, isRangeFree, type DafRange } from '@/lib/shas/rules'
import { cleanIdNumber, cleanPhone, isAllowed, isValidPhone, type LearnerInput, type ShasCommitment, type ShasCycle,
  type ShasLearner, type ShasSettings, type TakeResult } from '@/lib/shas/data'
import { digits as digitsFile, hangup, say } from '../modules'
import type { TlFile, TlParams, TlResponse, TlResult } from '../types'
import { spokenCity } from '@/lib/shas/cities'
import { T, spokenFree, spokenRange } from './texts'

export type ShasStep =
  | 'id' | 'known_ok' | 'first_rec' | 'first_ok' | 'last_rec' | 'last_ok'
  | 'phone_ok' | 'phone_dial' | 'city_rec' | 'city_ok' | 'city_pick' | 'city_list'
  | 'home' | 'seder' | 'tractate' | 'mode' | 'from' | 'to' | 'confirm' | 'after'
  | 'cancel_pick' | 'cancel_ok'

export interface ShasState {
  seq: number
  step?: ShasStep
  tries: number
  idNumber?: string
  learnerId?: string
  learnerName?: string | null
  learnerPhone?: string | null
  reg?: ShasReg
  seder?: SederKey
  tractate?: string
  from?: number
  to?: number
  cancelIds?: string[]
  cancelId?: string
  /** עדיין לא בחר דפים — הרישום לא הושלם, ואין "חזרה" או "סיום" */
  incomplete?: boolean
  /** השיחה כבר נרשמה ביומן של הלומד */
  callLogged?: boolean
}

/** פרטי רישום שנאספים בשיחה. 22.12: שם פרטי ושם משפחה בשתי הקלטות נפרדות. */
export interface ShasReg {
  /** השם מתוך מאגר הצאצאים (לפי הת"ז), להצעה "האם לרשום את..." */
  known?: string
  /** הרשומה במאגר הצאצאים — "הרב" / "מרת" + שם */
  knownWho?: string
  first?: string; firstAudio?: string; firstTakes?: number
  last?: string; lastAudio?: string; lastTakes?: number
  phone?: string
  cityAudio?: string; cityText?: string; city?: string; cityTakes?: number
  /** ערים מהרשימה שמוצעות כרגע לבחירה (1 = הראשונה), ומה שהמתקשר כבר דחה */
  cityOptions?: string[]; cityNo?: string[]; cityPage?: number
  /** מה שלא אושר בטלפון ונשאר למזכירות (העיר לעולם לא: היא נבחרת בשיחה) */
  forOffice?: 'name'[]
}

export type NameKind = 'first' | 'last'

export interface ShasDeps {
  settings(): Promise<ShasSettings>
  findLearner(idNumber: string): Promise<ShasLearner | null>
  register(input: LearnerInput): Promise<{ ok: true; learner: ShasLearner } | { ok: false; error: string }>
  cycle(): Promise<ShasCycle | null>
  commitments(learnerId: string, cycleId: string): Promise<ShasCommitment[]>
  taken(cycle: ShasCycle, tractate: string): Promise<DafRange[]>
  take(args: { learner: { id: string }; cycle: ShasCycle; tractate: string; from: number; to: number }): Promise<TakeResult>
  cancel(commitmentId: string, learnerId: string): Promise<boolean>
  /** הורדת ההקלטה מטכנוליין, שמירת עותק ותמלול. text ריק = לא זוהה דיבור. */
  hear(rec: { fileId?: string; path?: string; tlText?: string }, kind: NameKind | 'city', take: number): Promise<{ text: string; audio: string | null }>
  /** 22.12: ת"ז במאגר הצאצאים — מי זה ("הרב משה כהן"), להצעה בטלפון. */
  findDescendant?(idNumber: string): Promise<{ who: string; name: string } | null>
  /** הקלטת השם הפרטי + הקלטת שם המשפחה → קובץ אחד לכרטיס הלומד. */
  joinAudio?(paths: string[]): Promise<string | null>
  /** היישובים הקרובים לתמלול, רק מהרשימה. sure = התאמה ברורה. */
  matchCities(text: string): Promise<{ names: string[]; sure: boolean }>
  /** ערים מהרשימה לבחירה בהקשה. */
  cityMenu(): Promise<string[]>
  /** רישום השיחה ביומן של הלומד (פעם אחת בשיחה). */
  logCall?(learnerId: string, info: { isNew: boolean }): Promise<void>
  /** ניסה לבחור דפים שכבר תפוסים (ביומן — עוזר להבין ביקוש). */
  noteConflict?(learnerId: string, tractate: string, from: number, to: number): Promise<void>
}

export type ShasCtx = { callerPhone: string; callId: string }
export type ShasOut = { state: ShasState; result: TlResult }

const MAX_TRIES = 3
const MAX_SEQ = 120
/** 22.12 (שמרלר): 3 הקלטות לא הספיקו — 5 לכל שדה (שם פרטי, שם משפחה). */
export const MAX_TAKES = 5
const MAX_SPOKEN = 6
const CITY_PICKS = 4
const CITY_PAGE = 8

const v = (n: number) => `q${n}`
const bye = (...texts: string[]): TlResponse[] => [{ type: 'simpleMessage', files: say(...texts) }, hangup()]

// ── שאלות (כל שאלה מקדמת את seq ומשנה שלב) ──

function ask(s: ShasState, step: ShasStep, r: (name: string) => TlResponse, retry = false): ShasOut {
  const state: ShasState = { ...s, seq: s.seq + 1, step, tries: retry ? s.tries + 1 : 0 }
  return { state, result: r(v(state.seq)) }
}

const menu = (keys: string[], files: TlFile[]) => (name: string): TlResponse => ({
  type: 'simpleMenu', name, enabledKeys: keys.join(','), times: 2, timeout: 8, errorReturn: 'ERROR', files,
})

const dial = (max: number, files: TlFile[], min = 1) => (name: string): TlResponse => ({
  type: 'getDTMF', name, max, min, timeout: 8, skipKey: '#', skipValue: 'SKIP', confirmType: 'no', files,
})

const record = (files: TlFile[]) => (name: string): TlResponse => ({
  type: 'record', name, max: 15, min: 1, confirm: 'no', maskLog: true, sttSoft: true, files,
})

/** אותה שאלה שוב אחרי תשובה שגויה; אחרי 3 ניסיונות — סיום. */
function retry(s: ShasState, lead: string[], d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> | ShasOut {
  if (s.tries + 1 >= MAX_TRIES) return { state: s, result: bye(s.incomplete ? T.notDone : T.noAnswer) }
  return enter(s, s.step!, lead, d, ctx, true)
}

// ── כניסה לשלב: מה לשאול ──

async function enter(s: ShasState, step: ShasStep, lead: string[], d: ShasDeps, ctx: ShasCtx, isRetry = false): Promise<ShasOut> {
  switch (step) {
    case 'id':
      return ask(s, step, dial(10, say(...lead, T.askId), 5), isRetry)
    case 'known_ok':
      return ask(s, step, menu(['1', '2'], say(...lead, T.knownAsk(s.reg?.knownWho ?? ''), T.knownMenu)), isRetry)
    case 'first_rec':
      return ask(s, step, record(say(...lead, T.askFirst)), isRetry)
    case 'last_rec':
      return ask(s, step, record(say(...lead, T.askLast)), isRetry)
    // התמלול מושמע מיד אחרי ההקלטה, לאישור או להקלטה מחדש
    case 'first_ok':
      return ask(s, step, menu(['1', '2'], say(...lead, T.heard, s.reg?.first ?? '', T.confirmOrRedo)), isRetry)
    case 'last_ok':
      return ask(s, step, menu(['1', '2'], say(...lead, T.heard, s.reg?.last ?? '', T.confirmOrRedo)), isRetry)
    case 'phone_ok':
      return ask(s, step, menu(['1', '2'], [...say(...lead, T.phoneIs), digitsFile(ctx.callerPhone), ...say(T.phoneConfirm)]), isRetry)
    case 'phone_dial':
      return ask(s, step, dial(11, say(...lead, T.askPhone), 9), isRetry)
    case 'city_rec':
      return ask(s, step, record(say(...lead, T.askCity)), isRetry)
    // רק עיר מהרשימה הרשמית מגיעה לכאן (city_rec)
    case 'city_ok':
      return ask(s, step, menu(['1', '2'], say(...lead, T.cityIs, spokenCity(s.reg?.city ?? ''), T.cityOkMenu)), isRetry)
    case 'city_pick': {
      const names = s.reg?.cityOptions ?? []
      return ask(s, step, menu([...names.map((_, i) => String(i + 1)), '9', '0'],
        say(...lead, T.cityPick, ...names.map((c, i) => `${spokenCity(c)} ${i + 1}.`), T.cityPickMenu)), isRetry)
    }
    case 'city_list': {
      const all = await d.cityMenu()
      if (!all.length) return { state: s, result: bye(T.error) }
      const page = (s.reg?.cityPage ?? 0) % Math.ceil(all.length / CITY_PAGE)
      const names = all.slice(page * CITY_PAGE, (page + 1) * CITY_PAGE)
      return ask({ ...s, reg: { ...s.reg, cityPage: page, cityOptions: names } }, step,
        menu([...names.map((_, i) => String(i + 1)), '9', '0'],
          say(...lead, T.cityListIntro, ...names.map((c, i) => `${spokenCity(c)} ${i + 1}.`), T.cityListMenu)), isRetry)
    }
    case 'home': {
      const cycle = await d.cycle()
      if (!cycle || !s.learnerId) return { state: s, result: bye(T.error) }
      const list = await d.commitments(s.learnerId, cycle.id)
      // 🔴 בלי דפים אין אזור אישי: ממשיכים ישר לבחירה
      if (!list.length) return enter({ ...s, incomplete: true }, 'seder', [...lead, T.mustChoose], d, ctx)
      const spoken = list.slice(0, MAX_SPOKEN).map((c) => `${spokenRange(c.tractate, c.from_daf, c.to_daf)}.`)
      return ask({ ...s, incomplete: false }, step, menu(['1', '2', '3', '9'], say(
        ...lead,
        T.yourList, ...spoken, list.length > MAX_SPOKEN ? T.andMore(list.length - MAX_SPOKEN) : '',
        T.homeAdd, T.homeCancel, T.homeRepeat,
      )), isRetry)
    }
    case 'seder':
      return ask(s, step, menu([...(s.incomplete ? [] : ['0']), ...SEDARIM.map((x) => String(x.digit))],
        say(...lead, s.incomplete ? T.sederMenuFirst : T.sederMenu)), isRetry)
    case 'tractate': {
      const list = tractatesOf(s.seder!)
      // סדר עם מסכת אחת (זרעים, טהרות) — בלי שאלה
      // 22.12 (שמרלר): אומרים במפורש שהמסכת נבחרה לבד, כדי שלא יישמע כאילו דילגנו על הבחירה
      if (list.length === 1) {
        const seder = SEDARIM.find((x) => x.key === s.seder)
        return chooseTractate({ ...s, tractate: list[0].key }, [...lead, T.onlyTractate(seder?.name ?? '', list[0].name)], d, ctx)
      }
      const cycle = await d.cycle()
      if (!cycle) return { state: s, result: bye(T.error) }
      const items = await Promise.all(list.map(async (tr, i) => {
        const full = freeSegments(tr, await d.taken(cycle, tr.key)).length === 0
        return `${tr.name}${full ? ` ${T.tractateFullMark}` : ''} ${i + 1}.`
      }))
      return ask(s, step, dial(2, say(...lead, T.tractateAsk, ...items)), isRetry)
    }
    case 'mode': {
      const tr = tractateByKey(s.tractate)!
      const cycle = await d.cycle()
      if (!cycle) return { state: s, result: bye(T.error) }
      const free = freeSegments(tr, await d.taken(cycle, tr.key))
      if (!free.length) return enter({ ...s, tractate: undefined }, 'seder', [...lead, T.tractateFull(tr.name)], d, ctx)
      const allFree = free.length === 1 && free[0].from === tr.firstDaf && free[0].to === tr.lastDaf
      return ask(s, step, allFree
        ? menu(['1', '2', '3'], say(...lead, T.wholeFree(tr)))
        : menu(['2', '3'], say(...lead, T.partial(tr.name), T.freeAre, spokenFree(free), T.partialMenu)), isRetry)
    }
    case 'from':
      return ask(s, step, dial(3, say(...lead, T.askFrom)), isRetry)
    case 'to':
      return ask(s, step, dial(3, say(...lead, T.askTo)), isRetry)
    case 'confirm': {
      const n = s.to! - s.from! + 1
      return ask(s, step, menu(['1', '2'], say(...lead, T.chose, `${spokenRange(s.tractate!, s.from!, s.to!)}.`, T.dafCount(n), T.confirmTake)), isRetry)
    }
    case 'after':
      return ask(s, step, menu(['1', '2'], say(...lead, T.afterTake)), isRetry)
    case 'cancel_pick': {
      const cycle = await d.cycle()
      if (!cycle || !s.learnerId) return { state: s, result: bye(T.error) }
      const list = (await d.commitments(s.learnerId, cycle.id)).slice(0, 9)
      if (!list.length) return enter(s, 'home', lead, d, ctx)
      const items = list.map((c, i) => `${spokenRange(c.tractate, c.from_daf, c.to_daf)}, ${i + 1}.`)
      return ask({ ...s, cancelIds: list.map((c) => c.id) }, step, dial(1, say(...lead, T.cancelPick, ...items)), isRetry)
    }
    case 'cancel_ok':
      return ask(s, step, menu(['1', '2'], say(...lead, T.cancelConfirm)), isRetry)
  }
}

async function chooseTractate(s: ShasState, lead: string[], d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> {
  return enter(s, 'mode', lead, d, ctx)
}

/** מעבר לאזור האישי של לומד קיים. */
async function toHome(s: ShasState, learner: ShasLearner, lead: string[], d: ShasDeps, ctx: ShasCtx, isNew = false): Promise<ShasOut> {
  const name = learner.full_name || learner.name_transcript
  if (!s.callLogged && d.logCall) await d.logCall(learner.id, { isNew })
  return enter({ ...s, learnerId: learner.id, learnerName: name, learnerPhone: learner.phone, reg: undefined, callLogged: true },
    'home', [...lead, name ? `${T.hello} ${name}.` : ''], d, ctx)
}

/** אחרי השם: הטלפון (המספר המזוהה לאישור, ואם אין — הקשה). */
function afterName(s: ShasState, lead: string[], d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> {
  return enter(s, isValidPhone(ctx.callerPhone) ? 'phone_ok' : 'phone_dial', lead, d, ctx)
}

const withOffice = (s: ShasState): ShasReg => ({ ...s.reg, forOffice: ['name'] })

/** נגמרו ההקלטות לשם — ההקלטה נשמרת, אומרים זאת במפורש וממשיכים. */
function nameForOffice(s: ShasState, kind: NameKind, d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> {
  const next = { ...s, reg: withOffice(s) }
  return kind === 'first' ? enter(next, 'last_rec', [T.nameForOffice], d, ctx) : afterName(next, [T.nameForOffice], d, ctx)
}

/** מה שנאמר לא זוהה בוודאות, או שהמתקשר דחה — בחירה בהקשה מהקרובות שעוד לא נדחו, ואם אין מרשימת הערים. */
async function cityChoice(s: ShasState, d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> {
  const { names } = s.reg?.cityText ? await d.matchCities(s.reg.cityText) : { names: [] }
  const left = names.filter((c) => !s.reg?.cityNo?.includes(c)).slice(0, CITY_PICKS)
  return left.length
    ? enter({ ...s, reg: { ...s.reg, cityOptions: left } }, 'city_pick', [], d, ctx)
    : enter({ ...s, reg: { ...s.reg, cityPage: 0 } }, 'city_list', [], d, ctx)
}

async function saveRegistration(s: ShasState, d: ShasDeps, ctx: ShasCtx, lead: string[] = []): Promise<ShasOut> {
  const settings = await d.settings()
  const r = s.reg ?? {}
  // 🔴 27.12: אין רישום בלי עיר מהרשימה
  if (!r.city) return enter(s, 'city_rec', lead, d, ctx)
  const spoken = [r.first, r.last].filter(Boolean).join(' ')
  const audios = [r.firstAudio, r.lastAudio].filter((x): x is string => !!x)
  const nameAudio = audios.length > 1 && d.joinAudio ? (await d.joinAudio(audios)) ?? audios[0] : audios[0] ?? null
  const office = r.forOffice ?? []
  const res = await d.register({
    idNumber: s.idNumber!, source: 'phone',
    fullName: r.known || spoken || null, nameTranscript: r.known ? null : spoken || null, nameAudio,
    phone: r.phone || null,
    city: r.city, cityTranscript: r.cityText || null, cityAudio: r.cityAudio || null,
    notes: office.length
      ? 'לא אושר בטלפון, להשלמה: השם (יש הקלטה).'
      : r.known ? 'השם אושר בטלפון מתוך מאגר הצאצאים.' : null,
    isTest: !settings.open,
  })
  if (!res.ok) return { state: s, result: bye(T.error) }
  return toHome(s, res.learner, [...lead, T.detailsSaved], d, ctx, true)
}

// ── קריאת התשובה ──

const answerOf = (p: TlParams, seq: number): string | undefined => {
  const a = p[v(seq)]
  return a === undefined ? undefined : String(a).trim()
}

const recordingOf = (p: TlParams, seq: number) => ({
  fileId: String(p[`FILEID_${v(seq)}`] ?? '').trim() || undefined,
  path: String(p[`PATH_${v(seq)}`] ?? '').trim() || undefined,
  tlText: String(p[`TEXT_${v(seq)}`] ?? '').trim() || undefined,
})

/** צעד אחד בשיחה. state.seq=0 = כניסה לחלוקת הש"ס (אחרי מקש 2). */
export async function shasTurn(state: ShasState, params: TlParams, ctx: ShasCtx, d: ShasDeps): Promise<ShasOut> {
  const s: ShasState = { ...state }
  if (s.seq > MAX_SEQ) return { state: s, result: bye(T.bye) }
  if (!s.step) return enter(s, 'id', [T.shasIntro], d, ctx)
  // שיחה שהתחילה לפני 22.12 (שלב שם אחד) — ממשיכים מהשם הפרטי
  if ((s.step as string) === 'name_rec' || (s.step as string) === 'name_ok') return enter({ ...s, reg: {} }, 'first_rec', [], d, ctx)

  const step = s.step
  const isRecord = step === 'first_rec' || step === 'last_rec' || step === 'city_rec'
  const a = answerOf(params, s.seq)
  const rec = isRecord ? recordingOf(params, s.seq) : null
  // אין תשובה לשאלה האחרונה (פנייה חוזרת) — שואלים שוב
  if (a === undefined && !(rec && (rec.fileId || rec.path))) return enter(s, step, [], d, ctx)
  const timedOut = a === 'ERROR' || a === ''

  switch (step) {
    case 'id': {
      const id = a && a !== 'SKIP' ? cleanIdNumber(a) : null
      if (!id) return retry(s, [T.badId], d, ctx)
      s.idNumber = id
      const settings = await d.settings()
      if (!isAllowed(settings, { idNumber: id, phone: ctx.callerPhone })) return { state: s, result: bye(T.closed) }
      const learner = await d.findLearner(id)
      if (learner) return toHome(s, learner, [], d, ctx)
      // 22.12 (שמרלר): ת"ז שמופיעה במאגר הצאצאים — "האם ברצונכם לרשום את הרב ...?"
      const known = d.findDescendant ? await d.findDescendant(id).catch(() => null) : null
      if (known) return enter({ ...s, reg: { known: known.name, knownWho: known.who } }, 'known_ok', [T.newLearner], d, ctx)
      return enter({ ...s, reg: {} }, 'first_rec', [T.newLearner], d, ctx)
    }

    case 'known_ok': {
      if (a === '1') return afterName(s, [], d, ctx)
      if (a === '2') return enter({ ...s, reg: {} }, 'first_rec', [], d, ctx)
      return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
    }

    case 'first_rec':
    case 'last_rec': {
      const kind: NameKind = step === 'first_rec' ? 'first' : 'last'
      const take = (s.reg?.[`${kind}Takes`] ?? 0) + 1
      const heard = await d.hear(rec!, kind, take)
      s.reg = { ...s.reg, [`${kind}Takes`]: take, [kind]: heard.text, [`${kind}Audio`]: heard.audio ?? rec!.fileId ?? rec!.path }
      if (heard.text) return enter(s, kind === 'first' ? 'first_ok' : 'last_ok', [], d, ctx)
      // לא זוהה דיבור — מקליטים שוב מיד; אחרי 5 ההקלטה נשמרת למזכירות
      if (take < MAX_TAKES) return enter(s, step, [kind === 'first' ? T.firstUnclear : T.lastUnclear], d, ctx)
      return nameForOffice(s, kind, d, ctx)
    }
    case 'first_ok':
    case 'last_ok': {
      const kind: NameKind = step === 'first_ok' ? 'first' : 'last'
      if (a === '1') return kind === 'first' ? enter(s, 'last_rec', [], d, ctx) : afterName(s, [], d, ctx)
      if (a !== '2') return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      if ((s.reg?.[`${kind}Takes`] ?? 0) < MAX_TAKES) return enter(s, kind === 'first' ? 'first_rec' : 'last_rec', [], d, ctx)
      // 🔴 22.12: לא ממשיכים בשקט עם תמלול שהמתקשר דחה — אומרים לו שהמזכירות תשלים
      return nameForOffice(s, kind, d, ctx)
    }

    case 'phone_ok': {
      if (a === '1') { s.reg = { ...s.reg, phone: ctx.callerPhone }; return enter(s, 'city_rec', [], d, ctx) }
      if (a === '2') return enter(s, 'phone_dial', [], d, ctx)
      return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
    }
    case 'phone_dial': {
      const p = cleanPhone(a)
      if (!isValidPhone(p)) {
        // אחרי 3 ניסיונות ממשיכים בלי טלפון — לא מפילים רישום בגלל מספר
        if (s.tries + 1 >= MAX_TRIES) return enter(s, 'city_rec', [], d, ctx)
        return enter(s, 'phone_dial', [T.badPhone], d, ctx, true)
      }
      s.reg = { ...s.reg, phone: p }
      return enter(s, 'city_rec', [], d, ctx)
    }

    case 'city_rec': {
      const take = (s.reg?.cityTakes ?? 0) + 1
      const heard = await d.hear(rec!, 'city', take)
      const found = heard.text ? await d.matchCities(heard.text) : { names: [], sure: false }
      s.reg = { ...s.reg, cityTakes: take, cityText: heard.text, city: '', cityNo: [], cityAudio: heard.audio ?? rec!.fileId ?? rec!.path }
      if (found.sure) return enter({ ...s, reg: { ...s.reg, city: found.names[0] } }, 'city_ok', [], d, ctx)
      // לא נשמע כלום: פעם אחת מבקשים שוב, ואחר כך בוחרים מהרשימה בהקשה
      if (!found.names.length && take < 2) return enter(s, 'city_rec', [T.cityUnclear], d, ctx)
      return cityChoice(s, d, ctx)
    }
    case 'city_ok': {
      if (a === '1') return saveRegistration(s, d, ctx)
      if (a !== '2') return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      return cityChoice({ ...s, reg: { ...s.reg, city: '', cityNo: [...(s.reg?.cityNo ?? []), s.reg?.city ?? ''] } }, d, ctx)
    }
    case 'city_pick':
    case 'city_list': {
      if (a === '0') return enter(s, 'city_rec', [], d, ctx)
      if (a === '9') return enter({ ...s, reg: { ...s.reg, cityPage: step === 'city_list' ? (s.reg?.cityPage ?? 0) + 1 : 0 } }, 'city_list', [], d, ctx)
      const city = /^[1-8]$/.test(a ?? '') ? s.reg?.cityOptions?.[Number(a) - 1] : undefined
      if (!city) return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      // הבחירה בהקשה היא האישור
      return saveRegistration({ ...s, reg: { ...s.reg, city } }, d, ctx, [T.cityIs, `${spokenCity(city)}.`])
    }

    case 'home': {
      if (a === '1') return enter(s, 'seder', [], d, ctx)
      if (a === '2') {
        if (!s.learnerPhone || cleanPhone(s.learnerPhone) !== cleanPhone(ctx.callerPhone)) {
          return enter(s, 'home', [T.cancelOwnPhoneOnly], d, ctx)
        }
        return enter(s, 'cancel_pick', [], d, ctx)
      }
      if (a === '3') return enter(s, 'home', [], d, ctx)
      if (a === '9') return { state: s, result: bye(T.bye) }
      return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
    }

    case 'seder': {
      if (a === '0' && !s.incomplete) return enter(s, 'home', [], d, ctx)
      const seder = sederByDigit(Number(a))
      if (!seder) return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      return enter({ ...s, seder: seder.key, tractate: undefined }, 'tractate', [], d, ctx)
    }
    case 'tractate': {
      const list = tractatesOf(s.seder!)
      const tr = list[Number(a) - 1]
      if (!tr || !/^\d+$/.test(a ?? '')) return retry(s, [T.badChoice], d, ctx)
      return chooseTractate({ ...s, tractate: tr.key }, [], d, ctx)
    }
    case 'mode': {
      const tr = tractateByKey(s.tractate)!
      if (a === '1') return enter({ ...s, from: tr.firstDaf, to: tr.lastDaf }, 'confirm', [], d, ctx)
      if (a === '2') return enter(s, 'from', [], d, ctx)
      if (a === '3') return enter(s, 'seder', [], d, ctx)
      return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
    }
    case 'from': {
      const chk = checkRange(s.tractate, a, a)
      if (!chk.ok) return retry(s, [chk.error], d, ctx)
      return enter({ ...s, from: chk.from, to: undefined }, 'to', [], d, ctx)
    }
    case 'to': {
      const chk = checkRange(s.tractate, s.from, a === 'SKIP' ? s.from : a)
      if (!chk.ok) return retry(s, [chk.error], d, ctx)
      const cycle = await d.cycle()
      if (!cycle) return { state: s, result: bye(T.error) }
      const taken = await d.taken(cycle, chk.tractate.key)
      if (!isRangeFree({ from: chk.from, to: chk.to }, taken)) {
        if (s.learnerId && d.noteConflict) await d.noteConflict(s.learnerId, chk.tractate.key, chk.from, chk.to)
        return enter({ ...s, from: undefined, to: undefined }, 'from',
          [T.rangeTaken, T.freeAre, spokenFree(freeSegments(chk.tractate, taken))], d, ctx)
      }
      return enter({ ...s, to: chk.to }, 'confirm', [], d, ctx)
    }
    case 'confirm': {
      if (a === '2') return enter({ ...s, from: undefined, to: undefined }, 'mode', [], d, ctx)
      if (a !== '1') return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      const cycle = await d.cycle()
      if (!cycle || !s.learnerId) return { state: s, result: bye(T.error) }
      const res = await d.take({ learner: { id: s.learnerId }, cycle, tractate: s.tractate!, from: s.from!, to: s.to! })
      // סיכום במילים: "קיבלתם על עצמכם מסכת שבת מדף 10 עד דף 20. סך הכל 11 דפים."
      if (res.ok) {
        return enter({ ...s, from: undefined, to: undefined, incomplete: false }, 'after',
          [T.took, T.youTook, `${spokenRange(s.tractate!, s.from!, s.to!)}.`, T.dafCount(s.to! - s.from! + 1)], d, ctx)
      }
      if (res.reason === 'taken') {
        // מישהו אחר לקח את הדפים ברגע זה
        return enter({ ...s, from: undefined, to: undefined }, 'mode', [T.rangeTaken], d, ctx)
      }
      return { state: s, result: bye(T.error) }
    }
    case 'after': {
      if (a === '1') return enter(s, 'seder', [], d, ctx)
      if (a === '2' || timedOut) return { state: s, result: bye(T.bye) }
      return retry(s, [T.badChoice], d, ctx)
    }

    case 'cancel_pick': {
      const id = s.cancelIds?.[Number(a) - 1]
      if (!id) return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      return enter({ ...s, cancelId: id }, 'cancel_ok', [], d, ctx)
    }
    case 'cancel_ok': {
      if (a === '1' && s.cancelId && s.learnerId) {
        const ok = await d.cancel(s.cancelId, s.learnerId)
        return enter({ ...s, cancelId: undefined }, 'home', [ok ? T.cancelled : T.error], d, ctx)
      }
      return enter({ ...s, cancelId: undefined }, 'home', [], d, ctx)
    }
  }
}
