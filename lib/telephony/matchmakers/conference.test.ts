import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// מסד בזיכרון: נרשמים והגדרות. מדמה את הקריאות של המטפל, כולל אילוץ הייחודיות על הנייד (23505).
type Row = Record<string, unknown>
const store = { regs: [] as Row[], voices: null as string | null, tl: null as string | null, attend: null as string | null, beforeInsert: null as null | (() => void) }
const settingRows = () => [
  ...(store.voices === null ? [] : [{ key: 'matchmakers_voices', value: store.voices }]),
  ...(store.tl === null ? [] : [{ key: 'matchmakers_voices_tl', value: store.tl }]),
]
// ההעלאה לטכנוליין רצה ברקע ונבדקת בנפרד; כאן רק מוודאים מתי היא מופעלת
const kick = vi.fn()
vi.mock('@/lib/matchmaker/conferenceVoiceSync', async (orig) => ({
  ...(await orig<typeof import('@/lib/matchmaker/conferenceVoiceSync')>()),
  kickConferenceVoiceSync: (...a: unknown[]) => kick(...a),
}))
const kickStt = vi.fn()
vi.mock('@/lib/matchmaker/conferenceTranscribe', () => ({ kickConferenceTranscribe: (...a: unknown[]) => kickStt(...a) }))
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: (t: string) => t === 'app_settings'
      ? { select: () => ({
        in: async () => ({ data: settingRows(), error: null }),
        eq: () => ({ maybeSingle: async () => ({ data: store.attend === null ? null : { value: store.attend }, error: null }) }),
      }) }
      : {
        select: () => ({ eq: (c: string, v: string) => ({
          maybeSingle: async () => ({ data: store.regs.find((r) => r[c] === v) ?? null, error: null }),
          order: () => ({ limit: async () => ({ data: store.regs.filter((r) => r[c] === v).slice(0, 1), error: null }) }),
        }) }),
        update: (u: Row) => ({ eq: async (_c: string, id: string) => { Object.assign(store.regs.find((r) => r.id === id) ?? {}, u); return { error: null } } }),
        insert: async (row: Row) => {
          store.beforeInsert?.()
          if (store.regs.some((r) => r.phone === row.phone)) return { error: { code: '23505', message: 'duplicate' } }
          store.regs.push({ id: `r${store.regs.length}`, ...row }); return { error: null }
        },
      },
  }),
}))

import { dispatch } from '../index'
import { __resetRateLimits } from '@/lib/rateLimit'
import { conferenceLine } from './conference'
import { LINE_VOICE_MESSAGES } from '../kvitel/lineVoice'

const SECRET = 'mm-secret-9'
const CALLER = '0501234567'
const call0 = (params: Record<string, string>, over: Record<string, string> = {}) =>
  dispatch('matchmakers', SECRET, 'kenes', { PBXphone: CALLER, PBXcallId: 'c1', ...over, ...params })
// כל השלבים שאחרי הכניסה: המתקשר כבר הקיש 1 לרישום
const call = (params: Record<string, string>, over: Record<string, string> = {}) => call0({ enter: '1', ...params }, over)
const json = (r: { body: unknown }) => JSON.stringify(r.body)
const NAME = { name: 'PATH', PATH_name: '/rec/name1.wav' }
const CITY = { city: 'PATH', PATH_city: '/rec/city1.wav' }

beforeEach(() => {
  process.env.TECHNOLINE_MATCHMAKERS_SECRET = SECRET
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  __resetRateLimits()
  store.regs = []; store.voices = null; store.tl = null; store.attend = null; store.beforeInsert = null; kick.mockReset()
  conferenceLine.closed = false
})

it('20.12: הרישום נסגר — כל מתקשר, רשום או לא, שומע "הרישום לכנס נסגר" ומנותק בלי שמירה', async () => {
  conferenceLine.closed = true
  for (const r of [await call0({}), await call({ mobile1: CALLER, ...NAME, ...CITY, terms: '1', tzintuk: '1' })]) {
    expect(json(r)).toContain('הרישום לכנס נסגר')
    expect(json(r)).toContain('hangup')
  }
  expect(store.regs).toHaveLength(0)
})
afterEach(() => { delete process.env.TECHNOLINE_MATCHMAKERS_SECRET; vi.restoreAllMocks() })

