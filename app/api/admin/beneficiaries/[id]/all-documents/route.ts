import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient, requirePermission } from '@/lib/apiAuth'
import { collectBeneficiaryDocuments, type RawBeneficiaryDocs } from '@/lib/beneficiaryAllDocuments'
import { docTypeLabel } from '@/lib/docTypes'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

// כל המסמכים של צאצא, מכל המחלקות וההגשות (ראו lib/beneficiaryAllDocuments).
// קריאה בלבד. הלקוח מציג ומקבץ.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requirePermission('beneficiaries', 'view'))) {
    return NextResponse.json({ error: 'אין הרשאה' }, { status: 403, headers: NO_STORE })
  }
  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500, headers: NO_STORE })

  // ⚠️ כשל במקור אחד לא מפיל את כל הרשימה: מסמכים משאר המקורות עדיין מוצגים,
  // והמקור שנכשל מדווח ב-warnings, כדי שלא יוצג "אין מסמכים" בשקט.
  const warnings: string[] = []
  const rows = async (name: string, q: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>) => {
    const { data, error } = await q
    if (error) { warnings.push(`${name}: ${error.message}`); return [] }
    return (data ?? []) as Record<string, unknown>[]
  }

  const [documents, maternity, aidRequests, loans] = await Promise.all([
    rows('documents', db.from('documents').select('id, doc_type, file_url, file_name, uploaded_at').eq('beneficiary_id', id)),
    rows('maternity_aids', db.from('maternity_aids')
      .select('id, birth_date, recovery_home, created_at, updated_at, birth_certificate_url, birth_certificate_url_2, recovery_receipt_url, recovery_exception_receipt_path, recovery_exception_receipt_name, recovery_exception_at')
      .eq('beneficiary_id', id)),
    rows('financial_aid_requests', db.from('financial_aid_requests')
      .select('id, aid_type, created_at, document_url, document_name').eq('beneficiary_id', id)),
    rows('loans', db.from('loans').select('id, amount, created_at, document_urls').eq('beneficiary_id', id)),
  ])
  const idsOf = (list: Record<string, unknown>[]) => list.map(r => String(r.id))
  const aidIds = idsOf(maternity)
  const reqIds = idsOf(aidRequests)
  const loanIds = idsOf(loans)

  // בקשות אלמנות: ההתכתבות שלהן יושבת ב-aid_messages לפי source_table.
  const widows = await rows('widow_requests', db.from('widow_requests').select('id').eq('beneficiary_id', id))
  const widowIds = idsOf(widows)

  const [recoveryReceipts, maternityMessages, aidDocs, aidMessagesA, aidMessagesW, loanMessages] = await Promise.all([
    aidIds.length ? rows('recovery_receipts', db.from('recovery_receipts').select('aid_id, home, url, note, is_initial, created_at').in('aid_id', aidIds)) : [],
    aidIds.length ? rows('maternity_messages', db.from('maternity_messages').select('aid_id, direction, attachment_url, attachment_name, created_at').in('aid_id', aidIds).not('attachment_url', 'is', null)) : [],
    reqIds.length ? rows('financial_aid_documents', db.from('financial_aid_documents').select('request_id, kind, file_url, file_name, created_at').in('request_id', reqIds)) : [],
    reqIds.length ? rows('aid_messages', db.from('aid_messages').select('request_id, direction, attachment_url, attachment_name, created_at').eq('source_table', 'financial_aid_requests').in('request_id', reqIds).not('attachment_url', 'is', null)) : [],
    widowIds.length ? rows('aid_messages(widow)', db.from('aid_messages').select('request_id, direction, attachment_url, attachment_name, created_at').eq('source_table', 'widow_requests').in('request_id', widowIds).not('attachment_url', 'is', null)) : [],
    loanIds.length ? rows('loan_messages', db.from('loan_messages').select('loan_id, direction, attachment_url, attachment_name, created_at').in('loan_id', loanIds).not('attachment_url', 'is', null)) : [],
  ])

  const raw: RawBeneficiaryDocs = {
    documents, maternity, recoveryReceipts, maternityMessages,
    aidRequests, aidDocs, aidMessages: [...aidMessagesA, ...aidMessagesW],
    loans, loanMessages,
  }
  // תוויות סוגי מסמך מותאמים (app_settings.doc_types) מתווספות בלקוח דרך useDocTypes;
  // כאן תווית ברירת המחדל, והלקוח מחליף לפי doc_type.
  const docs = collectBeneficiaryDocuments(raw, t => docTypeLabel(t)).map(d => ({
    ...d,
    docType: d.documentId ? (documents.find(r => String(r.id) === d.documentId)?.doc_type as string | undefined) : undefined,
  }))
  return NextResponse.json({ docs, warnings }, { headers: NO_STORE })
}
