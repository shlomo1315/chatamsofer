import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסלול הרישום המלא (חלוקה "בטלפון בלבד"): ת"ז → תאריך לידה → טלפון → 2 הצהרות → רישום → מוקד.
const { data, dist, rules, notify } = vi.hoisted(() => ({
  data: {
    findMemberById: vi.fn(), findRegistrantById: vi.fn(), findRegistrantByPassportDigits: vi.fn(), findMemberByPassportDigits: vi.fn(), findMembersByPhone: vi.fn(), latestDistribution: vi.fn(),
    getRecipient: vi.fn(), pickupEverStarted: vi.fn(), centerOpening: vi.fn(), isCenterPostponed: vi.fn().mockResolvedValue(false), getCenter: vi.fn(), getSpokenCenter: vi.fn(), getVoucherEmail: vi.fn(),
    centerCapacities: vi.fn(), openCenters: vi.fn(), saveCenterChoice: vi.fn(), loadCard: vi.fn(), clearFailedCard: vi.fn(),
  },
  dist: { getOpenDistribution: vi.fn(), isRegistrationDeadlinePassed: vi.fn(), registerToOpenDistribution: vi.fn(), testDistributionFor: vi.fn(), getLiveDistribution: vi.fn().mockResolvedValue(null) },
  rules: { getDistRules: vi.fn() },
  notify: { notifyHolidayReceived: vi.fn() },
}))
vi.mock('./holidaysData', async (orig) => ({ ...(await orig<typeof import('./holidaysData')>()), ...data }))
vi.mock('@/lib/holidayDistributions', () => dist)
vi.mock('@/lib/holidayCards', () => ({ linkHolidayCard: vi.fn() }))
vi.mock('@/lib/holidayNotify', () => notify)
vi.mock('@/lib/holidayDistRules', async (orig) => ({ ...(await orig<typeof import('@/lib/holidayDistRules')>()), ...rules }))
const fx = vi.hoisted(() => {
  // app_settings בזיכרון: key → value. insert על מפתח קיים = התנגשות (נעילה תפוסה).
  const store = new Map<string, string>()
  const db = {
    store,
    from: () => ({
      insert: async (row: { key: string; value?: string }) => {
        if (store.has(row.key)) return { error: { code: '23505' } }
        store.set(row.key, row.value ?? ''); return { error: null }
      },
      upsert: async (row: { key: string; value?: string }) => { store.set(row.key, row.value ?? ''); return { error: null } },
      delete: () => ({ eq: async (_c: string, key: string) => { store.delete(key); return { error: null } } }),
      select: () => ({
        eq: (_c: string, key: string) => ({
          maybeSingle: async () => ({ data: store.has(key) ? { key, value: store.get(key) } : null }),
        }),
        like: async (_c: string, pattern: string) => {
          const prefix = pattern.replace(/%$/, '')
          return { count: [...store.keys()].filter(k => k.startsWith(prefix)).length }
        },
      }),
    }),
  }
  return { db, sendFax: vi.fn(), holidayVoucherFor: vi.fn() }
})
vi.mock('@/lib/apiAuth', async (orig) => ({ ...(await orig<typeof import('@/lib/apiAuth')>()), getServiceClient: () => fx.db }))
vi.mock('@/lib/holidayVoucherFor', async (orig) => ({ ...(await orig<typeof import('@/lib/holidayVoucherFor')>()), holidayVoucherFor: fx.holidayVoucherFor }))
vi.mock('../interaction', async (orig) => ({ ...(await orig<typeof import('../interaction')>()), sendFax: fx.sendFax }))
vi.mock('@/lib/holidayPhoneMessages', () => ({
  getHolidayMessages: async () => Object.fromEntries(Object.entries({
    main_menu: 'תפריט ראשי', reg_main_menu: 'שלוחת חנוכה: רישום 1 זכאות 2 מוקד 3', reg_notice: 'הודעה מקדימה',
    reg_welcome: 'ברוכים הבאים', reg_ask_id: 'הקישו תעודת זהות', id_invalid: 'מספר שגוי', not_found: 'לא נמצאתם',
    not_eligible: 'אינכם זכאים', family_rejected: 'הרישום שלכם אינו מאושר', family_rejected_noreason: 'הרישום שלכם אינו מאושר', family_rejected_reason: 'הרישום נדחה. סיבה: {reason}', lineage_fault_notice: 'עדכנו שוב את סדר הדורות', reg_deep_review: 'פנו למשרד', reg_ask_birth: 'הקישו תאריך לידה', reg_ask_birth_couple: 'תאריך לידה של הבעל או של האשה',
    reg_id_not_found: 'מספר זהות זה אינו מופיע במערכת. בהצלחה', reg_final_plural: 'הרשמתכם התקבלה בהצלחה במערכת',
    reg_already_received: 'הרישום שלכם כבר נקלט במערכת',
    reg_birth_mismatch: 'תאריך לא תואם', reg_ask_id_full: 'הקישו ת"ז כולל ספרת ביקורת',
    reg_to_registration: 'הינכם מועברים לרישום לחלוקה', reg_questions_notice: 'שימו לב מספר שאלות',
    reg_birth_no_match: 'אינו תואם לתאריך שמעודכן במערכת', reg_ask_phone: 'הקישו טלפון', reg_phone_mismatch: 'טלפון לא תואם',
    identify: 'שלום {name}', reg_ask_lineage: 'הצהרת ייחוס', reg_ask_need: 'הצהרת נזקקות', reg_declined: 'הרישום לא בוצע',
    reg_success_received: 'הרישום שלכם נקלט במערכת', reg_success_pending: 'נרשמתם', reg_to_centers: 'מעבר למוקד',
    reg_center_later: 'המוקד ייבחר אחר כך', center_hours_later: 'השעות יפורסמו', reg_goodbye: 'להתראות',
    center_confirm: 'לאישור {center} הקישו 1', center_success: 'נבחר {center}', center_already: 'המוקד שלכם',
    already: '{name} כבר רשומים ל{distribution}', failed: 'תקלה', closed: 'סגור', center_full: 'מלא',
    ask_id: 'הקישו ת"ז', phase_menu: 'תפריט ארבעה מקשים', phase_menu_open: 'פתיח הודעה משמחת למעבר לרישום הקישו 1', phase_menu_setup: 'תפריט הכנה בלי רישום', elig_already_registered: 'כבר נרשמתם לחלוקה זו', elig_registered_pending: 'ממתינה לאישור', elig_can_apply: 'זכאים להגיש בקשה', elig_registration_passed: 'זמן הרישום חלף', center_yours: 'המוקד שבחרתם', center_update_later: 'עדכון מדויק יימסר', general_announcements: 'הודעה כללית לכולם', phase_not_open: 'הרישום טרם נפתח', phase_closed_wait: 'הרישום נסגר עדכון יישלח', phase_not_registered: 'לא נמצא רישום',
    phase_dist_details: 'שלום {name} זכאים ל-{amount}', phase_menu_dist: 'תפריט החלוקה', center_assigned: 'משובצים למוקד {center} כתובת {address} ימים {hours}', center_strict_warning: 'אין לבוא בימים אחרים', center_ask_id: 'לשמיעת המוקד הקישו תז', center_none: 'טרם נבחר מוקד', email_ask_id: 'לשמיעת המייל הקישו תז', email_sent_to: 'נשלח למייל שמתחיל ב {email}', email_will_send: 'יישלח למייל {email}', email_none: 'אין מייל', phase_card_prompt: 'לשיוך כרטיס הקישו 1', pending_approval: 'ממתין', card_already: 'כרטיס כבר מחובר', center_none: 'אין מוקד',
    center_success_lock: 'נרשמתם למוקד {center} אין אפשרות לשנות', center_voucher_notice: 'יישלח שובר במייל',
    center_none_redirect: 'עדיין לא בחרתם מוקד מועברים לבחירה', centers_intro: 'בחירת מוקד', ask_region: 'בחרו אזור', ask_city_intro: 'בחרו עיר',
    centers_closed: 'בחירת המוקדים סגורה',
    phase_menu_centers: 'לבחירת המוקד הקישו 1 לשמיעת הזכאות הקישו 2', centers_ask_id: 'בחירת מוקד הקישו ת"ז',
    centers_not_pending: 'לא ניתן לבחור מוקד בשלב זה', centers_deep_review: 'הרישום שלכם לא הוסדר במערכת לתיקון נא לפנות למשרד',
    fax_birth_mismatch: 'תאריך הלידה אינו תואם', fax_birth_unknown: 'אין תאריך לידה שמור', fax_not_found: 'הזהות אינה במערכת',
    fax_not_registered: 'אינכם רשומים לחלוקה', fax_greeting: 'שלום משפחת {name}', fax_blocked: 'נחסמתם להיום',
    fax_already_today: 'השובר כבר נשלח היום', fax_warning: 'פקסים לא תמיד מגיעים ברורים', fax_queued: 'בקשתכם נרשמה ונחזור אליכם', fax_ask_number: 'הקישו מספר פקס',
    fax_invalid_number: 'מספר פקס שגוי', fax_sent: 'השובר נשלח לפקס', fax_failed: 'שליחת הפקס נכשלה', fax_no_center: 'לא בחרתם מוקד לשובר',
  }).map(([k, text]) => [k, { text }])),
}))

