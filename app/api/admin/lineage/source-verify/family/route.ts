import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { findRootNode, traceFamily } from '@/lib/lineageFamilyTrace'
import type { VerifyNode } from '@/lib/lineageSourceVerify'
import type { Decision } from '@/lib/lineageSourceDecisions'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// "בדיקת משפחה" בלשונית האימות: חיפוש לפי ת"ז או שם, ולכל משפחה שנמצאה —
// הפרטים שלה והתשובה מול הספרים (lib/lineageFamilyTrace).
//
// ⚠️ קריאה בלבד. מחזיר פרטים אישיים, ולכן נדרשות שתי הרשאות: עריכה בעץ הדורות
// (כמו שאר הלשונית) וצפייה במשפחות.
// ⚠️ ת"ז: מנוטרל לספרות בלבד לפני בניית מסנן .or() (מניעת filter injection),
// ונבדק גם עם אפסים מובילים וגם בלעדיהם, כמו ב-beneficiary-search.
// ─────────────────────────────────────────────────────────────────────────────

const MAX = 25
const FIELDS = 'id, family_name, full_name, id_number, spouse_name, spouse_id_number, phone, email, city, children_count, eligibility_status, deep_review_reason, rejection_reason, is_active, registration_source, created_at, lineage_node_id, lineage_chain, lineage_manual'

interface BenRow {
  id: string; family_name: string | null; full_name: string | null; id_number: string | null
  spouse_name: string | null; spouse_id_number: string | null; phone: string | null; email: string | null; city: string | null
  children_count: number | null; eligibility_status: string | null; deep_review_reason: string | null; rejection_reason: string | null
  is_active: boolean | null; registration_source: string | null; created_at: string | null
  lineage_node_id: string | null
  lineage_chain: { generation: number; name: string }[] | null
  lineage_manual: string[] | null
}

export async function GET(request: NextRequest) {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth || !(await requirePermission('beneficiaries', 'view'))) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80)
  if (q.replace(/\s/g, '').length < 2) return NextResponse.json({ error: 'יש להקליד לפחות שני תווים' }, { status: 400 })

  let query = admin.from('beneficiaries').select(FIELDS).limit(MAX + 1)
  const digits = q.replace(/\D/g, '')
  if (digits && digits.length === q.replace(/[\s-]/g, '').length) {
    const padded = digits.padStart(9, '0')
    const bare = digits.replace(/^0+/, '') || digits
    const exact = [...new Set([digits, padded, bare])]
    query = query.or([
      ...exact.flatMap(v => [`id_number.eq.${v}`, `spouse_id_number.eq.${v}`]),
      // חיפוש חלקי רק מארבע ספרות, כדי שלא יחזיר חצי מהמאגר.
      ...(digits.length >= 4 && digits.length < 9 ? [`id_number.ilike.%${digits}%`, `spouse_id_number.ilike.%${digits}%`] : []),
    ].join(','))
  } else {
    // כל מילה חייבת להופיע באחד משדות השם; .or() חוזר = AND בין המילים.
    const words = q.replace(/[,()*%_\\"']/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 4)
    if (!words.length) return NextResponse.json({ error: 'יש להקליד שם או מספר זהות' }, { status: 400 })
    for (const w of words) query = query.or(`family_name.ilike.%${w}%,full_name.ilike.%${w}%,spouse_name.ilike.%${w}%`)
    query = query.order('family_name').order('full_name')
  }

  const [found, nodes, dec] = await Promise.all([
    query,
    fetchAllRows<VerifyNode>((f, t) => admin.from('lineage_nodes').select('id, name, parent_id, generation, status').order('id').range(f, t)),
    admin.from('lineage_source_decisions').select('key, decision'),
  ])
  if (found.error || nodes.error) return NextResponse.json({ error: 'שגיאה בחיפוש' }, { status: 500 })

  const byId = new Map(nodes.rows.map(n => [n.id, n]))
  const rootId = findRootNode(nodes.rows)?.id ?? null
  // טבלת ההכרעות עשויה להיות חסרה בסביבה שלא הורצה בה המיגרציה: אז פשוט אין הכרעות.
  const decisions = new Map<string, Decision>((dec.data ?? []).map(d => [d.key as string, d.decision as Decision]))

  const rows = (found.data ?? []) as unknown as BenRow[]
  return NextResponse.json({
    more: rows.length > MAX,
    families: rows.slice(0, MAX).map(b => ({
      id: b.id,
      name: [b.family_name, b.full_name].filter(Boolean).join(' '),
      idNumber: b.id_number, spouseName: b.spouse_name, spouseIdNumber: b.spouse_id_number,
      phone: b.phone, email: b.email, city: b.city, children: b.children_count ?? 0,
      status: b.eligibility_status ?? 'pending', deepReviewReason: b.deep_review_reason, rejectionReason: b.rejection_reason,
      active: b.is_active !== false, source: b.registration_source, registeredAt: b.created_at,
      // מה שהמשפחה עצמה רשמה, כשאין צומת: כדי שעדיין יהיה מה לראות.
      written: (b.lineage_chain?.length ? b.lineage_chain.map(c => c.name) : b.lineage_manual ?? []).filter(Boolean),
      trace: traceFamily(b.lineage_node_id, byId, rootId, decisions),
    })),
  })
}
