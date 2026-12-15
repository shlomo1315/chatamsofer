import { displayChain } from '@/lib/lineageDisplayChain'
import { guardPage } from '@/lib/pageGuard'
import { fmtLoanAmount } from '@/lib/loanCurrency'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, Phone, MapPin, Calendar, Users, GitBranch, ChevronLeft, FileText, User, Activity, Baby, CreditCard, Paperclip, Mail, Gift, AlertTriangle, MessageSquare } from 'lucide-react'
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import { getDocTypes } from '@/lib/serverDocTypes'
import { docViewUrl } from '@/lib/docUrl'
import BeneficiaryTimeline from './BeneficiaryTimeline'
import LineageAssignEditor from './LineageAssignEditor'
import { Beneficiary } from '@/types'
import Card from '@/components/ui/Card'
import Tabs from '@/components/ui/Tabs'
import { OPEN_LOAN_STATUSES } from '@/lib/openLoanGuard'

/** לידות פעילות: הוגשו וטרם נסגרו/בוטלו. */
const OPEN_MATERNITY_STATUSES = ['pending', 'approved', 'active']

/** תוויות הסטטוס לקיצור "בקשות פעילות". */
const ACTIVE_LABEL: Record<string, string> = {
  pending: 'ממתינה', inquiry: 'בבירור', approved: 'אושרה', active: 'פעילה',
}
import BackButton from '@/components/ui/BackButton'
import ApprovalLabelTag from '@/components/ui/ApprovalLabelTag'
import { approvalLabelOf, APPROVAL_LABEL_SELECT } from '@/lib/approvalLabel'
import { format } from 'date-fns'
import { he } from 'date-fns/locale'
import BeneficiaryActions from './BeneficiaryActions'
import StatusControl from './StatusControl'
import ReturnedFixesBanner from './ReturnedFixesBanner'
import LineageAlertModal from './LineageAlertModal'
import LineageChainChips from './LineageChainChips'
import LineageChainEditButton from '@/components/lineage/LineageChainEditButton'
import DocumentsManager from './DocumentsManager'
import LineageTreeToggle from '@/app/admin/maternity/[id]/LineageTreeToggle'
import LineageReliabilityPanel from './LineageReliabilityPanel'
import LineageReliabilityHeaderButton from './LineageReliabilityHeaderButton'
import SendLineageLinkButton from '../SendLineageLinkButton'
import LineageFaultButton from '../LineageFaultButton'
import BeneficiaryMailThread from './BeneficiaryMailThread'
import InquiryPanel from './InquiryPanel'
import { pathToRoot, NODE_SELECT, type TreeNodeRow } from '@/lib/lineageSync'
import { nodeIsSelf } from '@/lib/beneficiaryNode'
import EmailRow from './EmailRow'
import ChildrenTable from './ChildrenTable'
import ChildrenTabPanel from './ChildrenTabPanel'
import PhoneActivity from './PhoneActivity'
import { registrationSourceLabel } from '@/lib/distributionSources'
import { isNodeVerified } from '@/lib/lineageDeviation'
import { genColorByRef, deviatingGensByRef, chainRefLookup } from '@/lib/lineageApprovedColor'
import { getApprovedRefLookup } from '@/lib/lineageApprovedRef'
import { earlyLineageGate, isAutoDeepReason, loadApprovedRefStrict } from '@/lib/earlyLineageGate'
import { isChildMarried, isChildSingle } from '@/lib/childDuplicateMessage'
import { babiesOf } from '@/lib/babyNames'
import { MIN_GENERATIONS } from '@/lib/minGenerations'

// ⚡ עמודות מפורשות במקום select('*'). שתי סיבות:
//
// 1. ביצועים — signature היא data-URL בבסיס64 (20-80KB) שנמשך בכל טעינת כרטסת.
//    היא מוגשת עכשיו דרך /api/admin/beneficiaries/[id]/signature, ולכן נשלף כאן
//    רק דגל בוליאני (signature IS NOT NULL) שקובע אם להציג את הכרטיס בכלל.
// 2. אבטחה — select('*') משך גם את 8 עמודות ה-portal_* (גיבובי סיסמה, קודי
//    איפוס, וגם portal_phone_code_plain — קוד SMS בטקסט גלוי). לכרטסת אין בהן
//    שום שימוש, ואין סיבה שיעברו בשרת.
//
// ⚠️ בתחזוקה: שדה חדש שהכרטסת מציגה חייב להתווסף כאן, אחרת הוא פשוט ייעלם
// מהמסך בלי שגיאה. חמשת שדות מעגל התיקונים (docs_sent_at, docs_returned_at,
// lineage_chain_before_fix, lineage_fixed_at, lineage_fix_note) נצרכים ע"י
// ReturnedFixesBanner שמקבל את האובייקט כולו — לא ברור מקריאת הדף עצמו.
const SELECT_COLUMNS =
  'id, created_at, updated_at, is_active, ' +
  'id_number, id_doc_type, full_name, family_name, birth_date, gender, marital_status, ' +
  'children_count, children, nedarim_id, community_affiliation, registration_source, ' +
  'phone, phone2, email, email_verified_at, address, city, ' +
  'spouse_name, spouse_id_number, spouse_doc_type, spouse_birth_date, ' +
  'notes, past_benefits, eligibility_status, rejection_reason, rejected_at, ' +
  'deep_review_reason, is_special, required_docs, docs_notes, ' +
  'lineage_node_id, lineage_chain, lineage_manual, lineage_manual_marks, ' +
  'docs_sent_at, docs_returned_at, lineage_chain_before_fix, lineage_fixed_at, lineage_fix_note, ' +
  'signature'

async function getBeneficiary(id: string): Promise<Beneficiary | null> {
  if (!isSupabaseConfigured()) return null
  const supabase = await createClient()
  // rejecter:profiles — שם המשתמש שדחה, להצגת "מי דחה" בבאנר הדחייה.
  // ⚠️ עמיד: אם ה-FK/עמודה rejected_by עדיין לא קיימים (המיגרציה טרם רצה),
  // ה-join נכשל — נופלים חזרה לאותן עמודות בלי ה-join, כדי שהכרטסת לא תקרוס.
  // ⚠️ שני ה-joins האופציונליים (הדוחה + תווית סיבת האישור) מנוסים יחד
  // ואז נושרים בזה אחר זה: כל אחד מהם עשוי לא להתקיים עד שהמיגרציה שלו
  // רצה, והכרטסת חייבת להיפתח בכל מצב ביניים.
  const REJECTER = 'rejecter:profiles!beneficiaries_rejected_by_fkey(full_name)'
  const attempts = [
    `${SELECT_COLUMNS}, ${REJECTER}, ${APPROVAL_LABEL_SELECT}`,
    `${SELECT_COLUMNS}, ${REJECTER}`,
    `${SELECT_COLUMNS}, ${APPROVAL_LABEL_SELECT}`,
    SELECT_COLUMNS,
  ]
  for (const cols of attempts) {
    const res = await supabase.from('beneficiaries').select(cols).eq('id', id).single()
    if (!res.error) return trimSignature(res.data)
    // מזהה לא קיים/לא תקין — אין טעם לנסות צירופי עמודות אחרים.
    if (res.error.code === 'PGRST116' || res.error.code === '22P02') return null
    if (cols === SELECT_COLUMNS) throw res.error
  }
  return null
}

// הבסיס64 של החתימה משמש רק כדי לדעת *אם* קיימת חתימה; התמונה עצמה נטענת
// מהנתיב הייעודי. מחליפים אותו במחרוזת סמלית קצרה כדי שלא ייכנס ל-HTML.
//
// ה-cast דרך unknown: ב-select מפורש PostgREST אינו מסיק את טיפוס השורה, ולכן
// הטיפוס המוחזר אינו מזוהה אוטומטית כ-Beneficiary.
function trimSignature(row: unknown): Beneficiary | null {
  if (!row) return null
  const r = row as { signature?: string | null }
  if (typeof r.signature === 'string' && r.signature) r.signature = '1'
  return row as Beneficiary
}


// ⚠️ ביצועים: שאילתה אחת של lineage_nodes → גם מסלול הדורות (path) וגם מפת
// הסטיות. קודם היו שתי שאילתות *רצופות* על אותה טבלה (getLineagePath +
// getDeviatingGenerations), כל אחת מושכת את כל העץ — 2 סבבי רשת מיותרים
// שהאיטו את פתיחת הכרטסת. עכשיו סבב אחד.
type LineageNode = { id: string; name: string; parent_id: string | null; generation: number; status: string; relation?: string | null }

