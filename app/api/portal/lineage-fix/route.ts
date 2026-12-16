// ─────────────────────────────────────────────────────────────────────────────
// בקשת תיקון סדר הדורות — מהאזור האישי.
//
// 🔴 מסלול נפרד מ-/api/public/lineage-review/suggest: שם ההרשאה היא טוקן
// שהמזכירות שולחת ביוזמתה (lineage_share_invites), וכאן היא סשן הפורטל.
// צאצא שראה טעות בייחוס שלו לא יכול היה להודיע עליה אלא אם המשרד פנה
// אליו קודם — והייחוס הוא מה שקובע זכאות.
//
// 🔴 15.12: שרשרת מובנית נשמרת מיד דרך saveFamilyChain — אותה פונקציה כמו
// בקישור התיקון, עם הכללים של lib/familyLineageEdit (מאושר = נעול, נגיעה
// בחמשת הדורות הראשונים = בדיקה מעמיקה, אחרת ממתין לאישור).
// ─────────────────────────────────────────────────────────────────────────────
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { validateFixRequest, cleanFixText } from '@/lib/lineageFixRequest'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { latinChainError } from '@/lib/lineageChainEdit'
import { markMaternityInquiryAnswered } from '@/lib/maternityInquiry'
import { tooFewMessage, tooFewGenerations, registrantGeneration } from '@/lib/minGenerations'
import { familyCanEditLineage, familyEditLockedMessage } from '@/lib/familyLineageEdit'
import { saveFamilyChain } from '@/lib/lineageChainSave'
import { lineageSaveDeps } from '@/lib/lineageChainSaveDeps'
import { loadApprovedRefStrict } from '@/lib/earlyLineageGate'
import { markLineageInquiryReturned } from '@/lib/lineageInquiry'

export const dynamic = 'force-dynamic'

function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

