import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'crypto'
import { afterLineageChange, snapshotRef } from '@/lib/lineageAfterChange'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { mergeWithCascade } from '@/lib/lineageMerge'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { fetchAllRows } from '@/lib/fetchAllRows'

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

// מיזוג צמתים כפולים: כל ה-mergeIds מתמזגים אל keepId.
// ילדיהם והנרשמים המשויכים אליהם עוברים ל-keepId, והכפילים נמחקים.
export async function POST(request: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()

  // cascade — ברירת המחדל דלוקה: זה הלב של הפתרון (ראו lib/lineageMerge).
  // finalName — השם שיישא הצומת שנשאר. הכפילים נכתבים בניסוחים שונים
  // ("רבי ישראל ורחל לבל" / "ישראל ורחל לבל" / "רבי ישראל ומרת רחל לבל"),
  // והבחירה איזה ניסוח נכון היא של המשתמש ולא של המערכת.
  // names — צומת-שנשאר → שם סופי, לכל דור במפל. נאסף מראש בתצוגה המקדימה.
  let body: {
    keepId?: string; mergeIds?: string[]; cascadeDown?: boolean; cascadeUp?: boolean
    cascadeUpApprox?: boolean
    finalName?: string; names?: Record<string, string>
    /** 'any-verified' — נשלח רק מ"עץ הדורות" (ראו lib/lineageMergeStatus). */
    statusRule?: string
  }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  const keepId = body.keepId
  const mergeIds = Array.from(new Set((body.mergeIds ?? []).filter(Boolean)))
  if (!keepId) return NextResponse.json({ error: 'חסר צומת יעד (keepId)' }, { status: 400 })
  if (!mergeIds.length) return NextResponse.json({ error: 'יש לבחור לפחות צומת אחד למיזוג' }, { status: 400 })
  if (mergeIds.includes(keepId)) return NextResponse.json({ error: 'צומת היעד לא יכול להיות גם צומת למיזוג' }, { status: 400 })

  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'חיבור Supabase לא מוגדר' }, { status: 500 })

  // טעינת כל הצמתים (id, parent_id, generation) לאימות וחישוב דורות.
  // ⚠️ שליפה בדפים: .limit() לבדו נחתך ל-1000 בשקט (db-max-rows) — עץ גדול
  // מ-1000 צמתים נטען חלקית, ומיזוג ששרשרתו נוגעת בחלק החסר נכשל בשקט ("לא
  // קורה כלום"). זה היה השורש של כשל מיזוג 3+/N צמתים בעצים גדולים. ראו lib/fetchAllRows.
  const { rows: all, error: allErr } = await fetchAllRows<{ id: string; parent_id: string | null; generation: number }>((from, to) =>
    admin.from('lineage_nodes').select('id, parent_id, generation').range(from, to),
  )
  if (allErr) return NextResponse.json({ error: allErr }, { status: 500 })
  const list = all
  const byId = new Map(list.map(n => [n.id, n]))

  const keep = byId.get(keepId)
  if (!keep) return NextResponse.json({ error: 'צומת היעד לא נמצא' }, { status: 404 })
  for (const mid of mergeIds) if (!byId.has(mid)) return NextResponse.json({ error: 'אחד הצמתים למיזוג לא נמצא' }, { status: 404 })

  // מניעת מעגל: אף צומת למיזוג אינו אב-קדמון של keepId
  const ancestors = new Set<string>()
  let cur: string | null | undefined = keep.parent_id
  let guard = 0
  while (cur && guard < 100) { ancestors.add(cur); cur = byId.get(cur)?.parent_id ?? null; guard++ }
  for (const mid of mergeIds) {
    if (ancestors.has(mid)) {
      return NextResponse.json({ error: 'לא ניתן למזג צומת שהוא אב-קדמון של צומת היעד' }, { status: 400 })
    }
  }

  // ⚠️ batchId מקבץ את המיזוג *וכל מה שנגרר ממנו במפל*, כדי שביטול יחזיר את
  // כל השרשרת ולא חוליה בודדת שתשאיר את העץ במצב ביניים.
  // 🔴 (13.12) צילום הקובץ המאושר לפני המיזוג — אחריו הקובץ עוקב (lib/lineageAfterChange).
  const snapshot = await snapshotRef(admin)
  const batchId = randomUUID()
  let result
  try {
    // finalName נשמר לתאימות לאחור (מיזוג בודד בלי תצוגה מקדימה) וממופה
    // לצומת שנשאר, כך שיש מסלול אחד בלבד לקביעת שמות.
    const names = { ...(body.names ?? {}) }
    const single = String(body.finalName ?? '').trim()
    if (single && !names[keepId]) names[keepId] = single

    result = await mergeWithCascade(admin, {
      keepId, mergeIds, batchId, names,
      userId: staff.userId,
      cascadeDown: body.cascadeDown !== false,
      cascadeUp: body.cascadeUp !== false,
      // ⚠️ מיזוג אחורנית גם כשהניסוח שונה — רק כשנשלח במפורש. השרשרת שהתפצלה
      // נרשמה בכל ענף בניסוח אחר, ובלי זה האבות נשארו כפולים אחרי מיזוג הבנים.
      cascadeUpApprox: body.cascadeUpApprox === true,
      statusRule: body.statusRule === 'any-verified' ? 'any-verified' : undefined,
    })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'שגיאה במיזוג' },
      { status: 500 },
    )
  }

  // (השמות נכתבים בתוך mergeWithCascade — אחרי כל שלב במפל בנפרד)

  // 🔴 השורש ל"המיזוג בוצע אבל אחרי שנייה הכל חוזר":
  // המיזוג מחק את הצמתים במסד, אבל מטמון העץ (getCachedLineageTree, TTL 60ש'
  // עם stale-while-revalidate) לא נפסל — ולכן הרענון שרץ מיד אחרי המיזוג קיבל
  // את העותק *מלפני* המחיקה והחזיר את הצמתים למסך. המסד היה נקי כל הזמן.
  // כל שאר מסלולי הכתיבה בעץ (PATCH/DELETE/import/approve) כבר קוראים לזה —
  // המיזוג היה היחיד שדילג.
  invalidateLineageCache()

  await logActivity(admin, {
    userId: staff.userId,
    action: 'lineage_nodes_merged',
    entityType: 'lineage_node', entityId: keepId,
    details: {
      batchId, requested: mergeIds.length, cascaded: result.cascadedCount,
      children: result.reassignedChildren, beneficiaries: result.reassignedBeneficiaries,
    },
  }).catch(() => {})

  // 🔴 (13.12) הסנכרון האחיד: הקובץ עוקב, שרשראות הכרטסות, שחרור וסיבות — לפני התשובה.
  const after = await afterLineageChange(admin, { userId: staff.userId, source: 'lineage_merge', snapshot, batchId })
  return NextResponse.json({ ok: true, ...result, released: after.released })
}