import { dispatch } from '../index'
import { validateResult } from '../schema'

const ID = '123456782'
const ben = {
  id: 'b1', family_name: 'כהן', full_name: 'משה', spouse_name: null, id_number: ID, spouse_id_number: null,
  is_active: true, eligibility_status: 'approved', birth_date: '1990-03-15', spouse_birth_date: null, marital_status: 'רווק',
  phone: '0527654321', phone2: null, spouse_phone: null,
}
const C1 = { id: 'c1', city: 'ירושלים', name: 'ירושלים', region: 'jerusalem', sort_order: 1 }
const C2 = { id: 'c2', city: 'בני ברק', name: 'בני ברק', region: 'center', sort_order: 2 }
const OPEN = { id: 'd1', name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 300, registration_open: true, phone_only: true, phone_number: '076' }
const RULES = { phoneOnly: true, blockDeepReview: true, autoApprove: true, hoursPublished: false, phoneNumber: '' }

let n = 0
const call = (p: Record<string, string> = {}, callId = `rc-${n}`) =>
  dispatch('main', 'main-secret-1', 'holidays', { PBXphone: '0501234567', PBXcallId: callId, menu_pick: '1', ...p })
const text = (r: { body: unknown }) => JSON.stringify(r.body)
const first = (r: { body: unknown }) => (Array.isArray(r.body) ? r.body[0] : r.body)
const full = { r_id: ID, r_bd: '15031990', r_ph: '0527654321' }

beforeEach(() => {
  n++
  vi.restoreAllMocks()
  for (const g of [data, dist, rules, notify]) for (const f of Object.values(g)) f.mockReset()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  process.env.TECHNOLINE_MAIN_SECRET = 'main-secret-1'
  dist.getOpenDistribution.mockResolvedValue(OPEN)
  rules.getDistRules.mockResolvedValue(RULES)
  data.findRegistrantById.mockResolvedValue(ben)
  data.getRecipient.mockResolvedValue(null)
  data.openCenters.mockResolvedValue({ centers: [C1, C2], taken: {} })
  data.centerCapacities.mockResolvedValue({})
  data.saveCenterChoice.mockResolvedValue(null)
  data.getSpokenCenter.mockResolvedValue({ city: 'ירושלים', name: 'ירושלים', address: 'רחוב א', hours: '10-12', audio_file: null })
  notify.notifyHolidayReceived.mockResolvedValue({ emailSent: true })
})

