// ─────────────────────────────────────────────────────────────────────────────
// שליחה חד-פעמית של השוברים המעודכנים (עם תאריך התוקף) ליולדות שאושרו
// לפני #1025 — לבקשת המשתמש, 14.12.2026.
//
// 🔴 כל יולדת מקבלת בדיוק את השוברים שקיבלה במייל האישור המקורי:
//   כרטיס מזון — רק אם ביקשה כרטיס *וגם* השובר הונפק (card_voucher_status=issued);
//   יולדת שממתינה למלאי לא מקבלת שובר לכרטיס שלא נטען.
//   הבראה — רק אם ביקשה בית החלמה. דף הנחיות — כמו במקור, עם חבילת הכרטיס.
// לידה שקטה — מדולגת (כמו send-vouchers).
//
// ⚠️ אי-כפילות: activity_log action=maternity_vouchers_resent_validity לכל תיק
// שנשלח. ריצה חוזרת מדלגת עליו. ?dry=1 — דוח בלבד, בלי שום שליחה.
// ⚠️ מוגן ב-CRON_SECRET ונכשל-סגור.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { buildCardVoucherOnly, buildRecoveryVoucherOnly, voucherValidity, type VoucherInput } from '@/lib/maternityVoucher'
import { buildInstructionsSheet } from '@/lib/instructionsSheet'
import { recoveryDaysOf } from '@/lib/maternity'
import { deliverMail, type MailAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { shell, greetMrs } from '@/lib/emailTemplates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

const ACTION = 'maternity_vouchers_resent_validity'
const BUDGET_MS = 240_000

interface Ben {
  email?: string | null; full_name?: string | null; family_name?: string | null; spouse_name?: string | null
  spouse_id_number?: string | null; id_number?: string | null; address?: string | null; city?: string | null
  phone?: string | null; spouse_phone?: string | null
}
interface AidRow {
  id: string; approved_at: string | null; birth_type: string | null; birth_date: string | null
  six_weeks_end: string | null; eligibility_extended: boolean | null; recovery_end_override: string | null
  recovery_home: string | null; is_twins: boolean | null; recovery_eligibility_days: number | null
  voucher_serial: string | null; wants_food_card: boolean | null; wants_recovery: boolean | null
  card_voucher_status: string | null; card_center_id: string | null
  baby_name: string | null; baby_gender: string | null
  beneficiary: Ben | Ben[] | null
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }

async function run(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'לא מורשה' }, { status: 401 })
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const since = sp.get('since')
  const until = sp.get('until')
  const dry = sp.get('dry') === '1'
  if (!since || isNaN(Date.parse(since)) || (until && isNaN(Date.parse(until)))) {
    return NextResponse.json({ error: 'since (ISO) חובה; until אופציונלי' }, { status: 400 })
  }

  let q = admin.from('maternity_aids')
    .select('id, approved_at, birth_type, birth_date, six_weeks_end, eligibility_extended, recovery_end_override, recovery_home, is_twins, recovery_eligibility_days, voucher_serial, wants_food_card, wants_recovery, card_voucher_status, card_center_id, baby_name, baby_gender, ' +
      'beneficiary:beneficiaries(email, full_name, family_name, spouse_name, spouse_id_number, id_number, address, city, phone, spouse_phone)')
    .eq('status', 'active')
    .gte('approved_at', since)
    .order('approved_at')
  if (until) q = q.lt('approved_at', until)
  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const aids = (data ?? []) as unknown as AidRow[]

  const { data: done } = await admin.from('activity_log').select('entity_id').eq('action', ACTION)
  const doneIds = new Set((done ?? []).map(r => r.entity_id as string))

  const report = { dry, since, until, candidates: aids.length, sent: 0, skipped: [] as { id: string; why: string }[], failed: [] as { id: string; error: string }[], planned: [] as { id: string; kinds: string[] }[], timedOut: false }
  const started = Date.now()

  for (const aid of aids) {
    if (Date.now() - started > BUDGET_MS) { report.timedOut = true; break }
    const ben = Array.isArray(aid.beneficiary) ? aid.beneficiary[0] : aid.beneficiary
    if (doneIds.has(aid.id)) { report.skipped.push({ id: aid.id, why: 'already-sent' }); continue }
    if ((aid.birth_type ?? 'live') === 'silent') { report.skipped.push({ id: aid.id, why: 'silent' }); continue }
    if (!ben?.email) { report.skipped.push({ id: aid.id, why: 'no-email' }); continue }

    const wantsCard = aid.wants_food_card !== false
    const card = wantsCard && aid.card_voucher_status === 'issued'
    const recovery = aid.wants_recovery !== false
    if (!card && !recovery) { report.skipped.push({ id: aid.id, why: 'no-voucher' }); continue }
    const kinds = [card && 'card', recovery && 'recovery', wantsCard && 'instructions'].filter(Boolean) as string[]
    report.planned.push({ id: aid.id, kinds })
    if (dry) continue

    try {
      const motherName = [ben.family_name, ben.spouse_name || ben.full_name].filter(Boolean).join(' ') || (ben.full_name ?? '')
      let centers: VoucherInput['centers'] = []
      if (card) {
        const centerCols = 'name, city, address, pickup_days, pickup_hours'
        const { data: ctrs } = aid.card_center_id
          ? await admin.from('card_centers').select(centerCols).eq('id', aid.card_center_id)
          : await admin.from('card_centers').select(centerCols).eq('is_active', true).order('name')
        centers = (ctrs ?? []) as VoucherInput['centers']
      }
      const input: VoucherInput = {
        motherName, motherId: ben.spouse_id_number || ben.id_number,
        address: ben.address, city: ben.city, phone: ben.phone, spousePhone: ben.spouse_phone,
        birthDate: aid.birth_date, recoveryHome: aid.recovery_home,
        recoveryDays: recoveryDaysOf({ recovery_eligibility_days: aid.recovery_eligibility_days, is_twins: aid.is_twins }),
        serial: aid.voucher_serial, centers,
        sixWeeksEnd: aid.six_weeks_end, eligibilityExtended: aid.eligibility_extended, recoveryEndOverride: aid.recovery_end_override,
      }
      const validity = voucherValidity(input)
      const attachments: MailAttachment[] = [
        ...(recovery ? await buildRecoveryVoucherOnly(input) : []),
        ...(card ? await buildCardVoucherOnly(input) : []),
      ]
      if (wantsCard) {
        attachments.push(await buildInstructionsSheet({
          familyName: ben.family_name ?? undefined, babyName: aid.baby_name ?? undefined,
          babyGender: aid.baby_gender ?? undefined, recoveryDays: input.recoveryDays ?? undefined,
          recoveryUntil: validity.recovery,
        }))
      }

      const line = (label: string, until: string | null) => until
        ? `<p style="margin:0 0 10px;color:#1e3a8a;font-size:15px;font-weight:900;">📅 ${label} <span style="font-size:17px;white-space:nowrap;">${esc(until)}</span></p>`
        : ''
      const untilHtml = (card ? line('כרטיס המזון בתוקף עד:', validity.card) : '') + (recovery ? line('יש לנצל את ימי ההבראה עד:', validity.recovery) : '')
      const one = attachments.filter(a => a.filename !== 'דף-הנחיות.pdf').length === 1
      const body = `
        <p style="margin:0 0 14px;color:#0f172a;font-size:18px;font-weight:800;">${greetMrs(ben.family_name, ben.spouse_name || ben.full_name)}</p>
        <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">
          לנוחותכם, ${one ? 'מצורף שוב השובר שלכם' : 'מצורפים שוב השוברים שלכם'} — וכעת מופיע ${one ? 'בו' : 'בהם'} במפורש התאריך שעד אליו יש לנצל את ההטבה:
        </p>
        ${untilHtml ? `<div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:10px;padding:12px 16px 2px;margin:0 0 16px;">${untilHtml}</div>` : ''}
        <p style="margin:0 0 8px;color:#334155;font-size:14px;line-height:1.8;">
          אין שינוי בזכאות שלכם — ${one ? 'זהו אותו שובר' : 'אלו אותם שוברים'}, בתוספת תאריך התוקף. ניתן להציג את ${one ? 'השובר המצורף או את השובר הקודם' : 'השוברים המצורפים או את הקודמים'}.
        </p>
        <p style="margin:0;color:#64748b;font-size:13px;">לבירורים ניתן לפנות למזכירות היכל החתם סופר.</p>
      `
      const html = shell({
        preheader: 'תאריך התוקף של ההטבה מופיע כעת בשובר',
        accent: '#db2777', title: 'תאריך התוקף של השוברים', subtitle: 'אגף עזר ליולדות · היכל החתם סופר', body,
      })
      const res = await deliverMail(ben.email, 'תאריך התוקף של השוברים שלכם — היכל החתם סופר', html, attachments, mailFor('maternity'))
      if (!res.ok) { report.failed.push({ id: aid.id, error: res.error || 'send failed' }); continue }
      await logActivity(admin, { action: ACTION, entityType: 'maternity_aid', entityId: aid.id, details: { kinds, email: ben.email, card_until: validity.card, recovery_until: validity.recovery } })
      report.sent++
    } catch (e) {
      report.failed.push({ id: aid.id, error: e instanceof Error ? e.message : String(e) })
    }
  }

  return NextResponse.json(report)
}
