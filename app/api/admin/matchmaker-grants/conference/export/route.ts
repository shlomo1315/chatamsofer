import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS, sheetCell } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// ייצוא הנרשמים לאקסל: נייד, שם, עיר, אישור תקנון, תאריך ושעה. הרשאת edit כמו בייצוא השדכנים.
// ההקלטות מופיעות כנתיב/קישור; את השם והעיר בכתב מזינים ידנית בלשונית.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data, error } = await db.from('matchmaker_conference_registrations').select(REG_COLS).order('created_at', { ascending: false }).limit(5000)
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('רישום לכנס', { views: [{ rightToLeft: true }] })
  ws.columns = [
    { header: 'תאריך ושעה', key: 'at', width: 18 }, { header: 'נייד', key: 'phone', width: 14 },
    { header: 'שם', key: 'name', width: 22 }, { header: 'עיר', key: 'city', width: 18 },
    { header: 'הקלטת שם', key: 'nameAudio', width: 30 }, { header: 'הקלטת עיר', key: 'cityAudio', width: 30 },
    { header: 'אישור תקנון', key: 'terms', width: 18 },
  ]
  ws.getRow(1).font = { bold: true }
  const fmt = (s: string) => new Date(s).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' })
  for (const r of data ?? []) {
    ws.addRow({
      at: fmt(r.created_at), phone: sheetCell(r.phone), name: sheetCell(r.name_text), city: sheetCell(r.city_text),
      nameAudio: sheetCell(r.name_audio), cityAudio: sheetCell(r.city_audio), terms: fmt(r.terms_accepted_at),
    })
  }
  const buf = await wb.xlsx.writeBuffer()
  return new NextResponse(buf as ArrayBuffer, { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="conference.xlsx"', 'Cache-Control': 'no-store',
  } })
}