describe('רישום בטלפון בלבד', () => {
  it('תפריט נקי לחנוכה: 1 רישום, 2 זכאות, 3 מוקד', async () => {
    const r = await call({ menu_pick: '' })
    expect(first(r)).toMatchObject({ type: 'simpleMenu', enabledKeys: '1,2,3' })
    expect(text(r)).toContain('שלוחת חנוכה'); expect(text(r)).not.toContain('תפריט ראשי')
  })

  it('כניסה לשלוחה: מיד בקשת ת"ז כולל ספרת ביקורת, בלי הודעות לפני', async () => {
    const r = await call()
    expect(Array.isArray(r.body)).toBe(false)
    expect(first(r)).toMatchObject({ type: 'getDTMF', name: 'r_id', maskLog: true })
    expect((first(r) as { files: unknown[] }).files).toHaveLength(1)
    expect(text(r)).toContain('כולל ספרת ביקורת')
    expect(text(r)).not.toContain('הודעה מקדימה')
    expect(text(r)).not.toContain('ברוכים הבאים')
    expect(validateResult(r.body).ok).toBe(true)
  })

  it('ת"ז עם ספרת ביקורת שגויה — "מספר שגוי" וניסיון נוסף, בלי חיפוש במערכת', async () => {
    const r = await call({ r_id: '123456789' })
    expect(first(r)).toMatchObject({ name: 'r_id2' })
    expect(text(r)).toContain('מספר שגוי')
    expect(data.findRegistrantById).not.toHaveBeenCalled()
    expect(first(await call({ r_id: '12345678' }))).toMatchObject({ name: 'r_id2' })
  })

  it('ת"ז קיימת — שתי הודעות המעבר, ואז תאריך לידה, ואחריו טלפון', async () => {
    const r = await call({ r_id: ID })
    expect(first(r)).toMatchObject({ name: 'r_bd' })
    const t = text(r)
    expect(t.indexOf('הינכם מועברים לרישום לחלוקה')).toBeGreaterThan(-1)
    expect(t.indexOf('שימו לב מספר שאלות')).toBeGreaterThan(t.indexOf('הינכם מועברים לרישום לחלוקה'))
    expect(t.indexOf('הקישו תאריך לידה')).toBeGreaterThan(t.indexOf('שימו לב מספר שאלות'))
    expect(first(await call({ r_id: ID, r_bd: '15031990' }))).toMatchObject({ name: 'r_ph' })
  })

  it('תאריך לידה שגוי — "אינו תואם לתאריך שמעודכן במערכת" ושאלה חוזרת, ואז נכון ממשיך', async () => {
    const r = await call({ r_id: ID, r_bd: '01011990' })
    expect(first(r)).toMatchObject({ name: 'r_bd2' })
    expect(text(r)).toContain('אינו תואם לתאריך שמעודכן במערכת')
    expect(text(r)).toContain('הקישו תאריך לידה')
    expect(text(r)).not.toContain('הינכם מועברים לרישום')
    expect(first(await call({ r_id: ID, r_bd: '01011990', r_bd2: '15031990' }))).toMatchObject({ name: 'r_ph' })
  })

  it('באג: תאריך שגוי ואחריו סולמית (SKIP) — הודעת אי-ההתאמה מושמעת שוב ולא נבלעת', async () => {
    const r = await call({ r_id: ID, r_bd: '01011990', r_bd2: 'SKIP' })
    expect(first(r)).toMatchObject({ name: 'r_bd3' })
    expect(text(r)).toContain('אינו תואם לתאריך שמעודכן במערכת')
    expect(first(await call({ r_id: ID, r_bd: '01011990', r_bd2: 'SKIP', r_bd3: '15031990' }))).toMatchObject({ name: 'r_ph' })
  })

  it('טלפון שאינו בכרטסת — ניסיון נוסף', async () => {
    const r = await call({ r_id: ID, r_bd: '15031990', r_ph: '0500000000' })
    expect(first(r)).toMatchObject({ name: 'r_ph2' })
  })

  it('בדיקה מעמיקה נחסמת כשמסומן בחלוקה', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'deep_review' })
    const r = await call({ r_id: ID })
    expect(text(r)).toContain('פנו למשרד')
    expect(dist.registerToOpenDistribution).not.toHaveBeenCalled()
  })

  it('שתי הצהרות לפני הרישום; סירוב מסיים בלי רישום', async () => {
    expect(first(await call(full))).toMatchObject({ name: 'r_lin' })
    expect(first(await call({ ...full, r_lin: '1' }))).toMatchObject({ name: 'r_need' })
    const r = await call({ ...full, r_lin: '1', r_need: '2' })
    expect(text(r)).toContain('הרישום לא בוצע')
    expect(dist.registerToOpenDistribution).not.toHaveBeenCalled()
  })

  it('רישום מוצלח עד הסוף: נשמר, מייל "הבקשה התקבלה", הודעת הסיום וניתוק — בלי בחירת מוקד', async () => {
    dist.registerToOpenDistribution.mockResolvedValue({ ok: true, created: true, approved: true, recipientId: 'r1' })
    data.getRecipient.mockResolvedValueOnce(null).mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'approved' })
    const r = await call({ ...full, r_lin: '1', r_need: '1' })
    expect(dist.registerToOpenDistribution).toHaveBeenCalledWith('b1', 'phone', { phone: '0527654321', distribution: OPEN })
    expect(notify.notifyHolidayReceived).toHaveBeenCalledWith('r1')
    expect(text(r)).toContain('הרישום שלכם נקלט במערכת')
    expect(text(r)).toContain('הרשמתכם התקבלה בהצלחה במערכת')
    expect(text(r)).not.toContain('c_city')
    expect(data.openCenters).not.toHaveBeenCalled()
    expect(Array.isArray(r.body) && r.body.at(-1)).toMatchObject({ type: 'hangup' })
  })

  it('רישום שממתין לאישור — רק הודעת הסיום', async () => {
    dist.registerToOpenDistribution.mockResolvedValue({ ok: true, created: true, approved: false, recipientId: 'r1' })
    data.getRecipient.mockResolvedValueOnce(null).mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
    const r = await call({ ...full, r_lin: '1', r_need: '1' })
    expect(text(r)).toContain('הרשמתכם התקבלה בהצלחה במערכת')
    expect(text(r)).not.toContain('הרישום שלכם נקלט')
  })

  const WIFE = '000000018'
  const couple = { ...ben, marital_status: 'נשוי', spouse_name: 'שרה', spouse_id_number: WIFE, spouse_birth_date: '1992-07-01' }
  const alreadyHeard = (r: { body: unknown }) => {
    expect(text(r)).toContain('הרישום שלכם כבר נקלט במערכת')
    expect(text(r)).not.toContain('הרשמתכם')
    expect(text(r)).not.toContain('המוקד שלכם')
    expect(text(r)).not.toContain('הקישו תאריך לידה')
    expect(dist.registerToOpenDistribution).not.toHaveBeenCalled()
    expect(Array.isArray(r.body) && r.body.at(-1)).toMatchObject({ type: 'hangup' })
  }

  it('כבר רשום, ת"ז של הבעל — מיד אחרי הת"ז "כבר התקבל" וניתוק, בלי שאלות ובלי מוקד', async () => {
    data.findRegistrantById.mockResolvedValue(couple)
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: 'c1', approval_status: 'approved' })
    alreadyHeard(await call({ r_id: ID }))
    expect(data.getRecipient).toHaveBeenCalledWith('d1', 'b1', expect.any(String))
  })

  it('כבר רשום, ת"ז של האשה — אותה כרטסת, אותה הודעה', async () => {
    data.findRegistrantById.mockResolvedValue(couple)
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
    alreadyHeard(await call({ r_id: WIFE }))
    expect(data.findRegistrantById).toHaveBeenCalledWith(WIFE)
    expect(data.getRecipient).toHaveBeenCalledWith('d1', 'b1', expect.any(String))
  })

  it('רשום שבקשתו נדחתה — "אינכם זכאים" ולא "כבר התקבל"', async () => {
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'rejected' })
    const r = await call({ r_id: ID })
    expect(text(r)).toContain('אינכם זכאים')
    expect(text(r)).not.toContain('כבר נקלט')
  })

  it('לא נשואים: "הקישו את התאריך לידה" ורק התאריך של בעל הת"ז', async () => {
    const r = await call({ r_id: ID })
    expect(text(r)).toContain('הקישו תאריך לידה')
    expect(text(r)).not.toContain('הבעל או של האשה')
    expect(first(await call({ r_id: ID, r_bd: '15031990' }))).toMatchObject({ name: 'r_ph' })
    expect(first(await call({ r_id: ID, r_bd: '20071992' }))).toMatchObject({ name: 'r_bd2' })
  })

  it('ת"ז שלא קיימת במערכת — "אינו מופיע במערכת. בהצלחה" וניתוק, בלי ניסיון נוסף', async () => {
    data.findRegistrantById.mockResolvedValue(null)
    const r = await call({ r_id: ID })
    expect(text(r)).toContain('אינו מופיע במערכת. בהצלחה')
    expect(text(r)).not.toContain('r_id2')
    expect(Array.isArray(r.body) && r.body.at(-1)).toMatchObject({ type: 'hangup' })
  })

  it('דרכון עם אותיות: הקשת הספרות בלבד מזהה את הכרטסת וממשיכה לתאריך הלידה', async () => {
    const pass = { ...ben, id_number: 'AB1234567' }
    data.findRegistrantByPassportDigits.mockResolvedValue(pass)
    const r = await call({ r_id: '1234567' })
    expect(data.findRegistrantById).not.toHaveBeenCalled()
    expect(data.findRegistrantByPassportDigits).toHaveBeenCalledWith('1234567')
    expect(text(r)).toContain('הינכם מועברים לרישום לחלוקה')
    expect(text(r)).toContain('r_bd')
  })

  it('דרכון: רישום מלא עד הסוף עם הספרות בלבד', async () => {
    data.findRegistrantByPassportDigits.mockResolvedValue({ ...ben, id_number: 'AB1234567' })
    dist.registerToOpenDistribution.mockResolvedValue({ ok: true, created: true, approved: true, recipientId: 'rec1' })
    data.getRecipient.mockResolvedValueOnce(null).mockResolvedValue({ id: 'rec1', approval_status: 'approved' })
    const r = await call({ r_id: '1234567', r_bd: '15031990', r_ph: '0527654321', r_lin: '1', r_need: '1' })
    expect(dist.registerToOpenDistribution).toHaveBeenCalledWith('b1', 'phone', expect.anything())
    expect(text(r)).toContain('הרשמתכם התקבלה בהצלחה במערכת')
  })

  it('דרכון של 9 ספרות בלי אותיות וספרת ביקורת לא תקינה (556212027) — מזוהה ולא "מספר שגוי"', async () => {
    data.findRegistrantByPassportDigits.mockResolvedValue({ ...ben, id_number: '556212027' })
    const r = await call({ r_id: '556212027' })
    expect(data.findRegistrantByPassportDigits).toHaveBeenCalledWith('556212027')
    expect(text(r)).not.toContain('מספר שגוי')
    expect(text(r)).toContain('r_bd')
  })

  it('ת"ז שנשמרה עם אפס מוביל והוקשה ב-8 ספרות — מזוהה', async () => {
    data.findRegistrantByPassportDigits.mockResolvedValue({ ...ben, id_number: '012345678' })
    const r = await call({ r_id: '12345678' })
    expect(data.findRegistrantByPassportDigits).toHaveBeenCalledWith('12345678')
    expect(text(r)).toContain('r_bd')
  })

  it('דרכון עם אותיות שהספרות שלו הן במקרה ת"ז תקינה — לא "אינו מופיע", אלא חיפוש דרכון', async () => {
    data.findRegistrantById.mockResolvedValue(null)
    data.findRegistrantByPassportDigits.mockResolvedValue({ ...ben, id_number: 'AB123456782' })
    const r = await call({ r_id: ID })
    expect(data.findRegistrantByPassportDigits).toHaveBeenCalledWith(ID)
    expect(text(r)).not.toContain('אינו מופיע')
    expect(text(r)).toContain('r_bd')
  })

  it('ת"ז ישראלית רגילה ממשיכה לחפש לפי ת"ז, בלי חיפוש דרכון', async () => {
    const r = await call({ r_id: ID })
    expect(data.findRegistrantById).toHaveBeenCalledWith(ID)
    expect(data.findRegistrantByPassportDigits).not.toHaveBeenCalled()
    expect(text(r)).toContain('r_bd')
  })

  it('ספרות שאינן ת"ז תקינה ואינן דרכון מוכר (או תואמות כמה כרטסות) — "מספר שגוי" וניסיון נוסף', async () => {
    data.findRegistrantByPassportDigits.mockResolvedValue(null)
    const r = await call({ r_id: '1234567' })
    expect(text(r)).toContain('מספר שגוי')
    expect(first(r)).toMatchObject({ type: 'getDTMF', name: 'r_id2' })
    expect(dist.registerToOpenDistribution).not.toHaveBeenCalled()
  })

  it('סולמית שנשארה אחרי הת"ז (SKIP) — הודעות המעבר והתאריך שוב, בלי "אינו תואם"', async () => {
    const r = await call({ r_id: ID, r_bd: 'SKIP' })
    expect(first(r)).toMatchObject({ type: 'getDTMF', name: 'r_bd2' })
    expect(text(r)).toContain('הינכם מועברים לרישום לחלוקה')
    expect(text(r)).toContain('הקישו תאריך לידה')
    expect(text(r)).not.toContain('אינו תואם')
    expect(first(await call({ r_id: ID, r_bd: 'SKIP', r_bd2: '15031990' }))).toMatchObject({ name: 'r_ph' })
  })

  it('תאריך שגוי: 3 ניסיונות אמיתיים גם עם SKIP אחרי כל אחד, ואז הודעה וניתוק', async () => {
    const wrong = '01011990'
    const skips = { r_id: ID, r_bd: 'SKIP', r_bd2: wrong, r_bd3: 'SKIP', r_bd4: wrong, r_bd5: 'SKIP' }
    expect(first(await call(skips))).toMatchObject({ name: 'r_bd6' })
    const r = await call({ ...skips, r_bd6: wrong })
    expect(text(r)).toContain('אינו תואם לתאריך שמעודכן במערכת')
    expect(Array.isArray(r.body) && r.body.at(-1)).toMatchObject({ type: 'hangup' })
    const r3 = await call({ r_id: ID, r_bd: wrong, r_bd2: wrong, r_bd3: wrong })
    expect(text(r3)).not.toContain('r_bd4')
    expect(text(r3)).toContain('אינו תואם לתאריך שמעודכן במערכת')
    expect(Array.isArray(r3.body) && r3.body.at(-1)).toMatchObject({ type: 'hangup' })
  })

  it('רישום שנכשל — בלי הודעת "הרשמתכם התקבלה"', async () => {
    dist.registerToOpenDistribution.mockResolvedValue({ ok: false, error: 'x' })
    const r = await call({ ...full, r_lin: '1', r_need: '1' })
    expect(text(r)).toContain('תקלה')
    expect(text(r)).not.toContain('הרשמתכם התקבלה')
  })

  it('נשואים: "של הבעל או של האשה", ושני התאריכים מתקבלים', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, marital_status: 'נשואים', spouse_birth_date: '1992-07-20' })
    expect(text(await call({ r_id: ID }))).toContain('הבעל או של האשה')
    expect(first(await call({ r_id: ID, r_bd: '15031990' }))).toMatchObject({ name: 'r_ph' })
    expect(first(await call({ r_id: ID, r_bd: '20071992' }))).toMatchObject({ name: 'r_ph' })
    expect(first(await call({ r_id: ID, r_bd: '01012000' }))).toMatchObject({ name: 'r_bd2' })
  })
})

