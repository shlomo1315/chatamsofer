import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { shasCities } from '@/lib/shas/cities'

// חלוקת הש"ס — רשימת הערים לבחירה בכרטיס הנרשם. GET → { cities }
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  return NextResponse.json({ cities: await shasCities(db).catch(() => []) })
}
