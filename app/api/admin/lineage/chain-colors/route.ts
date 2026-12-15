import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff, forbidden, getServiceClient } from '@/lib/apiAuth'
import { getApprovedRefLookup } from '@/lib/lineageApprovedRef'
import { buildBeneficiaryGens } from '@/lib/maternityLineage'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — סדר הדורות הצבוע של משפחה (או כמה), לכל מסך שמציג שרשרת.
// אותו חישוב כמו בכרטסת ובתיק היולדת (lib/maternityLineage.buildBeneficiaryGens),
// כדי שבכל מסך יופיעו אותם דורות באותם צבעים: ירוק מאושר · כתום ממתין · אדום חריג.
//   GET ?ids=<uuid>,<uuid>  →  { gens: { [id]: MaternityGen[] } }
// מחזיר רק שמות דורות וצבעים — בלי פרטים מזהים, ולכן פתוח לכל איש צוות.
// ─────────────────────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: NextRequest) {
  if (!(await requireStaff())) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'חיבור למסד לא מוגדר' }, { status: 500 })
  const ids = [...new Set((request.nextUrl.searchParams.get('ids') ?? '').split(',').map(s => s.trim()).filter(s => UUID.test(s)))].slice(0, 50)
  if (!ids.length) return NextResponse.json({ gens: {} })

  const { data, error } = await db.from('beneficiaries')
    .select('id, lineage_node_id, lineage_chain, lineage_manual')
    .in('id', ids)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const approvedRef = await getApprovedRefLookup(db)
  const out: Record<string, Awaited<ReturnType<typeof buildBeneficiaryGens>>> = {}
  for (const b of (data ?? []) as { id: string; lineage_node_id: string | null; lineage_chain: unknown; lineage_manual: unknown }[]) {
    out[b.id] = await buildBeneficiaryGens(b, approvedRef)
  }
  return NextResponse.json({ gens: out }, { headers: { 'Cache-Control': 'no-store' } })
}
