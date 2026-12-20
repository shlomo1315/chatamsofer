import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { verifyGilyonClick } from '@/lib/gilyonotTracking'
import { recordGilyonEvent } from '@/lib/gilyonotTrackEvent'

// קישור מעקב במייל הגיליון: רושם קליק למשלוח ומפנה ליעד.
// מפנה רק כשהחתימה תואמת לטוקן ולכתובת, כדי שזו לא תהיה הפניה פתוחה לכל אתר.
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')

function target(request: Request, token: string): string | null {
  const q = new URL(request.url).searchParams
  const url = q.get('u') ?? ''
  if (!UUID_RE.test(token) || !/^https?:\/\//i.test(url)) return null
  return verifyGilyonClick(token, url, q.get('s') ?? '') ? url : null
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const url = target(request, token)
  if (!url) return NextResponse.redirect(SITE, 302)
  const db = getServiceClient()
  // נרשם ביומן תמיד. סורקי אבטחה (לפי User-Agent, או הקלקה בתוך 2 דקות מהשליחה) לא נספרים: lib/gilyonotTrackEvent.ts
  if (db) {
    try {
      await recordGilyonEvent(db, { token, kind: 'click', link: url, ua: request.headers.get('user-agent'), method: request.method })
    } catch (e) { console.error('[gilyonot] רישום קליק נכשל:', e) }
  }
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } })
}

// סורקי אבטחה בודקים את הקישור ב-HEAD. מפנים בלי לרשום קליק.
export async function HEAD(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const url = target(request, (await params).token)
  return NextResponse.redirect(url ?? SITE, 302)
}
