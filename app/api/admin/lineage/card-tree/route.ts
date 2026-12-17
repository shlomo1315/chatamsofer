import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { getCachedLineageTree, NODE_SELECT, type TreeNodeRow } from '@/lib/lineageSync'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' }
const ST: Record<string, number> = { pending: 0, verified: 1, rejected: 2 }

// ─────────────────────────────────────────────────────────────────────────────
// 🌳 15.12 — העץ של "סדר הדורות" בכרטסת המשפחה (LineageCardView).
//
// הכרטסת מציגה את העץ בכל דור שנבחר (אב ואחיו, הדור ואחיו, ילדיו) ומפה של
// השרשרת עם הענפים המקבילים וגודלם. לשם כך היא צריכה את כל העץ, ולכן הוא
// נשלח *דחוס*: שורה = [אינדקס האב, דור, סטטוס 0/1/2, קשר 0/1/2, שם], בלי
// מזהים. me = האינדקס של הצומת המבוקש.
//
// ⚡ נשען על getCachedLineageTree (המטמון המשותף של הכרטסות), ונטען בצד הלקוח
// *אחרי* שהכרטסת כבר מוצגת — לא מאט את פתיחתה.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  if (!(await requireStaff())) return NextResponse.json({ error: 'לא מורשה' }, { status: 401, headers: NO_STORE })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500, headers: NO_STORE })

  const nodeId = request.nextUrl.searchParams.get('nodeId') ?? ''
  const rows = await getCachedLineageTree(async () => {
    const { rows, error } = await fetchAllRows<TreeNodeRow>((from, to) =>
      db.from('lineage_nodes').select(NODE_SELECT).range(from, to),
    )
    if (error) console.error('[card-tree] load failed:', error)
    return rows
  })

  // 🔴 17.12 — סדר קבוע (לפי מזהה): המטמון שונה בין שרתים ובין רענונים, והקליק
  // הימני בכרטסת מזהה צומת לפי האינדקס שלו. כך האינדקס מצביע על אותו צומת בכל שרת.
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const idx = new Map<string, number>()
  rows.forEach((n, i) => idx.set(n.id, i))

  // ?at=<אינדקס>&name=&gen=&pname= — המזהה של צומת שנבחר בכרטסת (קליק ימני).
  // השם, הדור ושם האב חייבים להתאים; אחרת העץ השתנה מאז שנטען (409).
  const at = request.nextUrl.searchParams.get('at')
  if (at != null) {
    const n = rows[Number(at)]
    const sp = request.nextUrl.searchParams
    const parent = n?.parent_id ? rows[idx.get(n.parent_id) ?? -1] : undefined
    if (!n || n.name !== sp.get('name') || String(n.generation) !== sp.get('gen') || (parent?.name ?? '') !== (sp.get('pname') ?? '')) {
      return NextResponse.json({ error: 'העץ התעדכן מאז שנטען. טוען מחדש, נסו שוב' }, { status: 409, headers: NO_STORE })
    }
    return NextResponse.json({ id: n.id }, { headers: NO_STORE })
  }
  const data = rows.map(n => [
    n.parent_id ? (idx.get(n.parent_id) ?? -1) : -1,
    n.generation,
    ST[n.status] ?? 0,
    n.relation === 'son_in_law' || n.relation === 'חתן' ? 2 : n.relation === 'son' || n.relation === 'בן' ? 1 : 0,
    n.name,
  ])
  return NextResponse.json({ rows: data, me: idx.get(nodeId) ?? -1 }, { headers: NO_STORE })
}