describe('רישום לכנס שדכנים בטלפון', () => {
  it('רישום מלא: נייד, שם, עיר, תקנון ואישור ב-1, ואז שמירה וניתוק', async () => {
    // 🔴 15.12: בכניסה מקישים 1 לרישום, ורק אז נשאלים על הנייד (ה-1 לא נקלט כחלק מהנייד)
    const r0 = await call0({})
    expect(r0.body).toMatchObject({ type: 'simpleMenu', name: 'enter', enabledKeys: '1' })
    expect(json(r0)).toContain('הינכם מועברים לרישום')
    expect(json(r0)).toContain('לכניסה לרישום הקישו 1')
    expect(json(r0)).not.toContain('הזן מספר נייד')

    // 🔴 15.12: max=11 כדי שהסולמית אחרי עשר ספרות תסיים את ההקשה ולא תיפול על הקלטת השם
    const r1 = await call({})
    expect(r1.body).toMatchObject({ type: 'getDTMF', name: 'mobile1', max: 11, skipKey: '#' })
    expect(json(r1)).not.toContain('הינכם מועברים לרישום')
    expect(json(r1)).toContain('הזן מספר נייד וסולמית לסיום')

    const r2 = await call({ mobile1: '0521112223' })
    expect(r2.body).toMatchObject({ type: 'record', name: 'name' })
    expect(json(r2)).toContain('שם משפחה ופרטי')

    const r3 = await call({ mobile1: '0521112223', ...NAME })
    expect(r3.body).toMatchObject({ type: 'record', name: 'city' })
    expect(json(r3)).toContain('עיר המגורים')

    const r4 = await call({ mobile1: '0521112223', ...NAME, ...CITY })
    expect(r4.body).toMatchObject({ type: 'simpleMenu', name: 'terms', enabledKeys: '1' })
    expect(store.regs).toHaveLength(0)

    const r4b = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: '1' })
    expect(r4b.body).toMatchObject({ type: 'simpleMenu', name: 'tzintuk', enabledKeys: '1' })
    expect(json(r4b)).toContain('צינתוק')
    expect(store.regs).toHaveLength(0)

    const r5 = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: '1' })
    expect(json(r5)).toContain('ההרשמה נקלטה בהצלחה')
    expect(JSON.parse(json(r5)).at(-1)).toEqual({ type: 'hangup' })
    expect(store.regs).toHaveLength(1)
    expect(store.regs[0]).toMatchObject({ phone: '0521112223', call_id: 'c1', name_audio: '/rec/name1.wav', city_audio: '/rec/city1.wav' })
    expect(store.regs[0].terms_accepted_at).toBeTruthy()
  })

  it('🔴 07.12: נשמר מזהה הקובץ (FILEID_) של כל הקלטה, והתמלול מופעל ברקע אחרי השמירה', async () => {
    kickStt.mockReset()
    const rec = { name: '17791', FILEID_name: 'fid-name', city: '17791', FILEID_city: 'fid-city' }
    await call({ mobile1: '0521112223', ...rec })
    expect(kickStt).not.toHaveBeenCalled()
    await call({ mobile1: '0521112223', ...rec, terms: '1', tzintuk: '1' })
    expect(store.regs[0]).toMatchObject({ name_audio: '17791', name_file_id: 'fid-name', city_file_id: 'fid-city' })
    expect(kickStt).toHaveBeenCalledTimes(1)
  })

  it('נייד לא תקין: חוזר על השאלה עם הודעת שגיאה, ומתנתק אחרי שלושה ניסיונות', async () => {
    for (const bad of ['0431234567', '052111222', '05211122233', 'abc']) {
      const r = await call({ mobile1: bad })
      expect(r.body).toMatchObject({ type: 'getDTMF', name: 'mobile2' })
      expect(json(r)).toContain('אינו תקין')
    }
    const r3 = await call({ mobile1: '123', mobile2: '456' })
    expect(r3.body).toMatchObject({ type: 'getDTMF', name: 'mobile3' })
    const r4 = await call({ mobile1: '123', mobile2: '456', mobile3: '789' })
    expect(json(r4)).toContain('נא להתקשר שוב')
    expect(JSON.parse(json(r4)).at(-1)).toEqual({ type: 'hangup' })
    // ניסיון שני תקין ממשיך הלאה
    const ok = await call({ mobile1: '123', mobile2: '0541234567' })
    expect(ok.body).toMatchObject({ type: 'record', name: 'name' })
    expect(store.regs).toHaveLength(0)
  })

  it('סולמית בלבד שומרת את מספר המתקשר, ונשמר הנייד של המתקשר', async () => {
    const r = await call({ mobile1: 'SKIP' })
    expect(r.body).toMatchObject({ type: 'record', name: 'name' })
    const done = await call({ mobile1: 'SKIP', ...NAME, ...CITY, terms: '1', tzintuk: '1' })
    expect(json(done)).toContain('ההרשמה נקלטה בהצלחה')
    expect(store.regs[0]).toMatchObject({ phone: CALLER, caller_phone: CALLER })
  })

  it('סולמית כשהמתקשר חסוי או לא נייד: מבקשים להקיש נייד ולא שומרים כלום', async () => {
    for (const hidden of ['', 'anonymous', '021234567', '97231234567']) {
      const r = await call({ mobile1: 'SKIP' }, { PBXphone: hidden })
      expect(r.body).toMatchObject({ type: 'getDTMF', name: 'mobile2' })
      expect(json(r)).toContain('לא הצלחנו לזהות')
    }
    // המתקשר מקיש אז נייד תקין
    const ok = await call({ mobile1: 'SKIP', mobile2: '0541234567' }, { PBXphone: '' })
    expect(ok.body).toMatchObject({ type: 'record', name: 'name' })
    expect(store.regs).toHaveLength(0)
  })

  it('כבר נרשם: אין שורה כפולה, ושומעים "נרשמת כבר" כבר אחרי הקשת הנייד', async () => {
    const first = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: '1' })
    expect(json(first)).toContain('ההרשמה נקלטה')
    const again = await call({ mobile1: '0521112223' }, { PBXcallId: 'c2' })
    expect(json(again)).toContain('נרשמת כבר במערכת בהצלחה')
    expect(JSON.parse(json(again)).at(-1)).toEqual({ type: 'hangup' })
    // גם בשמירת הנייד של המתקשר
    const viaCaller = await call({ mobile1: 'SKIP' }, { PBXcallId: 'c3', PBXphone: '0521112223' })
    expect(json(viaCaller)).toContain('נרשמת כבר')
    // וגם אם הגיע עד סוף הזרימה
    const full = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: '1' }, { PBXcallId: 'c4' })
    expect(json(full)).toContain('נרשמת כבר')
    expect(store.regs).toHaveLength(1)
  })

  it('פנייה חוזרת של אותה שיחה בצעד האחרון אינה יוצרת כפילות ומחזירה תודה', async () => {
    const p = { mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: '1' }
    await call(p); const retry = await call(p)
    expect(json(retry)).toContain('ההרשמה נקלטה בהצלחה')
    expect(store.regs).toHaveLength(1)
  })

  it('שתי שיחות במקביל עם אותו נייד: אחת נרשמת, השנייה מקבלת "נרשמת כבר"', async () => {
    const p = { mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: '1' }
    // השיחה השנייה מסיימת את השמירה בדיוק בין הבדיקה להכנסה
    store.beforeInsert = () => { store.beforeInsert = null; store.regs.push({ id: 'race', phone: '0521112223', call_id: 'other' }) }
    const r = await call(p)
    expect(json(r)).toContain('נרשמת כבר')
    expect(store.regs).toHaveLength(1)
  })

  it('שיחה שנותקה לפני אישור התקנון לא נרשמת, וניתן להירשם בשיחה חדשה', async () => {
    await call({ mobile1: '0521112223' })
    await call({ mobile1: '0521112223', ...NAME })
    await call({ mobile1: '0521112223', ...NAME, ...CITY })
    const hung = await call({ mobile1: '0521112223', ...NAME, ...CITY }, { PBXcallStatus: 'HANGUP' })
    expect(hung.body).toEqual({ type: 'hangup' })
    expect(store.regs).toHaveLength(0)
    const next = await call({ mobile1: '0521112223' }, { PBXcallId: 'c9' })
    expect(next.body).toMatchObject({ type: 'record', name: 'name' })
  })

  it('🔴 15.12: בכניסה הוקש מקש אחר או לא הוקש: ניתוק בלי רישום', async () => {
    const r = await call0({ enter: 'ERROR' })
    expect(json(r)).toContain('לא נבחרה כניסה לרישום')
    expect(JSON.parse(json(r)).at(-1)).toEqual({ type: 'hangup' })
    expect(store.regs).toHaveLength(0)
  })

  it('קבלת צינתוקים שלא אושרה ב-1: לא נרשם', async () => {
    const r = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: '1', tzintuk: 'ERROR' })
    expect(json(r)).toContain('לא אושרה קבלת צינתוקים')
    expect(store.regs).toHaveLength(0)
  })

  it('תקנון שלא אושר ב-1: לא נרשם', async () => {
    const r = await call({ mobile1: '0521112223', ...NAME, ...CITY, terms: 'ERROR' })
    expect(json(r)).toContain('ההרשמה לא נקלטה')
    expect(store.regs).toHaveLength(0)
  })

  it('בלי הקלטות: כל הודעה מושמעת בטקסט הזמני', async () => {
    const r = await call({ mobile1: '0521112223', ...NAME, ...CITY })
    expect(r.body).toMatchObject({ type: 'simpleMenu', name: 'terms' })
    expect(json(r)).toContain('כאן יוקרא תקנון')
    expect(json(r)).not.toContain('fileLink')
  })

  it('שיחה מלאה עם הקלטות שהועלו לטכנוליין: כל הודעה מושמעת מהקובץ שם (fileName), בלי קישור חיצוני', async () => {
    const ids = ['intro', 'enter', 'not_entered', 'ask_mobile', 'bad_mobile', 'no_caller', 'give_up', 'ask_name', 'ask_city', 'terms', 'terms_confirm', 'not_approved', 'tzintuk_confirm', 'tzintuk_declined', 'thanks', 'already', 'fail', 'attend_msg', 'attend_ask', 'attend_yes', 'attend_no', 'closed', ...LINE_VOICE_MESSAGES.map((m) => m.id)]
    store.voices = JSON.stringify(Object.fromEntries(ids.map((id) => [id, `${id}-aaaaaaaaaaaa.wav`])))
    store.tl = JSON.stringify({ ext: '77', uploaded: ids.map((id) => `mm_${id}_aaaaaaaaaaaa`), generated: [] })
    const call = (params: Record<string, string>, over: Record<string, string> = {}) => call0({ enter: '1', ...params }, { PBXextensionId: '77', ...over })
    const files = (r: { body: unknown }) => ([r.body].flat() as { files?: unknown[] }[]).flatMap((x) => x.files ?? [])
    const asLinks = (...xs: string[]) => xs.map((id) => ({ fileName: `mm_${id}_aaaaaaaaaaaa` }))

    expect(files(await call0({}, { PBXextensionId: '77' }))).toEqual(asLinks('intro', 'enter'))
    expect(files(await call0({ enter: 'ERROR' }, { PBXextensionId: '77' }))).toEqual(asLinks('not_entered'))
    expect(files(await call({}))).toEqual(asLinks('ask_mobile'))
    expect(files(await call({ mobile1: '123' }))).toEqual(asLinks('bad_mobile', 'ask_mobile'))
    expect(files(await call({ mobile1: 'SKIP' }, { PBXphone: '' }))).toEqual(asLinks('no_caller', 'bad_mobile', 'ask_mobile'))
    expect(files(await call({ mobile1: '1', mobile2: '2', mobile3: '3' }))).toEqual(asLinks('give_up'))
    const m = { mobile1: '0521112223' }
    expect(files(await call(m))).toEqual(asLinks('ask_name'))
    expect(files(await call({ ...m, ...NAME }))).toEqual(asLinks('ask_city'))
    expect(files(await call({ ...m, ...NAME, ...CITY }))).toEqual(asLinks('terms', 'terms_confirm'))
    expect(files(await call({ ...m, ...NAME, ...CITY, terms: 'ERROR' }))).toEqual(asLinks('not_approved'))
    expect(files(await call({ ...m, ...NAME, ...CITY, terms: '1' }))).toEqual(asLinks('tzintuk_confirm'))
    expect(files(await call({ ...m, ...NAME, ...CITY, terms: '1', tzintuk: 'ERROR' }))).toEqual(asLinks('tzintuk_declined'))
    expect(files(await call({ ...m, ...NAME, ...CITY, terms: '1', tzintuk: '1' }))).toEqual(asLinks('thanks'))
    expect(files(await call(m, { PBXcallId: 'c2' }))).toEqual(asLinks('already'))
    expect(json(await call({}))).not.toContain('fileLink')
    expect(kick).toHaveBeenLastCalledWith('77', false)
  })

  it('הקלטה שעוד לא הועלתה לשלוחה הזו מוקראת מהטקסט (לא שקט), וההעלאה מופעלת ברקע', async () => {
    store.voices = JSON.stringify({ intro: 'intro-aaaaaaaaaaaa.wav' })
    const r = await call0({}, { PBXextensionId: '77' })
    expect(json(r)).toContain('הינכם מועברים לרישום')
    expect(json(r)).not.toContain('fileLink')
    expect(kick).toHaveBeenLastCalledWith('77', true)
    // הועלתה לשלוחה אחרת: עדיין טקסט
    store.tl = JSON.stringify({ ext: '55', uploaded: ['mm_intro_aaaaaaaaaaaa'], generated: [] })
    expect(json(await call0({}, { PBXextensionId: '77' }))).toContain('הינכם מועברים לרישום')
    // הועלתה לשלוחה הזו: הקובץ
    store.tl = JSON.stringify({ ext: '77', uploaded: ['mm_intro_aaaaaaaaaaaa'], generated: [] })
    const done = await call0({}, { PBXextensionId: '77' })
    expect(json(done)).toContain('"fileName":"mm_intro_aaaaaaaaaaaa"')
    expect(json(done)).not.toContain('הינכם מועברים לרישום')
  })

  it('הקלטה חלקית: רק ההודעות שהועלו מושמעות מקובץ, והשאר בטקסט. הגדרה פגומה או זרה מתעלמים ממנה', async () => {
    store.voices = JSON.stringify({ intro: 'intro-aaaaaaaaaaaa.wav', ask_mobile: 'https://evil.example/x.wav', ask_name: 'intro-aaaaaaaaaaaa.wav', bogus: 'bogus-aaaaaaaaaaaa.wav' })
    store.tl = JSON.stringify({ ext: '77', uploaded: ['mm_intro_aaaaaaaaaaaa'], generated: [] })
    const r = await call0({}, { PBXextensionId: '77' })
    expect(json(r)).toContain('"fileName":"mm_intro_aaaaaaaaaaaa"')
    expect(json(r)).toContain('לכניסה לרישום הקישו 1')
    const r1 = await call({}, { PBXextensionId: '77' })
    expect(json(r1)).toContain('הזן מספר נייד וסולמית')
    expect(json(r1)).not.toContain('evil.example')
    expect(json(await call({ mobile1: '0521112223' }))).toContain('הקלט בקול ברור שם משפחה')
    store.voices = '{לא json'
    expect(json(await call0({}))).toContain('הינכם מועברים לרישום')
  })


  it('סוד שגוי נדחה בלי לגעת במסד, והגבלת קצב חוסמת הצפה', async () => {
    const bad = await dispatch('matchmakers', 'wrong', 'kenes', { PBXphone: CALLER })
    expect(bad.status).toBe(404)
    let last = ''
    for (let i = 0; i < 202; i++) last = json(await call({}))
    expect(last).toContain('נא להתקשר שוב מאוחר יותר')
  })
})