describe('מספרי ניסיון — כשהרישום סגור', () => {
  it('מספר ניסיון מקבל את תפריט חנוכה ונרשם לחלוקה הסגורה', async () => {
    dist.getOpenDistribution.mockResolvedValue(null)
    dist.testDistributionFor.mockResolvedValue(OPEN)
    const menuR = await call({ menu_pick: '' })
    expect(first(menuR)).toMatchObject({ enabledKeys: '1,2,3' })
    dist.registerToOpenDistribution.mockResolvedValue({ ok: true, created: true, approved: true, recipientId: 'r1' })
    data.getRecipient.mockResolvedValueOnce(null).mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'approved' })
    await call({ ...full, r_lin: '1', r_need: '1' })
    expect(dist.registerToOpenDistribution).toHaveBeenCalledWith('b1', 'phone', expect.objectContaining({ distribution: OPEN }))
  })

  it('מספר רגיל כשהרישום סגור — תפריט תשרי הרגיל', async () => {
    dist.getOpenDistribution.mockResolvedValue(null)
    dist.testDistributionFor.mockResolvedValue(null)
    expect(first(await call({ menu_pick: '' }))).toMatchObject({ enabledKeys: '1,2,3,4' })
  })
})

describe('הקו לפי שלב החלוקה — תפריט 4 מקשים', () => {
  const LIVE = { id: 'd1', name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 300, registration_open: false, centers_open: false, status: 'active' }
  const phase = (p: string, extra: Record<string, unknown> = {}) => {
    dist.getLiveDistribution.mockResolvedValue(LIVE)
    rules.getDistRules.mockResolvedValue({ ...RULES, phase: p, testPhones: [], ...extra })
  }
  const elig = { e_id: ID, e_bd: '15031990' }

  it('תפריט 1-5 בהכנה, ברישום ובחלוקה, והפתיח לפי השלב; בשלב "סגור" תפריט בחירת מוקד (1-2)', async () => {
    const intro: Record<string, string> = {
      setup: 'תפריט הכנה בלי רישום', registration: 'פתיח הודעה משמחת',
    }
    phase('closed')
    const closed = await call({ menu_pick: '' })
    expect(first(closed)).toMatchObject({ type: 'simpleMenu', enabledKeys: '1,2' })
    expect(text(closed)).toContain('לבחירת המוקד הקישו 1')
    phase('distribution')
    const dist4 = await call({ menu_pick: '' })
    expect(first(dist4)).toMatchObject({ type: 'simpleMenu', enabledKeys: '1,2,3,4,5' })
    expect(text(dist4)).toContain('תפריט החלוקה')
    for (const p of ['setup', 'registration']) {
      phase(p)
      const r = await call({ menu_pick: '' })
      expect(first(r)).toMatchObject({ type: 'simpleMenu', enabledKeys: '1,2,3,4,5' })
      expect(text(r)).toContain(intro[p])
      if (p !== 'registration') expect(text(r)).not.toContain('פתיח הודעה משמחת')
    }
    phase('setup', { testPhones: ['0501234567'] })
    expect(text(await call({ menu_pick: '' }))).toContain('פתיח הודעה משמחת')
  })

  it('1 ברישום פתוח: הפתיח החדש, והקשה 1 מובילה למסלול הרישום', async () => {
    phase('registration')
    expect(text(await call({ menu_pick: '' }))).toContain('פתיח הודעה משמחת')
    const r = await call({ menu_pick: '1' })
    expect(text(r)).toContain('כולל ספרת ביקורת'); expect(text(r)).toContain('r_id')
  })

  it('נוסחי ברירת המחדל: הפתיח של הרישום והנוסח של "כבר נרשמתם"', async () => {
    const { HOLIDAY_MESSAGE_META } = await vi.importActual<typeof import('@/lib/holidayPhoneMessages')>('@/lib/holidayPhoneMessages')
    const def = (key: string) => HOLIDAY_MESSAGE_META.find(m => m.key === key)?.defaultText
    expect(def('phase_menu_open')).toMatch(/^שלום וברכה, הודעה משמחת מטעם איגוד הצאצאים.*למעבר לרישום כעת הקישו 1, לשמיעת הזכאות שלכם הקישו 2/)
    expect(def('phase_menu_setup')).not.toContain('הקישו 1')
    expect(def('elig_already_registered')).toBe('כבר נרשמתם לחלוקה זו, נשלח לכם עדכון מסודר בטלפון ובמייל על המשך הטיפול בחלוקה, נא עקבו אחר ההודעות, אין צורך לפנות למשרד בעניין זה')
    expect(def('elig_registered_approved')).toBeUndefined()
  })

  it('1 בהכנה: "טרם נפתח"; מספר ניסיון — מסלול הרישום', async () => {
    phase('setup')
    expect(text(await call({ menu_pick: '1' }))).toContain('טרם נפתח')
    phase('setup', { testPhones: ['0501234567'] })
    expect(text(await call({ menu_pick: '1' }))).toContain('r_id')
  })

  it('מועד הסגירה עבר ברישום פתוח: פתיח בלי "הקישו 1", מקש 1 לשיוך כרטיס, ובזכאות "זמן הרישום חלף"', async () => {
    phase('registration')
    dist.isRegistrationDeadlinePassed.mockResolvedValueOnce(true)
    const intro = text(await call({ menu_pick: '' }))
    expect(intro).toContain('תפריט ארבעה מקשים'); expect(intro).not.toContain('פתיח הודעה משמחת')
    dist.isRegistrationDeadlinePassed.mockResolvedValueOnce(true)
    const one = text(await call({ menu_pick: '1' }))
    expect(data.latestDistribution).toHaveBeenCalled(); expect(one).not.toContain('r_id')
    data.getRecipient.mockResolvedValue(null)
    dist.isRegistrationDeadlinePassed.mockResolvedValueOnce(true)
    expect(text(await call({ menu_pick: '2', ...elig }))).toContain('זמן הרישום חלף')
    // לפני המועד / בלי מועד: הרישום פתוח כרגיל
    dist.isRegistrationDeadlinePassed.mockResolvedValueOnce(false)
    expect(text(await call({ menu_pick: '1' }))).toContain('r_id')
  })

  it('מספר ניסיון ברשימה: הרישום פתוח גם אחרי מועד הסגירה; מספר אחר נשאר סגור', async () => {
    phase('registration', { testPhones: ['0501234567'] })
    dist.isRegistrationDeadlinePassed.mockResolvedValue(true)
    expect(text(await call({ menu_pick: '1' }))).toContain('r_id')
    phase('registration', { testPhones: ['0529999999'] })
    expect(text(await call({ menu_pick: '1' }))).not.toContain('r_id')
    dist.isRegistrationDeadlinePassed.mockReset()
  })

  it('1 בחלוקה: שיוך כרטיס (לא רישום); בהכנה: "הרישום טרם נפתח"', async () => {
    for (const p of ['distribution']) {
      phase(p)
      data.latestDistribution.mockReset().mockResolvedValue(null)
      const r = text(await call({ menu_pick: '1' }))
      expect(data.latestDistribution).toHaveBeenCalled(); expect(r).not.toContain('r_id')
    }
    phase('setup')
    expect(text(await call({ menu_pick: '1' }))).toContain('הרישום טרם נפתח')
  })

  it('2 זכאות: ת"ז ותאריך לידה, ואז נרשם ואושר / זמן חלף / זכאי להגיש', async () => {
    phase('closed')
    expect(text(await call({ menu_pick: '2' }))).toContain('e_id')
    expect(text(await call({ menu_pick: '2', e_id: ID }))).toContain('e_bd')
    const wrong = await call({ menu_pick: '2', e_id: ID, e_bd: '01012000' })
    expect(text(wrong)).toContain('e_bd2'); expect(text(wrong)).toContain('אינו תואם לתאריך שמעודכן במערכת')
    expect(text(await call({ menu_pick: '2', e_id: '123456789' }))).toContain('מספר שגוי')
    data.getRecipient.mockResolvedValue({ id: 'r1', approval_status: 'approved' })
    const approved = text(await call({ menu_pick: '2', ...elig }))
    expect(approved).toContain('כבר נרשמתם לחלוקה זו'); expect(approved).not.toContain('ואושרתם')
    data.getRecipient.mockResolvedValue(null)
    expect(text(await call({ menu_pick: '2', ...elig }))).toContain('זמן הרישום חלף')
    phase('registration')
    expect(text(await call({ menu_pick: '2', ...elig }))).toContain('זכאים להגיש בקשה')
  })

  it('3 המוקד: שם בלבד + "עדכון יימסר" עד שהשעות פורסמו', async () => {
    phase('closed')
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: 'c1' })
    const r = await call({ menu_pick: '3', h_id: ID })
    expect(text(r)).toContain('המוקד שבחרתם'); expect(text(r)).toContain('עדכון מדויק'); expect(text(r)).not.toContain('10-12')
    phase('closed', { hoursPublished: true })
    const r2 = await call({ menu_pick: '3', h_id: ID })
    expect(text(r2)).toContain('10-12'); expect(text(r2)).not.toContain('עדכון מדויק')
  })

  it('החלוקה פתוחה · 2: זיהוי לפי הטלפון ⇒ מוקד, כתובת, ימים בלי תאריך, ואזהרה', async () => {
    phase('distribution')
    data.findMembersByPhone.mockResolvedValue([ben])
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: 'c1', approval_status: 'approved' })
    data.getSpokenCenter.mockResolvedValue({ city: 'עפולה', name: 'עפולה', address: 'רחוב יצחק שמיר 145', hours: "שלישי ורביעי - כ''ח כ''ט כסליו, משעה 19:00 עד שעה 22:00 בערב", audio_file: null })
    const r = text(await call({ menu_pick: '2' }))
    expect(r).toContain('משובצים למוקד עפולה'); expect(r).toContain('רחוב יצחק שמיר 145')
    expect(r).toContain('שלישי ורביעי, משעה 19:00'); expect(r).not.toContain('כסליו')
    expect(r).toContain('אין לבוא בימים אחרים'); expect(r).not.toContain('dc_id')
  })

  it('החלוקה פתוחה · 2: טלפון לא מזוהה ⇒ בקשת ת"ז; לא רשום ⇒ הודעה', async () => {
    phase('distribution')
    data.findMembersByPhone.mockResolvedValue([])
    expect(text(await call({ menu_pick: '2' }))).toContain('dc_id')
    data.findMemberById.mockResolvedValue(ben)
    data.getRecipient.mockResolvedValue(null)
    expect(text(await call({ menu_pick: '2', dc_id: ID }))).toContain('לא נמצא רישום')
  })

  it('החלוקה פתוחה · 3: ת"ז ⇒ תחילת המייל והדומיין בלבד', async () => {
    phase('distribution')
    data.findMemberById.mockResolvedValue(ben)
    data.getRecipient.mockResolvedValue({ id: 'r1', approval_status: 'approved' })
    data.getVoucherEmail.mockResolvedValue({ email: '4363773@gmail.com', sent: true })
    const r = text(await call({ menu_pick: '3', em_id: ID }))
    expect(r).toContain('נשלח למייל שמתחיל ב 4, 3, 6, ומסתיימת ב: שטרודל'); expect(r).not.toContain('3773')
    data.getVoucherEmail.mockResolvedValue({ email: null, sent: false })
    expect(text(await call({ menu_pick: '3', em_id: ID }))).toContain('אין מייל')
  })

  it('4 הודעות כלליות', async () => {
    phase('registration')
    expect(text(await call({ menu_pick: '4' }))).toContain('הודעה כללית לכולם')
  })

  it('3 בלי מוקד: "עדיין לא בחרתם" ומעבר ישיר לבחירת מוקד, בלי ת"ז נוספת', async () => {
    phase('closed')
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'approved' })
    data.latestDistribution.mockResolvedValue({ id: 'd1', centers_open: true, centers_deadline: null, centers_deadline_extended: null })
    const r = text(await call({ menu_pick: '3', h_id: ID }))
    expect(r).toContain('עדיין לא בחרתם מוקד מועברים לבחירה'); expect(r).toContain('c_')
    expect(r).not.toContain('h_id2')
    // הבחירה סגורה אצל המנהל → "בחירת המוקדים סגורה", בלי הפתיח
    data.latestDistribution.mockResolvedValue({ id: 'd1', centers_open: false, centers_deadline: null, centers_deadline_extended: null })
    expect(text(await call({ menu_pick: '3', h_id: ID }))).toContain('בחירת המוקדים סגורה')
  })
})

