import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { QUESTION_COLS, sheetCell } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// ייצוא הנרשמים לאקסל: עמודה לכל שאלה (לפי הסדר), טלפון, תאריך ושעה. הרשאת edit כמו בייצוא השדכנים.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const [q, r] = await Promise.all([
    db.from('matchmaker_conference_questions').select(QUESTION_COLS).order('position').order('seq'),
    db.from('matchmaker_conference_registrations').select('id, phone, answers, completed, created_at').order('created_at', { ascending: false }).limit(5000),
  ])
  if (q.error || r.error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const questions = q.data ?? []

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('רישום לכנס', { views: [{ rightToLeft: true }] })
  ws.columns = [
    { header: 'תאריך ושעה', key: 'at', width: 18 }, { header: 'טלפון', key: 'phone', width: 14 }, { header: 'הושלם', key: 'done', width: 9 },
    ...questions.map((x, i) => ({ header: x.text.slice(0, 60), key: `q${i}`, width: 24 })),
  ]
  ws.getRow(1).font = { bold: true }
  for (const reg of r.data ?? []) {
    const row: Record<string, string> = {
      at: new Date(reg.created_at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }), phone: sheetCell(reg.phone), done: reg.completed ? 'כן' : 'לא',
    }
    questions.forEach((x, i) => { row[`q${i}`] = sheetCell(String((reg.answers as Record<string, string>)?.[x.id] ?? '')) })
    ws.addRow(row)
  }
  const buf = await wb.xlsx.writeBuffer()
  return new NextResponse(buf as ArrayBuffer, { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="conference.xlsx"', 'Cache-Control': 'no-store',
  } })
}