// שליפת כל צמתי עץ הדורות — נקראת *במקביל* לשאר השאילתות (אינה תלויה ב-beneficiary).
//
// ⚠️ service client (ולא createClient מבוסס-הסשן): קריאת lineage_nodes חסומה
// ב-RLS למשתמש המחובר, ולכן createClient החזיר 0 שורות *בשקט* (data=[], בלי
// error) — וכל הדורות בצ'יפים נצבעו כתום ("ממתין") בעוד העץ הוויזואלי, שנטען
// דרך /api/lineage עם service key, הראה אותם ירוקים. זו הייתה הסתירה בין העץ
// לצ'יפים. עכשיו שניהם קוראים את אותם הצמתים דרך service.
async function getAllLineageNodes(): Promise<LineageNode[]> {
  if (!isSupabaseConfigured()) return []
  const { getServiceClient } = await import('@/lib/apiAuth')
  const db = getServiceClient()
  if (!db) return []
  // ⚠️ שליפה בדפים — .limit() לבדו לא עוקף את db-max-rows=1000 של PostgREST,
  // וברשימה חלקית הצ'יפים/העץ הציגו עץ חלקי בעצים גדולים (מעל 1000 צמתים):
  // צאצא שצומתו מעבר לשורה 1000 הופיע כ"לא משויך בעץ". ראו lib/fetchAllRows.
  // ⚡ עטוף ב-getCachedLineageTree: פתיחת כרטסת צאצא לא סורקת את כל ~5000 הצמתים
  // מחדש בכל פעם — המטמון נפסל אוטומטית בכל כתיבה (invalidateLineageCache).
  const { fetchAllRows } = await import('@/lib/fetchAllRows')
  const { getCachedLineageTree } = await import('@/lib/lineageSync')
  const rows = await getCachedLineageTree(async () => {
    const { rows, error } = await fetchAllRows<LineageNode>((from, to) =>
      db.from('lineage_nodes').select(NODE_SELECT).range(from, to),
    )
    if (error) console.error('[getAllLineageNodes] load failed:', error)
    return rows
  })
  return rows as LineageNode[]
}

// סטטוס דור לצביעה: verified=כחול (מאושר) · pending=כתום (ממתין) · rejected=אדום (נדחה).
// null = אין צומת תואם במאגר כלל (נחשב "ממתין" — כתום).
export type GenStatus = 'verified' | 'pending' | 'rejected' | null

// עיבוד סינכרוני מהצמתים שכבר נשלפו → מסלול הדורות + מפת סטטוס לכל דור. ללא רשת נוספת.
async function computeLineageData(nodes: LineageNode[], nodeId?: string | null, chain: { generation: number; name: string }[] = []): Promise<{
  path: string[]
  /** צמתי המסלול בעץ (שורש→עלה). כשקיים — הוא מקור האמת לשרשרת ולסטטוסים. */
  pathNodes: LineageNode[]
  genStatus: Map<number, GenStatus>
}> {
  // ⚠️ אין כאן יותר סט "חורגים": מי חורג נקבע ב-lib/lineageDeviation מתוך
  // genStatus. סט מקומי שנבנה בכלל משלו היה נפרד מהצ'יפים ומההתראה, וזה בדיוק
  // מה שקרה — הוא סימן כחורג כל דור ≤5 שלא נמצא בהתאמת שמות.
  const out = {
    path: [] as string[],
    pathNodes: [] as LineageNode[],
    genStatus: new Map<number, GenStatus>(),
  }

  // ── המסלול בעץ לפי מזהי צמתים ──
  out.pathNodes = pathToRoot(nodes as TreeNodeRow[], nodeId) as LineageNode[]
  out.path = out.pathNodes.map(n => n.name)

  // ✅ מקור האמת: כשהצאצא משויך לצומת בעץ, הסטטוס של כל דור הוא הסטטוס של
  // הצומת *במסלול שלו* — לפי מזהה, לא לפי שם. כך שינוי בעץ (אישור צומת, שינוי
  // שם, העברת ענף) משתקף בכרטסת מיד, בלי להישען על עותק שמור שמתיישן.
  //
  // ⚠️ קודם הסטטוס חושב בהתאמת שמות מול העץ, ולכן צומת מאושר שנוסח שמו שונה
  // במעט מהעותק השמור אצל הצאצא (למשל "רבי נתן יהודה סופר" מול "רבי נתן יהודה
  // (נטע)") לא נמצא — והדור הוצג כחריג אדום למרות שבעץ הוא ירוק ומאושר.
  if (out.pathNodes.length) {
    // ✅ הצבע נגזר מהסטטוס של *הצומת הספציפי במסלול של הצאצא*, בדיוק כפי שהעץ
    // הוויזואלי מראה אותו (statusBadge לפי n.status של אותו צומת). לכן:
    //   verified / null / '' → כחול (מאושר) · rejected → אדום · pending → כתום.
    //
    // ⚠️ אין כאן "כלל-על" שצובע דור שלם כחול כי קיים בו צומת verified אחר: בדור
    // אחד יכולים להיות מאה צאצאים שונים — חלקם מאושרים וחלקם ממתינים. הצאצא הזה
    // צריך להיצבע לפי *הצומת שלו* בלבד. צומת שעדיין pending בעץ (כתום) חייב
    // להישאר כתום בצ'יפ, ומרגע שמאשרים אותו בעץ (status→verified) הוא נהיה כחול
    // מיד. כלל-העל הישן צבע צאצא ממתין בכחול רק כי "מישהו אחר" באותו דור אושר.
    for (const n of out.pathNodes) {
      const status: GenStatus =
        isNodeVerified(n.status) ? 'verified'
        : n.status === 'rejected' ? 'rejected'
        : 'pending'
      out.genStatus.set(n.generation, status)
    }
    return out
  }

  // ── נפילה-לאחור: אין שיוך לצומת (שרשרת מוקלדת בלבד) ──
  if (chain.length) {
    // ⚠️ קודם *הליכה בעץ* מהשורש למטה (lib/lineageResolve): השרשרת המוקלדת נושאת
    // ניסוח מורכב ("מרת שמחה אשת רבי משה טוביה לעהמאן") שאינו שווה לשם הצומת,
    // ולכן השוואת שם-מול-שם החזירה "לא נמצא" לכל הדורות — וכל מי שנרשם ראה את
    // הליבה המאושרת של העץ כ"ממתין לאימות". ההליכה דורשת רצף הורה-ילד, ולכן
    // התאמה חלקית בשם בטוחה בה; דו-משמעות עוצרת אותה ואינה מנחשת.
    const { resolveChainAgainstTree } = await import('@/lib/lineageResolve')
    const resolved = resolveChainAgainstTree(nodes, chain)
    for (const [gen, r] of resolved) out.genStatus.set(gen, r.status)

    // מה שההליכה לא זיהתה — התאמת שמות שטוחה כמו קודם. תוספת, לא החלפה: כך
    // שרשראות שכן עבדו עד היום ממשיכות לעבוד בדיוק אותו דבר.
    const { namesMatch } = await import('@/lib/hebrewName')
    for (const e of chain) {
      if (out.genStatus.has(e.generation)) continue
      // הסטטוס האמיתי של הדור: הצומת התואם (לפי דור+שם) והסטטוס שלו בעץ.
      // מעדיפים צומת verified; אם אין — לוקחים כל צומת תואם (pending/rejected);
      // אם אין כלל — null (אין במאגר → נחשב ממתין).
      // ⚠️ התאמת שם לצומת *מסוים* — ומעדיפים את הצומת התואם ה-verified אם יש
      // כזה בעל אותו שם, אחרת lרושמים לפי הצומת התואם שנמצא. זו התאמת שם (אין
      // מזהה), ולכן צומת verified באותו שם הוא הזיהוי הנכון של אותו אדם.
      const matches = nodes.filter(n => n.generation === e.generation && namesMatch(n.name, e.name))
      const vNode = matches.find(n => isNodeVerified(n.status))
      const status: GenStatus = vNode ? 'verified'
        : matches.find(n => n.status === 'rejected') ? 'rejected'
        : matches.length ? 'pending'
        : null
      out.genStatus.set(e.generation, status)
    }
  }

  // ✅ אין "כלל-על" שמעלה דור שלם לכחול כי קיים בו צומת verified אחר: הצבע הוא
  // של *הצומת של הצאצא הזה* בלבד. דור שהצומת שלו עדיין pending (כתום בעץ) חייב
  // להישאר כתום בצ'יפ, ומרגע שמאשרים אותו בעץ הוא נהיה כחול מיד. כלל-העל הישן
  // צבע צאצא ממתין בכחול רק כי "מישהו אחר" באותו מספר-דור אושר — וזה היה שגוי.
  return out
}

async function getBirthCertificates(beneficiaryId: string): Promise<Record<string, string>> {
  if (!isSupabaseConfigured()) return {}
  const supabase = await createClient()
  const { data, error } = await supabase.from('maternity_aids').select('id, birth_certificate_url').eq('beneficiary_id', beneficiaryId)
  if (error) throw error
  const map: Record<string, string> = {}
  for (const r of data ?? []) if (r.birth_certificate_url) map[r.id] = r.birth_certificate_url
  return map
}