describe('אישור השתתפות בהתקשרות חזרה (16.12)', () => {
  const reg = { id: 'r9', phone: CALLER, caller_phone: CALLER, call_id: 'old' }
  it('לפני השליחה: נרשם שמתקשר מקבל את הקו הרגיל', async () => {
    store.regs = [{ ...reg }]
    expect((await call0({})).body).toMatchObject({ type: 'simpleMenu', name: 'enter' })
  })
  it('אחרי השליחה: נרשם שומע את ההודעה, 1 = אישר (נשמר כהתקשרות חזרה)', async () => {
    store.regs = [{ ...reg }]; store.attend = JSON.stringify({ open: true })
    const r0 = await call0({})
    expect(r0.body).toMatchObject({ type: 'simpleMenu', name: 'attend', enabledKeys: '1,2' })
    expect(json(r0)).toContain('הודעה לנרשמים לכינוס')
    const r1 = await call0({ attend: '1' })
    expect(json(r1)).toContain('השתתפותכם בכינוס אושרה')
    expect(store.regs[0]).toMatchObject({ attend: 'yes', attend_via: 'callback' })
  })
  it('2 = ביטל; בלי הקשה — בקשת ההקשה עוד פעם', async () => {
    store.regs = [{ ...reg }]; store.attend = JSON.stringify({ open: true })
    expect((await call0({ attend: 'ERROR' })).body).toMatchObject({ type: 'simpleMenu', name: 'attend2' })
    await call0({ attend: 'ERROR', attend2: '2' })
    expect(store.regs[0]).toMatchObject({ attend: 'no' })
  })
  it('נרשם לפי הנייד שממנו התקשר בהרשמה (נייד רשום אחר)', async () => {
    store.regs = [{ ...reg, phone: '0529998887' }]; store.attend = JSON.stringify({ open: true })
    expect((await call0({})).body).toMatchObject({ name: 'attend' })
  })
  it('מי שלא נרשם עובר לרישום הרגיל', async () => {
    store.attend = JSON.stringify({ open: true })
    expect((await call0({})).body).toMatchObject({ type: 'simpleMenu', name: 'enter' })
  })
  it('מספר חסוי: אחרי הקשת נייד רשום — אישור ההשתתפות במקום "נרשמת כבר"', async () => {
    store.regs = [{ ...reg, phone: '0521112223', caller_phone: '' }]; store.attend = JSON.stringify({ open: true })
    const r = await call({ mobile1: '0521112223' }, { PBXphone: '' })
    expect(r.body).toMatchObject({ name: 'attend' })
    await call({ mobile1: '0521112223', attend: '1' }, { PBXphone: '' })
    expect(store.regs[0]).toMatchObject({ attend: 'yes' })
  })
  it('הקשה מהשיחה היוצאת נשמרת לפי המספר שאליו התקשרנו', async () => {
    store.regs = [{ ...reg }]
    const r = await dispatch('matchmakers', SECRET, 'attend', { PBXphone: CALLER, PBXcallId: 'c5', digit: '2' })
    expect(r.body).toMatchObject([{ type: 'goTo', goTo: '/', addParams: { attend_done: 'no' } }])
    expect(store.regs[0]).toMatchObject({ attend: 'no', attend_via: 'call' })
    // goTo בלי attend_done: הנרשם שענה עכשיו בשיחה שומע רק תודה, לא את ההודעה שוב
    store.attend = JSON.stringify({ open: true })
    const g = await call0({}, { PBXphone: CALLER })
    expect(json(g)).toContain('תודה רבה על העדכון')
    // המעבר לשלוחה הראשית: רק התודה, בלי לשמור שוב ובלי רישום
    const t = await call({ attend_done: 'no' }, { PBXphone: CALLER })
    expect(json(t)).toContain('תודה רבה על העדכון')
    expect(json(t)).toContain('hangup')
  })
})
