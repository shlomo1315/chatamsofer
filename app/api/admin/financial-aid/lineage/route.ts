import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { loadAidLineage } from '@/lib/aidLineage'

export const dynamic = 'force-dynamic'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// סדר הדורות של המבקש, לדף הבקשה כשעוברים בין בקשות בתור (בלי לטעון את הדף מחדש).
export async function GET(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'view'))) return forbidden()
  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ names: [] })
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ names: [] })
  const { data } = await admin.from('financial_aid_requests')
    .select('beneficiary:beneficiaries(lineage_node_id, lineage_chain, lineage_manual)')
    .eq('id', id).maybeSingle()
  const raw = (data as { beneficiary?: unknown } | null)?.beneficiary
  const ben = (Array.isArray(raw) ? raw[0] : raw) as Parameters<typeof loadAidLineage>[0]
  const names = await loadAidLineage(ben ?? null)
  return NextResponse.json({ names }, { headers: { 'Cache-Control': 'no-store' } })
}