interface ActivityItem { kind: 'loan' | 'maternity'; id: string; title: string; date: string; status: string }

// היסטוריית פעילות — כל מה שהמשפחה הגישה (הלוואות + לידות) עם תאריך וסטטוס
// היסטוריית בקשות תיקון/השלמת מסמכים — כל בקשה שנשלחה לצאצא (החדשה ראשונה).
interface DocsFixRequest {
  id: string
  required_docs: string | null
  docs_notes: string | null
  lineage_fix_required: boolean
  lineage_fix_note: string | null
  requested_by_name: string | null
  created_at: string
}
async function getDocsFixHistory(id: string): Promise<DocsFixRequest[]> {
  if (!isSupabaseConfigured()) return []
  const supabase = await createClient()
  const { data } = await supabase
    .from('docs_fix_requests')
    .select('id, required_docs, docs_notes, lineage_fix_required, lineage_fix_note, requested_by_name, created_at')
    .eq('beneficiary_id', id)
    .order('created_at', { ascending: false })
  return (data ?? []) as DocsFixRequest[]
}

async function getActivity(id: string): Promise<ActivityItem[]> {
  if (!isSupabaseConfigured()) return []
  const supabase = await createClient()
  const [loans, maternity] = await Promise.all([
    // ⚠️ בלי טיוטות שממתינות לטופס אישור רב — הן אינן בקשות שהוגשו.
    supabase.from('loans').select('id, amount, purpose, status, created_at').eq('beneficiary_id', id).neq('status', 'awaiting_rabbi_form'),
    supabase.from('maternity_aids').select('id, baby_name, status, created_at').eq('beneficiary_id', id),
  ])
  if (loans.error) throw loans.error
  if (maternity.error) throw maternity.error
  const items: ActivityItem[] = []
  for (const l of loans.data ?? []) {
    items.push({ kind: 'loan', id: l.id, title: `בקשת הלוואה${l.purpose ? ` — ${l.purpose}` : ''}${l.amount ? ` (${fmtLoanAmount(l.amount)})` : ''}`, date: l.created_at, status: l.status })
  }
  for (const m of maternity.data ?? []) {
    items.push({ kind: 'maternity', id: m.id, title: `פתיחת תיק לידה${m.baby_name ? ` — ${m.baby_name}` : ''}`, date: m.created_at, status: m.status })
  }
  items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
  return items
}

// ילדים מבקשות הלידה של הצאצא — כולל בקשות שעדיין ממתינות לאישור. מוחזרים
// לצורך מיזוג לרשימת הילדים (children) כדי שתינוק מלידה יוצג מיד, גם לפני אישור.
interface BirthChild { name: string; id_number?: string; gender?: string; birth_date?: string; status?: string; maternity_aid_id?: string; pending?: boolean }
async function getBirthRequestChildren(id: string): Promise<BirthChild[]> {
  if (!isSupabaseConfigured()) return []
  const supabase = await createClient()
  const { data } = await supabase
    .from('maternity_aids')
    .select('id, baby_name, baby_gender, baby_id_number, birth_date, babies, status, is_twins')
    .eq('beneficiary_id', id)
    .neq('status', 'cancelled')
  const out: BirthChild[] = []
  for (const m of (data ?? []) as { id: string; baby_name?: string | null; baby_gender?: string | null; baby_id_number?: string | null; birth_date?: string | null; babies?: unknown; status?: string }[]) {
    // תאומים — מ-babies; אחרת התינוק הבודד מהשדות baby_*
    const babies = babiesOf(m)
    for (const b of babies) {
      out.push({
        name: b.name ?? '', id_number: b.id_number ?? undefined, gender: b.gender ?? undefined,
        birth_date: m.birth_date ?? undefined, status: m.status, maternity_aid_id: m.id,
        pending: m.status !== 'active' && m.status !== 'completed',
      })
    }
  }
  return out
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'ממתין לאישור', cls: 'bg-amber-100 text-amber-800' },
  active: { label: 'מאושר', cls: 'bg-green-100 text-green-800' },
  approved: { label: 'מאושר', cls: 'bg-green-100 text-green-800' },
  completed: { label: 'הושלם', cls: 'bg-slate-100 text-slate-700' },
  rejected: { label: 'לא מאושר', cls: 'bg-red-100 text-red-800' },
  cancelled: { label: 'לא מאושר', cls: 'bg-red-100 text-red-800' },
  defaulted: { label: 'לא מאושר', cls: 'bg-red-100 text-red-800' },
}

