import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { getVoiceSwitch, setVoiceSwitch } from '@/lib/telephony/voiceFiles'

export const dynamic = 'force-dynamic'

// מתג השמעת ההקלטות בקולך: מצב נוכחי, והדלקה/כיבוי בלי העלאה מחדש של השרת.
export async function GET() {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  return NextResponse.json(await getVoiceSwitch())
}

// הדלקה עוברת בדיקת בטיחות (אינדקס לא ריק וקובץ לדוגמה נטען כשמע); כיבוי תמיד מותר.
export async function POST(req: Request) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const body = await req.json().catch(() => null) as { on?: unknown } | null
  if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'חסר on' }, { status: 400 })
  const r = await setVoiceSwitch(body.on)
  return NextResponse.json({ ...r, ...(await getVoiceSwitch()) }, { status: r.ok ? 200 : 422 })
}
