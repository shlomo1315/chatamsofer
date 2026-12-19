// זרימת חלוקת הש"ס בטלפון (קו הקוויטלאך, מקש 2).
//
// ת"ז → לומד חדש: שם (הקלטה + תמלול + אישור) → טלפון → עיר (הקלטה + תמלול + אישור) → רישום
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
import { T, spokenFree, spokenRange } from './texts'

export type ShasStep =
  | 'id' | 'name_rec' | 'name_ok' | 'phone_ok' | 'phone_dial' | 'city_rec' | 'city_ok'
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
  reg?: { nameAudio?: string; nameText?: string; nameTakes?: number; phone?: string; cityAudio?: string; cityText?: string; city?: string; cityTakes?: number }
  seder?: SederKey
  tractate?: string
  from?: number
  to?: number
  cancelIds?: string[]
  cancelId?: string
  /** השיחה כבר נרשמה ביומן של הלומד */
  callLogged?: boolean
}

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
  hear(rec: { fileId?: string; path?: string; tlText?: string }, kind: 'name' | 'city', take: number): Promise<{ text: string; audio: string | null }>
  /** היישוב הרשמי הקרוב לתמלול, או ריק. */
  matchCity(text: string): Promise<string>
  /** רישום השיחה ביומן של הלומד (פעם אחת בשיחה). */
  logCall?(learnerId: string, info: { isNew: boolean }): Promise<void>
  /** ניסה לבחור דפים שכבר תפוסים (ביומן — עוזר להבין ביקוש). */
  noteConflict?(learnerId: string, tractate: string, from: number, to: number): Promise<void>
}

export type ShasCtx = { callerPhone: string; callId: string }
export type ShasOut = { state: ShasState; result: TlResult }

const MAX_TRIES = 3
const MAX_SEQ = 120
const MAX_TAKES = 3
const MAX_SPOKEN = 6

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
  if (s.tries + 1 >= MAX_TRIES) return { state: s, result: bye(T.noAnswer) }
  return enter(s, s.step!, lead, d, ctx, true)
}

// ── כניסה לשלב: מה לשאול ──

async function enter(s: ShasState, step: ShasStep, lead: string[], d: ShasDeps, ctx: ShasCtx, isRetry = false): Promise<ShasOut> {
  switch (step) {
    case 'id':
      return ask(s, step, dial(10, say(...lead, T.askId), 5), isRetry)
    case 'name_rec':
      return ask(s, step, record(say(...lead, T.askName)), isRetry)
    case 'name_ok': {
      const t = s.reg?.nameText
      return ask(s, step, menu(['1', '2'], t ? say(...lead, T.heard, t, T.confirmOrRedo) : say(...lead, T.nameUnclear)), isRetry)
    }
    case 'phone_ok':
      return ask(s, step, menu(['1', '2'], [...say(...lead, T.phoneIs), digitsFile(ctx.callerPhone), ...say(T.phoneConfirm)]), isRetry)
    case 'phone_dial':
      return ask(s, step, dial(11, say(...lead, T.askPhone), 9), isRetry)
    case 'city_rec':
      return ask(s, step, record(say(...lead, T.askCity)), isRetry)
    case 'city_ok': {
      const c = s.reg?.city || s.reg?.cityText
      return ask(s, step, menu(['1', '2'], c ? say(...lead, T.cityIs, c, T.confirmOrRedo) : say(...lead, T.cityUnclear)), isRetry)
    }
    case 'home': {
      const cycle = await d.cycle()
      if (!cycle || !s.learnerId) return { state: s, result: bye(T.error) }
      const list = await d.commitments(s.learnerId, cycle.id)
      const spoken = list.slice(0, MAX_SPOKEN).map((c) => `${spokenRange(c.tractate, c.from_daf, c.to_daf)}.`)
      const keys = list.length ? ['1', '2', '3', '9'] : ['1', '3', '9']
      return ask(s, step, menu(keys, say(
        ...lead,
        ...(list.length ? [T.yourList, ...spoken, list.length > MAX_SPOKEN ? T.andMore(list.length - MAX_SPOKEN) : ''] : [T.nothingYet]),
        T.homeAdd, list.length ? T.homeCancel : '', T.homeRepeat,
      )), isRetry)
    }
    case 'seder':
      return ask(s, step, menu(['0', ...SEDARIM.map((x) => String(x.digit))], say(...lead, T.sederMenu)), isRetry)
    case 'tractate': {
      const list = tractatesOf(s.seder!)
      // סדר עם מסכת אחת (זרעים, טהרות) — בלי שאלה
      if (list.length === 1) return chooseTractate({ ...s, tractate: list[0].key }, lead, d, ctx)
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

async function saveRegistration(s: ShasState, d: ShasDeps, ctx: ShasCtx): Promise<ShasOut> {
  const settings = await d.settings()
  const r = s.reg ?? {}
  const res = await d.register({
    idNumber: s.idNumber!, source: 'phone',
    fullName: r.nameText || null, nameTranscript: r.nameText || null, nameAudio: r.nameAudio || null,
    phone: r.phone || null,
    city: r.city || r.cityText || null, cityTranscript: r.cityText || null, cityAudio: r.cityAudio || null,
    isTest: !settings.open,
  })
  if (!res.ok) return { state: s, result: bye(T.error) }
  return toHome(s, res.learner, [T.registered], d, ctx, true)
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

  const step = s.step
  const isRecord = step === 'name_rec' || step === 'city_rec'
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
      return enter({ ...s, reg: { nameTakes: 0, cityTakes: 0 } }, 'name_rec', [T.newLearner], d, ctx)
    }

    case 'name_rec': {
      const take = (s.reg?.nameTakes ?? 0) + 1
      const heard = await d.hear(rec!, 'name', take)
      s.reg = { ...s.reg, nameTakes: take, nameText: heard.text, nameAudio: heard.audio ?? rec!.fileId ?? rec!.path }
      return enter(s, 'name_ok', [], d, ctx)
    }
    case 'name_ok': {
      if (a === '2' && (s.reg?.nameTakes ?? 0) < MAX_TAKES) return enter(s, 'name_rec', [], d, ctx)
      if (a !== '1' && a !== '2') return timedOut ? retry(s, [], d, ctx) : retry(s, [T.badChoice], d, ctx)
      // אישור, או שנגמרו ההקלטות החוזרות — ממשיכים (ההקלטה נשמרת, והמזכירות תשלים את השם)
      return isValidPhone(ctx.callerPhone) ? enter(s, 'phone_ok', [], d, ctx) : enter(s, 'phone_dial', [], d, ctx)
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
      const city = heard.text ? await d.matchCity(heard.text) : ''
      s.reg = { ...s.reg, cityTakes: take, cityText: heard.text, city, cityAudio: heard.audio ?? rec!.fileId ?? rec!.path }
      return enter(s, 'city_ok', [], d, ctx)
    }
    case 'city_ok': {
      if (a === '2' && (s.reg?.cityTakes ?? 0) < MAX_TAKES) return enter(s, 'city_rec', [], d, ctx)
      if (a !== '1' && a !== '2') return retry(s, timedOut ? [] : [T.badChoice], d, ctx)
      return saveRegistration(s, d, ctx)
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
      if (a === '0') return enter(s, 'home', [], d, ctx)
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
        return enter({ ...s, from: undefined, to: undefined }, 'after',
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