export default async function BeneficiaryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage('beneficiaries')
  const { id } = await params
  // הרצה מקבילית: getBeneficiary/getBirthCertificates/getActivity תלויים רק ב-id.
  // רק getLineagePath תלוי בצומת היחוס של המוטב, לכן נשלף אחרי שיש beneficiary.
  // (בעבר כל ה-queries רצו בסדרה = 4 סבבי רשת רצופים; זו הייתה סיבת האיטיות בטעינת הכרטסת.)
  // ⚠️ ביצועים: כל השאילתות במקביל, כולל עץ הדורות (lineage_nodes אינו תלוי
  // ב-beneficiary — רק העיבוד שלו). קודם עץ הדורות נשלף *אחרי* ה-Promise.all
  // = סבב רשת נוסף שהאיט את פתיחת הכרטסת. עכשיו הכל בסבב אחד.
  const [beneficiary, birthCerts, activity, allNodes, docsFixHistory, docTypeOpts, birthKids] = await Promise.all([
    getBeneficiary(id),
    getBirthCertificates(id),
    getActivity(id),
    getAllLineageNodes(),
    getDocsFixHistory(id),
    getDocTypes(),
    getBirthRequestChildren(id),
  ])
  // מפת מפתח→תווית להמרת required_docs לשמות קריאים בבאנר
  const docLabelMap: Record<string, string> = Object.fromEntries(docTypeOpts.map(o => [o.value, o.label]))
  const typedChain = Array.isArray(beneficiary?.lineage_chain)
    ? (beneficiary!.lineage_chain as { generation: number; name: string }[])
    : []
  const lineageData = await computeLineageData(allNodes, beneficiary?.lineage_node_id, typedChain)
  const lineagePath = lineageData.path
  const pathNodes = lineageData.pathNodes   // מסלול הצמתים בעץ — מקור האמת כשקיים
  const genStatus = lineageData.genStatus   // דור → סטטוס הצומת בעץ (לצביעה כחול/כתום/אדום)
  // שרשרת (עם relation) לתגיות בן/חתן, וסימוני הצבע הידניים שנשמרו.
  const chainForMarks = Array.isArray(beneficiary?.lineage_chain)
    ? (beneficiary!.lineage_chain as { generation: number; name: string; relation: string | null }[])
    : []
  const manualMarks = ((beneficiary as { lineage_manual_marks?: Record<string, 'red' | 'green'> } | null)?.lineage_manual_marks) ?? {}

  // 🔴 הייחוס המאושר — 5 הדורות הראשונים. מי שאינו בו נצבע אדום, גם אם
  // התווית בעץ אומרת 'verified'. ראו lib/lineageApprovedColor.
  //
  // 🔴 service client, בדיוק כמו getAllLineageNodes ומאותה סיבה: ב-lineage_approved_ref
  // מופעל RLS *בלי אף מדיניות*, ולכן createClient מבוסס-הסשן מחזיר 0 שורות
  // **בשקט** (data=[], בלי error). התוצאה: inRef מחזיר false לכל שם, וכל דורות
  // 2–5 נצבעים אדום אצל *כל* המשפחות — נראה כמו נתונים שגויים ולא כמו תקלה.
  // התגלה 14.09 אצל שרייבר דוד, ששני דורותיו הראשונים זהים תו-בתו לקובץ.
  const { getServiceClient: getApprovedRefDb } = await import('@/lib/apiAuth')
  const refDb = getApprovedRefDb()
  const approvedRef = await getApprovedRefLookup(refDb)
  // 🔴 אותו כלל כמו השער של הבדיקה המעמיקה: שם, דור *והורה*. בלי ההורה, שם
  // שקיים בקובץ תחת אב אחר נצבע ירוק — והמשפחה ישבה בבדיקה מעמיקה בלי שום
  // אדום על המסך (24.11, אולמן 326133576). כשל בטעינה → שם ודור בלבד, כמו קודם.
  const approvedTree = refDb ? await loadApprovedRefStrict(refDb) : null
  const refFor = (chain: { generation: number; name: string }[]) =>
    approvedTree ? chainRefLookup(chain, approvedTree) : approvedRef

  // כל הדורות בצבעים לחלונית ההתראה (דור 1 = החתם סופר תמיד כחול/מאושר).
  const CHATAM_SOFER_ROOT = 'מרן החתם סופר זי"ע'
  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 מה שהמשפחה בחרה קודם למסלול בעץ — הקובץ המאושר הוא מקור האמת.
  //
  // ⚠️ עד כה העץ גבר, וזה צבע באדום משפחות שבחרו *נכון*: 37 שמות יושבים
  // בעץ בדור אחר מזה שבקובץ, ו-313 משפחות שבחרו בדיוק לפי הקובץ הוצגו
  // כחריגות ונשלחו לבדיקה מעמיקה. ריינר (325745180) בחר "יצחק צבי פריי"
  // בדור 3 ו"שמעון ואסתר פריי" בדור 4 — שתיהן בדיוק כמו בקובץ — והעץ,
  // שבו שניהם בדור 3, הוא שחלק.
  //
  // ⚠️ תיקון העץ הוא שלב נפרד (מיפוי וסינון כפילויות), ואינו צריך לעכב
  // אישור משפחות שהייחוס שלהן תואם את הקובץ.
  //
  // ⚠️ נפילה למסלול העץ רק כשאין שרשרת שמורה — משפחה ישנה שנקשרה לצומת
  // בלי לבחור בעצמה. בלי זה היא הייתה מוצגת בלי דורות כלל.
  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 מקור אחד לכל המסכים — ראו lib/lineageDisplayChain.
  const alertSource = displayChain(chainForMarks, pathNodes)
  const alertRef = refFor(alertSource)
  const alertGens: { generation: number; name: string; color: 'green' | 'red' | 'orange' }[] =
    alertSource.map(c => ({
      generation: c.generation,
      name: c.generation === 1 ? CHATAM_SOFER_ROOT : c.name,
      // ⚠️ דור 1 (החתם סופר) תמיד מאושר — הוא שורש העץ בהגדרה.
      // 🔴 הצבע נקבע מהקובץ המאושר ולא מהתווית — ראו lineageApprovedColor.
      color: c.generation === 1 ? 'green'
        : genColorByRef(c.generation, c.name, genStatus.get(c.generation) ?? null, alertRef),
    }))

  // 🔴 הדורות החורגים נגזרים מ*אותה* שרשרת שממנה נגזרו הצבעים — ולא מהתווית.
  //
  // ⚠️ הבאג (14.09, שרייבר דוד 039916333): deviatingGens בדקה את התווית בלבד
  // ואמרה "דור 4, דור 5", בעוד שהחלונית צבעה ארבעה דורות אדומים — דורות 2 ו-3
  // נושאים verified אך אינם בקובץ המאושר. הכותרת והצבעים חלקו על אותו מסך.
  const earlyRedGens = deviatingGensByRef(
    alertSource.map(c => ({
      generation: c.generation,
      name: c.generation === 1 ? CHATAM_SOFER_ROOT : c.name,
      status: genStatus.get(c.generation) ?? null,
    })),
    alertRef,
  )
  const earlyDeviation = earlyRedGens.length > 0

  // 🔴 משפחה בבדיקה מעמיקה: מה השער אומר עליה *עכשיו*. הדגל נקבע ברישום
  // ו"נדבק", ולכן מציגים גם את הסיבה הנוכחית — או שהסיבה כבר לא קיימת.
  const liveGate = beneficiary?.eligibility_status === 'deep_review' && refDb
    ? await earlyLineageGate(refDb, {
        lineage_node_id: beneficiary.lineage_node_id ? String(beneficiary.lineage_node_id) : null,
        lineage_chain: beneficiary.lineage_chain,
        lineage_manual: (beneficiary as { lineage_manual?: unknown }).lineage_manual,
      }, approvedTree)
    : null

  if (!beneficiary && isSupabaseConfigured()) notFound()

  if (!beneficiary) {
    return (
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <Link href="/admin/beneficiaries" className="text-slate-400 hover:text-slate-600"><ArrowRight size={20} /></Link>
          <h1 className="text-xl font-bold text-slate-900">פרטי צאצא</h1>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-400">
          צאצא זה אינו זמין. הגדר Supabase כדי לראות נתונים אמיתיים.
        </div>
      </div>
    )
  }

  // ⚠️ הגנה מפני תאריך לא-תקין: מחרוזת לא-ריקה אך פגומה (new Date → Invalid Date)
  // גרמה ל-format של date-fns לזרוק RangeError שהפיל את *כל* הכרטסת בפרודקשן.
  // עכשיו בודקים isNaN לפני format ומחזירים '—' על תאריך שאינו ניתן לפענוח.
  const formatDate = (d?: string) => {
    if (!d) return '—'
    const dt = new Date(d)
    return isNaN(dt.getTime()) ? '—' : format(dt, 'dd/MM/yyyy', { locale: he })
  }
  const formatDateTime = (d?: string) => {
    if (!d) return '—'
    const dt = new Date(d)
    return isNaN(dt.getTime()) ? '—' : format(dt, 'dd/MM/yyyy HH:mm', { locale: he })
  }
  const fullName = [beneficiary.family_name, beneficiary.full_name].filter(Boolean).join(' ')
  const docTypeVal = (v?: string) => (v === 'passport' ? 'passport' as const : v === 'id' ? 'id' as const : undefined)
  const registeredKids = Array.isArray(beneficiary.children)
    ? (beneficiary.children as { name: string; id_number?: string; gender?: string; birth_date?: string; marital_status?: string; birth_status?: 'pending' | 'approved'; maternity_aid_id?: string }[])
    : []
  // מיזוג ילדים מבקשות הלידה (כולל ממתינות לאישור) — כדי שתינוק מלידה יוצג
  // מיד בטאב "ילדים", גם לפני אישור. לא מכפילים ילד שכבר קיים ב-children (לפי ת"ז).
  const existingIds = new Set(registeredKids.map(k => (k.id_number ?? '').replace(/\D/g, '')).filter(Boolean))
  const extraFromBirths = birthKids
    .filter(b => { const n = (b.id_number ?? '').replace(/\D/g, ''); return n && !existingIds.has(n) })
    .map(b => ({
      name: b.name, id_number: b.id_number, gender: b.gender, birth_date: b.birth_date,
      marital_status: undefined as string | undefined,
      birth_status: (b.pending ? 'pending' : 'approved') as 'pending' | 'approved',
      maternity_aid_id: b.maternity_aid_id,
    }))
  const kids = [...registeredKids, ...extraFromBirths]
  // ⚠️ דרך isChildMarried/isChildSingle ולא השוואה ל-'married'/'single': השדה
  // נכתב בעברית מהפורטל הציבורי ובאנגלית מטופס הניהול, ולכן משפחה שנרשמה
  // בפורטל הציגה מקף בכל שורה. ראו lib/childDuplicateMessage.
  const maritalLabel = (c: { gender?: string; marital_status?: string }) => {
    if (isChildMarried(c.marital_status)) return c.gender === 'female' ? 'נשואה' : 'נשוי'
    if (isChildSingle(c.marital_status)) return c.gender === 'female' ? 'לא נשואה' : 'לא נשוי'
    return null
  }
  // ⚠️ גם שרשרת מוקלדת (lineage_chain) היא שיוך לכל דבר. הבדיקה כאן שקלה רק את
  // המסלול בעץ ואת lineage_manual, ולכן משפחה שמילאה את *כל* סדר הדורות בטופס
  // אך אין לה צומת מזוהה בעץ (רישום מנדרים, או צומת שמוזג/נמחק מאז) קיבלה
  // "לא הוגדר שיוך שושלת" — כרטיס ריק שנראה כאילו הנתונים אבדו, בזמן שהם
  // שמורים אצלה במלואם. הרינדור למטה כבר יודע להציג את השרשרת (chainSorted),
  // רק השער הזה לא נתן לו להגיע לשם.
  const hasLineage = lineagePath.length > 0
    || typedChain.length > 0
    || (Array.isArray(beneficiary.lineage_manual) && beneficiary.lineage_manual.length > 0)
  // אדם חריג (אינו צאצא) — אין לו ייחוס. מסתירים טאב עץ הדורות ואת באנר
  // הבדיקה המעמיקה. (undefined לפני שהעמודה קיימת → falsy → התנהגות רגילה.)
  const isSpecial = (beneficiary as { is_special?: boolean }).is_special === true
  const approvalLabel = approvalLabelOf(beneficiary)

  // ── Tab: פרטים אישיים ──
  const personalTab = (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">פרטי הבעל</h2>
          <div className="space-y-2.5">
            <DetailRow label="שם משפחה" value={beneficiary.family_name ?? '—'} />
            <DetailRow label="שם פרטי" value={beneficiary.full_name} />
            <DetailRow label={beneficiary.id_doc_type === 'passport' ? 'דרכון' : 'ת.ז.'} value={beneficiary.id_number} ltr />
            <DetailRow label="תאריך לידה" value={formatDate(beneficiary.birth_date)} />
            <DetailRow label="מצב משפחתי" value={beneficiary.marital_status ?? '—'} />
            {/* ⚠️ הקהילה היא נתון תפעולי ולא נוי: לפיה נקבעות חלוקות, פילוחים
                ופנייה לקהילה, והיא נשאלת בטופס הרישום כשדה חובה. עד כה היא
                נשמרה ולא הוצגה בכרטסת — כלומר היה צריך לפתוח עריכה כדי לדעת. */}
            <DetailRow label="קהילה" value={(beneficiary as { community_affiliation?: string | null }).community_affiliation?.trim() || '—'} />
            <DetailRow label="מספר ילדים" value={String(beneficiary.children_count)} />
            {/* ⚠️ באיזה אופן נרשם — אתר / נדרים פלוס / מייל / הזנה ידנית. עד כה
                לא נשמר בכלל, כלומר אחרי השמירה לא היה שום סימן מאיפה הכרטסת
                הגיעה. רשומות מלפני העמודה מוצגות כ"לא תועד" ולא בניחוש. */}
            <DetailRow
              label="אופן ההרשמה"
              value={registrationSourceLabel((beneficiary as { registration_source?: string | null }).registration_source)}
            />
            {beneficiary.nedarim_id && <DetailRow label="מזהה משפחה בנדרים קארד" value={beneficiary.nedarim_id} ltr />}
          </div>
        </Card>
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">פרטי קשר</h2>
          <div className="space-y-2.5">
            <DetailRow label="טלפון ראשי" value={beneficiary.phone ?? '—'} ltr icon={<Phone size={13} />} />
            <DetailRow label="טלפון משני" value={beneficiary.phone2 ?? '—'} ltr />
            <EmailRow email={beneficiary.email} name={fullName} verifiedAt={beneficiary.email_verified_at} beneficiaryId={id} />
            <DetailRow label="כתובת" value={beneficiary.address ?? '—'} icon={<MapPin size={13} />} />
            <DetailRow label="עיר" value={beneficiary.city ?? '—'} />
          </div>
        </Card>
      </div>
      {beneficiary.spouse_name && (
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-3">פרטי האישה</h2>
          <div className="space-y-2.5">
            <DetailRow label="שם" value={beneficiary.spouse_name} />
            {beneficiary.spouse_id_number && <DetailRow label={beneficiary.spouse_doc_type === 'passport' ? 'דרכון' : 'ת.ז.'} value={beneficiary.spouse_id_number} ltr />}
            {beneficiary.spouse_birth_date && <DetailRow label="תאריך לידה" value={formatDate(beneficiary.spouse_birth_date)} />}
          </div>
        </Card>
      )}
      {beneficiary.notes && (
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-2">הערות</h2>
          <p className="text-sm text-slate-700 whitespace-pre-wrap">{beneficiary.notes}</p>
        </Card>
      )}
      {beneficiary.signature && (
        <Card>
          <h2 className="text-xs font-semibold text-slate-500 uppercase mb-2">חתימת ההצהרה</h2>
          {/* ⚡ הבסיס64 של החתימה (20-80KB) אינו מוטמע יותר ב-HTML של הדף:
              הוא הוגש בכל טעינת כרטסת גם למי שלא פתח את הטאב. עכשיו הדפדפן
              מושך אותה בעצמו, במקביל, ומטמן. loading="lazy" — רק כשנגללים אליה. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/admin/beneficiaries/${id}/signature`} alt="חתימה" loading="lazy"
            className="max-h-32 bg-white border border-slate-200 rounded-lg" />
        </Card>
      )}
      <div className="grid grid-cols-3 gap-3 text-center text-xs text-slate-400">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <Calendar size={16} className="mx-auto mb-1 text-slate-300" />
          <p className="font-medium text-slate-600">תאריך רישום</p>
          {/* גם השעה, לא רק התאריך — בימי רישום המוני "05/08/2026" לבדו אינו
              מבחין בין נרשם ראשון לאחרון, ובבירור תקלה זה בדיוק מה שצריך. */}
          <p className="ltr-num">{formatDateTime(beneficiary.created_at)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <Calendar size={16} className="mx-auto mb-1 text-slate-300" />
          <p className="font-medium text-slate-600">עדכון אחרון</p>
          <p className="ltr-num">{formatDateTime(beneficiary.updated_at)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <div className={`w-2 h-2 rounded-full mx-auto mb-1 ${beneficiary.is_active ? 'bg-green-500' : 'bg-slate-300'}`} />
          <p className="font-medium text-slate-600">סטטוס</p>
          <p>{beneficiary.is_active ? 'פעיל' : 'לא פעיל'}</p>
        </div>
      </div>
    </div>
  )

  // ── Tab: ילדים ──
  // ⚠️ נערכים רק הילדים הרשומים (registeredKids). kids כולל גם ילדים
  // ממוזגים מבקשות לידה שטרם נרשמו — שמירה שהייתה כוללת אותם הייתה
  // "מרשמת" תינוק שעדיין ממתין לאישור לידה.
  const childrenSummary = (
    <>
      {/* ⚠️ הצ'יפים ספרו רק את הערכים באנגלית והציגו 0 למשפחה שנרשמה
          בפורטל. נוסף גם צ'יפ "לא צוין" — שני הראשונים אינם מסתכמים
          ל-kids.length (ילדים מבקשות לידה נשמרים בלי מצב משפחתי),
          וסכום שלא מסתדר נראה כמו באג. */}
      <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">נשואים: {kids.filter(c => isChildMarried(c.marital_status)).length}</span>
      <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">לא נשואים: {kids.filter(c => isChildSingle(c.marital_status)).length}</span>
      {kids.some(c => !isChildMarried(c.marital_status) && !isChildSingle(c.marital_status)) && (
        <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">לא צוין: {kids.filter(c => !isChildMarried(c.marital_status) && !isChildSingle(c.marital_status)).length}</span>
      )}
    </>
  )

  const childrenTab = (
    <ChildrenTabPanel
      beneficiaryId={id}
      totalShown={kids.length}
      summary={childrenSummary}
      registered={registeredKids.map(c => ({
        name: c.name ?? '',
        id_number: c.id_number ?? '',
        // ⚠️ שני השדות מועברים כפי שהם ולא ממוזגים: סוג המסמך נשמר במאגר
        // תחת id_doc_type (הוותיק, 27,549) או doc_type (החדש, 240).
        // המצאת ברירת מחדל או כתיבה לשדה אחד בלבד מוחקת נתונים קיימים.
        doc_type: docTypeVal((c as { doc_type?: string }).doc_type),
        id_doc_type: docTypeVal((c as { id_doc_type?: string }).id_doc_type),
        gender: c.gender ?? '',
        birth_date: c.birth_date ?? '',
        marital_status: c.marital_status ?? '',
        birth_status: c.birth_status,
        maternity_aid_id: c.maternity_aid_id,
      }))}
      rows={kids.map(c => ({
        name: c.name,
        id_number: c.id_number,
        gender: c.gender,
        birth_date_label: c.birth_date ? formatDate(c.birth_date) : '—',
        // ⚠️ גם הגולמי, למיון: התווית מפורמטת ("כ״ג אלול"/"26.08.2026")
        // וממוינת אלפביתית — לא כרונולוגית.
        birth_date: c.birth_date,
        marital_status: c.marital_status,
        marital_label: maritalLabel(c),
        birth_status: c.birth_status,
        birth_cert_url: c.maternity_aid_id ? birthCerts[c.maternity_aid_id] ?? null : null,
      }))}
    />
  )

  // ── Tab: עץ הדורות ──
  const lineageTab = !hasLineage ? (
    <Card><p className="text-center text-slate-400 text-sm py-6">לא הוגדר שיוך שושלת</p></Card>
  ) : (
    <Card>
      <div className="flex items-center gap-2 mb-3">
        <GitBranch size={16} className="text-navy-soft" />
        <h2 className="text-xs font-semibold text-slate-500 uppercase">שיוך שושלת — עץ הדורות</h2>
      </div>

      {/* ציון אמינות יוחסין — ייעוצי, לא מאשר. ממוקם למעלה וניתן לכיווץ. */}
      <LineageReliabilityPanel beneficiaryId={id} />

      {/* breadcrumb — צביעה אוטומטית (ירוק=תואם עד דור 5 · אדום=שונה · כתום=נוסף)
          + סימון ידני של המנהל. */}
      {(() => {
        // ⚠️ החתם סופר הוא *תמיד* דור 1 — קבוע, לא משתנה לעולם. אם ב-lineage_chain
        // נשמר שם אחר בדור 1 (טעות/עקיפה), כופים כאן את השם הקבוע וירוק. הבחירה
        // של הנרשם מתחילה מדור 2. בונים מהשרשרת הממוינת לפי דור.
        const chainSorted = [...chainForMarks].sort((a, b) => a.generation - b.generation)
        const CHATAM_SOFER = 'מרן החתם סופר זי"ע'
        // 🔴 מה שהמשפחה בחרה קודם למסלול בעץ — אותו כלל כמו ב-alertSource.
        //
        // ⚠️ העדפת העץ צבעה באדום 313 משפחות שבחרו *נכון* לפי הקובץ המאושר:
        // 37 שמות יושבים בעץ בדור אחר מזה שבקובץ. הצ'יפים והחלונית חייבים
        // לגזור מאותו מקור, אחרת הם יחלקו זה על זה על אותה משפחה.
        //
        // ⚠️ נפילה לעץ רק כשאין שרשרת שמורה (משפחה שנקשרה לצומת בלי לבחור).
        // 🔴 אותו מקור בדיוק כמו החלונית ו-כרטסת היולדות.
        // ⚠️ lineagePath הוא נפילה אחרונה — שרשרת ידנית בלי שיוך לצומת.
        const source = displayChain(
          chainSorted,
          pathNodes.length
            ? pathNodes.map(n => ({ generation: n.generation, name: n.name, relation: n.relation ?? null }))
            : lineagePath.map((name, i) => ({ generation: i + 1, name, relation: null as string | null })),
          beneficiary.lineage_manual,
        )
        const sourceRef = refFor(source)
        const gens: import('./LineageChainChips').ChainGen[] = source.map(c => {
          const isRoot = c.generation === 1
          return {
            generation: c.generation,
            name: isRoot ? CHATAM_SOFER : c.name,   // דור 1 תמיד החתם סופר
            // צבע לפי סטטוס הצומת בעץ (כחול=מאושר / כתום=ממתין / אדום=נדחה). דור 1 תמיד מאושר.
            status: isRoot ? 'verified' : (genStatus.get(c.generation) ?? null),
            relation: isRoot ? null : ((c.relation as 'son' | 'son_in_law' | null | undefined) ?? null),
            // 🔴 הצבע נחתם כאן, מול הקובץ המאושר — הצ'יפים הם רכיב לקוח
            // ואינם יכולים לשאול את המסד. בלי זה הם נפלו לתווית שעל הצומת
            // והציגו ירוק על מי שאינו ברשימה המאושרת הראשונית.
            color: isRoot ? 'green' as const
              : genColorByRef(c.generation, c.name, genStatus.get(c.generation) ?? null, sourceRef),
          }
        })
        // אם משום מה אין דור 1 כלל בשרשרת — מוסיפים אותו בראש (החתם סופר קבוע).
        if (!gens.some(g => g.generation === 1)) {
          gens.unshift({ generation: 1, name: CHATAM_SOFER, status: 'verified', relation: null })
        }
        // הצאצא *עצמו* — הנרשם — מתווסף כדור אחרון, כדי שסדר הדורות יסתיים בו
        // ("עד אליו כולל אותו").
        //
        // 🔴 מותנה, ולא תמיד. ההנחה המקורית הייתה שהנרשם לעולם אינו צומת בעץ
        // ("העץ הוא של האבות, ו-lineage_node_id מצביע לאב האחרון"). ההנחה הזו
        // חדלה להיות נכונה כש-ensureBeneficiaryNode נכנס: מאז *לכל* נרשם יש
        // צומת משלו, ו-lineage_node_id מצביע עליו ולא על אביו. השרשרת כבר
        // מסתיימת בנרשם, וההוספה חסרת התנאי הוסיפה אותו פעם שנייה — דור אחרון
        // כפול בכל כרטסת, שנראה כמו כפילות בנתונים ואינו כזה.
        //
        // ⚠️ הזיהוי מבני קודם כול: ת"ז הצומת מול ת"ז הכרטסת. השוואת שמות נשברת
        // על הבדל של אות אחת בין הניסוח בעץ לכרטסת ("חנה רחל" מול "מנה רחל"),
        // וזה בדיוק המצב שהתגלה בשטח. nodeIsSelf נשאר כרשת גיבוי לצמתים ותיקים
        // שטרם סומנה עליהם ת"ז.
        {
          const terminal = pathNodes.find(n => n.id === beneficiary.lineage_node_id) ?? null
          const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
          const benDigits = digits(beneficiary.id_number)
          const alreadyEndsWithSelf = !!terminal && (
            (!!benDigits && digits((terminal as { id_number?: string | null }).id_number) === benDigits) ||
            nodeIsSelf(
              {
                id: beneficiary.id,
                id_number: beneficiary.id_number,
                full_name: beneficiary.full_name,
                spouse_name: beneficiary.spouse_name,
                family_name: beneficiary.family_name,
                lineage_chain: beneficiary.lineage_chain,
              },
              terminal.name,
            )
          )

          if (!alreadyEndsWithSelf) {
            const lastGen = gens.length ? Math.max(...gens.map(g => g.generation)) : 1
            const fam = (beneficiary.family_name ?? '').trim()
            const husband = (beneficiary.full_name ?? '').trim()
            const wife = (beneficiary.spouse_name ?? '').trim()
            const selfName = [fam, [husband, wife].filter(Boolean).join(' ו')].filter(Boolean).join(' ') || husband || 'הצאצא'
            // ⚠️ כתום (pending) — הצאצא עצמו עדיין לא מאושר בעץ הדורות. הוא הנרשם,
            // ואישורו נעשה בנפרד; צביעתו כחול (verified) הייתה מטעה כאילו אושר.
            gens.push({ generation: lastGen + 1, name: selfName, status: 'pending', relation: null })
          }
        }
        // ⚡ הצמתים לבורר *אינם* נשלחים יותר כ-prop: קודם כל ~5000 צמתי העץ עברו
        // סריאליזציה ל-HTML ולפיילואד בכל טעינת כרטסת, גם כשהמשתמש בטאב אחר.
        // הבורר מושך עכשיו לבדו את הדור שהוא צריך (/api/admin/lineage/generation).
        // 🔴 עריכה מלאה (שם, בן/חתן, הוספה, מחיקה, סידור) — מאותו סדר שמוצג.
        // 🔴 כלל שבעת הדורות (lib/minGenerations): תיק פתוח עם פחות משבעה דורות
        // (כולל הנרשם) לא אמור לעמוד ב"ממתין". נראה עד 02.12 בלי שום סימן.
        const selfGen = gens.length ? Math.max(...gens.map(g => g.generation)) : 0
        const openStatus = !['approved', 'rejected'].includes(String(beneficiary.eligibility_status ?? ''))
        const shortChain = openStatus && selfGen > 0 && selfGen < MIN_GENERATIONS
        return (
          <div>
            {shortChain && (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                <p className="font-bold">סדר הדורות קצר: {selfGen} דורות, והמינימום הוא {MIN_GENERATIONS}.</p>
                <p className="mt-0.5">אין צאצא רשום בדור נמוך מ-{MIN_GENERATIONS}. יש להשלים את הדורות החסרים, או לדחות את התיק עם קישור לתיקון.</p>
              </div>
            )}
            <LineageChainChips beneficiaryId={id} gens={gens} initialMarks={manualMarks} />
            <LineageChainEditButton beneficiaryId={id} initialChain={gens.map(g => ({ generation: g.generation, name: g.name, relation: g.relation ?? null }))} />
          </div>
        )
      })()}

      {/* עריכת שיוך ידנית — בחירת צומת העלה בעץ (השרשרת נגזרת אוטומטית).
          כלי משלים לבורר הדור-לפי-דור שבצ'יפים. */}
      <div className="flex justify-end">
        <LineageAssignEditor beneficiaryId={id} currentNodeId={beneficiary.lineage_node_id ?? null} />
      </div>

      {/* visual tree with this beneficiary's branch highlighted.
          self — הצאצא עצמו, מוזרק כצומת כתום בקצה העץ (טרם אושר). */}
      {/* 🔴 15.12 (שלמה: שרשרת אחת בכרטסת) — העץ הקטן נפתח רק בלחיצה */}
      {beneficiary.lineage_node_id && <div className="mt-3"><LineageTreeToggle
        nodeId={beneficiary.lineage_node_id}
        self={{
          name: [
            (beneficiary.family_name ?? '').trim(),
            [(beneficiary.full_name ?? '').trim(), (beneficiary.spouse_name ?? '').trim()].filter(Boolean).join(' ו'),
          ].filter(Boolean).join(' ') || (beneficiary.full_name ?? '').trim() || 'הצאצא',
        }}
      /></div>}
    </Card>
  )

  // ── בקשות פעילות — לקיצור הדרך שבראש הכרטסת ──
  //
  // ⚠️ הסטטוסים נגזרים מ-OPEN_LOAN_STATUSES (מקור האמת ב-openLoanGuard)
  // ולא מרשימה מקומית: רשימה משוכפלת מתפצלת מהמקור ברגע שסטטוס משתנה,
  // וזה בדיוק מה שההערה שם מזהירה מפניו.
  const openRequests = activity.filter(a =>
    a.kind === 'loan'
      ? (OPEN_LOAN_STATUSES as readonly string[]).includes(a.status)
      : OPEN_MATERNITY_STATUSES.includes(a.status),
  )

  // ── Tab: היסטוריית פעילות ──
  const activityTab = activity.length === 0 ? (
    <Card><p className="text-center text-slate-400 text-sm py-6">אין פעילות רשומה למשפחה זו</p></Card>
  ) : (
    <Card padding="none">
      <div className="divide-y divide-slate-100">
        {activity.map(item => {
          const badge = STATUS_BADGE[item.status] ?? { label: item.status, cls: 'bg-slate-100 text-slate-600' }
          const Icon = item.kind === 'loan' ? CreditCard : Baby
          const href = item.kind === 'loan' ? `/admin/loans/${item.id}` : `/admin/maternity/${item.id}`
          const tone = item.kind === 'loan' ? 'bg-blue-50 text-blue-600' : 'bg-pink-50 text-pink-600'
          return (
            <Link key={`${item.kind}-${item.id}`} href={href} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
              <span className={`flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ${tone}`}><Icon size={17} /></span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">{item.title}</p>
                <p className="text-xs text-slate-400 ltr-num">{formatDate(item.date)}</p>
              </div>
              <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${badge.cls}`}>{badge.label}</span>
            </Link>
          )
        })}
      </div>
    </Card>
  )

  // ── Tab: הטבות בעבר (מה שסומן בעת ההרשמה) ──
  const pb = beneficiary.past_benefits
  // אילו חגים סומנו — מוצגים כרשימה אנכית (כל חג בשורה) מתחת ל"מענק לקראת החגים"
  const holidayNames = pb ? ([
    pb.tishrei_5786 && 'תשרי תשפ"ו',
    pb.pesach_5786 && 'פסח תשפ"ו',
    pb.shavuot_5786 && 'שבועות תשפ"ו',
  ].filter(Boolean) as string[]) : []
  // פריטי ההטבות הפשוטים (מחרוזת אחת לכל פריט). מענק החגים מטופל בנפרד ברינדור
  // כי הוא מציג רשימת חגים אנכית ולא מחרוזת בודדת.
  const pastBenefitItems = pb ? ([
    pb.recovery_home && 'בית החלמה ליולדות',
    pb.food_card && 'כרטיס מזון ליולדות',
    pb.catering && 'קייטרינג מוזל "ויגילו בשמחה"',
    pb.loan && `הלוואה${pb.loan_amount ? ` — $${pb.loan_amount}` : ''}`,
    pb.other && `עזרה אחרת${pb.other_details ? ` — ${pb.other_details}` : ''}`,
  ].filter(Boolean) as string[]) : []
  // האם יש הטבה כלשהי להצגה (כולל מענק חגים שמטופל בנפרד)
  const hasAnyPastBenefit = pastBenefitItems.length > 0 || !!(pb && pb.holiday_grant)
  const pastBenefitsTab = (
    <Card>
      <div className="flex items-center gap-2 mb-4">
        <Gift size={16} className="text-rose-500" />
        <h2 className="text-xs font-semibold text-slate-500 uppercase">הטבות שהתקבלו בעבר מאיגוד הצאצאים</h2>
      </div>
      {!pb ? (
        <p className="text-center text-slate-400 text-sm py-6">לא מולא מידע על הטבות בעבר בעת ההרשמה</p>
      ) : (
        <>
          {hasAnyPastBenefit ? (
            <ul className="flex flex-col gap-2">
              {pastBenefitItems.map((it, i) => (
                <li key={i} className="flex items-center gap-2.5 text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                  <span className="w-2 h-2 rounded-full bg-rose-400 flex-shrink-0" /> {it}
                </li>
              ))}
              {/* מענק החגים — כותרת ואז כל חג בשורה נפרדת מתחתיה */}
              {pb.holiday_grant && (
                <li className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2 h-2 rounded-full bg-rose-400 flex-shrink-0" /> מענק לקראת החגים
                  </div>
                  {holidayNames.length > 0 && (
                    <ul className="mt-1.5 mr-4.5 flex flex-col gap-1">
                      {holidayNames.map((h, i) => (
                        <li key={i} className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-300 flex-shrink-0" /> {h}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-slate-400 py-2">המבקש סימן שלא קיבל הטבות בעבר מאיגוד הצאצאים.</p>
          )}
          {pb.update_topics && pb.update_topics.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-500 mb-2">רשום/ה לקבלת עדכונים שוטפים בנושאים</h3>
              <ul className="flex flex-wrap gap-1.5">
                {pb.update_topics.map((t, i) => <li key={i} className="text-xs bg-sand text-navy-dark border border-gold-soft rounded-full px-2.5 py-1">{t}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  )
  // ── Tab: הערות המבקש (past_benefits.notes) — הופרד מטאב "הטבות בעבר" ──
  const requestNotesTab = (
    <Card>
      <div className="flex items-center gap-2 mb-4">
        <FileText size={16} className="text-amber-500" />
        <h2 className="text-xs font-semibold text-slate-500 uppercase">הערות המבקש</h2>
      </div>
      {pb?.notes ? (
        <p className="text-sm text-slate-700 whitespace-pre-wrap">{pb.notes}</p>
      ) : (
        <p className="text-center text-slate-400 text-sm py-6">לא נכתבו הערות על ידי המבקש</p>
      )}
    </Card>
  )

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BackButton fallback="/admin/beneficiaries" />
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900">{fullName}</h1>
              <ApprovalLabelTag label={approvalLabel} />
            </div>
            <p className="text-sm text-slate-500 ltr-num">{beneficiary.id_number}</p>
            {/* ההסבר המלא של התווית — בכרטסת יש מקום לשורה, בשורת טבלה אין. */}
            {approvalLabel?.notes && <p className="text-xs text-slate-500 mt-0.5">{approvalLabel.notes}</p>}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <LineageReliabilityHeaderButton beneficiaryId={id} />
          <SendLineageLinkButton beneficiaryId={id} name={fullName} email={beneficiary.email} />
          {beneficiary.eligibility_status === 'deep_review' && <LineageFaultButton beneficiaryId={id} />}
          <StatusControl id={id} status={beneficiary.eligibility_status} advance />
          <BeneficiaryActions id={id} name={fullName} />
        </div>
      </div>

      {/* התראה קופצת בכניסה — יש דור חריג (אדום) בתוך 5 הדורות הראשונים */}
      {!isSpecial && earlyDeviation && <LineageAlertModal generations={earlyRedGens} allGens={alertGens} />}

      {beneficiary.eligibility_status === 'docs_returned' && <ReturnedFixesBanner beneficiary={beneficiary} />}

      {/* באנר דחייה — סיבת הדחייה, מי דחה ומתי. מוצג כל עוד הצאצא במצב "נדחה". */}
      {beneficiary.eligibility_status === 'rejected' && (
        <div className="rounded-2xl border-2 border-red-200 bg-red-50 px-5 py-4">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
            <p className="text-sm font-bold text-red-800">הרישום נדחה</p>
            <p className="text-xs text-red-500">
              {(beneficiary as { rejecter?: { full_name?: string } | null }).rejecter?.full_name && (
                <>נדחה ע״י <span className="font-semibold">{(beneficiary as { rejecter?: { full_name?: string } | null }).rejecter?.full_name}</span></>
              )}
              {(beneficiary as { rejected_at?: string | null }).rejected_at && !isNaN(new Date((beneficiary as { rejected_at?: string }).rejected_at!).getTime()) && (
                <> · {new Date((beneficiary as { rejected_at?: string }).rejected_at!).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</>
              )}
            </p>
          </div>
          {(beneficiary.rejection_reason ?? '').trim() ? (
            <div className="rounded-xl bg-white border border-red-100 px-4 py-2.5">
              <p className="text-xs font-semibold text-red-400 uppercase mb-0.5">סיבת הדחייה</p>
              <p className="text-sm font-medium text-red-900 whitespace-pre-wrap">{beneficiary.rejection_reason}</p>
            </div>
          ) : (
            <p className="text-sm text-red-700">לא צוינה סיבת דחייה.</p>
          )}
        </div>
      )}

      {/* תיעוד — ציר זמן אחד: בקשות השלמת המסמכים + הערות הצוות, עם שם הכותב
          ליד כל פריט. מחליף את הבאנר הנפרד ואת לשונית "יומן הערות". */}
      <BeneficiaryTimeline
        beneficiaryId={id}
        history={docsFixHistory}
        docLabelMap={docLabelMap}
        active={beneficiary.eligibility_status === 'docs_pending'}
      />

      {/* בדיקה מעמיקה — הסבר המזכיר למה היחוס דורש בדיקה (מוצג למנהל האחראי).
          ⚠️ הדגל deep_review "נדבק" ברישום ומתעדכן רק בנתיב assign — לכן משפחה
          שדורותיה כבר אושרו (בכל דרך אחרת) נותרה עם הדגל, והבאנר הופיע בטעות.
          לכן מציגים את הבאנר רק כשהסטייה עדיין *אמיתית*: או שהמזכיר העביר ידנית
          (deep_review_reason), או שבפועל יש דור חריג (earlyDeviation). */}
      {/* 🔴 (24.11) הבאנר מוצג לכל משפחה בבדיקה מעמיקה, עם תוצאת השער *עכשיו*
          (liveGate). כך דגל שנשאר מהרישום מוצג כ"הסיבה כבר לא קיימת", ולא
          מוסתר — אולמן 326133576 ישב בבדיקה מעמיקה בלי שום הסבר על המסך. */}
      {!isSpecial && beneficiary.eligibility_status === 'deep_review'
        && (!!(beneficiary as { deep_review_reason?: string | null }).deep_review_reason || earlyDeviation || !!liveGate) && (
        <div className="rounded-2xl border-2 border-orange-300 bg-orange-50 px-5 py-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-orange-100 flex items-center justify-center flex-shrink-0">
            <AlertTriangle size={18} className="text-orange-600" />
          </div>
          <div>
            <p className="font-bold text-sm text-orange-900">בדיקת יחוס מעמיקה — ממתין לאישור מנהל</p>
            <p className="text-sm text-orange-800 mt-1 leading-relaxed">
              {/* "אושרו ע"י המזכירות" מוצג רק כשהמזכירות העבירה ידנית לבדיקה מעמיקה
                  (יש deep_review_reason). בכניסה אוטומטית ל-deep_review (סטייה ב-5
                  הדורות הראשונים בעת הרישום) המזכירות לא אישרה דבר — לכן לא מוצג. */}
              {/* ⚠️ מאז #784 השער שומר את הסיבה שלו באותו שדה — היא אינה הערת מזכיר. */}
              {(() => {
                const reason = (beneficiary as { deep_review_reason?: string | null }).deep_review_reason
                if (reason && !isAutoDeepReason(reason)) {
                  return <>המסמכים והפרטים אושרו ע״י המזכירות. סדר היחוס דורש בדיקה מעמיקה. <span className="font-semibold">הערת המזכיר:</span> {reason}</>
                }
                return <>
                  סדר היחוס דורש בדיקה מעמיקה (זוהה אוטומטית בבדיקת 5 הדורות הראשונים מול הקובץ המאושר).
                  {reason && <> <span className="font-semibold">הסיבה שנרשמה:</span> {reason}</>}
                </>
              })()}
            </p>
            {liveGate && (
              <p className={`text-sm mt-2 ${liveGate.deep ? 'text-orange-900' : 'text-emerald-800'}`}>
                <span className="font-semibold">בדיקה נוכחית מול הקובץ המאושר (שם, דור והורה):</span>{' '}
                {liveGate.deep
                  ? liveGate.reason
                  : 'דורות 2–5 תקינים כעת. הסיבה שבגללה המשפחה נכנסה לבדיקה מעמיקה כבר לא קיימת.'}
              </p>
            )}
            {/* פירוט הדורות הבעייתיים — רק עד דור 5. דורות 6+ הם דורות חדשים
                (מעבר לעץ המאושר, מסומנים כתום), ואינם "לא תואמים" — אין טעם
                להציגם כאן. רק סטיות בדורות 1-5 (שאמורים להיות מאושרים) בעייתיות. */}
            {earlyRedGens.length > 0 && (
              <p className="text-sm text-red-800 mt-2 font-semibold flex items-center gap-1.5">
                <AlertTriangle size={14} className="flex-shrink-0" />
                דורות שאינם תואמים לנתיב המאושר: {earlyRedGens.map(g => `דור ${g}`).join(', ')}
                <span className="font-normal text-red-600">(מסומנים באדום בעץ הדורות)</span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── בקשות פעילות — קיצור דרך ──
          ⚠️ מוצג מחוץ לטאבים ובראש הכרטסת: הנתונים היו זמינים רק בתוך
          "היסטוריית פעילות", כלומר שתי לחיצות מהמסך הראשי, ומעורבבים עם
          בקשות סגורות. השאלה "מה פתוח למשפחה הזו עכשיו" היא הנפוצה
          ביותר, והיא לא הייתה מקבלת תשובה במבט אחד. */}
      {openRequests.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
          <span className="text-xs font-bold text-emerald-800 shrink-0">בקשות פעילות:</span>
          {openRequests.map(r => (
            <Link key={`${r.kind}-${r.id}`}
              href={r.kind === 'loan' ? `/admin/loans/${r.id}` : `/admin/maternity/${r.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-900 hover:bg-emerald-100 transition-colors">
              {r.kind === 'loan' ? <CreditCard size={11} /> : <Baby size={11} />}
              {r.title}
              <span className="font-normal text-emerald-600">· {ACTIVE_LABEL[r.status] ?? r.status}</span>
              <ChevronLeft size={11} className="opacity-60" />
            </Link>
          ))}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────
          🔴 הבירור אינו "עוד טאב" אלא ההקשר שבו קוראים את כל השאר: מה
          נשאל, מה ענו, ומה עוד חסר. כשהוא היה טאב, כל בדיקה של פרט
          בכרטסת הצריכה מעבר ללשונית אחרת וחזרה. זהה לאגף ההלוואות.

          ⚠️ sticky ולא רק grid: הטור הימני ארוך (פרטים, ילדים, הטבות,
          מסמכים, עץ), ובלי ההצמדה הבירור נעלם אחרי הגלילה הראשונה.
       ───────────────────────────────────────────────────────────────── */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,400px)] items-start">
        <div className="min-w-0">
      <Tabs tabs={[
        { key: 'personal', label: 'פרטים אישיים', accent: 'indigo', icon: <User size={15} />, content: personalTab },
        { key: 'children', label: `ילדים (${kids.length})`, accent: 'emerald', icon: <Users size={15} />, content: childrenTab },
        { key: 'past_benefits', label: 'הטבות בעבר', accent: 'rose', icon: <Gift size={15} />, content: pastBenefitsTab },
        { key: 'request_notes', label: 'הערות המבקש', accent: 'amber', icon: <FileText size={15} />, content: requestNotesTab },
        // עץ הדורות — מוסתר לאדם חריג (אינו צאצא, אין לו ייחוס)
        ...(isSpecial ? [] : [{ key: 'lineage', label: 'עץ הדורות', accent: 'violet' as const, icon: <GitBranch size={15} />, content: lineageTab }]),
        { key: 'documents', label: 'מסמכים מצורפים', accent: 'sky', icon: <Paperclip size={15} />, content: <DocumentsManager beneficiaryId={id} beneficiaryName={fullName} /> },
        // ⚠️ "בירורים והתכתבות" הוצא מהטאבים והוקבע כעמודה צדדית — ראו
        // ההערה מעל ה-grid. הוא אינו מופיע כאן יותר בכוונה.
        { key: 'activity', label: 'היסטוריית פעילות', accent: 'amber', icon: <Activity size={15} />, content: activityTab },
        { key: 'phone', label: 'פעילות טלפון', accent: 'rose', icon: <Phone size={15} />, content: <PhoneActivity beneficiaryId={id} /> },
        ...(beneficiary.email ? [{
          key: 'mail',
          label: 'הודעות מיילים',
          accent: 'indigo' as const,
          icon: <Mail size={15} />,
          content: <BeneficiaryMailThread email={beneficiary.email} name={fullName} beneficiaryId={id} />,
        }] : []),
      ]} />
        </div>

        {/* ── טור שמאל: הבירור, צמוד לכל הגובה ── */}
        <aside className="flex min-w-0 flex-col gap-2 xl:sticky xl:top-4">
          <div className="flex items-center gap-2 text-rose-600">
            <MessageSquare size={16} />
            <h2 className="text-sm font-bold text-slate-700">בירורים והתכתבות</h2>
          </div>
          <InquiryPanel beneficiaryId={id} state={{
            status: beneficiary.eligibility_status,
            rejectionReason: beneficiary.rejection_reason,
            rejectedAt: (beneficiary as { rejected_at?: string | null }).rejected_at,
            rejectedBy: (beneficiary as { rejecter?: { full_name?: string } | null }).rejecter?.full_name ?? null,
            docsNotes: (beneficiary as { docs_notes?: string | null }).docs_notes,
            requiredDocs: (beneficiary as { required_docs?: string | null }).required_docs,
            deepReviewReason: (beneficiary as { deep_review_reason?: string | null }).deep_review_reason,
            lineageFixNote: (beneficiary as { lineage_fix_note?: string | null }).lineage_fix_note,
          }} />
        </aside>
      </div>
    </div>
  )
}

function DetailRow({ label, value, ltr, icon }: { label: string; value: string; ltr?: boolean; icon?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-slate-500 flex-shrink-0 flex items-center gap-1">{icon}{label}</span>
      <span className={`text-sm text-slate-800 ${ltr ? 'ltr-num text-left' : ''}`}>{value}</span>
    </div>
  )
}
