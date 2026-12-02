import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requireNonMailStaff, requirePermission, forbidden } from '@/lib/apiAuth'
import { autoReleaseDeepReview } from '@/lib/deepReviewAutoRelease'
import { resyncSubtree, approveVerifiedBeneficiaries, cascadeRejectSubtree, invalidateLineageCache, lineageCacheVersion, getCachedLineageTree, NODE_SELECT, type TreeNodeRow } from '@/lib/lineageSync'
import { syncChildrenOfBeneficiary } from '@/lib/lineageFamilyChildren'
import { logActivity } from '@/lib/activityLog'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { getApprovedRefLookup } from '@/lib/lineageApprovedRef'
import { ancestorsToVerify } from '@/lib/lineageRejectCascade'
import { guardDowngrade, protectedMessage } from '@/lib/lineageStatusGuard'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' }

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

// ⚡ מטמון של ה-payload המלא (nodes + linked) בזיכרון השרת. הטעינה סרקה בעבר
// את כל העץ + כל המשפחות בכל פתיחת מסך (7-8 שניות בעץ גדול).
//
// ⚠️ stale-while-revalidate: המטמון נפסל בכל כתיבה — כולל מנתיב הרישום הציבורי
// (אישור אוטומטי של שם), שבגל רישום המוני נורה כל כמה שניות. פסילה שמאלצת
// בנייה מלאה מחדש הפכה את מסך העץ ל"טוען נתונים…" ממושך בדיוק בשעות העומס.
// עכשיו עותק מיושן מוגש מיד והבנייה רצה ברקע, עם single-flight כדי ששתי
// טעינות מקבילות לא יבנו את אותו payload פעמיים.
type LineagePayload = { nodes: Record<string, unknown>[]; linked: Record<string, { id: string; name: string }[]> }
let _payloadCache: { at: number; version: number; body: LineagePayload } | null = null
const PAYLOAD_TTL_MS = 60_000
const PAYLOAD_STALE_MAX_MS = 10 * 60_000
let _payloadInflight: Promise<LineagePayload> | null = null

export async function GET(request: NextRequest) {
  if (!(await requireNonMailStaff())) return NextResponse.json({ error: 'לא מורשה' }, { status: 401, headers: NO_STORE })
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'חיבור Supabase לא מוגדר' }, { status: 500, headers: NO_STORE })

  // 🔴 ?fresh=1 — עוקף את המטמון לחלוטין ובונה מחדש מהמסד.
  //
  // זה מטמון *שני*, נפרד מ-getCachedLineageTree, והוא זה שהחזיר את הצמתים
  // אחרי מיזוג: גם כשהגרסה נפסלה, הענף "עותק מיושן" למטה הגיש את ה-payload
  // הישן *מיד* ורק רענן ברקע. כלומר הרענון שרץ שנייה אחרי המיזוג קיבל
  // תמיד את התמונה שלפניו. ה-SWR נכון לטעינה רגילה (הוא מונע "טוען…" ארוך
  // בשעות עומס), אבל אחרי כתיבה חייבים את האמת — ולשם כך הדגל.
  const forceFresh = request.nextUrl.searchParams.get('fresh') === '1'
  if (forceFresh) {
    try {
      // ⚠️ פסילת המטמון המשותף *לפני* הבנייה: אחרת כרטסות הצאצא/היולדת
      // ימשיכו להציג את העץ הישן גם אחרי שמסך העץ כבר מעודכן.
      invalidateLineageCache()
      const body = await buildPayload(admin, true)
      return NextResponse.json(body, { headers: NO_STORE })
    } catch (e) {
      return NextResponse.json({ error: String(e) }, { status: 500, headers: NO_STORE })
    }
  }

  const now = Date.now()
  const version = lineageCacheVersion()
  if (_payloadCache && _payloadCache.version === version && now - _payloadCache.at < PAYLOAD_TTL_MS) {
    return NextResponse.json(_payloadCache.body, { headers: NO_STORE })
  }

  // עותק מיושן אך שמיש — מגישים מיד, מרעננים ברקע.
  // ⚠️ רק כשהגרסה לא נפסלה. קודם התנאי לא בדק את הגרסה כלל, ולכן עותק
  // מיושן הוגש גם אחרי כתיבה מפורשת שפסלה את המטמון.
  if (_payloadCache && _payloadCache.version === version && now - _payloadCache.at < PAYLOAD_STALE_MAX_MS) {
    void buildPayload(admin).catch(e => console.error('[lineage] רענון payload ברקע נכשל:', e))
    return NextResponse.json(_payloadCache.body, { headers: NO_STORE })
  }

  try {
    const body = await buildPayload(admin)
    return NextResponse.json(body, { headers: NO_STORE })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500, headers: NO_STORE })
  }
}

