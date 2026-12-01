// ─────────────────────────────────────────────────────────────────────────────
// כל המסמכים של צאצא במקום אחד, מכל מחלקה ומכל סוג הגשה.
//
// 🔴 הרקע: הלשונית "מסמכים מצורפים" קראה רק מטבלת documents. אבל מסמכים
// נשמרים גם בעמודות של הגשות (אישור לידה וקבלת בית החלמה ב-maternity_aids,
// קבלות נוספות ב-recovery_receipts, מסמכי בקשת סיוע, מסמכי הלוואה והמסמכים
// שצורפו להודעות בירור). כך צאצא שקיבל בית החלמה הציג "אין קבצים מצורפים".
//
// ⚠️ הפונקציה כאן טהורה (בלי גישה למסד) כדי שאפשר יהיה לבדוק אותה עם נתוני
// דמה. השליפה עצמה ב-app/api/admin/beneficiaries/[id]/all-documents.
// ─────────────────────────────────────────────────────────────────────────────

export type DocDept = 'maternity' | 'aid' | 'loans' | 'file'

export const DEPT_LABEL: Record<DocDept, string> = {
  maternity: 'יולדות ובית החלמה',
  aid: 'מחלקת סיוע',
  loans: 'הלוואות',
  file: 'תיק המשפחה והעלאה ידנית',
}

/** סדר הצגת המחלקות. */
export const DEPT_ORDER: DocDept[] = ['maternity', 'aid', 'loans', 'file']

export interface UnifiedDoc {
  /** מפתח יציב לרשימה. */
  key: string
  dept: DocDept
  /** ההגשה שאליה המסמך שייך, למשל "בית החלמה · לידה 12.03.2026". */
  submission: string
  /** מה המסמך: "אישור לידה", "קבלת בית החלמה"... */
  label: string
  url: string
  name: string | null
  /** מתי עלה למערכת. null כשהמקור לא שומר תאריך (ראו dateApprox). */
  uploadedAt: string | null
  /** התאריך הוא של ההגשה ולא של הקובץ עצמו. */
  dateApprox?: boolean
  /** שורה בטבלת documents — היחידה שאפשר למחוק מכאן. */
  documentId?: string
  /** מסמך שהושלם בבירור. */
  addedInInquiry?: boolean
}

export interface DeptGroup {
  dept: DocDept
  label: string
  submissions: { submission: string; docs: UnifiedDoc[] }[]
  count: number
}

