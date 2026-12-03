import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff, verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import {
  getHolidayNedarimCreds, getClientsTable, getClientCardFull, setMagneticCard,
  parseNedarimAmount, type NedarimCreds,
} from '@/lib/nedarim'
import { NedarimGuardError } from '@/lib/nedarimGuard'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// ניתוק כרטיסי תשרי בקבוצת "חלוקת חגים" בנדרים — לאט, במנות (שלמה, 03.12).
//
// 🔴 רק קבוצת 'חלוקת חגים' במוסד החגים. קבוצות היולדות / "אלף ₪" / בלי
//    קבוצה — לא נוגעים (על 101 מהן יש 58 אלף ₪ טעונים).
// 🔴 המשפחה אינה נמחקת מנדרים — רק הכרטיס מנותק.
// 🔴 משפחה עם יתרה (Ytra > 0) — מדולגת ומדווחת, לא מנותקת.
// 🔴 כרטיס חנוכה (מספר שמופיע אצלנו בחלוקה הפעילה) — לעולם לא מנותק.
// ⚠️ קצב: מנה קטנה בכל קריאה, מרווח בין פניות. ב-05.10 נדרים חסמו את ה-IP.
//    המשפחות שכבר נותקו נופלות מהרשימה מעצמן (CardsCount = 0).
// ⚠️ ?dry=1 — מחזיר מה הייתה המנה הבאה, בלי שום פנייה מלבד הטבלה.
// ─────────────────────────────────────────────────────────────────────────────

const GROUP = 'חלוקת חגים'
const CHANUKAH_DIST = 'a2ffa12a-cf95-4d85-bf1b-9fac46afd6f2'
const STATE_KEY = 'holiday_card_detach'
const DEFAULT_BATCH = 20
const MAX_BATCH = 40
const SPACING_MS = 1_200

type State = { detached: number; skipped: Record<string, string>; failed: Record<string, string>; lastRun?: string }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

async function authorized(request: NextRequest) {
  if (verifyCronSecret(request)) return true
  return !!(await requireStaff(['admin']))
}

export async function GET(request: NextRequest) {
  if (!(await authorized(request))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const db = getServiceClient()
  const creds = await getHolidayNedarimCreds()
  if (!db || !creds) return NextResponse.json({ error: 'שגיאת הגדרות' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const dry = sp.get('dry') === '1'
  const batch = Math.min(MAX_BATCH, Math.max(1, Number(sp.get('batch')) || DEFAULT_BATCH))

  const { data: st } = await db.from('app_settings').select('value').eq('key', STATE_KEY).maybeSingle()
  let state: State = { detached: 0, skipped: {}, failed: {} }
  try { if (st?.value) state = { ...state, ...JSON.parse(String(st.value)) } } catch { /* מתחילים נקי */ }

  // כרטיסי חנוכה — מוגנים מניתוק.
  const { data: chan } = await db.from('distribution_recipients').select('card_number')
    .eq('distribution_id', CHANUKAH_DIST).not('card_number', 'is', null)
  const protectedCards = new Set((chan ?? []).map(r => digits((r as { card_number: string }).card_number)))

  let table
  try { table = await getClientsTable(creds) } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
  const todo = table.families.filter(r =>
    String(r.Groupe ?? '') === GROUP && Number(r.CardsCount ?? 0) > 0
    && !state.skipped[String(r.ClientId)] && !state.failed[String(r.ClientId)])

  const remainingBefore = todo.length
  const slice = todo.slice(0, batch)
  if (dry) {
    return NextResponse.json({ dry: true, remaining: remainingBefore, nextBatch: slice.length, state: { detached: state.detached, skipped: Object.keys(state.skipped).length, failed: Object.keys(state.failed).length } })
  }

  let detachedNow = 0, paused = false
  for (const r of slice) {
    const clientId = String(r.ClientId)
    if ((parseNedarimAmount(r.Ytra) ?? 0) > 0) { state.skipped[clientId] = `יתרה ${r.Ytra}`; continue }
    try {
      const full = await getClientCardFull(creds as NedarimCreds, clientId)
      await sleep(SPACING_MS)
      if (!full) { state.failed[clientId] = 'GetClientCard נכשל'; continue }
      if ((parseNedarimAmount(full.TotalFreeAmount) ?? 0) > 0) { state.skipped[clientId] = `יתרה ${full.TotalFreeAmount}`; continue }
      const cards = (Array.isArray(full.Cards) ? full.Cards : []) as Record<string, unknown>[]
      const active = cards.filter(c => !c.RemovedDate)
      for (const c of active) {
        const num = String(c.CardNumber ?? c.MagneticCard ?? '').trim()
        if (!num) continue
        if (protectedCards.has(digits(num))) { state.skipped[clientId] = 'כרטיס חנוכה'; continue }
        const cardId = String(c.Id ?? c.CardId ?? '').trim() || undefined
        const res = await setMagneticCard(creds as NedarimCreds, clientId, num, { remove: true, cardId, timeoutMs: 15_000 })
        await sleep(SPACING_MS)
        if (res.ok) { detachedNow++; state.detached++ } else state.failed[clientId] = res.message || 'ניתוק נכשל'
      }
    } catch (e) {
      if (e instanceof NedarimGuardError) { paused = true; break }
      state.failed[clientId] = e instanceof Error ? e.message : String(e)
    }
  }

  state.lastRun = new Date().toISOString()
  await db.from('app_settings').upsert({ key: STATE_KEY, value: JSON.stringify(state) }, { onConflict: 'key' })
  console.log(`[holiday-card-detach] נותקו ${detachedNow} · סה"כ ${state.detached} · נותרו ~${remainingBefore - slice.length}${paused ? ' · נעצר (שומר נדרים)' : ''}`)

  return NextResponse.json({
    detachedNow, paused, remaining: Math.max(0, remainingBefore - detachedNow),
    totalDetached: state.detached, skipped: Object.keys(state.skipped).length, failed: Object.keys(state.failed).length,
    failedSample: Object.entries(state.failed).slice(0, 5),
  })
}
