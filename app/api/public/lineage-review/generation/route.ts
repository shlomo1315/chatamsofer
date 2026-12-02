import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { getApprovedRefTree } from '@/lib/lineageApprovedRef'
import { linkGenerationNodes } from '@/lib/lineageLinkGeneration'
import type { TreeNode } from '@/lib/lineageChainEdit'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' }

// ─────────────────────────────────────────────────────────────────────────────
// צמתי דור לבורר "דור קיים מאותו גזע" בקישור תיקון סדר הדורות.
// המקבילה הציבורית של /api/admin/lineage/generation: האימות הוא הטוקן (קישור
// order תקף בלבד), והסינון מאושרים בלבד — ראו lib/lineageLinkGeneration.
// 🔴 עמודות מפורשות בלבד: נתיב לא-מאומת לא שולף select('*').
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500, headers: NO_STORE })
  if (!rateLimit(`lineage-link-gen-ip:${clientIp(request)}`, 600, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'יותר מדי בקשות. נסו שוב מאוחר יותר.' }, { status: 429, headers: NO_STORE })
  }

  const token = String(request.nextUrl.searchParams.get('token') ?? '')
  const gen = Number(request.nextUrl.searchParams.get('gen'))
  if (!token || !Number.isInteger(gen) || gen < 2 || gen > 40) {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400, headers: NO_STORE })
  }

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: inv } = await db.from('lineage_share_invites')
    .select('revoked_at, expires_at, mode')
    .eq('token', token).maybeSingle()
  if (!inv || inv.revoked_at || new Date(inv.expires_at) < new Date() || inv.mode !== 'order') {
    return NextResponse.json({ error: 'הקישור אינו תקין, בוטל, או פג תוקפו' }, { status: 403, headers: NO_STORE })
  }

  const { data, error } = await db.from('lineage_nodes')
    .select('id, name, generation, parent_id, status, relation')
    .in('generation', [gen - 1, gen])
    .eq('status', 'verified')
    .order('name')
  if (error) {
    console.error('[lineage-review/generation] load failed:', error)
    return NextResponse.json({ error: 'טעינת הדור נכשלה' }, { status: 500, headers: NO_STORE })
  }

  const nodes = linkGenerationNodes((data ?? []) as TreeNode[], gen, await getApprovedRefTree(db))
  return NextResponse.json({ nodes }, { headers: NO_STORE })
}