export async function POST(request: NextRequest) {
  const beneficiaryId = getPortalBeneficiaryId(request)
  if (!beneficiaryId) {
    return NextResponse.json({ error: 'נדרש אימות מחדש' }, { status: 401 })
  }

  // ⚠️ מגבלה לפי כתובת: הטופס פתוח לכל מי שמחובר, ובלי המגבלה אפשר
  // להציף את תיבת ההצעות של המנהל בלחיצות חוזרות.
  if (!rateLimit(`lineage-fix:${clientIp(request)}`, 5, 60_000)) {
    return NextResponse.json({ error: 'יותר מדי בקשות — נסו שוב בעוד דקה' }, { status: 429 })
  }

  interface ChainRow { generation?: unknown; name?: unknown; relation?: unknown }
  let body: { text?: unknown; chain?: unknown }
  try { body = await request.json() } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  // 🔴 שרשרת דורות מובנית — המסלול המועדף.
  //
  // ⚠️ עד כה התקבל טקסט חופשי בלבד ("בדור 4 השם צריך להיות..."), והמנהל
  // נדרש לפענח מהמלל מה בדיוק לשנות ולהקליד זאת בעצמו. עכשיו המבקש עורך
  // את הדורות באותו רכיב שבו הוא מילא אותם בהרשמה, וההצעה מגיעה מפורשת.
  //
  // ⚠️ הטקסט החופשי נשאר נתמך: הוא הדרך היחידה לתאר בעיה שאינה "שם שגוי
  // בדור מסוים" (למשל ספק לגבי ענף שלם), והוא גם התאימות לאחור.
  const rawChain = Array.isArray(body.chain) ? (body.chain as ChainRow[]) : null
  const MAX_CHAIN = 15
  const MAX_NAME = 120

  let chain: { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[] | null = null
  if (rawChain?.length) {
    if (rawChain.length > MAX_CHAIN) {
      return NextResponse.json({ error: 'שרשרת הדורות ארוכה מדי' }, { status: 400 })
    }
    chain = rawChain.map((r, i) => ({
      generation: Number(r?.generation) || i + 1,
      name: String(r?.name ?? '').trim().slice(0, MAX_NAME),
      relation: r?.relation === 'son' || r?.relation === 'son_in_law' ? r.relation : null,
    }))
    if (chain.some(r => !r.name)) {
      return NextResponse.json({ error: 'יש דור ללא שם' }, { status: 400 })
    }
    // 🔴 A6: שמות הדורות בעברית בלבד.
    const latinErr = latinChainError(chain)
    if (latinErr) return NextResponse.json({ error: latinErr }, { status: 400 })
  }

  // ⚠️ הטקסט נדרש רק כשאין שרשרת: אחרת ההצעה כבר מפורשת, ואילוץ הסבר
  // בן 10 תווים היה חוסם שליחה תקינה לגמרי.
  const text = chain ? String(body.text ?? '').trim().slice(0, 1000) : cleanFixText(body.text)
  if (!chain) {
    const invalid = validateFixRequest(body.text)
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })
  }

  const admin = getAdmin()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data: ben } = await admin
    .from('beneficiaries')
    .select('id, full_name, family_name, lineage_node_id, lineage_chain, eligibility_status, deep_review_reason, rejection_reason')
    .eq('id', beneficiaryId)
    .maybeSingle()
  if (!ben) return NextResponse.json({ error: 'לא נמצאה כרטסת' }, { status: 404 })

  // 🔴 15.12 (שלמה): משפחה מאושרת לא עורכת את סדר הדורות. רק ממתין / בדיקה מעמיקה.
  if (!familyCanEditLineage(ben.eligibility_status, ben.deep_review_reason, ben.rejection_reason)) {
    return NextResponse.json({ error: familyEditLockedMessage(ben.eligibility_status), locked: true }, { status: 403 })
  }

  const who = [ben.family_name, ben.full_name].filter(Boolean).join(' ')

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 שרשרת מובנית — אותה שמירה בדיוק כמו בקישור התיקון (lib/lineageChainSave
  // saveFamilyChain): נכנס מיד, ולאן המשפחה עוברת נקבע בכללים של
  // lib/familyLineageEdit. עד 15.12 כאן רצה קליטה נפרדת (lineageAutoFix) עם כללים
  // אחרים, ובנוסף נשמרה תמיד "בקשה" כפולה בתור המזכירות.
  // ─────────────────────────────────────────────────────────────────────────
  if (chain?.length) {
    const gen = registrantGeneration(chain)
    if (tooFewGenerations(gen)) {
      return NextResponse.json({ error: tooFewMessage(gen as number), tooFew: true, message: tooFewMessage(gen as number) }, { status: 400 })
    }
    const approved = (await loadApprovedRefStrict(admin)) ?? (() => false)
    const res = await saveFamilyChain(admin, lineageSaveDeps, {
      beneficiary_id: ben.id, token: null, root_node_id: ben.lineage_node_id ?? null,
      recipient_name: who || null, source: 'portal_editor',
    }, chain, approved)
    if (!res.ok) return NextResponse.json({ error: res.error, ...(res.locked ? { locked: true } : {}) }, { status: res.locked ? 403 : 500 })
    await markMaternityInquiryAnswered(admin, ben.id, res.applied
      ? 'המשפחה תיקנה את סדר הדורות מהאזור האישי'
      : 'המשפחה שלחה תיקון לסדר הדורות מהאזור האישי (ממתין לבדיקה)')
    await markLineageInquiryReturned(admin, ben.id)
    // ⚠️ השרשרת נקראת מהמסד אחרי ההחלה: הטריגר בנה אותה מהעץ, וזו האמת.
    const { data: fresh } = await admin.from('beneficiaries')
      .select('lineage_chain, eligibility_status').eq('id', ben.id).maybeSingle()
    const f = fresh as { lineage_chain?: unknown; eligibility_status?: string } | null
    return NextResponse.json({
      ok: true,
      applied: res.applied,
      status: f?.eligibility_status ?? null,
      lineage_chain: f?.lineage_chain ?? null,
    })
  }

  // ── טקסט חופשי בלבד (תאימות): הערה לתור המזכירות ──
  const { error } = await admin.from('lineage_review_suggestions').insert({
    token: null,
    root_node_id: ben.lineage_node_id ?? null,
    kind: 'note',
    node_id: ben.lineage_node_id ?? null,
    payload: { text: `בקשת תיקון מהאזור האישי — ${who}:\n${text}` },
    beneficiary_id: ben.id,
  })
  if (error) {
    console.error('[lineage-fix] insert failed:', error.message)
    return NextResponse.json({ error: 'שמירת הבקשה נכשלה' }, { status: 500 })
  }
  await markMaternityInquiryAnswered(admin, ben.id, 'המשפחה שלחה תיקון לסדר הדורות מהאזור האישי')
  return NextResponse.json({ ok: true, applied: false })
}