describe('בחירת מוקד בשלב "הרישום נסגר" (מקש 1)', () => {
  const LIVE = { id: 'd1', name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 300, registration_open: false, centers_open: true, status: 'active' }
  const CDIST = { id: 'd1', centers_open: true, centers_deadline: null, centers_deadline_extended: null }
  const pick = (p: Record<string, string> = {}) => call({ menu_pick: '1', ...p })
  beforeEach(() => {
    dist.getLiveDistribution.mockResolvedValue(LIVE)
    rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: [] })
    data.latestDistribution.mockResolvedValue(CDIST)
  })

  it('בלי ת"ז: מבקש ת"ז או דרכון', async () => {
    const r = text(await pick())
    expect(r).toContain('בחירת מוקד הקישו'); expect(r).toContain('p_id')
  })

  it('ת"ז שלא קיימת / לא רשום לחלוקה: הודעה וניתוק', async () => {
    data.findRegistrantById.mockResolvedValue(null)
    expect(text(await pick({ p_id: ID }))).toContain('לא נמצאתם')
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'pending' })
    data.getRecipient.mockResolvedValue(null)
    expect(text(await pick({ p_id: ID }))).toContain('לא נמצא רישום')
  })

  // 🔓 14.12 (שלמה): בדיקה מעמיקה בוחרת מוקד כרגיל — בלי מוקד אי אפשר לשייך כרטיס.
  it('בדיקה מעמיקה: עובר לבחירת מוקד, ומי שכבר בחר שומע את המוקד', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'deep_review' })
    rules.getDistRules.mockResolvedValue({ ...RULES, blockDeepReview: false, phase: 'closed', testPhones: [] })
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null })
    const r = text(await pick({ p_id: ID }))
    expect(r).not.toContain('לא הוסדר במערכת'); expect(r).toContain('c_')
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: 'c1' })
    expect(text(await pick({ p_id: ID }))).not.toContain('לא הוסדר במערכת')
  })

  it('מסמכים הוחזרו: "לא ניתן לבחור מוקד"', async () => {
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null })
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'docs_returned' })
    expect(text(await pick({ p_id: ID }))).toContain('לא ניתן לבחור מוקד בשלב זה')
  })

  it('🔴 נדחה בצאצאים: נחסם מיד, גם אם כבר בחר מוקד — לא שומע את המוקד ולא בוחר (02.12)', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'rejected' })
    for (const center_id of [null, 'c1']) {
      data.getRecipient.mockResolvedValue({ id: 'r1', center_id })
      const r = text(await pick({ p_id: ID }))
      expect(r).toContain('הרישום שלכם אינו מאושר'); expect(r).not.toContain('c_')
    }
    expect(data.saveCenterChoice).not.toHaveBeenCalled()
  })

  it('מאושר: לא מנותקים, ממשיכים לבחירת המוקד', async () => {
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
    for (const s of ['approved']) {
      data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: s })
      const r = text(await pick({ p_id: ID }))
      expect(r).toContain('c_'); expect(r).not.toContain('לא ניתן לבחור')
    }
  })

  // 🔴 06.12 (שלמה): ממתין למסמכים = נשלח בירור ולא טופל ("ממתין לתיקון") ⇒ אין בחירת מוקד.
  it('ממתין למסמכים (ממתין לתיקון): אין בחירת מוקד', async () => {
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'docs_pending' })
    const r = text(await pick({ p_id: ID }))
    expect(r).not.toContain('c_'); expect(data.saveCenterChoice).not.toHaveBeenCalled()
  })

  it('ממתין שכבר בחר: שומע איזה מוקד בחר, בלי בחירה חוזרת', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'pending' })
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: 'c1' })
    const r = text(await pick({ p_id: ID }))
    expect(r).toContain('המוקד שבחרתם'); expect(data.saveCenterChoice).not.toHaveBeenCalled()
  })

  it('ממתין בלי מוקד: מתקדם לבחירה, מאשר ונשמר, ושומע את הודעת השובר', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'pending' })
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
    const ask = text(await pick({ p_id: ID }))
    expect(ask).toContain('c_'); expect(ask).not.toContain('לא ניתן לבחור')
    expect(data.saveCenterChoice).not.toHaveBeenCalled()
    const confirm = text(await pick({ p_id: ID, c_region: '1', c_city: '1' }))
    expect(confirm).toContain('לאישור')
    const done = text(await pick({ p_id: ID, c_region: '1', c_city: '1', c_ok: '1' }))
    expect(data.saveCenterChoice).toHaveBeenCalledWith('d1', 'r1', 'c1')
    expect(done).toContain('אין אפשרות לשנות'); expect(done).toContain('יישלח שובר במייל')
  })

  it('השער סגור: גם ממתין לא יכול לבחור', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'pending' })
    data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null })
    data.latestDistribution.mockResolvedValue({ ...CDIST, centers_open: false })
    expect(text(await pick({ p_id: ID }))).toContain('בחירת המוקדים סגורה')
  })

  describe('מספר ניסיון מורשה (שער סגור)', () => {
    beforeEach(() => {
      data.findRegistrantById.mockResolvedValue({ ...ben, eligibility_status: 'pending' })
      data.getRecipient.mockResolvedValue({ id: 'r1', center_id: null, approval_status: 'pending' })
      data.latestDistribution.mockResolvedValue({ ...CDIST, centers_open: false })
    })

    it('מספר ברשימה (גם בפורמט +972) עובר את השער הסגור, בוחר ונשמר', async () => {
      rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: ['+972-50-123-4567'] })
      const ask = text(await pick({ p_id: ID }))
      expect(ask).toContain('c_'); expect(ask).not.toContain('בחירת המוקדים סגורה')
      await pick({ p_id: ID, c_region: '1', c_city: '1', c_ok: '1' })
      expect(data.saveCenterChoice).toHaveBeenCalledWith('d1', 'r1', 'c1')
    })

    it('מספר שלא ברשימה נחסם כרגיל', async () => {
      rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: ['0529999999'] })
      expect(text(await pick({ p_id: ID }))).toContain('בחירת המוקדים סגורה')
      expect(data.saveCenterChoice).not.toHaveBeenCalled()
    })

    it('מספר ניסיון עובר גם את מועד הסגירה שחלף', async () => {
      rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: ['0501234567'] })
      data.latestDistribution.mockResolvedValue({ ...CDIST, centers_open: true, centers_deadline: '2020-01-01T00:00:00Z' })
      expect(text(await pick({ p_id: ID }))).toContain('c_')
    })

    it('מתקשר חסוי לא עובר', async () => {
      rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: ['0501234567'] })
      expect(text(await pick({ p_id: ID, PBXphone: '' }))).toContain('בחירת המוקדים סגורה')
    })
  })
})