type Row = Record<string, unknown>
export interface RawBeneficiaryDocs {
  documents?: Row[]
  maternity?: Row[]
  recoveryReceipts?: Row[]
  maternityMessages?: Row[]
  aidRequests?: Row[]
  aidDocs?: Row[]
  aidMessages?: Row[]
  loans?: Row[]
  loanMessages?: Row[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** שם קובץ מתוך כתובת או נתיב, כשאין שם שמור. */
function nameFromUrl(url: string): string | null {
  const tail = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '')
  return tail || null
}

const fmtDate = (raw: string): string => {
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const AID_TYPE_LABEL: Record<string, string> = {
  medical: 'סיוע רפואי',
  widow: 'אלמנות',
  orphans: 'אלמנות',
  econ: 'סיוע כלכלי',
  other: 'סיוע אחר',
}

/** תווית לפי doc_type של שורה בטבלת documents, ומחלקה לפי סוג המסמך. */
function deptOfDocType(t: string): DocDept {
  if (/^birth_cert/i.test(t)) return 'maternity'
  if (t === 'rabbi_form') return 'loans'
  return 'file'
}

export function collectBeneficiaryDocuments(
  raw: RawBeneficiaryDocs,
  typeLabel: (docType: string) => string = t => t,
): UnifiedDoc[] {
  const out: UnifiedDoc[] = []
  const seen = new Map<string, UnifiedDoc>()
  const add = (d: Omit<UnifiedDoc, 'key'> & { key?: string }) => {
    if (!d.url) return
    // ⚠️ אותו קובץ נשמר לפעמים בשני מקומות (אישור לידה גם ב-documents וגם
    // ב-maternity_aids). מציגים פעם אחת עם הקשר ההגשה, ושומרים את מזהה שורת
    // documents כדי שעדיין אפשר יהיה למחוק אותה מהכרטיס.
    const id = `${d.dept}|${d.url}`
    const prev = seen.get(id)
    if (prev) {
      if (d.documentId && !prev.documentId) prev.documentId = d.documentId
      return
    }
    const doc = { ...d, key: d.key ?? id }
    seen.set(id, doc)
    out.push(doc)
  }

  // ── יולדות ובית החלמה ──
  const aidLabel = new Map<string, string>()
  const aidHome = new Map<string, string>()
  for (const a of raw.maternity ?? []) {
    const id = str(a.id)
    const birth = str(a.birth_date)
    const home = str(a.recovery_home)
    aidLabel.set(id, `${home ? 'בית החלמה' : 'סיוע יולדות'}${birth ? ` · לידה ${fmtDate(birth)}` : ''}`)
    aidHome.set(id, home)
  }
  for (const a of raw.maternity ?? []) {
    const id = str(a.id)
    const submission = aidLabel.get(id) ?? 'סיוע יולדות'
    const created = str(a.created_at) || null
    const base = { dept: 'maternity' as const, submission }
    add({ ...base, label: 'אישור לידה', url: str(a.birth_certificate_url), name: null, uploadedAt: created, dateApprox: true })
    add({ ...base, label: 'אישור לידה (תאום)', url: str(a.birth_certificate_url_2), name: null, uploadedAt: created, dateApprox: true })
    const home = aidHome.get(id)
    add({
      ...base, label: `קבלת בית החלמה${home ? ` · ${home}` : ''}`, url: str(a.recovery_receipt_url),
      name: null, uploadedAt: str(a.updated_at) || created, dateApprox: true,
    })
    add({
      ...base, label: 'קבלה בחריגת בית החלמה', url: str(a.recovery_exception_receipt_path),
      name: str(a.recovery_exception_receipt_name) || null,
      uploadedAt: str(a.recovery_exception_at) || created,
    })
  }
  for (const r of raw.recoveryReceipts ?? []) {
    const submission = aidLabel.get(str(r.aid_id)) ?? 'בית החלמה'
    const home = str(r.home)
    add({
      dept: 'maternity', submission,
      label: `${r.is_initial ? 'קבלת בית החלמה' : 'קבלה משלימה'}${home ? ` · ${home}` : ''}${str(r.note) ? ` · ${str(r.note)}` : ''}`,
      url: str(r.url), name: null, uploadedAt: str(r.created_at) || null,
    })
  }
  for (const m of raw.maternityMessages ?? []) {
    add({
      dept: 'maternity', submission: aidLabel.get(str(m.aid_id)) ?? 'סיוע יולדות',
      label: m.direction === 'applicant' ? 'מסמך מתשובת היולדת' : 'מסמך שנשלח ליולדת',
      url: str(m.attachment_url), name: str(m.attachment_name) || null, uploadedAt: str(m.created_at) || null,
    })
  }

  // ── מחלקת סיוע ──
  const aidReqLabel = new Map<string, string>()
  for (const r of raw.aidRequests ?? []) {
    const t = AID_TYPE_LABEL[str(r.aid_type)] ?? 'בקשת סיוע'
    const c = str(r.created_at)
    aidReqLabel.set(str(r.id), `${t}${c ? ` · בקשה מ-${fmtDate(c)}` : ''}`)
  }
  for (const r of raw.aidRequests ?? []) {
    add({
      dept: 'aid', submission: aidReqLabel.get(str(r.id)) ?? 'בקשת סיוע', label: 'מסמך מצורף לבקשה',
      url: str(r.document_url), name: str(r.document_name) || null, uploadedAt: str(r.created_at) || null,
    })
  }
  const KIND_LABEL: Record<string, string> = { id_card: 'תעודת זהות', medical: 'מסמך רפואי' }
  for (const d of raw.aidDocs ?? []) {
    add({
      dept: 'aid', submission: aidReqLabel.get(str(d.request_id)) ?? 'בקשת סיוע',
      label: KIND_LABEL[str(d.kind)] ?? 'מסמך סיוע',
      url: str(d.file_url), name: str(d.file_name) || null, uploadedAt: str(d.created_at) || null,
    })
  }
  for (const m of raw.aidMessages ?? []) {
    add({
      dept: 'aid', submission: aidReqLabel.get(str(m.request_id)) ?? 'בקשת סיוע',
      label: m.direction === 'applicant' ? 'מסמך מתשובת המבקש' : 'מסמך שנשלח למבקש',
      url: str(m.attachment_url), name: str(m.attachment_name) || null, uploadedAt: str(m.created_at) || null,
    })
  }

  // ── הלוואות ──
  const loanLabel = new Map<string, string>()
  for (const l of raw.loans ?? []) {
    const c = str(l.created_at)
    loanLabel.set(str(l.id), `הלוואה${c ? ` · ${fmtDate(c)}` : ''}${l.amount ? ` · ₪${Number(l.amount).toLocaleString('he-IL')}` : ''}`)
  }
  for (const l of raw.loans ?? []) {
    const docs = Array.isArray(l.document_urls) ? (l.document_urls as Row[]) : []
    docs.forEach((d, i) => {
      add({
        dept: 'loans', submission: loanLabel.get(str(l.id)) ?? 'הלוואה',
        label: str(d.name) || `מסמך ${i + 1}`, url: str(d.url), name: str(d.name) || null,
        uploadedAt: str(l.created_at) || null, dateApprox: true, addedInInquiry: Boolean(d.added_in_inquiry),
      })
    })
  }
  for (const m of raw.loanMessages ?? []) {
    add({
      dept: 'loans', submission: loanLabel.get(str(m.loan_id)) ?? 'הלוואה',
      label: m.direction === 'applicant' ? 'מסמך מתשובת המבקש' : 'מסמך שנשלח למבקש',
      url: str(m.attachment_url), name: str(m.attachment_name) || null, uploadedAt: str(m.created_at) || null,
    })
  }

  // ── טבלת documents (תיק המשפחה, העלאה ידנית, פורטל, מייל) ──
  // 🔴 אחרונה, כדי שמסמך שכבר הוצג עם הקשר הגשה לא יוצג שוב כ"מסמך תיק".
  for (const d of raw.documents ?? []) {
    const t = str(d.doc_type)
    const dept = deptOfDocType(t)
    add({
      key: `doc|${str(d.id)}`, dept,
      submission: dept === 'file' ? 'מסמכי תיק' : DEPT_LABEL[dept],
      label: typeLabel(t), url: str(d.file_url), name: str(d.file_name) || null,
      uploadedAt: str(d.uploaded_at) || null, documentId: str(d.id) || undefined,
    })
  }

  for (const d of out) d.name = d.name || nameFromUrl(d.url)
  return out
}

/** קיבוץ לפי מחלקה, ובתוכה לפי הגשה. החדש ראשון. */
export function groupByDept(docs: UnifiedDoc[]): DeptGroup[] {
  const time = (d: UnifiedDoc) => (d.uploadedAt ? new Date(d.uploadedAt).getTime() || 0 : 0)
  return DEPT_ORDER.flatMap(dept => {
    const inDept = docs.filter(d => d.dept === dept)
    if (inDept.length === 0) return []
    const bySub = new Map<string, UnifiedDoc[]>()
    for (const d of inDept) bySub.set(d.submission, [...(bySub.get(d.submission) ?? []), d])
    const submissions = [...bySub.entries()]
      .map(([submission, list]) => ({ submission, docs: [...list].sort((a, b) => time(b) - time(a)) }))
      .sort((a, b) => time(b.docs[0]) - time(a.docs[0]))
    return [{ dept, label: DEPT_LABEL[dept], submissions, count: inDept.length }]
  })
}
