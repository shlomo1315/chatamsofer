import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { ATTEND_LABEL, attendStatus, REG_COLS, STATUS_LABEL, regStatus, sheetCell, type ConfRegistration } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// ייצוא הנרשמים לאקסל: שם ועיר (הערך הסופי אחרי תיקון), מה ש-ElevenLabs שמע, מצב האישור,
// נייד ותאריך. הרשאת edit כמו בייצוא השדכנים. מסודר לפי סדר ההרשמה.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data, error } = await db.from('matchmaker_conference_registrations').select(REG_COLS).order('created_at', { ascending: true }).limit(5000)
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('רישום לכנס', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: '#', key: 'n', width: 6 },
    { header: 'שם', key: 'name', width: 24 }, { header: 'עיר', key: 'city', width: 18 },
    { header: 'נייד', key: 'phone', width: 14 }, { header: 'אישור השתתפות', key: 'attend', width: 16 }, { header: 'מצב', key: 'status', width: 14 },
    { header: 'תמלול השם (ElevenLabs)', key: 'nameT', width: 30 }, { header: 'תמלול העיר (ElevenLabs)', key: 'cityT', width: 22 },
    { header: 'תאריך ושעה', key: 'at', width: 18 }, { header: 'אישור תקנון', key: 'terms', width: 18 },
  ]
  ws.getRow(1).font = { bold: true }
  const fmt = (s: string) => new Date(s).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
  const heard = (t: string | null) => (t === null ? '' : t || '(לא זוהה דיבור)')
  for (const [i, r] of ((data ?? []) as unknown as ConfRegistration[]).entries()) {
    ws.addRow({
      n: i + 1, name: sheetCell(r.name_text), city: sheetCell(r.city_text), phone: sheetCell(r.phone), attend: ATTEND_LABEL[attendStatus(r)],
      status: STATUS_LABEL[regStatus(r)], nameT: sheetCell(heard(r.name_transcript)), cityT: sheetCell(heard(r.city_transcript)),
      at: fmt(r.created_at), terms: fmt(r.terms_accepted_at),
    })
  }
  const buf = await wb.xlsx.writeBuffer()
  return new NextResponse(buf as ArrayBuffer, { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="conference.xlsx"', 'Cache-Control': 'no-store',
  } })
}
