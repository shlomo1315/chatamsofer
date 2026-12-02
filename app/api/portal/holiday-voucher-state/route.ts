import { NextResponse, type NextRequest } from 'next/server'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { getServiceClient } from '@/lib/apiAuth'
import { getOpenDistribution, getLiveDistribution } from '@/lib/holidayDistributions'
import { holidayVoucherState } from '@/lib/holidayVoucherState'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'
import { markVoucherPrinted } from '@/lib/holidayVoucherRelease'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// ─────────────────────────────────────────────────────────────────────────────
// כרטיס/חלונית השובר באזור האישי.
//
// 🔴 המשפחה מזוהה מהסשן בלבד, לא מפרמטר. אחרת כל אחד היה רואה שובר של אחר.
// 🔴 PDF ו"הודפס" רק אחרי ששחרור השוברים נשלח לכולם (state=released).
// ─────────────────────────────────────────────────────────────────────────────

async function context(request: NextRequest) {
  const sessionId = getPortalBeneficiaryId(request)
  if (!sessionId) return { error: NextResponse.json({ error: 'נדרש אימות' }, { status: 401 }) }
  const db = getServiceClient()
  if (!db) return { error: NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 }) }
  const active = (await getOpenDistribution()) ?? (await getLiveDistribution())
  return { sessionId, db, active }
}

/** GET → מצב השובר (JSON). GET ?pdf=1 → קובץ ה-PDF להדפסה/שמירה. */
export async function GET(request: NextRequest) {
  const ctx = await context(request)
  if ('error' in ctx) return ctx.error
  const { sessionId, db, active } = ctx
  if (!active) return NextResponse.json({ state: 'none' }, { headers: { 'Cache-Control': 'no-store' } })

  const st = await holidayVoucherState(db, active.id, sessionId)

  if (new URL(request.url).searchParams.get('pdf')) {
    if (st.state !== 'released') return NextResponse.json({ error: 'השובר טרם נשלח' }, { status: 404 })
    const v = await holidayVoucherFor(db, active.id, sessionId)
    if (!v.ok) return NextResponse.json({ error: 'השובר לא זמין' }, { status: 404 })
    return new NextResponse(Buffer.from(v.pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="holiday-voucher.pdf"',
        'Cache-Control': 'no-store',
      },
    })
  }

  return NextResponse.json(st, { headers: { 'Cache-Control': 'no-store' } })
}

/** POST {action:'printed'} → המשפחה הדפיסה: החלונית לא תקפוץ שוב. */
export async function POST(request: NextRequest) {
  const ctx = await context(request)
  if ('error' in ctx) return ctx.error
  const { sessionId, db, active } = ctx
  if (!active) return NextResponse.json({ error: 'אין חלוקה פעילה' }, { status: 404 })

  const body = await request.json().catch(() => ({})) as { action?: string }
  if (body.action !== 'printed') return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })

  const st = await holidayVoucherState(db, active.id, sessionId)
  if (st.state !== 'released') return NextResponse.json({ error: 'השובר טרם נשלח' }, { status: 409 })
  if (!st.printed) await markVoucherPrinted(db, active.id, sessionId)
  return NextResponse.json({ ok: true })
}
