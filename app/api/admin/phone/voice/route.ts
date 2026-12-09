import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff, verifyCronSecret } from '@/lib/apiAuth'
import { syncMainVoice } from '@/lib/telephony/voiceFiles'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// יוצר בקול של שלמה את כל ההודעות הקבועות שעדיין אין להן קובץ (אחרי עריכת נוסח).
// 09.12: גם עם Authorization: Bearer <CRON_SECRET> — אחרי שינוי בשעות מוקד ישירות במסד.
export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request) && !(await requireStaff(['admin']))) {
    return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  }
  return NextResponse.json(await syncMainVoice())
}
