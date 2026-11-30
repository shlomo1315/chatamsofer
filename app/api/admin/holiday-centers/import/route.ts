import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { parseCentersTable, centerKey, CENTER_TEMPLATE_HEADERS, type ParsedCenter } from '@/lib/holidayCenterImport'
import { firstEnabled } from '@/lib/distributionEnabled'
import { logActivity } from '@/lib/activityLog'

// ייבוא מוקדי החגים מאקסל: תבנית (GET), תצוגה מקדימה וכתיבה (POST).
//
// 🔴 כמו ייבוא הספרים: בלי confirm=true לא נכתב דבר — מוחזרת תצוגה מקדימה.
// 🔴 סדר השורות בקובץ = סדר ההשמעה בשלוחה (sort_order).
//
// openIn=latest — פותח את המוקדים שבקובץ לבחירה בחלוקה האחרונה, וסוגר לבחירה
// מוקדים שאינם בקובץ. ⚠️ הסגירה מוחקת רק שורת פתיחה של מוקד שטרם החל לחלק
// (pickup_open_at ריק), ואינה מבטלת משפחות שכבר בחרו בו — כמו כפתור הסגירה
// הקיים (app/api/admin/holiday-centers/route.ts).
//
// ⚠️ runtime='nodejs' חובה — exceljs נשען על Buffer.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_BYTES = 5 * 1024 * 1024