// בניית ה-payload בפועל, עם single-flight.
// ⚠️ force=true עוקף גם את ה-single-flight וגם את מטמון העץ המשותף, ושולף
// מהמסד. בלי זה `fresh=1` עדיין קיבל נתונים ישנים: הוא אמנם דילג על
// _payloadCache, אבל getCachedLineageTree שמתחתיו החזיר את *העותק שלו* —
// וזו הסיבה שהמיזוג עדיין "קפץ בחזרה" לפעמים. שתי שכבות, שתיהן חייבות
// להיעקף כשמבקשים את האמת אחרי כתיבה.
async function buildPayload(admin: ReturnType<typeof getAdminClient>, force = false): Promise<LineagePayload> {
  if (_payloadInflight && !force) return _payloadInflight
  const version = lineageCacheVersion()
  _payloadInflight = (async () => {
    // ⚡ שתי השאילתות עצמאיות — רצות במקביל (Promise.all) במקום סדרתית, חצי מזמן
    // סבבי הרשת. שליפה בדפים כי .limit() לא עוקף את db-max-rows=1000. ראו lib/fetchAllRows.
    //
    // ⚡ הצמתים עוברים דרך getCachedLineageTree — אותו מטמון משותף שמשמש את
    // הכרטסות. קודם היה כאן מטמון נפרד, ולכן פסילה אחת (כל רישום ציבורי) הפילה
    // את שניהם והעץ נסרק מחדש משתי דלתות שונות. עכשיו: מקור אחד.
    //
    // ⚡ NODE_SELECT במקום select('*'): notes ו-id_number אינם בשימוש בעץ ונשלחו
    // לכל אחד מ-~5000 הצמתים בכל טעינה.
    const loadNodes = async () => {
      const { rows, error } = await fetchAllRows<TreeNodeRow>((from, to) =>
        admin!.from('lineage_nodes').select(NODE_SELECT).order('generation').order('name').range(from, to))
      if (error) throw new Error(error)
      return rows
    }
    const [nodes, bensRes] = await Promise.all([
      // force → שליפה ישירה מהמסד, בלי לעבור דרך המטמון המשותף
      force ? loadNodes() : getCachedLineageTree(loadNodes),
      fetchAllRows<{ id: string; full_name?: string; family_name?: string; spouse_name?: string; lineage_node_id: string }>((from, to) =>
        admin!.from('beneficiaries').select('id, full_name, family_name, spouse_name, lineage_node_id').not('lineage_node_id', 'is', null).range(from, to)),
    ])

    // המשפחות המקושרות לכל צומת — כדי לקפוץ מהעץ ישירות לכרטסת.
    const linked: Record<string, { id: string; name: string }[]> = {}
    for (const b of bensRes.rows ?? []) {
      const row = b as { id: string; full_name?: string; family_name?: string; spouse_name?: string; lineage_node_id: string }
      const name = [row.family_name, row.spouse_name || row.full_name].filter(Boolean).join(' ') || 'ללא שם'
      ;(linked[row.lineage_node_id] ??= []).push({ id: row.id, name })
    }

    // ─────────────────────────────────────────────────────────────────────
    // 🔴 חותמת "בקובץ המאושר" על כל צומת — 5 הדורות הראשונים.
    //
    // ⚠️ העץ הוא רכיב לקוח ואינו יכול לשאול את המסד. בלי החותמת הזו הוא
    // נאלץ להסתמך על התווית שעל הצומת (status='verified'), וזה בדיוק הבאג:
    // גולדגלנץ יושב בדור 3 עם תווית 'verified' אף שאינו בקובץ, ולכן נצבע
    // ירוק. הצבע חייב לנבוע מהקובץ, ובמקום אחד — כאן.
    // ─────────────────────────────────────────────────────────────────────
    const inRef = await getApprovedRefLookup(admin!)
    const stamped = (nodes as unknown as Record<string, unknown>[]).map(n => ({
      ...n,
      in_ref: inRef(String(n.name ?? ''), Number(n.generation ?? 0)),
    }))

    const body: LineagePayload = { nodes: stamped, linked }
    _payloadCache = { at: Date.now(), version, body }
    return body
  })()

  try {
    return await _payloadInflight
  } finally {
    _payloadInflight = null
  }
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('lineage', 'add')
  if (!staff) return forbidden()

  const body = await request.json()
  const { name, parent_id, notes, relation } = body

  if (!name?.trim()) return NextResponse.json({ error: 'שם חובה' }, { status: 400 })
  if (relation != null && !['son', 'son_in_law'].includes(relation)) {
    return NextResponse.json({ error: 'קשר לא תקין' }, { status: 400 })
  }

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'חיבור Supabase לא מוגדר' }, { status: 500 })

  let generation = 1
  if (parent_id) {
    const { data: parent } = await admin
      .from('lineage_nodes')
      .select('generation')
      .eq('id', parent_id)
      .single()
    if (parent) generation = parent.generation + 1
  }

  const { data, error } = await admin.from('lineage_nodes').insert({
    name: name.trim(),
    parent_id: parent_id || null,
    generation,
    notes: notes?.trim() || null,
    relation: relation ?? null,
    status: 'pending',
  }).select().single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ node: data })
}

