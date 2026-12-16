import { awaitingFixById, AWAITING_FIX_MESSAGE } from '@/lib/awaitingFixServer'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { isDepartmentAccessible, departmentClosedMessage } from '@/lib/departmentGates'
import { resolveBeneficiaryByEnteredId } from '@/lib/portalBeneficiary'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { requirePermission } from '@/lib/apiAuth'
import { AID_SIGNATURE_DOC } from '@/lib/aidDepartmentV2'
import { logActivity } from '@/lib/activityLog'
import { verifyVerifyToken } from '@/lib/verifyToken'
import { NEED, ID_CARD_DOC, ID_CARD_LABELS, TREATMENT_INVOICE_DOC, idDocsFor, idDocsMissing, isIdCardLabel, LEGACY_OTHER_DOC,
  BANK_STATEMENTS_DOC, CASE_PROOF_DOC, MULTI_FILE_DOCS, MULTI_FILE_MAX, isOptionalDoc, sanitizeFamily, sanitizeIncome } from '@/lib/aidDepartmentV2'
import {
  WIDOWS_VARIANT, WIDOW_MARITAL, DECEASED_MARITAL, widowAidType, validateWidowExtras, identityRecord, duplicateKeys,
  type SubmitterInput,
} from '@/lib/aidWidows'
import { firstContactError, parseContacts } from '@/lib/aidContacts'
import { BANK_REQUIRED_MSG, parseBank } from '@/lib/aidBank'
import type { BankBranch } from '@/lib/israelBanks'
import BANK_BRANCHES from '@/lib/data/israelBankBranches.json'
import { findAidYearBlock, yearBlockMessage } from '@/lib/aidYearLimit'
import { WEDDING_DOC, answerErrors, cleanOtherText, isWeddingRequest, parseAnswers, questionnaireKind } from '@/lib/aidAnswers'
import {
  MEDICAL_FILE_TYPES, MEDICAL_MAX_DOCS, MEDICAL_MAX_FILE,
  fileSignatureMatches, idDigits, parseAidType, validateMedical,
} from '@/lib/medicalRequest'

export const dynamic = 'force-dynamic'

const BUCKET = 'documents'

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

const str = (f: FormData, k: string, max = 300) => String(f.get(k) ?? '').trim().slice(0, max)
const files = (f: FormData, k: string) =>
  f.getAll(k).filter((x): x is File => typeof x !== 'string' && x.size > 0)
const json = (f: FormData, k: string) => { try { return JSON.parse(str(f, k, 20000)) } catch { return null } }

const EXTRA_DOC = 'מסמך נוסף'
const SIGNATURE_DOC = AID_SIGNATURE_DOC
const SIGNATURE_MAX = 1024 * 1024
const MEDICAL_DOCS = ['סיכום רפואי או מכתב רופא', TREATMENT_INVOICE_DOC]

// מסמכים מהאשף: doc_<i> עם doc_label_<i> מתוך רשימת המסמכים של הסיבה. התווית נבדקת בשרת.
function labeledDocs(f: FormData, aidType: keyof typeof NEED) {
  // LEGACY_OTHER_DOC: דף "אחר" שנטען לפני 16.12.2026 ונשלח אחרי העדכון
  const allowed = [...NEED[aidType], ...ID_CARD_LABELS, EXTRA_DOC, WEDDING_DOC, ...(aidType === 'other' ? [LEGACY_OTHER_DOC] : [])]
  const out: { f: File; kind: 'id_card' | 'medical' | 'other'; label: string }[] = []
  for (let i = 0; i < 14; i++) {
    const file = files(f, `doc_${i}`)[0]
    if (!file) continue
    const label = str(f, `doc_label_${i}`, 80)
    if (!allowed.includes(label)) return null
    out.push({ f: file, label, kind: isIdCardLabel(label) ? 'id_card' : MEDICAL_DOCS.includes(label) ? 'medical' : 'other' })
  }
  return out
}