export async function GET() {
  const staff = await requirePermission('distributions', 'view')
  if (!staff) return forbidden()

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('מוקדים', { views: [{ state: 'frozen', ySplit: 1, rightToLeft: true }] })
  ws.columns = CENTER_TEMPLATE_HEADERS.map(h => ({ header: h.label, key: h.field, width: Math.max(14, h.label.length + 8) }))

  const head = ws.getRow(1)
  head.font = { bold: true, size: 12 }
  head.alignment = { horizontal: 'center', vertical: 'middle' }
  CENTER_TEMPLATE_HEADERS.forEach((h, i) => {
    const cell = head.getCell(i + 1)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: h.required ? 'FFBFDBFE' : 'FFE0E7FF' } }
    cell.note = `${h.required ? 'שדה חובה' : 'אופציונלי'}\n${h.hint}`
  })
  const sample = ws.addRow({ city: 'ירושלים', name: 'רוממה', address: 'שרי ישראל 5', hours: "יום ג' 10:00–14:00", phone: '02-1234567', region: 'ירושלים', capacity: '' })
  sample.font = { color: { argb: 'FF94A3B8' }, italic: true }

  const buf = await wb.xlsx.writeBuffer()
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('תבנית מוקדי חגים.xlsx')}`,
      'Cache-Control': 'no-store',
    },
  })
}

interface ExistingCenter { id: string; city: string; name: string }

export async function POST(request: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return forbidden()

  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'לא התקבל קובץ' }, { status: 400 })
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'הקובץ גדול מדי (מעל 5MB)' }, { status: 400 })

  const confirm = form!.get('confirm') === 'true'
  const openInLatest = form!.get('openIn') === 'latest'

  let rows: unknown[][]
  try {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await file.arrayBuffer())
    const ws = wb.worksheets[0]
    if (!ws) return NextResponse.json({ error: 'הקובץ אינו מכיל גיליון' }, { status: 400 })
    rows = []
    ws.eachRow({ includeEmpty: true }, row => {
      // ⚠️ exceljs: מערך 1-based; נוסחה → result; קישור/טקסט עשיר → text.
      rows.push((row.values as unknown[]).slice(1).map(v => {
        if (v && typeof v === 'object' && !(v instanceof Date)) {
          const o = v as Record<string, unknown>
          if ('result' in o) return o.result
          if ('text' in o) return o.text
          if ('richText' in o) return (o.richText as { text: string }[]).map(t => t.text).join('')
        }
        return v
      }))
    })
  } catch (e) {
    console.error('[holiday-centers/import] read failed:', e)
    return NextResponse.json({ error: 'קריאת הקובץ נכשלה. ודאו שזהו קובץ אקסל תקין (xlsx)' }, { status: 400 })
  }

  const parsed = parseCentersTable(rows)
  if (parsed.missingColumns.length) {
    return NextResponse.json({ error: 'לא נמצאו בקובץ העמודות "עיר" ו"שם המוקד". הורידו את התבנית וודאו שהכותרות תואמות.' }, { status: 400 })
  }
  if (!parsed.centers.length) {
    return NextResponse.json({ error: 'לא נמצאו בקובץ מוקדים תקינים' }, { status: 400 })
  }

  // המאגר קטן (עשרות מוקדים) — שולפים את כולו ומתאימים לפי עיר + שם.
  const { data: all, error: loadErr } = await db.from('holiday_centers').select('id, city, name')
  if (loadErr) return NextResponse.json({ error: loadErr.message }, { status: 500 })
  const existing = new Map<string, ExistingCenter>()
  for (const c of (all ?? []) as ExistingCenter[]) existing.set(centerKey(c.city, c.name), c)

  const toCreate: ParsedCenter[] = []
  const toUpdate: (ParsedCenter & { id: string })[] = []
  for (const c of parsed.centers) {
    const hit = existing.get(centerKey(c.city, c.name))
    if (hit) toUpdate.push({ ...c, id: hit.id })
    else toCreate.push(c)
  }

  // ── החלוקה האחרונה (אם התבקש) ──
  let dist: { id: string; name: string | null } | null = null
  let toClose: { center_id: string; label: string }[] = []
  if (openInLatest) {
    const { data: dists } = await db.from('distributions').select('*')
      .order('created_at', { ascending: false }).limit(20)
    dist = firstEnabled(dists as { id: string; name: string | null; enabled?: boolean | null }[] | null)
    if (!dist) return NextResponse.json({ error: 'אין חלוקה פעילה לפתוח בה את המוקדים' }, { status: 400 })

    const inFile = new Set(toUpdate.map(c => c.id))
    const { data: open } = await db.from('holiday_center_openings')
      .select('center_id, pickup_open_at').eq('distribution_id', dist.id)
    const byId = new Map(((all ?? []) as ExistingCenter[]).map(c => [c.id, c]))
    toClose = ((open ?? []) as { center_id: string; pickup_open_at: string | null }[])
      .filter(o => !inFile.has(o.center_id) && !o.pickup_open_at)
      .map(o => {
        const c = byId.get(o.center_id)
        return { center_id: o.center_id, label: c ? `${c.city} — ${c.name}` : o.center_id }
      })
  }

  if (!confirm) {
    return NextResponse.json({
      preview: true,
      summary: { create: toCreate.length, update: toUpdate.length, errors: parsed.errors.length, close: toClose.length },
      distribution: dist ? { id: dist.id, name: dist.name } : null,
      // סדר ההשמעה המלא — זה מה שהמנהל צריך לראות לפני האישור.
      order: parsed.centers.map(c => ({
        city: c.city, name: c.name, number: c.sort_order, isNew:!existing.has(centerKey(c.city, c.name)),
      })),
      errors: parsed.errors.slice(0, 50),
      duplicates: parsed.duplicates,
      close: toClose.map(c => c.label),
    })
  }

  // ── כתיבה ──
  let created = 0, updated = 0
  const failures: string[] = []
  const ids: string[] = []

  for (const c of toCreate) {
    const { data, error } = await db.from('holiday_centers').insert({
      city: c.city, name: c.name, address: c.address, phone: c.phone, hours: c.hours,
      region: c.region ?? 'center', capacity: c.capacity ?? null,
      sort_order: c.sort_order, is_active: true,
    }).select('id').single()
    if (error) { failures.push(`${c.city} — ${c.name}: ${error.message}`); continue }
    created++
    ids.push(String(data.id))
  }

  for (const c of toUpdate) {
    // ⚠️ תא ריק אינו מוחק ערך קיים: כתובת ושעות מודפסות על שובר, ועמודה
    // שהושמטה מהקובץ אסור שתמחק אותן מכל המוקדים.
    const { error } = await db.from('holiday_centers').update({
      sort_order: c.sort_order, is_active: true,
      ...(c.address ? { address: c.address } : {}),
      ...(c.phone ? { phone: c.phone } : {}),
      ...(c.hours ? { hours: c.hours } : {}),
      ...(c.region ? { region: c.region } : {}),
      ...(c.capacity !== undefined ? { capacity: c.capacity } : {}),
    }).eq('id', c.id)
    if (error) { failures.push(`${c.city} — ${c.name}: ${error.message}`); continue }
    updated++
    ids.push(c.id)
  }

  let opened = 0, closed = 0
  if (dist) {
    if (ids.length) {
      // ⚠️ ignoreDuplicates — מוקד שכבר מחלק לא יאופס (ראו lib/centerOpeningRow.ts).
      const { error } = await db.from('holiday_center_openings').upsert(
        ids.map(center_id => ({ distribution_id: dist!.id, center_id })),
        { onConflict: 'distribution_id,center_id', ignoreDuplicates: true },
      )
      if (error) failures.push(`פתיחה בחלוקה: ${error.message}`)
      else opened = ids.length
    }
    if (toClose.length) {
      const { error, count } = await db.from('holiday_center_openings')
        .delete({ count: 'exact' })
        .eq('distribution_id', dist.id)
        .in('center_id', toClose.map(c => c.center_id))
        .is('pickup_open_at', null)
      if (error) failures.push(`סגירה בחלוקה: ${error.message}`)
      else closed = count ?? 0
    }
  }

  await logActivity(db, {
    userId: staff.userId, action: 'import', entityType: 'holiday_center',
    details: { created, updated, opened, closed, errors: parsed.errors.length, distribution: dist?.id ?? null, file: file.name },
  })

  return NextResponse.json({ ok: true, created, updated, opened, closed, errors: parsed.errors.length, failures: failures.slice(0, 20) })
}
