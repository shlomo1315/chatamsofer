import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { loadIssue } from '@/lib/gilyonotSender'

// עצירת שליחה מיידית: POST עוצר (sending → paused), DELETE ממשיך (paused → sending).
// ה-worker (lib/gilyonotSender.ts) בודק את הסטטוס כל 3 שניות ולא לוקח נמענים חדשים;
// המיילים שכבר בדרך מסתיימים ומסומנים, וההמשך יוצא מהנמען הבא בלי כפילות.
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

async function flip(ctx: Ctx, from: 'sending' | 'paused', to: 'sending' | 'paused') {
  const staff = await requirePermission('gilyonot', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const issue = await loadIssue(db, (await ctx.params).id)
  if (!issue) return NextResponse.json({ error: 'הגיליון לא נמצא' }, { status: 404 })
  const { data: updated, error } = await db.from('gilyonot_issues')
    .update({ status: to, updated_at: new Date().toISOString() })
    .eq('id', issue.id).eq('status', from).select('id').maybeSingle()
  if (error) return NextResponse.json({ error: 'העדכון נכשל' }, { status: 500 })
  if (!updated) {
    return NextResponse.json({ error: to === 'paused' ? 'הגיליון אינו בשליחה כרגע' : 'הגיליון אינו עצור' }, { status: 409 })
  }
  await logActivity(db, {
    userId: staff.userId, action: to === 'paused' ? 'gilyonot_issue_pause' : 'gilyonot_issue_resume',
    entityType: 'gilyonot_issue', entityId: issue.id, details: { title: issue.title, parasha: issue.parasha },
  })
  return NextResponse.json({ ok: true, status: to })
}

export async function POST(_r: Request, ctx: Ctx) { return flip(ctx, 'sending', 'paused') }
export async function DELETE(_r: Request, ctx: Ctx) { return flip(ctx, 'paused', 'sending') }