// הגשת בקשת סיוע רפואי מהטופס הציבורי. המבקש מקבל רק אישור קבלה, בלי שום מידע על הרשומות.
export async function POST(request: NextRequest) {
  // קישור האלמנות והיתומים (/aid/widows) הוא אותו תור סיוע,
  const widows = request.nextUrl.searchParams.get('variant') === WIDOWS_VARIANT
  const gate = 'financial_aid'
  // 🔴 14.12.2026: ?office=1 — הזנה במשרד בשם המבקש. רק צוות עם הרשאת הוספה בסיוע.
  // בלי אימות טלפון/מייל בקוד, בלי חתימה ובלי מגבלות קצב; המקור נשמר "admin" (הוזנה במשרד).
  const officeAsked = request.nextUrl.searchParams.get('office') === '1'
  const staff = officeAsked ? await requirePermission('financial_aid', 'add') : null
  if (officeAsked && !staff) return NextResponse.json({ error: 'אין הרשאה להזנת בקשה במשרד' }, { status: 403 })
  const office = !!staff
  if (!office && !(await isDepartmentAccessible(gate, request.nextUrl.searchParams.get('preview')))) {
    return NextResponse.json({ error: departmentClosedMessage(gate), departmentClosed: true }, { status: 403 })
  }
  if (!office && !rateLimit(`medical-submit-ip:${clientIp(request)}`, 5, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'נשלחו יותר מדי בקשות. נסה שוב מאוחר יותר.' }, { status: 429 })
  }
  const admin = getAdminClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  let form: FormData
  try { form = await request.formData() }
  catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }

  // שדה מלכודת לבוטים: אנשים אמיתיים לא רואים אותו
  if (str(form, 'website')) return NextResponse.json({ ok: true })

  const family = sanitizeFamily(json(form, 'family'))
  // רב או עסקן שמכיר ומלווה את המקרה: חובה לפחות אחד שלם, בכל סוגי הבקשה
  const contacts = parseContacts(str(form, 'contacts', 1500))
  // טלפון אמיתי, ולא הטלפון של המבקש עצמו
  const contactBad = firstContactError(contacts, [str(form, 'phone', 20), str(form, 'phone2', 20)])
  if (contactBad) return NextResponse.json({ error: contactBad }, { status: 400 })
  // שתי שאלות החובה ופירוט "אחר": נבדקים תמיד בשרת, גם אם הדפדפן דילג
  const answers = parseAnswers(str(form, 'answers', 3000))
  const otherText = cleanOtherText(str(form, 'other_text', 400))
  const isOther = !widows && parseAidType(form.get('aid_type')) === 'other'
  const qKind = widows ? 'widows' : questionnaireKind(parseAidType(form.get('aid_type')))
  const answerBad = Object.values(answerErrors(answers, { isOther, text: otherText }, qKind))[0]
  if (answerBad) return NextResponse.json({ error: answerBad }, { status: 400 })
  // פרטי חשבון הבנק: חובה. שם הסניף נלקח מהמאגר לפי הקוד, ולא ממה שנשלח
  const bankIn = parseBank(str(form, 'bank', 600))
  if (!bankIn) return NextResponse.json({ error: BANK_REQUIRED_MSG }, { status: 400 })
  const branchRow = (BANK_BRANCHES as unknown as Record<string, BankBranch[]>)[bankIn.bankCode]?.find(r => String(r[0]) === bankIn.branchCode)
  const bank = { ...bankIn, branchName: branchRow ? [branchRow[1], branchRow[2]].filter(Boolean).join(', ') : '' }
  const idDocType = str(form, 'id_doc_type', 10) === 'passport' ? 'passport' as const : 'id' as const
  const input = {
    idDocType,
    idNumber: idDocType === 'passport' ? str(form, 'id_number', 20) : idDigits(form.get('id_number')),
    fullName: str(form, 'full_name', 120),
    phone: str(form, 'phone', 20),
    email: str(form, 'email', 120),
    address: str(form, 'address', 200),
    city: str(form, 'city', 80),
    amount: Number(str(form, 'amount', 12)),
    reason: str(form, 'reason', 3000),
    aidType: widows ? widowAidType(str(form, 'marital_status', 20)) : parseAidType(form.get('aid_type')),
    relation: str(form, 'relation', 80),
    referrer: str(form, 'referrer', 200),
    phone2: str(form, 'phone2', 20),
    birthDate: str(form, 'birth_date', 10),
    gender: str(form, 'gender', 10),
    maritalStatus: str(form, 'marital_status', 20),
    childrenCount: Math.min(40, Math.max(0, Math.trunc(Number(str(form, 'children_count', 3)) || 0))),
    spouseName: str(form, 'spouse_name', 120),
    spouseId: idDigits(form.get('spouse_id_number')).slice(0, 9),
  }
  // צאצא שנכנס לאזור האישי: הזיהוי לפי הסשן, לא לפי מה שנשלח בטופס
  // בהגשה עבור אחר הסשן שייך למגיש, והמקבל מזוהה לפי הת.ז. שהוזנה
  const forOther = widows && str(form, 'for_who', 10) === 'other'
  const portalId = forOther ? null : getPortalBeneficiaryId(request)
  const portalBen = portalId
    ? (await admin.from('beneficiaries').select('id, id_number').eq('id', portalId).maybeSingle()).data as { id: string; id_number: string | null } | null
    : null
  if (portalBen?.id_number) input.idNumber = idDigits(portalBen.id_number)

  // האשף החדש שולח מסמכים לפי תווית; הטופס הישן שלח id_card ו-medical
  const wizard = labeledDocs(form, input.aidType)
  if (!wizard) return NextResponse.json({ error: 'סוג מסמך לא מוכר' }, { status: 400 })
  const presentLabels = new Set(wizard.map(d => d.label))
  // חתונת יתומים: ההזמנה לחתונה חובה. המלצה מרב בסיוע רפואי אופציונלית.
  if (qKind === 'widows' && isWeddingRequest(answers) && !presentLabels.has(WEDDING_DOC)) {
    return NextResponse.json({ error: 'בבקשה לחתונת יתומים חובה לצרף הזמנה לחתונה.' }, { status: 400 })
  }
  // הצהרת פרטיות וחתימה על המסך: חובה בכל הגשה מהאשף
  if (!office && str(form, 'privacy_consent') !== '1') {
    return NextResponse.json({ error: 'יש לאשר את ההצהרה ואת מדיניות הפרטיות.' }, { status: 400 })
  }
  const signature = files(form, 'signature')[0] as File | undefined
  if ((!office || signature) && (!signature || signature.size > SIGNATURE_MAX
    || !fileSignatureMatches('png', new Uint8Array(await signature.slice(0, 16).arrayBuffer())))) {
    return NextResponse.json({ error: 'יש לחתום על הבקשה.' }, { status: 400 })
  }
  const all = [
    ...wizard,
    ...(signature ? [{ f: new File([signature], 'signature.png', { type: 'image/png' }), kind: 'other' as const, label: SIGNATURE_DOC }] : []),
    ...files(form, 'id_card').map(f => ({ f, kind: 'id_card' as const, label: ID_CARD_DOC })),
    ...files(form, 'medical').map(f => ({ f, kind: 'medical' as const, label: '' })),
  ]
  const idCount = all.filter(d => d.kind === 'id_card').length
  const medicalCount = all.filter(d => d.kind === 'medical').length
  // צילומי זהות: עד 4 (ת"ז וספח בנפרד, של הבעל ושל האישה). דפי בנק: עד 3 קבצים.
  const perLabel = new Map<string, number>()
  for (const d of wizard) perLabel.set(d.label, (perLabel.get(d.label) ?? 0) + 1)
  const overLabel = [...perLabel].some(([l, n]) => n > (MULTI_FILE_DOCS.includes(l) ? MULTI_FILE_MAX : 1))
  if (overLabel || idCount > 4 || all.length > MEDICAL_MAX_DOCS + 8) {
    return NextResponse.json({ error: 'יותר מדי מסמכים בבקשה אחת' }, { status: 400 })
  }
  // 🔴 15–16.12.2026 (שלמה): צילומי הזהות לפי המצב המשפחתי (נשואים — של הבעל ושל האישה),
  // לכל אחד קובץ משולב או ת"ז וספח בנפרד; ובבקשת "אחר" גם דפי בנק ומסמך המקרה.
  // קישור האלמנות שולח גם בלי מסמך חסר (מסומן לצוות), ולכן נבדק רק בטופס הרגיל. דף ישן ששולח id_card — לא נחסם.
  // צילום יחיד שלא הועלה כלל (לא נשואים) נבדק כמו קודם ב-validateMedical.
  if (!widows && !files(form, 'id_card').length) {
    const anyId = [...presentLabels].some(isIdCardLabel)
    const married = idDocsFor(input.maritalStatus, true).length > 1
    const legacyOther = presentLabels.has(LEGACY_OTHER_DOC)
    const lack = [
      ...(married || anyId ? idDocsMissing(input.maritalStatus, presentLabels) : []),
      ...(input.aidType === 'other' && !legacyOther ? [BANK_STATEMENTS_DOC, CASE_PROOF_DOC].filter(l => !presentLabels.has(l)) : []),
    ]
    if (lack.length) return NextResponse.json({ error: `חסר מסמך: ${lack.join(', ')}.` }, { status: 400 })
  }
  if (!office && input.idNumber.length >= 5 && !rateLimit(`medical-submit-id:${input.idNumber}`, 3, 24 * 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'כבר נשלחו בקשות עבור מספר זה. נסה שוב מחר.' }, { status: 429 })
  }

  // זיהוי בשרת בלבד — הלקוח לא קובע אם הוא צאצא
  const ben = portalBen ?? (input.idNumber.length >= 5
    ? (idDocType === 'passport'
      ? (await admin.from('beneficiaries').select('id').eq('id_number', input.idNumber).maybeSingle()).data as { id: string } | null
      : await resolveBeneficiaryByEnteredId<{ id: string }>(admin, input.idNumber, 'id'))
    : null)
  const descendant = !!ben
  // 🔴 06.12 (שלמה): צאצא שנשלח אליו בירור ולא טיפל בו ("ממתין לתיקון") — אין הגשת בקשות.
  if (!office && ben && await awaitingFixById(admin, ben.id)) {
    return NextResponse.json({ error: AWAITING_FIX_MESSAGE, awaitingFix: true }, { status: 403 })
  }
  // 🔴 13.12.2026 (שלמה): בקשה אחת בשנה לכל מספר זהות
  const yb = await findAidYearBlock(admin, input.idNumber)
  if (yb) return NextResponse.json({ error: yearBlockMessage(yb), yearBlock: yb }, { status: 409 })
  // לא רשום באיגוד: הטלפון והמייל חייבים להיות מאומתים בקוד, כמו ברישום הרגיל
  if (!descendant && !forOther && !office) {
    if (!verifyVerifyToken(str(form, 'phone_verify_token', 400), 'phone', input.phone)) {
      return NextResponse.json({ error: 'יש לאמת את מספר הטלפון בקוד שנשלח אליו.' }, { status: 400 })
    }
    if (!verifyVerifyToken(str(form, 'email_verify_token', 400), 'email', input.email)) {
      return NextResponse.json({ error: 'יש לאמת את כתובת המייל בקוד שנשלח אליו.' }, { status: 400 })
    }
  }

  // נכד החת"ס: נכנס לאזור האישי, או ענה "כן" בשאלת הפתיחה. דף ישן בלי השדה: לא ידוע (null)
  const claimed = !!portalBen || str(form, 'claimed', 5) === '1'
  const claimKnown = !!portalBen || form.has('claimed')
  const submitter: SubmitterInput | undefined = forOther ? {
    name: str(form, 'submitter_name', 120), idNumber: idDigits(form.get('submitter_id')).slice(0, 9),
    phone: str(form, 'submitter_phone', 20), email: str(form, 'submitter_email', 120),
    relation: str(form, 'submitter_relation', 40), relationText: str(form, 'submitter_relation_text', 100),
  } : undefined
  const deceasedDate = str(form, 'deceased_date', 10)
  if (widows) {
    const xe = validateWidowExtras({
      maritalStatus: input.maritalStatus, deceasedDate, consent: str(form, 'no_commitment', 1) === '1',
      childrenCount: Math.max(input.childrenCount, family.kids.length), forOther, recipientId: input.idNumber,
      submitter, declaration: str(form, 'declaration', 1) === '1',
    })
    if (xe) return NextResponse.json({ error: xe }, { status: 400 })
  }
  const err = validateMedical(input, descendant, idCount >= 1, medicalCount,
    // הסכום אינו נשאל בטופס הציבורי (הנדיב מחליט), ולכן אינו חובה בשום סוג בקשה
    widows ? { optionalAmount: true, optionalIdCard: true, maritalStatuses: WIDOW_MARITAL } : { optionalAmount: true })
  if (err) return NextResponse.json({ error: err }, { status: 400 })
  // חסר מסמך חובה בקישור האלמנות: מאפשרים שליחה ומסמנים לצוות
  const missingDocs = widows
    ? NEED[input.aidType].filter(l => !isIdCardLabel(l) && !isOptionalDoc(l) && !presentLabels.has(l)
      && (l !== 'תעודת פטירה' || DECEASED_MARITAL.includes(input.maritalStatus)))
    : []

  // עיר: אותה אכיפה כמו ברישום לאיגוד (רק עיר מהמאגר הרשמי)
  if (!descendant) {
    const { isKnownCity } = await import('@/lib/govData')
    if (!(await isKnownCity(admin, input.city))) {
      return NextResponse.json({ error: 'יש לבחור עיר מתוך הרשימה.' }, { status: 400 })
    }
  }

  // בדיקת קבצים: סיומת מותרת, גודל, ותוכן אמיתי שתואם את הסיומת
  const prepared: { kind: 'id_card' | 'medical' | 'other'; label: string; name: string; ext: string; type: string; buf: ArrayBuffer }[] = []
  for (const { f, kind, label } of all) {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    const type = MEDICAL_FILE_TYPES[ext]
    if (!type) return NextResponse.json({ error: 'סוג הקובץ אינו נתמך. ניתן להעלות תמונות או PDF בלבד.' }, { status: 400 })
    if (f.size > MEDICAL_MAX_FILE) return NextResponse.json({ error: 'קובץ גדול מ-10MB' }, { status: 400 })
    const buf = await f.arrayBuffer()
    if (!fileSignatureMatches(ext, new Uint8Array(buf.slice(0, 16)))) {
      return NextResponse.json({ error: 'תוכן הקובץ אינו תואם לסוגו. נא להעלות תמונה או PDF תקינים.' }, { status: 400 })
    }
    prepared.push({ kind, label, name: f.name.slice(0, 120), ext, type, buf })
  }

  const uploaded: { kind: string; label: string; url: string; name: string }[] = []
  const paths: string[] = []
  // מחיקת קבצים שכבר עלו כשהשמירה נכשלת, כדי שלא יישארו יתומים במאגר
  const cleanup = async () => { if (paths.length) await admin.storage.from(BUCKET).remove(paths).catch(() => {}) }
  for (const p of prepared) {
    const path = `public-medical/${Date.now()}-${Math.random().toString(36).slice(2)}.${p.ext}`
    const { error } = await admin.storage.from(BUCKET).upload(path, p.buf, { contentType: p.type, upsert: false })
    if (error) { await cleanup(); return NextResponse.json({ error: 'שגיאה בהעלאת המסמך' }, { status: 500 }) }
    paths.push(path)
    uploaded.push({ kind: p.kind, label: p.label, url: admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, name: p.name })
  }

  // כפילות: ת.ז. המקבל, בן/בת הזוג והמגיש מול בקשות קיימות. רק מסמנים לצוות, לא חוסמים ולא חושפים.
  let duplicateOf: string[] = []
  if (widows) {
    const keys = duplicateKeys(input.idNumber, input.spouseId, submitter?.idNumber)
    if (keys.length) {
      const list = keys.join(',')
      const { data } = await admin.from('financial_aid_requests').select('id')
        .or(`applicant_id_number.in.(${list}),submitter_id_number.in.(${list}),applicant_details->>spouse_id_number.in.(${list})`).limit(20)
      duplicateOf = ((data ?? []) as { id: string }[]).map(r => r.id)
    }
  }
  const firstMedical = uploaded.find(u => u.kind === 'medical')
  const income = form.has('income') ? sanitizeIncome(json(form, 'income')) : null
  const fields = {
    beneficiary_id: ben?.id ?? null,
    source: office ? 'admin' : 'public',
    is_descendant: descendant && claimed && input.relation !== 'not_descendant',
    aid_type: input.aidType,
    relation: input.relation || null,
    referrer: input.referrer || null,
    reason: input.reason,
    requested_amount: input.amount,
    applicant_name: input.fullName || null,
    applicant_id_number: input.idNumber,
    applicant_phone: input.phone,
    applicant_email: input.email || null,
    applicant_address: input.address || null,
    applicant_city: input.city || null,
    applicant_details: {
      contacts,
      answers,
      bank,
      ...(isOther ? { other_text: otherText } : {}),
      ...(descendant && !widows ? {} : {
      phone2: input.phone2 || null,
      birth_date: input.birthDate,
      gender: input.gender,
      marital_status: input.maritalStatus,
      children_count: input.childrenCount,
      spouse_name: input.spouseName || null,
      spouse_id_number: input.spouseId || null,
      }),
    },
    document_url: firstMedical?.url ?? null,
    document_name: firstMedical?.name ?? null,
    status: 'pending',
  }
  const familyCol = family.wife || family.kids.length || family.counts ? family : null
  // סימון הזהות נשמר בכל סוגי הבקשה (לא רק אלמנות): ממנו נקבע אם צריך אישור משפחה באיגוד
  const ident = claimKnown ? identityRecord(claimed, descendant, !!portalBen) : {}
  const widowFields = widows ? {
    deceased_date: DECEASED_MARITAL.includes(input.maritalStatus) ? deceasedDate : null,
    submitter: submitter ?? null,
    submitter_id_number: submitter?.idNumber ?? null,
    missing_docs: missingDocs,
    duplicate_of: duplicateOf,
  } : {}
  // לפני שהמיגרציה רצה אין העמודות החדשות: יורדים בשלבים (הכול, בלי עמודות הקישור, בלי family/income)
  let res = await admin.from('financial_aid_requests')
    .insert({ ...fields, ...(widows ? { status: 'deep_review' } : {}), ...ident, ...widowFields, family: familyCol, income })
    .select('id, request_no').single()
  if (res.error) res = await admin.from('financial_aid_requests').insert({ ...fields, family: familyCol, income }).select('id, request_no').single() as typeof res
  if (res.error) res = await admin.from('financial_aid_requests').insert(fields).select('id').single() as typeof res
  const row = res.data
  if (res.error || !row) { await cleanup(); return NextResponse.json({ error: 'שגיאה בשמירת הבקשה' }, { status: 500 }) }

  if (uploaded.length) {
    const docs = uploaded.map(u => ({ request_id: row.id, kind: u.kind, label: u.label || null, file_url: u.url, file_name: u.name }))
    const { error: de } = await admin.from('financial_aid_documents').insert(docs)
    if (de) await admin.from('financial_aid_documents').insert(docs.map(({ label: _l, ...d }) => ({ ...d, kind: d.kind === 'other' ? 'medical' : d.kind })))
  }

  if (office && staff) {
    await logActivity(admin, { userId: staff.userId, action: 'financial_aid_created', entityType: 'financial_aid_request', entityId: row.id, details: { request_no: row.request_no ?? null, office: true } })
  }
  return NextResponse.json({ ok: true, requestNo: row.request_no ?? null })
}