export async function PATCH(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()

  const body = await request.json()
  const { id, name, notes, parent_id, relation } = body

  if (!id) return NextResponse.json({ error: 'חסר ID' }, { status: 400 })

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'חיבור Supabase לא מוגדר' }, { status: 500 })

  const updates: Record<string, unknown> = {}
  if (name !== undefined) {
    if (!name.trim()) return NextResponse.json({ error: 'שם חובה' }, { status: 400 })
    updates.name = name.trim()
  }
  if (relation !== undefined) {
    if (relation != null && !['son', 'son_in_law'].includes(relation)) {
      return NextResponse.json({ error: 'קשר לא תקין' }, { status: 400 })
    }
    updates.relation = relation ?? null
  }
  if (notes !== undefined) updates.notes = notes?.trim() || null
  if (body.status !== undefined) {
    if (!['verified', 'pending', 'rejected'].includes(body.status)) {
      return NextResponse.json({ error: 'סטטוס לא תקין' }, { status: 400 })
    }
    updates.status = body.status
    // 🔴 (02.12) אב משותף מהקובץ המאושר, או צומת שיש מתחתיו מאושרים, לא יורד
    // מ"מאושר" בעריכה. ראו lib/lineageStatusGuard.
    if (body.status !== 'verified') {
      const blocked = await guardDowngrade(admin, [id], body.status)
      if (blocked.length) return NextResponse.json({ error: protectedMessage(blocked), protected: blocked }, { status: 409 })
    }
  }

  if (parent_id !== undefined) {
    const newParent: string | null = parent_id || null
    if (newParent === id) {
      return NextResponse.json({ error: 'לא ניתן להפוך צומת להורה של עצמו' }, { status: 400 })
    }
    const { rows: all, error: allErr } = await fetchAllRows<{ id: string; parent_id: string | null; generation: number }>((from, to) =>
      admin.from('lineage_nodes').select('id, parent_id, generation').range(from, to),
    )
    if (allErr) return NextResponse.json({ error: allErr }, { status: 500 })
    const list = all ?? []
    const childrenOf = new Map<string | null, string[]>()
    for (const n of list) {
      const arr = childrenOf.get(n.parent_id) ?? []
      arr.push(n.id)
      childrenOf.set(n.parent_id, arr)
    }
    const subtree = new Set<string>()
    const stack = [id]
    while (stack.length) {
      const cur = stack.pop() as string
      subtree.add(cur)
      for (const c of childrenOf.get(cur) ?? []) stack.push(c)
    }
    if (newParent && subtree.has(newParent)) {
      return NextResponse.json({ error: 'לא ניתן להעביר צומת אל תוך הצאצאים שלו' }, { status: 400 })
    }
    let baseGen = 1
    if (newParent) {
      const p = list.find((n) => n.id === newParent)
      baseGen = (p?.generation ?? 0) + 1
    }
    updates.parent_id = newParent
    updates.generation = baseGen
    // חישוב הדור החדש לכל צאצא בזיכרון, ואז כתיבה מקובצת לפי דור (update ... in) במקום
    // round-trip לכל צומת — מוריד מ-O(מספר הצאצאים) ל-O(עומק תת-העץ).
    const genOf = new Map<number, string[]>()
    const queue: { id: string; gen: number }[] = []
    for (const c of childrenOf.get(id) ?? []) queue.push({ id: c, gen: baseGen + 1 })
    while (queue.length) {
      const item = queue.shift() as { id: string; gen: number }
      const arr = genOf.get(item.gen) ?? []
      arr.push(item.id)
      genOf.set(item.gen, arr)
      for (const c of childrenOf.get(item.id) ?? []) queue.push({ id: c, gen: item.gen + 1 })
    }
    for (const [gen, ids] of genOf) {
      const { error: gErr } = await admin.from('lineage_nodes').update({ generation: gen }).in('id', ids)
      if (gErr) return NextResponse.json({ error: gErr.message }, { status: 500 })
    }
  }

  const { data, error } = await admin
    .from('lineage_nodes')
    .update(updates)
    .eq('id', id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 🔴 אישור האבות אינו אוטומטי יותר — רק בבקשה מפורשת.
  //
  // אישור צומת אחד סימן "מאושר" את *כל* שרשרת האבות הממתינה מעליו, בשקט. מי
  // שאישר אדם בדור 9 אישר איתו ארבעה או חמישה אבות שאיש לא בדק — וזה מסוכן
  // במיוחד בזמן ניקוי כפילויות, כי בדיוק האבות הכפולים שנבדקים נצבעו ירוק.
  //
  // ⚠️ הצורך אמיתי ולכן האפשרות נשארה: בורר סדר הדורות ברישום מנווט דרך צמתים
  // מאושרים בלבד, ולכן בן מאושר שאביו "ממתין" פשוט לא יופיע לנרשמים הבאים.
  // המסך מציג את רשימת האבות ושואל; כאן רק מבצעים את מה שנענה.
  // 🔴 האישור נעצר בצומת פסול (ancestorsToVerify): עד כה הוא אישר בשקט גם אב
  // שנפסל, ומחק בכך את הפסילה של הענף כולו בלי שאיש החליט על כך.
  let ancestorsBlockedBy: string | null = null
  if (updates.status === 'verified' && body.verifyAncestors === true) {
    const { rows: ancNodes } = await fetchAllRows<TreeNodeRow>((from, to) =>
      admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
    )
    const ancById = new Map(ancNodes.map(n => [n.id, n]))
    const { pending, blockedBy } = ancestorsToVerify((data?.parent_id as string | null) ?? null, k => ancById.get(k), id)
    if (pending.length) {
      await admin.from('lineage_nodes').update({ status: 'verified' }).in('id', pending.map(a => a.id)).then(undefined, () => {})
    }
    ancestorsBlockedBy = blockedBy?.name ?? null
  }

  // ── דחיית מפל בעץ בלבד ──
  // צומת שנדחה מפיל אוטומטית את כל צאצאיו לדחייה — לא ייתכן שדור נדחה ודור אחריו
  // מאושר. (חזרה מדחייה אינה מפל: יש לאשר כל צאצא במפורש.)
  //
  // 🔴 המפל עוצר בעץ ואינו נוגע בסטטוס הזכאות של המשפחות.
  // עד כה דחיית צומת כתבה eligibility_status='rejected' לכל הכרטסות בתת-העץ
  // (rejectLinkedBeneficiaries). בעץ שבו מאות משפחות תלויות באב משותף, לחיצה
  // אחת דחתה משפחות שאיש לא הכריע לגביהן — והן גילו זאת רק בכרטסת שלהן.
  // סטטוס זכאות נקבע אך ורק בהחלטה מפורשת בכרטסת. אין דרך אוטומטית לדחות
  // משפחה, גם לא דרך העץ.
  if (updates.status === 'rejected') {
    const { rows: nodesForCascade } = await fetchAllRows<TreeNodeRow>((from, to) =>
      admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
    )
    if (nodesForCascade.length) {
      const rejected = await cascadeRejectSubtree(admin, nodesForCascade as TreeNodeRow[], id)
      if (rejected.length > 1) {
        console.log(`[lineage] node ${id} rejected → cascaded ${rejected.length - 1} descendant(s)`)
        await logActivity(admin, {
          userId: staff.userId, action: 'lineage_cascade_rejected',
          entityType: 'lineage_node', entityId: id, details: { count: rejected.length - 1 },
        }).catch(() => {})
      }
    }
  }

  // ── סנכרון לכרטסות הצאצאים ──
  // שינוי שם / הורה / סטטוס משפיע על שרשרת הדורות של כל צאצא שמסלולו עובר דרך
  // הצומת הזה. מרעננים להם את lineage_chain כדי שהמסכים והמיילים שקוראים את
  // העותק השמור לא יישארו עם השם או המבנה הישן.
  // (הצ'יפים בכרטסת נגזרים מהעץ בזמן אמת וממילא מעודכנים — זה עבור שאר הצרכנים.)
  const { rows: freshNodes } = await fetchAllRows<TreeNodeRow>((from, to) =>
    admin.from('lineage_nodes').select(NODE_SELECT).range(from, to),
  )
  let approved = 0
  if (freshNodes.length) {
    const synced = await resyncSubtree(admin, freshNodes as TreeNodeRow[], id)
    if (synced) console.log(`[lineage] node ${id} updated → synced ${synced} beneficiary chain(s)`)

    // ⚠️ אישור בעץ → אישור המשפחה בצאצאים. עד כה הסנכרון היה חד-כיווני
    // (משפחה → עץ בלבד), ולכן צומת ירוק בעץ נשאר "ממתין לאישור" בצאצאים.
    if (updates.status === 'verified') {
      const approvedIds = await approveVerifiedBeneficiaries(admin, freshNodes as TreeNodeRow[], id)
      approved = approvedIds.length
      if (approved) {
        console.log(`[lineage] node ${id} verified → approved ${approved} beneficiary/ies`)
        await logActivity(admin, {
          userId: staff.userId,
          action: 'beneficiaries_auto_approved_from_lineage',
          entityType: 'lineage_node', entityId: id,
          details: { count: approved },
        }).catch(() => {})
      }
      // ⚠️ משפחה שאושרה — ילדיה (שהוזנו עם ת"ז) נכנסים לעץ כמאושרים, בדיוק
      // כמו באישור מהכרטסת. אחרת אותה משפחה הייתה מתנהגת אחרת לפי *היכן*
      // אושרה, והילדים היו ממתינים לאישור חוזר של יחוס שכבר אושר.
      for (const benId of approvedIds) {
        await syncChildrenOfBeneficiary(admin, benId).catch(() => null)
      }
    }
  }

  invalidateLineageCache()
  // עריכת צומת (שם, הורה, סטטוס) יכולה להשלים משפחה שהייתה תקועה בבדיקה מעמיקה.
  await autoReleaseDeepReview(admin, { userId: staff.userId, source: 'lineage_node_edit' })
  return NextResponse.json({ node: data, approvedBeneficiaries: approved, rejectedBeneficiaries: 0, ancestorsBlockedBy })
}

export async function DELETE(request: NextRequest) {
  const staff = await requirePermission('lineage', 'delete')
  if (!staff) return forbidden()

  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'חסר ID' }, { status: 400 })

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'חיבור Supabase לא מוגדר' }, { status: 500 })

  // סנכרון: מחיקת צומת בעץ מוחקת גם את המשפחות (צאצאים) המקושרות אליו
  await admin.from('beneficiaries').delete().eq('lineage_node_id', id).then(undefined, () => {})

  const { error } = await admin.from('lineage_nodes').delete().eq('id', id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  invalidateLineageCache()
  return NextResponse.json({ ok: true })
}
