import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { attachGenerationsBelow } from '@/lib/lineageAssignBelow'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { autoSendLineageFixLink } from '@/lib/lineageInquiry'
import { isSpecialFamily } from '@/lib/specialNoLineage'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// שיוך ידני של צאצא לצומת בעץ הדורות.
//
// במבנה הקיים הצאצא מצביע לצומת עלה יחיד (lineage_node_id), וכל שרשרת הדורות
// נגזרת ממנו כלפי מעלה (parent_id). לכן "עריכת השיוך" = בחירת צומת העלה,
// וה-endpoint מחשב מחדש את lineage_chain מהצומת החדש עד השורש.
//
// אינו משנה status של צמתים ואינו נוגע ב-lineage_manual — פעולה ידנית של אדמין.
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // atGeneration — כשעורכים דור *מסוים* בשרשרת (בורר בצ'יפים): מחליפים רק את
  // הדורות עד הדור הזה (1..N) ושומרים את הדורות שמתחת (N+1+). כשלא מועבר
  // (בורר leaf מלא) — מחליפים את כל השרשרת מהצומת עד השורש (התנהגות מקורית).
  let body: { beneficiaryId?: string; nodeId?: string; atGeneration?: number }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }

  const { beneficiaryId, nodeId, atGeneration } = body
  if (!beneficiaryId) return NextResponse.json({ error: 'חסר מזהה נרשם' }, { status: 400 })
  if (!nodeId) return NextResponse.json({ error: 'חסר מזהה צומת' }, { status: 400 })

  // 🔴 16.12 (שלמה): חריג לא משויך לעץ, לעולם (lib/specialNoLineage).
  const { data: sp } = await db.from('beneficiaries').select('is_special').eq('id', String(beneficiaryId)).maybeSingle()
  if (isSpecialFamily(sp as { is_special?: boolean | null } | null)) {
    return NextResponse.json({ error: 'אישור מיוחד: לא משייכים לעץ הדורות' }, { status: 400 })
  }

  type Node = { id: string; name: string; parent_id: string | null; generation: number; relation: string | null; status: string }
  type ChainEntry = { generation: number; name: string; relation: string | null }

  // כל צמתי העץ — לבניית השרשרת מהצומת הנבחר עד השורש.
  // ⚠️ שליפה בדפים: .limit() לבדו לא עוקף את db-max-rows=1000 של PostgREST —
  // בעץ של אלפי צמתים הרשימה נחתכה בשקט ל-1000. ראו lib/fetchAllRows.
  const { rows: allNodes, error: nErr } = await fetchAllRows<Node>((from, to) =>
    db.from('lineage_nodes').select('id, name, parent_id, generation, relation, status').range(from, to),
  )
  if (nErr) return NextResponse.json({ error: 'טעינת עץ הדורות נכשלה' }, { status: 500 })

  const map = new Map<string, Node>(allNodes.map(n => [n.id, n]))
  const chosen = map.get(nodeId)
  if (!chosen) return NextResponse.json({ error: 'הצומת שנבחר אינו קיים בעץ' }, { status: 404 })

  // 🔴 הצומת חייב להיות בדיוק בדור שהמשתמש ביקש לתקן. בלי הבדיקה, בקשה עם
  // צומת מדור אחר הייתה נשמרת בשקט ומשבשת את הדורות (הדור שנבחר לא היה משתנה).
  if (typeof atGeneration === 'number' && chosen.generation !== atGeneration) {
    return NextResponse.json({ error: `הצומת שנבחר שייך לדור ${chosen.generation} ולא לדור ${atGeneration}` }, { status: 400 })
  }

  // walk-up מהצומת שנבחר עד השורש — הדורות 1..(הדור של הצומת), עם הגנה מפני מעגל
  const upChain: ChainEntry[] = []
  const seen = new Set<string>()
  let cur: Node | undefined = chosen
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    upChain.unshift({ generation: cur.generation, name: cur.name, relation: cur.relation })
    cur = cur.parent_id ? map.get(cur.parent_id) : undefined
  }

  let chain: ChainEntry[] = upChain
  // עריכת דור מסוים: שומרים את הדורות שמתחת ל*דור שתוקן* (atGeneration), לא לפי
  // הדור של הצומת שנבחר.
  //
  // ⚠️ באג שתוקן: קודם ה-below נגזר מ-chosen.generation (הדור של הצומת החדש).
  // אם הצומת שנבחר לתיקון דור 3 היה בעצם בדור אחר בעץ (למשל 2), כל הדורות
  // 3,4,5… "נעלמו" — הם סוננו כי generation שלהם לא היה גדול מ-chosen.generation
  // השגוי. עכשיו הסינון מתבסס על atGeneration שהמשתמש ביקש לתקן: כל הדורות
  // *מעבר* לדור שתוקן נשמרים תמיד, בלי קשר לדור של הצומת החדש.
  const cutGen = typeof atGeneration === 'number' ? atGeneration : chosen.generation
  if (typeof atGeneration === 'number') {
    const { data: ben } = await db
      .from('beneficiaries').select('lineage_chain').eq('id', String(beneficiaryId)).maybeSingle()
    const existing: ChainEntry[] = Array.isArray(ben?.lineage_chain) ? (ben!.lineage_chain as ChainEntry[]) : []
    const below = existing.filter(e => e && typeof e.generation === 'number' && e.generation > cutGen)
    // ממזגים: השרשרת החדשה עד הצומת + הדורות הישנים שמתחת לדור שתוקן. אם השרשרת
    // החדשה מסתיימת לפני cutGen (הצומת רדוד), הדורות הישנים 1..cutGen שבין השניים
    // עדיין נשמרים כדי לא ליצור "חור" בשרשרת.
    const upMax = upChain.length ? Math.max(...upChain.map(e => e.generation)) : 0
    const gapFill = existing.filter(e => e && typeof e.generation === 'number' && e.generation > upMax && e.generation <= cutGen)
    chain = [...upChain, ...gapFill, ...below]
      .filter((e, i, arr) => arr.findIndex(x => x.generation === e.generation) === i)  // דור ייחודי
      .sort((a, b) => a.generation - b.generation)
  }

  // lineage_node_id: אם נשמרו דורות מתחת לדור שתוקן — מחברים אותם בעץ תחת הצומת
  // החדש ומשייכים לעלה שלהם. ⚠️ קודם נשאר העלה הישן, והכרטסת (שקוראת את המסלול
  // בעץ) ו-lineageSync החזירו את הסדר הישן אחרי רענון. אחרת הצומת שנבחר הוא העלה.
  const hasBelow = chain.some(e => e.generation > chosen.generation)
  let leafId = nodeId
  if (hasBelow) {
    try {
      const attached = await attachGenerationsBelow(db, chosen, chain)
      leafId = attached.leafId
      chain = [...upChain, ...attached.below]
      invalidateLineageCache()
    } catch (e) {
      console.error('[lineage/assign] חיבור הדורות שמתחת נכשל:', e instanceof Error ? e.message : e)
      return NextResponse.json({ error: 'חיבור הדורות שמתחת לדור שתוקן נכשל' }, { status: 500 })
    }
  }
  const update: Record<string, unknown> = { lineage_chain: chain, lineage_node_id: leafId }

  // ── החזרת סטטוס מ-deep_review ל-pending כשתוקנו 5 הדורות הראשונים ──
  // 🔴 רק כשהבדיקה המלאה מול הקובץ המאושר עוברת — שם, דור *והורה* — על
  // המסלול בעץ אחרי השיוך (ראו lib/earlyLineageGate). עד 24.11 נבדקו רק
  // שם ודור מול צומת verified כלשהו, ושם נכון תחת הורה שגוי שוחרר.
  // ⚠️ כשל בבדיקה = נשאר deep_review. לא נוגעים בסטטוסים אחרים.
  //
  // 🔴 שבעה דורות לפחות (lib/minGenerations) קודם לכול: שיוך לצומת רדוד (למשל
  // דור 2) השאיר משפחה ב"ממתין לאישור ראשוני" עם שני דורות. עכשיו → נדחה.
  try {
    const { data: ben } = await db.from('beneficiaries').select('eligibility_status, deep_review_reason').eq('id', String(beneficiaryId)).maybeSingle()
    const { generationsStatus, registrantGeneration } = await import('@/lib/minGenerations')
    const { earlyLineageGate } = await import('@/lib/earlyLineageGate')
    const byRule = await generationsStatus(
      { status: ben?.eligibility_status, reason: ben?.deep_review_reason },
      registrantGeneration(chain),
      () => earlyLineageGate(db, { lineage_node_id: leafId ? String(leafId) : null, lineage_chain: chain }),
    )
    if (byRule) Object.assign(update, byRule)
    else if (ben?.eligibility_status === 'deep_review') {
      const gate = await earlyLineageGate(db, { lineage_node_id: leafId ? String(leafId) : null, lineage_chain: chain })
      // הסיבה נשמרת ברישום; בלי עדכון כאן היא נשארה ישנה אחרי התיקון.
      if (!gate.deep) { update.eligibility_status = 'pending'; update.deep_review_reason = null }
      else if (gate.reason) update.deep_review_reason = gate.reason
    }
  } catch { /* בדיקת deep_review best-effort — לא חוסמת את השיוך */ }

  // 🔴 רישום המצב הקודם — לפני העדכון, אחרת אין מה לשחזר.
  //
  // ⚠️ השינוי דורס את שרשרת הדורות ולעתים מחזיר משפחה מאושרת
  // ל"ממתין". טעות בבחירת צומת (שמות דומים מאוד בעץ) לא הייתה ניתנת
  // לתיקון אלא בשחזור ידני מהזיכרון.
  try {
    const { data: before } = await db.from('beneficiaries')
      .select('lineage_chain, lineage_node_id, eligibility_status')
      .eq('id', String(beneficiaryId)).maybeSingle()
    const b = before as {
      lineage_chain?: unknown; lineage_node_id?: string | null; eligibility_status?: string | null
    } | null
    await db.from('lineage_assign_log').insert({
      beneficiary_id: String(beneficiaryId),
      prev_chain: b?.lineage_chain ?? null,
      prev_node_id: b?.lineage_node_id ?? null,
      prev_eligibility: b?.eligibility_status ?? null,
      new_node_id: leafId,
      at_generation: cutGen,
      changed_by: staff.userId,
    })
  } catch (e) {
    // ⚠️ כשל ברישום אינו חוסם את השיוך: הוא פעולה לגיטימית, וחסימתה
    // בגלל תקלת יומן הייתה משביתה את העבודה. אבל נרשם ללוג — בלי
    // הרישום אין ביטול, וזה צריך להיות ידוע.
    console.error('[lineage/assign] רישום לביטול נכשל:', e instanceof Error ? e.message : e)
  }

  const { error: uErr } = await db
    .from('beneficiaries')
    .update(update)
    .eq('id', String(beneficiaryId))
  if (uErr) return NextResponse.json({ error: 'עדכון השיוך נכשל' }, { status: 500 })

  // נשאר בבדיקה מעמיקה כי הסדר לא תואם את הקובץ → קישור לתיקון (רק אם אין קישור בתוקף).
  await autoSendLineageFixLink(db, String(beneficiaryId), staff.userId)

  return NextResponse.json({ ok: true, chain, statusReverted: update.eligibility_status === 'pending', rejectedTooFew: update.eligibility_status === 'rejected' })
}
