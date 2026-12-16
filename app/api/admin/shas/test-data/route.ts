import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { fetchAllRows } from '@/lib/fetchAllRows'

// חלוקת הש"ס — נתוני ניסיון (לומדים עם is_test, שנרשמו כבודקים בזמן שהשלוחה סגורה).
// GET    → { learners, commitments } — כמה יימחקו
// DELETE → מוחק את הלומדים (ההתחייבויות נמחקות איתם, cascade) ואת ההקלטות שלהם באחסון.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type TestRow = { id: string; name_audio: string | null; city_audio: string | null }

export async function GET() {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const { count: learners } = await db.from('shas_learners').select('id', { count: 'exact', head: true }).eq('is_test', true)
  const { count: commitments } = await db.from('shas_commitments').select('id, shas_learners!inner(is_test)', { count: 'exact', head: true })
    .eq('shas_learners.is_test', true)
  return NextResponse.json({ learners: learners ?? 0, commitments: commitments ?? 0 }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function DELETE() {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const { rows, error: listErr } = await fetchAllRows<TestRow>((a, b) => db.from('shas_learners').select('id, name_audio, city_audio')
    .eq('is_test', true).order('id').range(a, b))
  if (listErr) return NextResponse.json({ error: 'טעינת נתוני הניסיון נכשלה' }, { status: 500 })
  if (!rows.length) return NextResponse.json({ ok: true, deleted: 0 })

  const { count, error } = await db.from('shas_learners').delete({ count: 'exact' }).eq('is_test', true)
  if (error) {
    console.error('[shas] מחיקת נתוני ניסיון נכשלה:', error.message)
    return NextResponse.json({ error: 'המחיקה נכשלה' }, { status: 500 })
  }

  // הקלטות: רק מתחת ל-shas/ (best-effort — כשל כאן לא מחזיר את הלומדים)
  const keys = rows.flatMap((r) => [r.name_audio, r.city_audio]).filter((k): k is string => !!k && k.startsWith('shas/'))
  for (let i = 0; i < keys.length; i += 100) {
    const { error: rmErr } = await db.storage.from('documents').remove(keys.slice(i, i + 100))
    if (rmErr) console.error('[shas] מחיקת הקלטות ניסיון נכשלה:', rmErr.message)
  }

  await logActivity(db, {
    userId: staff.userId, action: 'shas_test_data_delete', entityType: 'shas_learner', entityId: null,
    details: { learners: count ?? rows.length, recordings: keys.length },
  })
  return NextResponse.json({ ok: true, deleted: count ?? rows.length })
}