describe('מקש 5: שובר בפקס', () => {
  const LIVE = { id: 'd1', name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 300, registration_open: false, centers_open: true, status: 'active' }
  const fax = { f_id: ID, f_bd: '15031990', f_fx: '036123456' }
  const REC = { id: 'r1', center_id: 'c1', approval_status: 'approved' }
  beforeEach(() => {
    dist.getLiveDistribution.mockResolvedValue(LIVE)
    rules.getDistRules.mockResolvedValue({ ...RULES, phase: 'closed', testPhones: [] })
    fx.sendFax.mockReset().mockResolvedValue({ ok: true, data: {} })
    fx.holidayVoucherFor.mockReset().mockResolvedValue({ ok: true, pdf: new Uint8Array([1, 2]), recipientId: 'r1', familyName: 'כהן אברהם', centerLabel: 'ירושלים' })
    fx.db.store.clear()
    data.getRecipient.mockResolvedValue(REC)
  })

  it('ת"ז → תאריך לידה → ברכה ומספר פקס → נשלח', async () => {
    expect(text(await call({ menu_pick: '5' }))).toContain('f_id')
    expect(text(await call({ menu_pick: '5', f_id: ID }))).toContain('תאריך לידה')
    const ask = text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))
    expect(ask).toContain('שלום משפחת'); expect(ask).toContain('הקישו מספר פקס')
    expect(fx.sendFax).not.toHaveBeenCalled()
    const r = await call({ menu_pick: '5', ...fax })
    expect(text(r)).toContain('השובר נשלח לפקס')
    expect(fx.sendFax).toHaveBeenCalledWith(expect.objectContaining({ to: '036123456', pdfBase64: 'AQI=', ref: 'r1' }))
    expect(fx.holidayVoucherFor).toHaveBeenCalledWith(fx.db, 'd1', 'b1', { fax: true })
  })

  it('ת"ז שלא קיימת → הודעה וניסיון חוזר, בלי שליחה', async () => {
    data.findRegistrantById.mockResolvedValue(null)
    const r = text(await call({ menu_pick: '5', f_id: ID }))
    expect(r).toContain('הזהות אינה במערכת'); expect(r).toContain('f_id2')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('תאריך לידה שלא תואם → שוב, בלי שליחה', async () => {
    const r = text(await call({ menu_pick: '5', f_id: ID, f_bd: '01011999' }))
    expect(r).toContain('תאריך הלידה אינו תואם'); expect(r).toContain('f_bd2')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('אין תאריך לידה שמור → סירוב, בלי שליחה', async () => {
    data.findRegistrantById.mockResolvedValue({ ...ben, birth_date: null })
    expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))).toContain('אין תאריך לידה שמור')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('חסימה אחרי 5 כשלונות ביום לאותה ת"ז, גם עם תאריך נכון', async () => {
    for (let i = 0; i < 4; i++) {
      expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: '01011999' }, `blk-${i}`))).toContain('f_bd2')
    }
    expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: '01011999' }, 'blk-4'))).toContain('נחסמתם להיום')
    expect(text(await call({ menu_pick: '5', ...fax }, 'blk-5'))).toContain('נחסמתם להיום')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('השמעה חוזרת של אותה פנייה לא סופרת כשל פעמיים', async () => {
    for (let i = 0; i < 3; i++) await call({ menu_pick: '5', f_id: ID, f_bd: '01011999' }, 'same-fail')
    expect(text(await call({ menu_pick: '5', ...fax }, 'other'))).toContain('השובר נשלח לפקס')
  })

  it('שובר שני לאותה משפחה באותו יום, משיחה אחרת → נדחה', async () => {
    await call({ menu_pick: '5', ...fax }, 'first-call')
    expect(text(await call({ menu_pick: '5', ...fax }, 'second-call'))).toContain('השובר כבר נשלח היום')
    expect(fx.sendFax).toHaveBeenCalledTimes(1)
  })

  it('מספר פקס לא תקין → שוב', async () => {
    const r = text(await call({ menu_pick: '5', ...fax, f_fx: '12345' }))
    expect(r).toContain('מספר פקס שגוי'); expect(r).toContain('f_fx2')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('בלי מוקד / לא רשום / נדחה → הודעה מתאימה, בלי שליחה', async () => {
    data.getRecipient.mockResolvedValue({ ...REC, center_id: null })
    expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))).toContain('לא בחרתם מוקד לשובר')
    data.getRecipient.mockResolvedValue(null)
    expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))).toContain('אינכם רשומים')
    data.getRecipient.mockResolvedValue({ ...REC, approval_status: 'rejected' })
    expect(text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))).toContain('אינכם רשומים')
    expect(fx.sendFax).not.toHaveBeenCalled()
  })

  it('פנייה כפולה באותה שיחה → פקס אחד; כישלון משחרר את הנעילה', async () => {
    await call({ menu_pick: '5', ...fax }, 'same-call')
    expect(text(await call({ menu_pick: '5', ...fax }, 'same-call'))).toContain('השובר נשלח לפקס')
    expect(fx.sendFax).toHaveBeenCalledTimes(1)
    fx.db.store.clear()
    fx.sendFax.mockResolvedValueOnce({ ok: false, error: 'x', code: 'api_writes_disabled' })
    expect(text(await call({ menu_pick: '5', ...fax }, 'fail-call'))).toContain('בקשתכם נרשמה')
    expect(text(await call({ menu_pick: '5', ...fax }, 'fail-call'))).toContain('השובר נשלח לפקס')
    expect(fx.sendFax).toHaveBeenCalledTimes(3)
  })

  it('06.12: הברכה לפני בקשת המספר, בלי האזהרה (ההמלצה נאמרת בסוף)', async () => {
    const ask = text(await call({ menu_pick: '5', f_id: ID, f_bd: fax.f_bd }))
    expect(ask).not.toContain('פקסים לא תמיד מגיעים ברורים')
  })

  it('שליחה נכשלה → הבקשה נשמרת (בלי ת"ז), המתקשר שומע "נרשמה", ואין נעילת יום', async () => {
    fx.sendFax.mockResolvedValueOnce({ ok: false, error: 'x', code: 'api_writes_disabled' })
    const r = text(await call({ menu_pick: '5', ...fax }, 'q1'))
    expect(r).toContain('בקשתכם נרשמה ונחזור אליכם')
    const saved = [...fx.db.store.entries()].find(([k]) => k.startsWith('holiday_fax_req:d1:b1'))
    expect(saved).toBeTruthy()
    const req = JSON.parse(saved![1])
    expect(req).toMatchObject({ status: 'pending', reason: 'send_failed', fax: '036123456', familyName: 'כהן אברהם', center: 'ירושלים' })
    expect(JSON.stringify(req)).not.toContain(ID)
    expect([...fx.db.store.keys()].some(k => k.startsWith('holiday_fax_day:'))).toBe(false)
  })

  it('מתג "רישום בקשה בלבד" → לא נשלח פקס, הבקשה נשמרת', async () => {
    fx.db.store.set('holiday_fax_mode:d1', 'register')
    expect(text(await call({ menu_pick: '5', ...fax }, 'q2'))).toContain('בקשתכם נרשמה')
    expect(fx.sendFax).not.toHaveBeenCalled()
    expect(JSON.parse(fx.db.store.get('holiday_fax_req:d1:b1')!)).toMatchObject({ reason: 'register_only' })
  })
})
