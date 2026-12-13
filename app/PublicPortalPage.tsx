'use client'
import { isAwaitingFix, AWAITING_FIX_MESSAGE } from '@/lib/awaitingFix'
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import dynamic from 'next/dynamic'
import EmailInput from '@/components/ui/EmailInput'
import VerifyControl from '@/components/VerifyControl'
import { childRegisteredSeparatelyMessage, isChildMarried } from '@/lib/childDuplicateMessage'
import { toSafeDateValue } from '@/lib/safeDateValue'
import { shouldShowIdDocsSection } from '@/lib/portalIdDocsSection'
import { PHONE_LOGIN_OFF_MESSAGE, phoneConfirmError, phoneConfirmMismatch } from '@/lib/registrationGate'
import EmailVerifyModal from '@/components/EmailVerifyModal'
import { fetchWithRetry, CONNECTION_LOST_MESSAGE } from '@/lib/fetchRetry'

// רכיבים כבדים המופיעים רק עמוק בזרימת הרישום (לא במסך הפתיחה id-lookup) — נטענים עצלה
// כדי לא להיכנס לבאנדל הראשוני של הדף הציבורי. HebrewDatePicker טוען את @hebcal/core הכבד.
const CityStreetPicker = dynamic(() => import('@/components/ui/CityStreetPicker'), { ssr: false })
const HebrewDatePicker = dynamic(() => import('@/components/ui/HebrewDatePicker'), { ssr: false })
const ConfettiSuccess = dynamic(() => import('@/components/ui/ConfettiSuccess'), { ssr: false })
import { ViewDocButton, downloadDocDirect } from '@/components/ui/DocViewer'
import PdfCanvasView from '@/components/ui/PdfCanvasView'
import DeadlineCountdown from '@/components/ui/DeadlineCountdown'
import SignaturePad from '@/components/ui/SignaturePad'
import { useDocTypes } from '@/lib/useDocTypes'
import { UPLOAD_ACCEPT, UPLOAD_HINT, uploadFileError } from '@/lib/uploads'
import { LOAN_DECLARATIONS, MATERNITY_SUBMIT_DAYS, LOAN_MAX_AMOUNT } from '@/lib/emailRequestForms'
import { textOf, errorText, type PublicTexts } from '@/lib/publicTexts'
import { composeLineageName } from '@/lib/lineageNameFormat'
// ⚠️ מקור אמת יחיד לסף הטקסט החופשי — אותה פונקציה שהשרת מאמת בה,
// כדי שהכפתור לא ייפתח על טקסט שהשרת ידחה (ולהפך).
import { cleanFixText } from '@/lib/lineageFixRequest'
import { displayChain } from '@/lib/lineageDisplayChain'
import { prefillForBuilder } from '@/lib/lineageBuilderChain'
import { rel } from '@/lib/lineageChainEdit'
import { resolveDeepLinkAction } from '@/lib/deepLinkAction'
import EditableText, { EditProvider } from './EditableText'
import PersonalArea from '@/components/portal/PersonalArea'
import { SCREEN_TARGETS, isPortalScreen } from '@/lib/portalScreens'
import { sanitizePortalNext, skipLoginHref, type PortalNext } from '@/lib/portalNext'
import {
  Search, AlertCircle, Loader2, CheckCircle2, User,
  Baby, Gift, ChevronLeft, Phone, MapPin, Mail, Landmark,
  Users, GitBranch, Heart, ArrowRight, Clock, Shield, Plus, Trash2, Check, X, Upload, FileText, HandCoins,
  Send, Lock,
} from 'lucide-react'
import NameChangeRequest from '@/components/portal/NameChangeRequest'
import { LineageCheckCard } from '@/components/portal/LineageCheckCard'
import { useFailedGeneration } from '@/components/portal/useFailedGeneration'
import { RequestShell,RequestSection, UploadBox, CenterAlert, ChoiceTile, type FamilyInfo, type SummaryRow } from '@/components/portal/RequestShell'
import { displayPurpose } from '@/lib/emailRequestForms'

// ─── Types ───

type Step =
  | 'id-lookup'
  | 'portal-auth'
  | 'not-found'
  | 'found-as-child'
  | 'register'
  | 'register-success'
  | 'dashboard'
  | 'docs-needed'
  | 'widow-dashboard'
  | 'new-birth'
  | 'new-silent-birth'
  | 'new-loan'
  | 'request-sent'

interface ParentLineage {
  parentName: string
  lineage_node_id: string | null
  lineage_chain: { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[] | null
}
interface ChildMatchData {
  parentName: string
  childData: { name: string; id_number: string; birth_date: string; gender: string; marital_status: string }
  parentLineage?: ParentLineage
}

interface FoundBeneficiary {
  id: string
  full_name: string
  family_name?: string
  eligibility_status: string
  rejection_reason?: string
  phone?: string
  phone2?: string
  spouse_phone?: string
  verified_phones?: string[]
  email?: string
  city?: string
  address?: string
  id_number?: string
  spouse_name?: string
  spouse_id_number?: string
  birth_date?: string | null
  spouse_birth_date?: string | null
  marital_status?: string
  children_count?: number
  required_docs?: string
  children?: Array<{ name?: string; birth_date?: string; gender?: string; id_number?: string; marital_status?: string; id_doc_type?: 'id' | 'passport' }>
  lineage_node_id?: string
  lineage_manual?: string[]
  lineage_chain?: { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[]
  // מעגל תיקונים — בקשת תיקון עץ דורות מהמזכירות
  lineage_fix_required?: boolean
  lineage_fix_note?: string | null
  lineage_fixed_at?: string | null
  // "ממתין לתיקון" — נשלח בירור סדר הדורות (lib/awaitingFix)
  lineage_link_sent_at?: string | null
  lineage_inquiry_returned_at?: string | null
  created_at: string
}

// ─── Constants ───

const GENDER_BTN_SEL: Record<string, string> = {
  male: 'bg-blue-100 text-blue-800 border-blue-400',
  female: 'bg-pink-100 text-pink-800 border-pink-400',
}
const GENDER_BTN_UNSEL = 'bg-white text-slate-700 border-slate-300 hover:border-slate-400'

const MARITAL_OPTIONS = [
  { value: 'נשואים', label: 'נשואים' },
  { value: 'גרוש', label: 'גרוש' },
  { value: 'גרושה', label: 'גרושה' },
  { value: 'אלמן', label: 'אלמן' },
  { value: 'אלמנה', label: 'אלמנה' },
]
// תחת "אחר" — כל מצבי המשפחה שאינם "נשואים"
const OTHER_MARITAL_OPTIONS = MARITAL_OPTIONS.filter(o => o.value !== 'נשואים')

// הודעת "נשמר" לפי השורה שנשמרה
const PD_SAVED: Record<string, string> = {
  phone: 'טלפון הבעל עודכן ונשמר.', spouse_phone: 'טלפון האשה עודכן ונשמר.', phone2: 'הטלפון הנוסף עודכן ונשמר.',
  email: 'המייל עודכן ונשמר.', address: 'הכתובת עודכנה ונשמרה.', marital: 'מצב משפחתי עודכן ונשמר.',
}

// עיצוב חלונית "הפרטים שלכם" — לפי המוקאפ המאושר (כיוון ג׳)
const PD_CSS = `
.pd-stage{--navy:#17153B;--ink:#17162B;--mut:#5D6170;--soft:#8A8D9B;--line:#E3E0D6;--line-2:#EEEBE3;--fill:#F8F7F3;--ind:#4338CA;--ind-50:#EEF0FF;--ok:#1F7A4D;--ok-50:#E7F4EC;--amb:#93590A;--amb-50:#FDF2DE;
  --t1:12px;--t2:13.5px;--t3:15px;--t5:21px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--r1:10px;--r2:18px;
  position:fixed;inset:0;z-index:70;display:flex;justify-content:center;align-items:center;padding:16px;background:rgba(23,21,59,.42);
  font-family:Heebo,system-ui,sans-serif;color:var(--ink);font-size:var(--t3);line-height:1.55}
.pd-stage *{box-sizing:border-box}
.pd-stage .ltr{direction:ltr;unicode-bidi:isolate}
.pd-stage .num{font-variant-numeric:tabular-nums;letter-spacing:.02em}
.pd-modal{background:#fff;border-radius:var(--r2);box-shadow:0 30px 80px -20px rgba(23,21,59,.45),0 0 0 1px rgba(23,21,59,.06);width:100%;max-width:720px;display:flex;flex-direction:column;max-height:calc(100vh - 32px);overflow:hidden}
.pd-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--s4);padding:var(--s5) var(--s6) var(--s4);border-bottom:1px solid var(--line-2)}
.pd-head h2{margin:0;font-size:var(--t5);font-weight:800;line-height:1.25}
.pd-head p{margin:2px 0 0;font-size:var(--t2);color:var(--mut)}
.pd-x{width:40px;height:40px;border-radius:12px;border:1px solid var(--line);background:#fff;display:grid;place-items:center;color:var(--mut);flex-shrink:0;cursor:pointer}
.pd-x:hover{background:var(--fill);color:var(--ink)}
.pd-body{overflow-y:auto;flex:1}
.pd-foot{display:flex;align-items:center;gap:var(--s3);padding:var(--s4) var(--s6);border-top:1px solid var(--line-2);background:#FCFBF8}
.pd-foot .note{font-size:var(--t1);color:var(--soft);margin-inline-end:auto}
.pd-stage .btn{min-height:44px;border-radius:12px;padding:0 var(--s5);font-weight:700;border:1px solid transparent;display:inline-flex;align-items:center;justify-content:center;gap:var(--s2);cursor:pointer;font-family:inherit;font-size:inherit;transition:transform .15s ease-out,background .15s ease-out}
.pd-stage .btn:active{transform:scale(.98)}
.pd-stage .btn:disabled{opacity:.6;cursor:default}
.pd-stage .btn-pri{background:var(--navy);color:#fff}
.pd-stage .btn-pri:hover{background:#26215F}
.pd-stage .btn-ghost{background:#fff;border-color:var(--line);color:var(--mut)}
.pd-stage .btn-ghost:hover{color:var(--ink);border-color:#CFCBBE}
.pd-stage button:focus-visible,.pd-stage input:focus-visible,.pd-stage select:focus-visible{outline:2px solid var(--ind);outline-offset:2px}
.pd-stage .rows{padding:var(--s2) var(--s6) var(--s5)}
.pd-stage .grp{margin-top:var(--s5)}
.pd-stage .grp:first-child{margin-top:var(--s3)}
.pd-stage .grp h5{margin:0 0 var(--s2);font-size:var(--t1);font-weight:700;color:var(--soft);letter-spacing:.04em}
.pd-stage .list{border:1px solid var(--line);border-radius:14px;overflow:hidden}
.pd-stage .row{display:grid;grid-template-columns:150px 1fr auto;gap:var(--s4);align-items:center;min-height:58px;padding:var(--s2) var(--s4);border-top:1px solid var(--line-2)}
.pd-stage .list > :first-child{border-top:0}
.pd-stage .row .k{font-size:var(--t2);color:var(--mut)}
.pd-stage .row .v{font-weight:600;display:flex;align-items:center;gap:var(--s2);flex-wrap:wrap;min-width:0}
.pd-stage .row .v.empty{color:var(--soft);font-weight:400}
.pd-stage .row .act{display:flex;gap:var(--s2);align-items:center}
.pd-stage .row.edit{background:#FBFAFF;box-shadow:inset -3px 0 0 var(--ind);grid-template-columns:150px 1fr;align-items:start;padding-block:var(--s4)}
.pd-stage .row.edit .k{padding-top:12px;color:var(--ink);font-weight:700}
.pd-stage .row.edit .ed{display:flex;flex-direction:column;gap:var(--s3);min-width:0}
.pd-stage .row.edit .bar{display:flex;gap:var(--s2);justify-content:flex-start;flex-wrap:wrap}
.pd-stage .row.edit .btn{min-height:40px;padding:0 var(--s4);font-size:var(--t2)}
.pd-stage .row.edit input:not([type=checkbox]):not([type=radio]),.pd-stage .row.edit select{min-height:46px;border:1px solid #D9D5C9;border-radius:var(--r1);background:#fff;padding:0 var(--s3);font-family:inherit}
.pd-stage .row.edit input:focus,.pd-stage .row.edit select:focus{outline:none;border-color:var(--ind);box-shadow:0 0 0 3px var(--ind-50)}
.pd-stage .ebtn{border:1px solid var(--line);background:#fff;min-height:36px;padding:0 var(--s3);border-radius:9px;font-size:var(--t2);font-weight:600;color:var(--ink);cursor:pointer;font-family:inherit}
.pd-stage .ebtn:hover{border-color:#CFCBBE;background:var(--fill)}
.pd-stage .lock{display:inline-flex;align-items:center;gap:4px;font-size:var(--t1);color:var(--soft)}
.pd-stage .chip{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border-radius:99px;font-size:var(--t1);font-weight:700;white-space:nowrap}
.pd-stage .chip-ok{background:var(--ok-50);color:var(--ok)}
.pd-stage .saved{display:flex;align-items:center;gap:var(--s2);margin:var(--s4) var(--s6) 0;padding:var(--s2) var(--s3);background:var(--ok-50);color:var(--ok);border-radius:var(--r1);font-size:var(--t2);font-weight:600}
.pd-ok{display:flex;align-items:center;gap:4px;margin:0;font-size:var(--t2);color:var(--ok);font-weight:600}
.pd-err{font-size:var(--t2);color:#B42318;background:#FEF3F2;border:1px solid #FECDCA;border-radius:var(--r1);padding:var(--s2) var(--s3)}
.pd-namefix{padding:var(--s3) var(--s4);border-top:1px solid var(--line-2);background:var(--fill)}
.pd-del{margin-inline-start:auto;color:#A33}
@media (max-width:700px){
  .pd-stage{padding:0;align-items:stretch}
  .pd-modal{border-radius:var(--r2) var(--r2) 0 0;max-height:none;margin-top:var(--s5)}
  .pd-head{padding:var(--s4) var(--s4) var(--s3)}
  .pd-head h2{font-size:19px}
  .pd-foot{padding:var(--s3) var(--s4)}
  .pd-foot .note{display:none}
  .pd-stage .rows{padding:var(--s2) var(--s4) var(--s5)}
  .pd-stage .row{grid-template-columns:1fr auto;gap:2px var(--s3)}
  .pd-stage .row .k{grid-column:1;font-size:var(--t1)}
  .pd-stage .row .v{grid-column:1}
  .pd-stage .row .act{grid-column:2;grid-row:1 / span 2}
  .pd-stage .row.edit{grid-template-columns:1fr}
  .pd-stage .row.edit .k{padding-top:0}
  .pd-stage .saved{margin:var(--s3) var(--s4) 0}
}
@media (prefers-reduced-motion:reduce){.pd-stage *{transition:none!important}}
`
const MARRIED_STATUSES = ['נשואים']


// כתובות המחלקות בסעיף "צור קשר".
// ⚠️ igud אינה כאן: היא תיבת מענה אוטומטי שאיש אינו קורא בה, והצגתה
// כדרך ליצירת קשר הייתה שולחת אנשים להמתין לתשובה שלא תגיע.
const PORTAL_CONTACTS = [
  { label: 'משרד ראשי',       email: 'office@chasamsofer.info', color: '#64748b' },
  { label: 'גמ״ח הלוואות',    email: 'g@chasamsofer.info',      color: '#10b981' },
  { label: 'עזר יולדות',      email: 'y@chasamsofer.info',      color: '#ec4899' },
]


const LOAN_PURPOSES = [
  { value: 'נישואי הבן/הבת' },
  { value: 'שמחה משפחתית' },
  { value: 'הוצאה רפואית' },
  { value: 'חובות מנישואי הילדים' },
  // ⚠️ הנוסח הקצר ("רק לדירה ראשונה, בעת הרכישה בפועל") הותיר שתי שאלות
  // פתוחות שהגיעו כפניות למשרד: האם מותר להגיש לפני שיש עסקה, והאם דירה
  // להשקעה נחשבת. שתיהן נענות עכשיו מראש.
  { value: 'רכישת דירה', desc: 'שימו לב: ההלוואה לצורך רכישת דירה היא רק בעת תהליך הרכישה בפועל ולא לתוכנית עתידית, וכן רק דירה למגורים ולא להשקעה' },
  { value: 'אחר' },
]


const RECOVERY_HOMES_DEFAULT = ['אם וילד', 'טלזסטון', 'ביכורים']

// תוויות סוגי מסמכים (לפי המפתחות שהמזכירות מסמנת בצ'קליסט) — מקור אמת אחד
const DOC_LABELS: Record<string, string> = {
  // ת"ז והספח נדרשים כשני קבצים נפרדים — לא כצילום אחד משולב.
  id_husband:      'תעודת זהות — הבעל',
  id_husband_appx: 'ספח תעודת הזהות — הבעל',
  id_wife:         'תעודת זהות — האשה',
  id_wife_appx:    'ספח תעודת הזהות — האשה',
  id_child:        'תעודת זהות — ילד (כולל ספח מלא)',
  marriage_cert: 'תעודת נישואין',
  birth_cert:    'אישור לידה',
  address_proof: 'אישור כתובת מגורים',
  other:         'מסמך נוסף',
}

// איזו מחלקה (שער) עומדת מאחורי כל ?action= שבקישור. משמש לצמצום קישור
// הבדיקה (?preview=) למחלקה שהוא נועד לבדוק, כדי שלא יוצגו כל האפשרויות.
// ⚠️ 'docs' ו-'details' אינם כאן בכוונה — הם אינם הגשת בקשה למחלקה.
const ACTION_DEPARTMENT: Record<string, string | undefined> = {
  loan: 'gemach',
  birth: 'maternity',
  aid: 'financial_aid',
  holiday: 'holidays',
}

// ─── Shared helpers ───

// תאריך לידה לתצוגה — ריק כשאינו תקין.
//
// 🔴 `new Date("לא-תאריך")` **אינו זורק חריגה** — הוא מחזיר Invalid Date,
// ולכן try/catch סביבו לא נתפס לעולם ו-toLocaleDateString מדפיס למסך את
// המילים "Invalid Date". זה מה שהמשתמשים ראו בכרטיס הרישום המהיר.
//
// ⚠️ מוחזר null ולא המחרוזת הגולמית: ערך שאינו תאריך (מחרוזת ריקה, אפסים,
// טקסט מיובא) אינו מידע שיש להציג לנרשם — עדיף להשמיט את השורה כולה.
function fmtBirthDate(v?: string | null): string | null {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('he-IL')
}

// אותו ערך, בפורמט ש-<input type="date"> מקבל (YYYY-MM-DD).
//
// 🔴 ערך שאינו בפורמט הזה מפיל את רינדור השדה. זה מה שהקריס את המסך
// בבחירת "נשואים": תאריך הלידה של הילד הוזרם מהמאגר היישר לתוך הטופס,
// וכשהוא היה פגום (אותו ערך שהציג "Invalid Date") הדף כולו נשבר.
// ⚠️ המימוש עבר ל-lib/safeDateValue כדי שאותו סינון ישמש בכל מקום שמזרים
// תאריך מהמאגר לטופס — לא רק כאן. toISOString() הקודם גם הזיז יום אחורה
// בישראל (UTC+2/3); toSafeDateValue בונה מרכיבים מקומיים ושומר את היום.
function toDateInputValue(v?: string | null): string {
  return toSafeDateValue(v)
}

function Field({ label, required, children, hint }: {
  // ReactNode (ולא string) כדי שתווית תוכל להיות <EditableText> במצב עריכה
  label: React.ReactNode; required?: boolean; children: React.ReactNode; hint?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-slate-700">
        {label}{required && <span className="text-red-500 mr-1">*</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

// בחירת ההטבות שהיולדת מעוניינת בהן — כרטיס מזון ו/או בית החלמה.
// שני צ'ק-בוקסים גדולים ונוחים ללחיצה. אפשר לסמן אחד, את השני, או את שניהם.
function BenefitChoices({
  wantsFoodCard, wantsRecovery, onToggleFoodCard, onToggleRecovery,
}: {
  wantsFoodCard: boolean; wantsRecovery: boolean
  onToggleFoodCard: () => void; onToggleRecovery: () => void
}) {
  // תיבת סימון ברורה ומסודרת — לפי המוקאפ שאושר 22.11 (ChoiceTile)
  const opt = (checked: boolean, label: string, desc: string, onToggle: () => void) => (
    <ChoiceTile checked={checked} onClick={onToggle} label={label} desc={desc} />
  )
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {opt(wantsFoodCard, 'כרטיס מזון ליולדת', 'כרטיס טעון לרכישת מזון מוכן', onToggleFoodCard)}
      {opt(wantsRecovery, 'בית החלמה', 'שהייה והבראה בבית החלמה', onToggleRecovery)}
    </div>
  )
}

// בחירת מוקד איסוף הכרטיס — היולדת בוחרת מוקד אחד מראש בעת הגשת הבקשה, ורק
// שם היא תוכל לקבל את הכרטיס בהמשך. חובה כשנבחר "כרטיס מזון".
function CardCenterPicker({
  centers, value, onChange,
}: {
  centers: { id: string; name: string; city: string | null; address?: string | null; pickup_days?: string | null; pickup_hours?: string | null }[]
  value: string
  onChange: (id: string) => void
}) {
  return (
    <Field label="מוקד לאיסוף הכרטיס" required
      hint="הכרטיס יימסר רק במוקד שתבחרו — לא ניתן יהיה לקבלו במוקד אחר.">
      {centers.length === 0 ? (
        <p className="text-xs text-slate-400">טוען מוקדים...</p>
      ) : (
        <div className="flex flex-col gap-2">
          {centers.map(cn => {
            const place = [cn.address, cn.city].filter(Boolean).join(', ')
            const sched = [cn.pickup_days, cn.pickup_hours].filter(Boolean).join(' · ')
            return (
              <button key={cn.id} type="button"
                onClick={() => onChange(value === cn.id ? '' : cn.id)}
                className={`w-full text-right px-4 py-2.5 rounded-xl border text-sm transition-all duration-150 ${
                  value === cn.id
                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300 hover:bg-amber-50'
                }`}
              >
                <span className="block font-medium">{cn.name}</span>
                {(place || sched) && (
                  <span className="block text-xs opacity-80 mt-0.5">
                    {[place, sched].filter(Boolean).join(' · ')}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
      <p className="text-xs font-bold text-rose-600 mt-2 leading-relaxed">
        ⚠️ בשום אופן אין להגיע בימים או בשעות שאינם של המוקד שנבחר. הדבר גורם עוגמת נפש וטרחה
        למשפחות המוקדים הפותחים את ביתם וליבם עבורכם בהתנדבות!
      </p>
    </Field>
  )
}

// ComponentPropsWithRef ולא InputHTMLAttributes — כדי שאפשר יהיה להעביר ref
// (ב-React 19 ref הוא prop רגיל לרכיב פונקציה ועובר דרך ה-spread).
import TextInput from '@/components/ui/TextInput'

// ─────────────────────────────────────────────────────────────────────────────
// שם התינוק — אותיות עבריות בלבד.
//
// ⚠️ הוקלדו כאן ספרות וטקסט לועזי ("בן 2", "TBD", "בקרוב"), והערך הזה נשמר
// כשם התינוק בכל המסמכים, השוברים והמיילים היוצאים. הסינון נעשה בהקלדה
// עצמה ולא כאזהרה אחרי המעשה — כך פשוט אי אפשר להזין ספרה.
//
// מותרים בנוסף לאותיות: רווח, מקף, גרש וגרשיים — שכיחים בשמות אמיתיים
// ("בת-שבע", "שרה'לה"). האותיות הסופיות (ך ם ן ף ץ) כלולות בטווח.
// ─────────────────────────────────────────────────────────────────────────────
const NON_HEBREW_NAME_CHARS = /[^א-ת ׳״'"-]/g
function hebrewNameOnly(v: string): string {
  return v.replace(NON_HEBREW_NAME_CHARS, '')
}

// שדות תינוק בטופס הלידה (מין · שם אופציונלי · ת.ז/דרכון + אימות וכפילות).
// משמש גם ללידה רגילה (תינוק אחד) וגם ללידת תאומים (שני מופעים).
function BabyFields({
  title, accent = 'indigo', gender, name, idType, idNumber, noName, idError,
  onChange, setNoName, setIdError, onExistingChild, existingChildBirthDate = '', currentBeneficiaryId,
}: {
  title?: string
  accent?: 'indigo' | 'violet'
  gender: string
  name: string
  idType: string
  idNumber: string
  noName: boolean
  idError: string
  // מזהה המשפחה המחוברת — לחסימת ת"ז של ילד הרשום *במשפחה אחרת*
  currentBeneficiaryId?: string
  onChange: (field: 'baby_gender' | 'baby_name' | 'baby_id_type' | 'baby_id_number', value: string) => void
  setNoName: (v: boolean) => void
  setIdError: (msg: string) => void
  // מזוהה ילד שכבר רשום במשפחה — מדווח להורה את פרטיו (בעיקר תאריך הלידה,
  // ששמור ב-birthForm ולא כאן) ואת סטטוס "קיים". null = איפוס הזיהוי.
  onExistingChild?: (child: { birth_date: string; name: string; gender: string } | null) => void
  // תאריך הלידה של הילד הקיים שזוהה (מקור-האמת מוחזק בהורה). כשקיים —
  // מוצגת הודעת "כבר רשום במשפחה", ואם עברו 30 יום — אזהרה אדומה חוסמת.
  existingChildBirthDate?: string
}) {
  // שער ההנחיה לשדה השם: nameGate = החלונית פתוחה · nameAck = המשתמש אישר
  // שיש שם וניתן להקליד. עד האישור השדה לקריאה בלבד.
  const [nameGate, setNameGate] = useState(false)
  const [nameAck, setNameAck] = useState(false)
  // נדלק כשההקלדה כללה תו שאינו עברי — כדי שהסינון לא ייראה כמו מקלדת תקולה
  const [nameBadChar, setNameBadChar] = useState(false)
  // אישור השם שהוקלד. ⚠️ נשמר *הערך* שאושר ולא דגל בוליאני: שינוי השם אחרי
  // האישור מחייב אישור מחדש, אחרת אפשר לאשר "משה" ולשלוח בפועל "מ".
  const [confirmedName, setConfirmedName] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  // התראה כשמסמנים "עדיין אין שם" — לבקשת המנהל 22.11: חובה להשלים את השם
  // במערכת מיד אחרי שניתן.
  const [noNameAlert, setNoNameAlert] = useState(false)
  const nameInputRef = useRef<HTMLInputElement>(null)

  // ילד קיים זוהה במשפחה המחוברת → פרטיו (מין/שם/תאריך) נעולים לעריכה,
  // כי הם מגיעים מרישום המשפחה ואין לשנותם ידנית בבקשת הלידה.
  const lockedFromExisting = !!existingChildBirthDate
  // חלון ההגשה חלף? (30 יום מהלידה) — נגזר מתאריך הילד הקיים שזוהה.
  const birthWindowClosed = (() => {
    if (!existingChildBirthDate) return false
    const bd = new Date(existingChildBirthDate); bd.setHours(0, 0, 0, 0)
    if (isNaN(bd.getTime())) return false
    const today = new Date(); today.setHours(0, 0, 0, 0)
    return today.getTime() > bd.getTime() + MATERNITY_SUBMIT_DAYS * 86400000
  })()
  // בתאומים (title קיים) עוטפים כל תינוק במסגרת תוחמת עם כותרת בולטת בצבע משלו,
  // כדי שיהיה ברור לחלוטין איזה שדה שייך לאיזה ילד.
  const framed = !!title
  const theme = accent === 'violet'
    ? { border: 'border-violet-200', ring: 'bg-violet-50/40', head: 'bg-violet-100 text-violet-800' }
    : { border: 'border-indigo-200', ring: 'bg-indigo-50/40', head: 'bg-indigo-100 text-indigo-800' }
  return (
    <div className={`col-span-2 flex flex-col gap-4 ${framed ? `rounded-2xl border-2 ${theme.border} ${theme.ring} p-4` : ''}`}>
      {title && (
        <div className={`flex items-center gap-2 text-sm font-bold rounded-lg px-3 py-2 -mx-1 -mt-1 ${theme.head}`}>
          <Baby size={16} /> {title}
        </div>
      )}
      {/* תעודת הזהות ראשונה — הזנתה מזהה ילד קיים וממלאת אוטומטית מין/שם/תאריך.
          אינה מותנית ב-gender (בניגוד למין/שם) כדי שתהיה השדה הפותח. */}
      <Field label="תעודת זהות של הנולד/ת" required hint="עבור תושב חוץ יש לבחור דרכון">
          <div className="flex gap-2 mb-2">
            {[{ v: 'id', l: 'ת.ז ישראלית' }, { v: 'passport', l: 'דרכון' }].map(({ v, l }) => (
              <button key={v} type="button" onClick={() => onChange('baby_id_type', v)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition-all duration-150 ${idType === v ? 'bg-indigo-50 border-indigo-300 text-indigo-700 font-medium' : 'border-slate-200 text-slate-500 hover:border-slate-300'}`}>
                {l}
              </button>
            ))}
          </div>
          <TextInput value={idNumber}
            className={idError ? 'border-red-400 focus:ring-red-400' : ''}
            onChange={e => { const v = idType === 'id' ? e.target.value.replace(/\D/g, '').slice(0, 9) : e.target.value; onChange('baby_id_number', v); setIdError(''); onExistingChild?.(null) }}
            dir="ltr" inputMode={idType === 'id' ? 'numeric' : 'text'}
            maxLength={idType === 'id' ? 9 : undefined}
            placeholder={idType === 'id' ? 'מספר תעודת זהות (9 ספרות)' : 'מספר דרכון'} required
            onBlur={async () => {
              const val = idNumber.trim()
              if (!val) return
              // ת.ז ישראלית — בדיקת תקינות תחילה
              if (idType === 'id') {
                const digits = val.replace(/\D/g, '')
                if (digits.length < 9) return
                if (!validateIsraeliId(digits)) { setIdError(''); return }
              }
              // בדיקה מיידית — האם כבר רשום במערכת.
              // ⚠️ ילד שכבר רשום (foundAsChild) — לא חוסמים! להיפך: ההורים כבר
              // מילאו את פרטיו ברישום, ולכן ממלאים אוטומטית את המין והשם (חוויה
              // חלקה). רק ת"ז של *מוטב רשום* (found) — חוסמים (תינוק עם ת"ז מבוגר).
              try {
                const param = idType === 'id' ? `id=${encodeURIComponent(val)}` : `passport=${encodeURIComponent(val)}`
                const r = await fetch(`/api/portal/lookup?${param}`)
                const d = await r.json()
                if (d.found) { setIdError('תעודת זהות זו רשומה במערכת כמוטב — נא לבדוק את המספר'); return }
                // ⚠️ ת"ז של ילד הרשום ב*משפחה אחרת* (לא המחוברת) — חוסמים.
                // אי אפשר להגיש בקשת לידה על ילד ששייך למשפחה אחרת.
                // ⚠️ otherFamily מחושב בשרת מול הסשן (המזהה הפנימי כבר לא נחשף)
                if (d.foundAsChild && d.otherFamily && currentBeneficiaryId) {
                  onExistingChild?.(null)
                  setIdError('תעודת הזהות כבר רשומה במשפחה אחרת')
                  return
                }
                setIdError('')
                // מילוי אוטומטי מפרטי הילד הקיים (מין + שם), אם עדיין ריקים.
                // תאריך הלידה נשמר ב-birthForm (ברמת ההורה) ולכן מדווח דרך
                // onExistingChild — שם גם ננעל התאריך ותוצג הודעת "כבר רשום".
                if (d.foundAsChild && d.childData) {
                  const cd = d.childData
                  if (cd.gender && !gender) onChange('baby_gender', cd.gender)
                  if (cd.name && !name) onChange('baby_name', cd.name)
                  // ⚠️ תאריך הלידה מסונן לפני ההזרמה לטופס. ערך פגום מהמאגר
                  // הגיע קודם ישירות ל-HebrewDatePicker והפיל את הדף כולו.
                  onExistingChild?.({ birth_date: toSafeDateValue(cd.birth_date), name: cd.name ?? '', gender: cd.gender ?? '' })
                }
              } catch { /* תיתפס בעת השליחה */ }
              // ⚠️ בדיקה נוספת — האם כבר קיימת בקשת לידה *בתהליך* על אותו תינוק.
              // מתריע מיד בטופס, כדי שלא ימלא הכל ויידחה רק בהגשה. האכיפה עצמה
              // ב-birth-request; זו רק חוויית משתמש מוקדמת.
              try {
                const r = await fetch('/api/portal/birth-duplicate-check', {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id_number: val, id_type: idType }),
                })
                const d = await r.json()
                if (d.duplicate) setIdError(d.message || 'כבר הוגשה בקשת לידה על ילד/ה זה — הבקשה בתהליך.')
              } catch { /* תיתפס בעת השליחה */ }
            }} />
          {idError && <p className="flex items-center gap-1 text-xs text-red-600 mt-1.5"><AlertCircle size={13} /> {idError}</p>}
          {!idError && idType === 'id' && idNumber.replace(/\D/g, '').length >= 9 && !validateIsraeliId(idNumber) && (
            <p className="flex items-center gap-1 text-xs text-red-600 mt-1.5"><AlertCircle size={13} /> תעודת הזהות אינה תקינה</p>
          )}
          {/* ילד שכבר רשום במשפחה — פרטיו מולאו אוטומטית. אם חלף חלון ה-30 יום,
              אזהרה אדומה חוסמת; אחרת הודעת מידע כחולה. גובר על "ת"ז תקינה". */}
          {!idError && existingChildBirthDate && birthWindowClosed && (
            <p className="flex items-start gap-1.5 text-xs text-red-600 mt-1.5 font-medium">
              <AlertCircle size={14} className="mt-px flex-shrink-0" />
              <span>שימו לב — הילד כבר רשום במשפחה ונולד לפני יותר מ־{MATERNITY_SUBMIT_DAYS} יום. לא ניתן להגיש בקשת לידה לאחר {MATERNITY_SUBMIT_DAYS} יום מהלידה.</span>
            </p>
          )}
          {!idError && existingChildBirthDate && !birthWindowClosed && (
            <p className="flex items-start gap-1.5 text-xs text-blue-700 mt-1.5">
              <CheckCircle2 size={14} className="mt-px flex-shrink-0" />
              <span>הילד כבר רשום במשפחה — פרטיו (שם, מין ותאריך לידה) מולאו אוטומטית.</span>
            </p>
          )}
          {!idError && !existingChildBirthDate && idType === 'id' && idNumber.replace(/\D/g, '').length >= 9 && validateIsraeliId(idNumber) && (
            <p className="flex items-center gap-1 text-xs text-green-600 mt-1.5"><CheckCircle2 size={13} /> תעודת זהות תקינה</p>
          )}
      </Field>
      {/* מין הנולד/ת — אחרי הת"ז. מתמלא אוטומטית ו*ננעל* כשמזוהה ילד קיים
          (הפרטים באים מרישום המשפחה — אין לשנותם). */}
      <Field label="מין הנולד/ת" required>
        <div className="flex gap-2">
          {[{ v: 'male', l: 'בן' }, { v: 'female', l: 'בת' }].map(({ v, l }) => (
            <button key={v} type="button" disabled={lockedFromExisting}
              onClick={() => { if (!lockedFromExisting) onChange('baby_gender', v) }}
              className={`flex-1 py-2.5 rounded-lg border text-sm font-medium transition-all duration-150 ${
                gender === v ? GENDER_BTN_SEL[v] : GENDER_BTN_UNSEL
              } ${lockedFromExisting ? 'opacity-60 cursor-not-allowed' : ''}`}
            >{l}</button>
          ))}
        </div>
      </Field>
      {/* שם — מוצג אחרי בחירת/מילוי המין. אם אין עדיין שם — חובה לסמן את
          הכפתור "עדיין אין שם" (ולא לכתוב זאת בתוך השדה). */}
      {gender && (
        <Field label={gender === 'female' ? 'שם הנולדת' : 'שם הנולד'}>
          {/* ⚠️ שדה השם נעול עד שהמשתמש מאשר שקרא את ההנחיה. הסיבה: אנשים
              הקלידו "אין שם"/"עדיין לא" בתוך השדה במקום לסמן את הכפתור, והשם
              הזה נשמר כשם התינוק בכל המסמכים והמיילים. חלונית חוסמת לפני
              ההקלדה מונעת את זה מראש. */}
          <div className="relative">
            <TextInput value={name}
              ref={nameInputRef}
              disabled={noName || lockedFromExisting}
              readOnly={!nameAck && !noName && !lockedFromExisting}
              // ⚠️ האישור נדרש בסיום ההקלדה (blur) ולא בכל הקלדה — אחרת החלונית
              // הייתה קופצת על כל אות. שם שכבר אושר ולא שונה לא שואל שוב.
              onBlur={() => {
                const t = name.trim()
                if (t && t !== confirmedName && !noName && !lockedFromExisting && !nameGate) setConfirmOpen(true)
              }}
              onFocus={() => { if (!nameAck && !noName && !lockedFromExisting) setNameGate(true) }}
              onMouseDown={e => { if (!nameAck && !noName && !lockedFromExisting) { e.preventDefault(); setNameGate(true) } }}
              className={`${noName || lockedFromExisting ? 'opacity-60 cursor-not-allowed bg-slate-50' : ''} ${
                !nameAck && !noName && !lockedFromExisting ? 'cursor-pointer bg-slate-50' : ''
              }`}
              inputMode="text"
              onChange={e => {
                // סינון בהקלדה: ספרות ותווים לועזיים כלל לא נכנסים לשדה
                const raw = e.target.value
                const clean = hebrewNameOnly(raw)
                setNameBadChar(clean !== raw)
                onChange('baby_name', clean)
                if (noName) setNoName(false)
              }}
              placeholder={noName ? 'יושלם בהמשך' : (gender === 'female' ? 'שם הנולדת' : 'שם הנולד')} />
          </div>
          {nameBadChar && !noName && !lockedFromExisting && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs font-semibold text-red-600">
              <AlertCircle size={14} className="mt-px flex-shrink-0" />
              <span>בשם התינוק ניתן להקליד אותיות בעברית בלבד — ללא ספרות ואותיות לועזיות.</span>
            </p>
          )}
          {/* כפתור "עדיין אין שם" מוסתר כשהשם נעול (מגיע מרישום המשפחה) */}
          {!lockedFromExisting && (
          <div className="mt-2">
            <button type="button"
              onClick={() => { const next = !noName; setNoName(next); if (next) { onChange('baby_name', ''); setNoNameAlert(true) } }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 ${
                noName
                  ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                  : 'bg-white border-indigo-200 text-indigo-600 hover:bg-indigo-50 hover:border-indigo-300'
              }`}>
              {noName ? <CheckCircle2 size={14} /> : <Clock size={14} />}
              {noName ? 'יושלם בהמשך' : 'עדיין אין שם'}
            </button>
            {noName ? (
              <p className="mt-1.5 text-xs text-indigo-600">סומן — נזכיר לך להשלים את השם בכניסה הבאה לאזור האישי.</p>
            ) : (
              /* הנחיה מודגשת: אם אין שם — לסמן את הכפתור, לא לכתוב בשדה */
              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-xs text-amber-800">
                <AlertCircle size={14} className="mt-px flex-shrink-0 text-amber-600" />
                <span>אם עדיין אין שם לתינוק — <strong>חובה ללחוץ על הכפתור «עדיין אין שם»</strong>. אין לכתוב «אין שם» או כל טקסט אחר בתוך השדה.</span>
              </div>
            )}
          </div>
          )}

          {/* ─────────────────────────────────────────────────────────────────
              אישור השם שהוקלד — נפתחת בסיום ההקלדה ומציגה את השם כפי שנשמר.
              ⚠️ שגיאות כתיב בשם התינוק התגלו רק אחרי שהשובר והמסמכים כבר יצאו,
              ואז התיקון דורש הנפקה מחדש. הצגת השם בגדול, לפני ההגשה, היא
              ההזדמנות היחידה של ההורה לראות בדיוק מה נשמר.
              ───────────────────────────────────────────────────────────────── */}
          {confirmOpen && (
            <div className="fixed inset-0 z-[96] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl">
              <div className="bg-white rounded-2xl shadow-2xl border-2 border-indigo-200 w-full max-w-md overflow-hidden">
                <div className="bg-indigo-50 border-b-2 border-indigo-100 px-6 py-5 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-indigo-100 flex items-center justify-center mx-auto mb-3">
                    <Baby size={26} className="text-indigo-600" />
                  </div>
                  <h2 className="text-lg font-extrabold text-indigo-900">אישור שם {gender === 'female' ? 'הנולדת' : 'הנולד'}</h2>
                </div>
                <div className="p-6 flex flex-col gap-4">
                  <p className="text-center text-sm font-semibold text-slate-600">
                    האם שם {gender === 'female' ? 'התינוקת' : 'התינוק'} הוא:
                  </p>
                  <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50 px-4 py-5 text-center">
                    <span className="text-2xl font-extrabold text-indigo-900 break-words">{name.trim()}</span>
                  </div>
                  <p className="text-center text-xs text-slate-500 leading-relaxed">
                    השם יופיע כך בדיוק בכל המסמכים והשוברים. יש לוודא שאין שגיאת כתיב.
                  </p>
                  <button type="button"
                    onClick={() => { setConfirmedName(name.trim()); setConfirmOpen(false) }}
                    className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-green-500 to-green-600 hover:from-green-600 hover:to-green-700 text-white font-bold rounded-xl px-4 py-3.5 transition-all duration-150 text-base">
                    <CheckCircle2 size={18} /> כן, זה השם — לאישור לחץ כאן
                  </button>
                  <button type="button"
                    onClick={() => { setConfirmOpen(false); setTimeout(() => nameInputRef.current?.focus(), 0) }}
                    className="w-full flex items-center justify-center gap-2 border-2 border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold rounded-xl px-4 py-3 transition-colors text-sm">
                    <X size={16} /> לא — אני רוצה לתקן את השם
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* חלונית חוסמת — נפתחת בלחיצה על שדה השם, לפני שניתן להקליד */}
          {nameGate && (
            <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl"
              onClick={() => setNameGate(false)}>
              <div className="bg-white rounded-2xl shadow-2xl border-2 border-red-300 w-full max-w-md overflow-hidden"
                onClick={e => e.stopPropagation()}>
                <div className="bg-red-50 border-b-2 border-red-200 px-6 py-5 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-3">
                    <AlertCircle size={26} className="text-red-600" />
                  </div>
                  <h2 className="text-lg font-extrabold text-red-800">לפני מילוי שם {gender === 'female' ? 'הנולדת' : 'הנולד'}</h2>
                </div>
                <div className="p-6 flex flex-col gap-4">
                  <ul className="text-sm text-slate-700 leading-relaxed space-y-2.5">
                    <li className="flex gap-2">
                      <span className="font-bold text-red-700 flex-shrink-0">1.</span>
                      <span>יש למלא כאן את <span className="font-bold">שם {gender === 'female' ? 'הנולדת' : 'הנולד'} בלבד</span>.</span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-red-700 flex-shrink-0">2.</span>
                      <span>
                        אם טרם נערכה הברית ו/או טרם ניתן שם — <span className="font-bold">חובה לסמן את הכפתור «עדיין אין שם»</span>,
                        ואין למלא <span className="font-bold">דבר</span> בתוך השדה.
                      </span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-red-700 flex-shrink-0">3.</span>
                      <span>יש להקליד <span className="font-bold">אותיות בעברית בלבד</span> — ספרות ואותיות לועזיות אינן מתקבלות בשדה.</span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-red-700 flex-shrink-0">4.</span>
                      <span className="font-extrabold text-red-800">
                        כתיבת «עדיין אין שם», «יושלם בהמשך» או כל טקסט דומה בתוך השדה — בקשת הלידה תידחה לאלתר.
                      </span>
                    </li>
                  </ul>
                  <button type="button"
                    onClick={() => { setNoName(true); onChange('baby_name', ''); setNameGate(false); setNoNameAlert(true) }}
                    className="w-full flex items-center justify-center gap-2 border-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50 font-semibold rounded-xl px-4 py-3 transition-colors text-sm">
                    <Clock size={17} /> עדיין אין שם — סמן עבורי
                  </button>
                  <button type="button"
                    onClick={() => { setNameAck(true); setNameGate(false) }}
                    className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 text-white font-bold rounded-xl px-4 py-3.5 transition-all duration-150 text-base">
                    <CheckCircle2 size={18} /> הבנתי — יש שם, לחץ כאן למילוי
                  </button>
                </div>
              </div>
            </div>
          )}
          <CenterAlert open={noNameAlert} onClose={() => setNoNameAlert(false)}
            title="שימו לב!"
            text={`חובה להשלים את שם ${gender === 'female' ? 'התינוקת' : 'התינוק'} במערכת מיד אחרי שניתן השם.`} />
        </Field>
      )}
    </div>
  )
}

function SelectInput({ className = '', children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 bg-white shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)] focus:outline-none focus:ring-2 focus:ring-indigo-500/80 focus:border-indigo-400 focus:shadow-[0_0_0_4px_rgba(99,102,241,0.12)] transition-all duration-150 ${className}`}
      {...props}
    >
      {children}
    </select>
  )
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 text-sm text-red-700">
      <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
      <span>{message}</span>
    </div>
  )
}

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`bg-white rounded-2xl border border-slate-200/80 p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_12px_28px_-12px_rgba(15,23,42,0.12)] ${className}`}>
      {children}
    </div>
  )
}

// ─── Types ───

import { LineageBuilder, genStyle, type LineageNode, type LineageResult } from '@/components/lineage/LineageBuilder'

interface ChildEntry {
  name: string; id_number: string; gender: string; birth_date: string; marital_status: string
  // ת"ז או דרכון — בדיוק כמו בפרטי הנרשם ובן/בת הזוג. ילד שנולד בחו"ל או
  // שטרם הוצאה לו ת"ז ישראלית לא היה ניתן לרישום כלל בלי זה.
  id_doc_type?: 'id' | 'passport'
  // ילד שכבר רשום במערכת — ת"ז נעולה. שינוי ת"ז מנתק את הילד מבקשות הלידה
  // שלו, ולכן היא נקבעת פעם אחת בלבד בעת ההוספה.
  existing?: boolean
}
function emptyChild(): ChildEntry { return { name: '', id_number: '', gender: '', birth_date: '', marital_status: '', id_doc_type: 'id' } }
/** תווית שם הילד לפי המין שנבחר — "שם הילד" / "שם הילדה", ובלי בחירה "שם הילד/ה". */
function childNameLabel(gender: string) {
  return gender === 'male' ? 'שם הילד' : gender === 'female' ? 'שם הילדה' : 'שם הילד/ה'
}
/** האם התיעוד שהוזן לילד תקין — ת"ז ישראלית תקינה, או דרכון באורך סביר. */
function childIdValid(child: ChildEntry) {
  const raw = (child.id_number ?? '').trim()
  if (child.id_doc_type === 'passport') return raw.length >= 4
  return validateIsraeliId(raw.replace(/\D/g, ''))
}
// ⚠️ ילד נשוי *אמור* להופיע בשני מקומות — כמשפחה עצמאית וגם אצל הוריו.
// לכן קיום ת"ז במערכת אינו כפילות כשהוא מסומן נשוי. זהה לכלל שבשרת
// (public-register / update-details).
// ⚠️ isChildMarried המשותף ולא קבוצה מקומית: הצד הזה הכיר עברית בלבד,
// והמשרד שומר 'married' באנגלית — ילד שסומן נשוי בכרטסת נחסם בפורטל.
// ראו lib/childDuplicateMessage (מקור אחד ללקוח ולשני מסלולי השרת).
const CHILD_MARRIED = { has: (v: string) => isChildMarried(v) }
function childMarked(c: { marital_status?: string }) { return isChildMarried(c?.marital_status) }

function maritalFor(g: string) {
  if (g === 'male')   return [{ v: 'נשוי', l: 'נשוי' }, { v: 'לא נשוי', l: 'לא נשוי' }]
  if (g === 'female') return [{ v: 'נשואה', l: 'נשואה' }, { v: 'לא נשואה', l: 'לא נשואה' }]
  return []
}
function genderFromMarital(status: string): 'male' | 'female' | '' {
  if (['גרוש', 'אלמן'].includes(status)) return 'male'
  if (['גרושה', 'אלמנה'].includes(status)) return 'female'
  return ''
}

// ─── Lineage tree picker (full graphical) ───

const TP_NW = 160, TP_NH = 54, TP_HGAP = 44, TP_VGAP = 88, TP_PAD = 64
const TP_PAL = [
  { bg: 'linear-gradient(135deg,#7C3AED,#5B21B6)', ring: '#7C3AED', shadow: 'rgba(124,58,237,.35)', light: '#F5F0FF' },
  { bg: 'linear-gradient(135deg,#2563EB,#1E40AF)', ring: '#2563EB', shadow: 'rgba(37,99,235,.30)',   light: '#EFF6FF' },
  { bg: 'linear-gradient(135deg,#0891B2,#0E7490)', ring: '#0891B2', shadow: 'rgba(8,145,178,.30)',   light: '#F0F9FF' },
  { bg: 'linear-gradient(135deg,#059669,#047857)', ring: '#059669', shadow: 'rgba(5,150,105,.30)',   light: '#F0FDF4' },
  { bg: 'linear-gradient(135deg,#D97706,#B45309)', ring: '#D97706', shadow: 'rgba(217,119,6,.30)',   light: '#FFFBEB' },
  { bg: 'linear-gradient(135deg,#DB2777,#BE185D)', ring: '#DB2777', shadow: 'rgba(219,39,119,.30)', light: '#FDF2F8' },
]
const tpPal = (g: number) => TP_PAL[g % TP_PAL.length]

interface TPNode extends LineageNode { children: TPNode[] }
interface TPPos { node: TPNode; x: number; y: number; cx: number; cy: number }

function tpBuild(flat: LineageNode[]): TPNode[] {
  const map = new Map<string, TPNode>()
  flat.forEach(n => map.set(n.id, { ...n, children: [] }))
  const roots: TPNode[] = []
  flat.forEach(n => {
    const nd = map.get(n.id)!
    if (n.parent_id && map.has(n.parent_id)) map.get(n.parent_id)!.children.push(nd)
    else roots.push(nd)
  })
  return roots
}
function tpW(n: TPNode): number { return n.children.length ? n.children.reduce((s, c) => s + tpW(c), 0) : TP_NW + TP_HGAP }
function tpLayout(roots: TPNode[]): TPPos[] {
  const res: TPPos[] = []
  function place(n: TPNode, x: number, y: number) {
    const sw = tpW(n), cx = x + sw / 2
    res.push({ node: n, x: cx - TP_NW / 2, y, cx, cy: y + TP_NH / 2 })
    let cx2 = x; n.children.forEach(c => { place(c, cx2, y + TP_NH + TP_VGAP); cx2 += tpW(c) })
  }
  let sx = TP_PAD; roots.forEach(r => { place(r, sx, TP_PAD); sx += tpW(r) })
  return res
}
function tpSize(pos: TPPos[]) {
  if (!pos.length) return { w: 800, h: 400 }
  return { w: Math.max(...pos.map(p => p.x + TP_NW)) + TP_PAD, h: Math.max(...pos.map(p => p.y + TP_NH)) + TP_PAD }
}
function tpEdges(pos: TPPos[]) {
  const byId = new Map(pos.map(p => [p.node.id, p]))
  return pos.flatMap(p => p.node.children.map(c => { const cp = byId.get(c.id); return cp ? { from: p, to: cp } : null }).filter(Boolean) as { from: TPPos; to: TPPos }[])
}
function buildPath(nodeId: string, all: LineageNode[]): string[] {
  const map = new Map(all.map(n => [n.id, n])); const path: string[] = []
  let cur = map.get(nodeId)
  while (cur) { path.unshift(cur.name); cur = cur.parent_id ? map.get(cur.parent_id) : undefined }
  return path
}

// קשרי בן/חתן המוגדרים בעץ הניהול, מיושרים לנתיב (אינדקס 0 = השורש, ללא קשר)
function buildPathRelations(nodeId: string, all: LineageNode[]): ('son' | 'son_in_law' | null)[] {
  const map = new Map(all.map(n => [n.id, n])); const rels: ('son' | 'son_in_law' | null)[] = []
  let cur = map.get(nodeId)
  while (cur) { rels.unshift(cur.relation ?? null); cur = cur.parent_id ? map.get(cur.parent_id) : undefined }
  return rels
}

function LineageTreePicker({ initialNodeId, onSelect }: { initialNodeId?: string; onSelect: (id: string, path: string[], relations: ('son' | 'son_in_law' | null)[]) => void }) {
  const [allNodes, setAllNodes] = useState<LineageNode[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string>(initialNodeId ?? '')
  const [zoom, setZoom] = useState(0.65)
  const [q, setQ] = useState('')
  const canvasRef = useRef<HTMLDivElement>(null)
  const didCenter = useRef(false)
  const dragRef = useRef<{ sx: number; sy: number; slx: number; sly: number } | null>(null)
  const zoomAnchor = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null)

  useEffect(() => {
    // ⚠️ מאושרים בלבד — סדר הייחוס אינו נבנה על רשומה שטרם נבדקה.
    fetch('/api/lineage?all=1').then(r => r.json()).then(d => {
      const raw = (d.nodes ?? []).filter((n: LineageNode) => (n.status ?? 'verified') === 'verified')
      const minGen = raw.length ? Math.min(...raw.map((n: LineageNode) => n.generation)) : 0
      const nodes = raw.map((n: LineageNode) => ({ ...n, generation: n.generation - minGen }))
      setAllNodes(nodes)
      if (initialNodeId && nodes.length > 0) { const p = buildPath(initialNodeId, nodes); if (p.length) onSelect(initialNodeId, p, buildPathRelations(initialNodeId, nodes)) }
    }).catch(() => {}).finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const el = canvasRef.current; if (!el) return
    const handler = (e: WheelEvent) => {
      e.preventDefault(); e.stopPropagation()
      setZoom(prev => {
        const next = Math.min(2.5, Math.max(0.5, +(prev - e.deltaY * 0.0015).toFixed(3)))
        if (next === prev) return prev
        const r = el.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top
        zoomAnchor.current = { px: (el.scrollLeft + ox) / prev, py: (el.scrollTop + oy) / prev, ox, oy }
        return next
      })
    }
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [loading])

  useLayoutEffect(() => {
    const el = canvasRef.current, a = zoomAnchor.current; if (!el || !a) return
    el.scrollLeft = a.px * zoom - a.ox; el.scrollTop = a.py * zoom - a.oy; zoomAnchor.current = null
  }, [zoom])

  useEffect(() => {
    const el = canvasRef.current; if (!el) return
    const onDown = (e: MouseEvent) => { if (e.button !== 0) return; dragRef.current = { sx: e.clientX, sy: e.clientY, slx: el.scrollLeft, sly: el.scrollTop }; el.style.cursor = 'grabbing' }
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return
      const dx = e.clientX - dragRef.current.sx, dy = e.clientY - dragRef.current.sy
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) { e.preventDefault(); el.scrollLeft = dragRef.current.slx - dx; el.scrollTop = dragRef.current.sly - dy }
    }
    const onUp = () => { dragRef.current = null; el.style.cursor = 'grab' }
    el.addEventListener('mousedown', onDown); window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp)
    return () => { el.removeEventListener('mousedown', onDown); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
  }, [loading])

  const positions = useMemo(() => tpLayout(tpBuild(allNodes)), [allNodes])
  const edges = useMemo(() => tpEdges(positions), [positions])
  const { w, h } = useMemo(() => tpSize(positions), [positions])
  const nodeById = useMemo(() => new Map(allNodes.map(n => [n.id, n])), [allNodes])
  const branch = useMemo(() => {
    const s = new Set<string>(); if (!selected) return s
    const map = new Map(allNodes.map(n => [n.id, n])); let cur = map.get(selected); let g = 0
    while (cur && g < 60) { s.add(cur.id); cur = cur.parent_id ? map.get(cur.parent_id) : undefined; g++ }
    return s
  }, [selected, allNodes])
  const results = useMemo(() => { const lq = q.trim().toLowerCase(); if (!lq) return []; return allNodes.filter(n => n.name.toLowerCase().includes(lq)).slice(0, 8) }, [q, allNodes])

  useEffect(() => {
    if (!positions.length || didCenter.current) return
    const el = canvasRef.current; if (!el) return
    didCenter.current = true
    requestAnimationFrame(() => { if (!canvasRef.current) return; const sc = (w * zoom - canvasRef.current.clientWidth) / 2; if (sc > 0) canvasRef.current.scrollLeft = sc })
  }, [positions.length, w, zoom])

  function scrollTo(nodeId: string) {
    const pos = positions.find(p => p.node.id === nodeId); if (!pos || !canvasRef.current) return
    const el = canvasRef.current
    el.scrollTo({ left: Math.max(0, pos.cx * zoom - el.clientWidth / 2), top: Math.max(0, pos.y * zoom - el.clientHeight / 3), behavior: 'smooth' })
  }
  function pick(nodeId: string) { setSelected(nodeId); onSelect(nodeId, buildPath(nodeId, allNodes), buildPathRelations(nodeId, allNodes)); setQ(''); setTimeout(() => scrollTo(nodeId), 50) }

  if (loading) return <div className="flex items-center gap-2 py-4 text-indigo-600"><Loader2 size={16} className="animate-spin" /><span className="text-sm">טוען עץ דורות...</span></div>
  if (!allNodes.length) return <div className="py-4 text-center text-slate-400 text-sm">לא נמצאו נתוני שושלת</div>

  return (
    <div style={{ direction: 'rtl' }}>
      {/* search + zoom */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ position: 'relative', flex: 1, maxWidth: 240 }}>
          <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש שם בשושלת..."
            style={{ width: '100%', height: 30, borderRadius: 8, border: '1px solid #E2E8F0', padding: '0 10px', fontSize: 12, color: '#334155', outline: 'none', direction: 'rtl', fontFamily: 'inherit', background: '#fff', boxSizing: 'border-box' }} />
          {results.length > 0 && (
            <div style={{ position: 'absolute', top: 34, right: 0, left: 0, background: '#fff', border: '1px solid #E2E8F0', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 50, overflow: 'hidden', maxHeight: 240, overflowY: 'auto' }}>
              {results.map(n => { const par = n.parent_id ? nodeById.get(n.parent_id) : null; return (
                <button key={n.id} type="button" onClick={() => pick(n.id)} style={{ display: 'block', width: '100%', textAlign: 'right', padding: '7px 11px', border: 'none', borderBottom: '1px solid #F1F5F9', background: '#fff', cursor: 'pointer', direction: 'rtl', fontFamily: 'inherit' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B' }}>{n.name}</div>
                  <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 1 }}>דור {n.generation + 1}{par ? ` · ${par.name}` : ''}</div>
                </button>
              )})}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button type="button" onClick={() => setZoom(z => Math.min(2.5, z + 0.1))} style={{ width: 26, height: 26, borderRadius: 7, border: '1px solid #E2E8F0', background: '#fff', fontSize: 15, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6366F1', fontWeight: 700 }}>+</button>
          <button type="button" onClick={() => { setZoom(0.65); didCenter.current = false }} style={{ height: 26, borderRadius: 7, border: '1px solid #E2E8F0', background: '#fff', fontSize: 10, cursor: 'pointer', padding: '0 7px', color: '#64748B', fontWeight: 600 }}>{Math.round(zoom * 100)}%</button>
          <button type="button" onClick={() => setZoom(z => Math.max(0.5, z - 0.1))} style={{ width: 26, height: 26, borderRadius: 7, border: '1px solid #E2E8F0', background: '#fff', fontSize: 15, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6366F1', fontWeight: 700 }}>−</button>
        </div>
      </div>

      {/* canvas */}
      <div ref={canvasRef} dir="ltr" style={{ overflow: 'auto', overflowAnchor: 'none', borderRadius: 14, background: 'linear-gradient(180deg,#FCFCFF 0%,#F7F5FF 100%)', border: '1px solid #E8E0F5', height: 380, cursor: 'grab' }}>
        <div style={{ position: 'relative', width: w * zoom, height: (h + 60) * zoom, minWidth: '100%' }}>
          <svg style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 1 }} width={w * zoom} height={(h + 60) * zoom}>
            {edges.map((e, i) => {
              const x1 = e.from.cx * zoom, y1 = (e.from.y + TP_NH) * zoom, x2 = e.to.cx * zoom, y2 = e.to.y * zoom, mid = (y1 + y2) / 2
              const col = tpPal(e.from.node.generation).ring
              const isPath = selected && branch.has(e.from.node.id) && branch.has(e.to.node.id)
              return (<g key={i}>
                <path d={`M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`} fill="none" stroke="#fff" strokeWidth={isPath ? 7 : 4} strokeLinecap="round" opacity={selected && !isPath ? 0.1 : 0.9} />
                <path d={`M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`} fill="none" stroke={col} strokeWidth={isPath ? 3.5 : 2} strokeLinecap="round" opacity={selected && !isPath ? 0.08 : 0.85} />
              </g>)
            })}
          </svg>
          {positions.map(pos => {
            const isSel = selected === pos.node.id
            const isDim = selected ? !branch.has(pos.node.id) : false
            const p = tpPal(pos.node.generation)
            // אותו עיקרון כמו בניהול: בן = צבע הדור המלא · חתן = אותו גוון, כהה יותר
            const relOverlay = pos.node.relation === 'son_in_law'
              ? 'linear-gradient(rgba(0,0,0,0.30),rgba(0,0,0,0.30)), '
              : ''
            return (
              <div key={pos.node.id} onClick={() => pick(pos.node.id)}
                style={{ position: 'absolute', left: pos.x * zoom, top: pos.y * zoom, width: TP_NW * zoom, height: TP_NH * zoom, borderRadius: 14 * zoom, background: relOverlay + p.bg, boxShadow: isSel ? `0 0 0 3px #fff, 0 0 0 5px ${p.ring}, 0 10px 28px ${p.shadow}` : `0 4px 16px ${p.shadow}`, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transform: isSel ? 'scale(1.07)' : 'scale(1)', transition: 'all .2s', opacity: isDim ? 0.22 : 1, zIndex: isSel ? 20 : 2, userSelect: 'none' }}>
                <div style={{ position: 'absolute', top: -9 * zoom, right: 5 * zoom, background: '#fff', color: p.ring, fontSize: Math.max(8, 9 * zoom), fontWeight: 800, width: 19 * zoom, height: 19 * zoom, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1.5px solid ${p.ring}` }}>{pos.node.generation + 1}</div>
                {isSel && <div style={{ position: 'absolute', top: -9 * zoom, left: 5 * zoom, width: 19 * zoom, height: 19 * zoom, borderRadius: '50%', background: '#22C55E', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 25 }}><Check size={10 * zoom} color="#fff" strokeWidth={3} /></div>}
                {/* תווית בן/חתן */}
                {pos.node.relation && (
                  <div style={{ position: 'absolute', bottom: -8 * zoom, right: 5 * zoom, background: pos.node.relation === 'son' ? '#DBEAFE' : '#FEF3C7', color: pos.node.relation === 'son' ? '#1E40AF' : '#92400E', fontSize: Math.max(7, 8 * zoom), fontWeight: 800, padding: `${0.5 * zoom}px ${6 * zoom}px`, borderRadius: 20, border: `1px solid ${pos.node.relation === 'son' ? '#93C5FD' : '#FCD34D'}` }}>{pos.node.relation === 'son' ? 'בן' : 'חתן'}</div>
                )}
                <span style={{ color: '#fff', fontWeight: 700, fontSize: Math.max(9, (pos.node.name.length > 12 ? 10 : 12) * zoom), textAlign: 'center', direction: 'rtl', padding: `0 ${10 * zoom}px`, lineHeight: 1.3, maxWidth: (TP_NW - 14) * zoom, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as const }}>{pos.node.name}</span>
              </div>
            )
          })}
        </div>
      </div>
      {selected && <p className="text-xs text-indigo-600 font-medium mt-2">נבחר: {allNodes.find(n => n.id === selected)?.name}</p>}
    </div>
  )
}


// ─── Israeli ID validation ───

function validateIsraeliId(raw: string): boolean {
  const id = raw.replace(/\D/g, '').padStart(9, '0')
  if (id.length !== 9) return false
  // ת"ז של כולה אפסים (000000000) עוברת לוהן (sum=0) אך אינה תקינה — חוסמים במפורש,
  // בדיוק כמו ב-lib/validation.ts (הבדיקה בשרת). בלי זה הטופס הציג "ת.ז תקינה" ל-000000000.
  if (/^0+$/.test(id)) return false
  let sum = 0
  for (let i = 0; i < 9; i++) {
    let v = parseInt(id[i]) * (i % 2 === 0 ? 1 : 2)
    if (v > 9) v -= 9
    sum += v
  }
  return sum % 10 === 0
}

function validatePhone(p: string): boolean {
  const d = p.replace(/\D/g, '')
  return d.length === 10 && d.startsWith('05')
}

// ─────────────────────────────────────────────────────────────────────────────
// קו נייח — 9 ספרות עם קידומת אזורית. מותר **רק** ב"טלפון נוסף".
//
// ⚠️ הטלפון הראשי וטלפון בן/בת הזוג נשארים ניידים בלבד: דרכם יוצאים SMS
// וצינתוקים, ונייח שנשמר שם היה משתיק את שניהם בלי שהמשפחה תדע.
//
// 🔴 למה בכל זאת מאפשרים: יש משפחות שיש להן קו בית בלבד. עד כה הן לא יכלו
// להשלים רישום, כי כל שדות הטלפון דרשו 05. הכניסה למערכת כבר תומכת בנייח
// (הקוד מוקרא בשיחה, לא ב-SMS) — רק הטופס חסם.
//
// ⚠️ מותאם ל-lib/validation.ts. שינוי כאן מחייב שינוי שם.
// ─────────────────────────────────────────────────────────────────────────────
function validateLandline(p: string): boolean {
  const d = p.replace(/\D/g, '')
  return d.length === 9 && /^0[234789]$/.test(d.slice(0, 2))
}

/** נייד או נייח — לשדה "טלפון נוסף" בלבד. */
function validatePhoneOrLandline(p: string): boolean {
  return validatePhone(p) || validateLandline(p)
}

function validateEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim())
}

// ─── Widow Portal Component ───

const WIDOW_REQUEST_TYPES = [
  { value: 'financial', label: 'קרן סיוע כספי', icon: '', desc: 'מענק או הלוואה לסיוע כלכלי' },
  { value: 'food',      label: 'סיוע במזון / שוברים', icon: '', desc: 'חבילות מזון ושוברי קנייה' },
  { value: 'general',   label: 'בקשת עזרה כללית', icon: '', desc: 'פנייה חופשית לצוות' },
] as const

function WidowPortal({ beneficiary, onBack }: { beneficiary: FoundBeneficiary; onBack: () => void }) {
  const [tab, setTab] = useState<'children' | 'requests'>('requests')
  const [showForm, setShowForm] = useState(false)
  const [reqType, setReqType] = useState<string>('')
  const [reqDesc, setReqDesc] = useState('')
  const [reqAmount, setReqAmount] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')

  const children = (beneficiary as FoundBeneficiary & { children?: unknown[] }).children ?? []
  const name = [beneficiary.family_name, beneficiary.full_name].filter(Boolean).join(' ')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!reqType) { setError('בחר סוג בקשה'); return }
    setSubmitting(true); setError('')
    try {
      // ⚠️ קוד הבדיקה נקרא מהכתובת ולא מ-prop: WidowPortal הוא רכיב נפרד,
      // והשרשור של prop דרך כל שרשרת הרכיבים היה רועש מהערך שהוא נושא.
      const pv = new URLSearchParams(window.location.search).get('preview')
      const res = await fetch(`/api/portal/widow-request${pv ? `?preview=${encodeURIComponent(pv)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, request_type: reqType, description: reqDesc, amount: reqAmount ? Number(reqAmount) : undefined }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בשליחה'); return }
      setSubmitted(true); setShowForm(false); setReqType(''); setReqDesc(''); setReqAmount('')
    } catch { setError('שגיאת רשת') }
    setSubmitting(false)
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-center gap-3 mb-1">
        <button type="button" onClick={onBack} className="text-slate-400 hover:text-slate-600">
          <ArrowRight size={20} />
        </button>
        <div>
          <h2 className="font-bold text-slate-900 text-lg">שלום, {name}</h2>
          <p className="text-xs text-slate-500">אגף אלמנות ויתומים — אזור אישי</p>
        </div>
      </div>

      {submitted && (
        <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-green-800 text-sm">
          <Check size={16} className="text-green-600 flex-shrink-0" />
          הבקשה נשלחה בהצלחה. הצוות יחזור אליך בהקדם.
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-slate-100 rounded-xl p-1">
        {[{ key: 'requests', label: 'בקשות' }, { key: 'children', label: 'ילדים' }].map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key as typeof tab)}
            className={`flex-1 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
              tab === t.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Requests tab */}
      {tab === 'requests' && (
        <div className="flex flex-col gap-3">
          {!showForm && (
            <button
              onClick={() => setShowForm(true)}
              className="w-full py-3 rounded-xl bg-indigo-600 text-white font-medium text-sm hover:bg-indigo-700 transition-all duration-150 flex items-center justify-center gap-2"
            >
              <Plus size={16} /> הגש בקשה חדשה
            </button>
          )}

          {showForm && (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4 bg-white rounded-2xl border border-slate-200 p-5">
              <h3 className="font-semibold text-slate-800">בקשה חדשה</h3>

              <div className="grid grid-cols-1 gap-2">
                {WIDOW_REQUEST_TYPES.map(t => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setReqType(t.value)}
                    className={`flex items-center gap-3 p-3 rounded-xl border text-right transition-all duration-150 ${
                      reqType === t.value
                        ? 'border-indigo-400 bg-indigo-50'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-800">{t.label}</p>
                      <p className="text-xs text-slate-500">{t.desc}</p>
                    </div>
                  </button>
                ))}
              </div>

              {reqType === 'financial' && (
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-slate-600">סכום מבוקש (₪)</label>
                  <input
                    type="number"
                    value={reqAmount}
                    onChange={e => setReqAmount(e.target.value)}
                    placeholder="לדוגמה: 1500"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-slate-600">פרטים נוספים</label>
                <textarea
                  value={reqDesc}
                  onChange={e => setReqDesc(e.target.value)}
                  placeholder="תאר את הבקשה בקצרה..."
                  rows={3}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />
              </div>

              {error && <p className="text-xs text-red-500">{error}</p>}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition-all duration-150"
                >
                  {submitting ? 'שולח...' : 'שלח בקשה'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowForm(false); setError('') }}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-600 hover:bg-slate-50 transition-all duration-150"
                >
                  ביטול
                </button>
              </div>
            </form>
          )}

          <div className="bg-slate-50 rounded-xl p-4 text-center text-sm text-slate-500">
            כל הבקשות נבדקות על ידי צוות העמותה. נחזור אליך בהקדם.
          </div>
        </div>
      )}

      {/* Children tab */}
      {tab === 'children' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {children.length === 0 ? (
            <p className="text-center text-slate-400 py-8 text-sm">אין ילדים רשומים</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {(children as Array<{ name?: string; birth_date?: string; gender?: string }>).map((c, i) => (
                <li key={i} className="flex items-center gap-3 px-4 py-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${c.gender === 'female' ? 'bg-pink-100 text-pink-700' : 'bg-blue-100 text-blue-700'}`}>
                    {c.gender === 'female' ? 'בת' : 'בן'}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-slate-800">{c.name || 'ללא שם'}</p>
                    {c.birth_date && <p className="text-xs text-slate-500">{c.birth_date}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Main page ───

// ─────────────────────────────────────────────────────────────────────────────
// מסך הכניסה (id-lookup) — גרסה א׳ · מלוטש מהמוקאפ שאושר.
// הכול תחת .hp-root כדי לא לדלוף לשאר המסכים.
// ─────────────────────────────────────────────────────────────────────────────
const HP_CSS = `
.hp-root{--bg:#F6F5F1;--surface:#FFFFFF;--ink:#111A36;--ink-2:#4A5270;--ink-3:#7C8299;--line:#E6E3DA;--line-2:#D9D5CA;--act:#3E3BC4;--act-2:#2F2BA8;--gold:#B8913A;--gold-soft:#FBF4E2;--gold-ink:#7A5A14;--ok:#1F7A55;--r1:12px;--r2:22px;--t1:13px;--t2:15px;--t3:17px;--t5:30px;--t6:40px;--ease:cubic-bezier(.2,.8,.2,1);background:var(--bg);color:var(--ink);position:relative;overflow:hidden;isolation:isolate;-webkit-font-smoothing:antialiased}
.hp-root .hp-halo{position:absolute;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(42rem 30rem at 85% -5%,rgba(110,106,235,.16),transparent 70%),radial-gradient(38rem 30rem at 0% 105%,rgba(240,190,120,.22),transparent 70%),radial-gradient(30rem 22rem at 10% 20%,rgba(150,200,235,.10),transparent 70%)}
.hp-root .hp-halo::after{content:"";position:absolute;inset:0;opacity:.035;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
.hp-root>header{border-bottom:1px solid rgba(17,26,54,.06);background:rgba(255,255,255,.55);backdrop-filter:blur(12px) saturate(1.2);box-shadow:none}
.hp-root>header>div{max-width:none;padding:16px 32px}
.hp-root>header h1{font-size:var(--t3);font-weight:700;color:var(--ink)}
.hp-root>header img{width:40px;height:40px}
.hp-root .hp-main{flex:1;display:flex;align-items:center;justify-content:center;padding:56px 24px 64px;width:100%}
.hp-root .hp-col{width:100%;max-width:448px}
.hp-root .hp-head{text-align:center;margin-bottom:32px}
.hp-root .hp-seal{width:96px;height:96px;margin:0 auto 20px;border-radius:50%;padding:6px;background:#fff;box-shadow:0 0 0 1px rgba(184,145,58,.35),0 0 0 7px rgba(255,255,255,.7),0 0 0 8px rgba(184,145,58,.18),0 18px 36px -16px rgba(17,26,54,.35)}
.hp-root .hp-seal img{width:100%;height:100%;object-fit:contain;display:block}
.hp-root .hp-eyebrow{font-size:var(--t1);font-weight:600;letter-spacing:.04em;color:var(--gold-ink)}
.hp-root .hp-h1{font-size:var(--t6);font-weight:800;letter-spacing:-.01em;line-height:1.15;margin:6px 0 10px;text-wrap:balance;color:var(--ink)}
.hp-root .hp-sub{color:var(--ink-2);font-size:var(--t3)}
.hp-root .hp-card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r2);padding:32px;box-shadow:0 1px 0 rgba(255,255,255,.8) inset,0 1px 2px rgba(17,26,54,.04),0 24px 48px -24px rgba(40,38,120,.18)}
.hp-root .hp-notice{text-wrap:balance;display:flex;gap:10px;align-items:flex-start;background:var(--gold-soft);border:1px solid #EEDDB0;color:var(--gold-ink);border-radius:var(--r1);padding:12px 14px;font-size:var(--t1);font-weight:600;line-height:1.5;margin-bottom:24px}
.hp-root .hp-notice svg{flex:none;margin-top:2px}
.hp-root .hp-seg{display:grid;grid-template-columns:1fr 1fr;background:#F0EEE8;border-radius:999px;padding:4px;gap:4px;position:relative}
.hp-root .hp-seg button{border:0;background:transparent;border-radius:999px;min-height:44px;font-weight:600;font-size:var(--t2);color:var(--ink-2);cursor:pointer;position:relative;z-index:1;transition:color .2s var(--ease);font-family:inherit}
.hp-root .hp-seg button[aria-selected=true]{color:var(--ink)}
.hp-root .hp-pill{position:absolute;top:4px;bottom:4px;inset-inline-start:4px;width:calc(50% - 6px);background:#fff;border-radius:999px;box-shadow:0 1px 2px rgba(17,26,54,.08),0 4px 12px -4px rgba(17,26,54,.12);transition:transform .25s var(--ease)}
.hp-root .hp-seg[data-v=passport] .hp-pill{transform:translateX(calc(-100% - 4px))}
.hp-root .hp-lbl{display:flex;justify-content:space-between;align-items:baseline;font-weight:600;font-size:var(--t2);margin:24px 0 8px}
.hp-root .hp-lbl small{font-weight:500;color:var(--ink-3);font-size:var(--t1);font-variant-numeric:tabular-nums}
.hp-root .hp-req{color:#C2410C;margin-inline-start:2px}
.hp-root .hp-inp{width:100%;height:58px;border:1px solid var(--line-2);border-radius:14px;background:#FCFCFA;text-align:center;font-size:22px;font-weight:600;font-family:inherit;font-variant-numeric:tabular-nums;direction:ltr;padding:0 16px;transition:border-color .15s,box-shadow .15s,background .15s;color:var(--ink)}
.hp-root .hp-inp.hp-num{letter-spacing:.32em}
.hp-root .hp-inp.hp-pass{letter-spacing:.08em}
.hp-root .hp-inp::placeholder{color:#C3C6D2;font-weight:500}
.hp-root .hp-inp:hover{border-color:#C8C3B6}
.hp-root .hp-inp:focus{outline:0;border-color:var(--act);background:#fff;box-shadow:0 0 0 4px rgba(62,59,196,.12)}
.hp-root .hp-hint{font-size:var(--t1);color:var(--ink-3);margin-top:8px}
.hp-root .hp-err{margin-top:16px}
.hp-root .hp-go{width:100%;min-height:56px;margin-top:24px;border:0;border-radius:14px;cursor:pointer;color:#fff;font-weight:700;font-size:var(--t3);font-family:inherit;display:flex;align-items:center;justify-content:center;gap:10px;background:linear-gradient(180deg,#4A47D2,var(--act-2));box-shadow:0 1px 0 rgba(255,255,255,.25) inset,0 10px 24px -10px rgba(47,43,168,.55);transition:transform .15s var(--ease),box-shadow .2s,filter .2s}
.hp-root .hp-go:hover{filter:brightness(1.06);box-shadow:0 1px 0 rgba(255,255,255,.25) inset,0 14px 28px -10px rgba(47,43,168,.6)}
.hp-root .hp-go:active{transform:scale(.985)}
.hp-root .hp-go:disabled{opacity:.7;cursor:default}
.hp-root .hp-go svg{transition:transform .2s var(--ease)}
.hp-root .hp-go:hover svg{transform:translateX(-3px)}
.hp-root .hp-trust{display:flex;justify-content:center;align-items:center;gap:6px;color:var(--ink-3);font-size:var(--t1);margin-top:20px}
.hp-root .hp-trust svg{color:var(--ok)}
.hp-root .hp-next{text-align:center;margin-top:16px;font-size:var(--t1);color:var(--ink-3)}
.hp-root .hp-next p{margin:0 0 8px}
.hp-root .hp-next a{display:inline-block;padding:10px 16px;border:1px solid var(--line-2);border-radius:12px;color:var(--act-2);font-weight:600;text-decoration:none;background:#fff}
.hp-root .hp-next a:hover{border-color:var(--act)}
.hp-root .hp-flow{flex-direction:column;gap:20px}
.hp-root .hp-flow>*{width:100%;max-width:448px}
.hp-root .hp-flow button svg{flex:none}
.hp-root .hp-flow{font-family:inherit}
.hp-root .hp-flow h2{color:var(--ink);letter-spacing:-.01em}
.hp-root .hp-flow>div>.text-center:first-child>div:first-child{width:96px;height:96px;margin:0 auto 20px;border-radius:50%;padding:6px;background:#fff;box-shadow:0 0 0 1px rgba(184,145,58,.35),0 0 0 7px rgba(255,255,255,.7),0 0 0 8px rgba(184,145,58,.18),0 18px 36px -16px rgba(17,26,54,.35)}
.hp-root .hp-flow>div>.text-center:first-child h2{font-size:var(--t5);font-weight:800;line-height:1.15}
.hp-root .hp-flow .rounded-2xl.bg-white{border:1px solid var(--line);border-radius:var(--r2);padding:32px;box-shadow:0 1px 0 rgba(255,255,255,.8) inset,0 1px 2px rgba(17,26,54,.04),0 24px 48px -24px rgba(40,38,120,.18)}
.hp-root .hp-flow button[class*="bg-gradient-to-b"]{width:100%;min-height:56px;border:0;border-radius:14px;font-size:var(--t3);font-weight:700;color:#fff;background:linear-gradient(180deg,#4A47D2,var(--act-2));box-shadow:0 1px 0 rgba(255,255,255,.25) inset,0 10px 24px -10px rgba(47,43,168,.55);transform:none}
.hp-root .hp-flow button[class*="bg-gradient-to-b"]:hover{filter:brightness(1.06);transform:none}
.hp-root .hp-flow button[class*="bg-gradient-to-b"]:disabled{opacity:.7}
.hp-root .hp-flow button.hp-sec{background:#fff;color:var(--act-2);border:1px solid var(--line-2);box-shadow:none;min-height:50px;font-size:var(--t2);font-weight:600;filter:none}
.hp-root .hp-flow button.hp-sec:hover{background:#F6F5FF;border-color:var(--act);filter:none}
.hp-root .hp-flow button[class*="border-indigo-200"]{border-color:var(--line-2);color:var(--act-2);border-radius:14px;min-height:50px;background:#fff}
.hp-root .hp-flow button[class*="border-indigo-200"]:hover{background:#F6F5FF;border-color:var(--act)}
.hp-root .hp-flow input{border-color:var(--line-2);border-radius:14px;background:#FCFCFA;min-height:52px}
.hp-root .hp-flow input:focus{outline:0;border-color:var(--act);background:#fff;box-shadow:0 0 0 4px rgba(62,59,196,.12)}
.hp-root .hp-flow .bg-indigo-100{background:#EEF0FF}
.hp-root .hp-flow .text-indigo-600,.hp-root .hp-flow .text-indigo-800{color:var(--act-2)}
.hp-root .hp-flow .bg-amber-50{background:var(--gold-soft);border-color:#EEDDB0}
.hp-root .hp-flow .text-amber-700,.hp-root .hp-flow .text-amber-800{color:var(--gold-ink)}
.hp-root>footer{background:transparent;border-top:1px solid rgba(17,26,54,.06);padding:20px}
.hp-root>footer p,.hp-root>footer a{font-size:var(--t1);color:var(--ink-3)}
.hp-root>footer a{color:var(--ink);font-weight:700}
.hp-root :focus-visible{outline:2px solid var(--act);outline-offset:3px}
@media (max-width:520px){
.hp-root>header>div{padding:12px 16px}
.hp-root>header h1{font-size:var(--t2)}
.hp-root>header img{width:34px;height:34px}
.hp-root .hp-main{padding:32px 16px 40px;align-items:flex-start}
.hp-root .hp-card{padding:20px;border-radius:20px}
.hp-root .hp-h1{font-size:var(--t5)}
.hp-root .hp-sub{font-size:var(--t2)}
.hp-root .hp-seal{width:80px;height:80px}
.hp-root .hp-inp{font-size:20px}
}
@media (prefers-reduced-motion:reduce){.hp-root *{transition:none!important;animation:none!important}}
`

export default function PublicPortalPage({ texts, editMode, onTextChange, forceStep }: {
  texts?: PublicTexts
  /** מצב עריכה חיה — נדלק רק כשמנהל פותח את האתר דרך /edit. */
  editMode?: boolean
  onTextChange?: (key: string, value: string) => void
  /** דילוג ישיר למסך מסוים — לתצוגה מקדימה ב-/edit בלי להזין ת"ז אמיתית. */
  forceStep?: Step
}) {
  // t(key) — הנוסח האפקטיבי: מה שנערך ב-/edit, ובהיעדרו ברירת המחדל שבקוד.
  const t = useCallback((key: string) => textOf(texts, key), [texts])

  const [step, setStep] = useState<Step>(forceStep ?? 'id-lookup')
  // ב-/edit הבורר מחליף מסך ישירות, בלי לעבור את זרימת הזיהוי האמיתית.
  useEffect(() => { if (forceStep) setStep(forceStep) }, [forceStep])
  const [idInput, setIdInput] = useState('')
  const [docType, setDocType] = useState<'id' | 'passport'>('id')
  const [regDocType, setRegDocType] = useState<'id' | 'passport'>('id')
  const [spouseDocType, setSpouseDocType] = useState<'id' | 'passport'>('id')
  const [loading, setLoading] = useState(false)
  const [error, setErrorRaw] = useState('')
  // כל setError בקובץ עובר דרך כאן: הנוסח שבקוד מתורגם לנוסח הערוך ב-/edit
  // (אם קיים). כך 127 מקומות הקריאה נשארים כפי שהם, בלי סיכון של עריכה ידנית.
  const setError = useCallback(
    (msg: string) => setErrorRaw(msg ? errorText(texts, msg) : msg),
    [texts],
  )
  const [beneficiary, setBeneficiary] = useState<FoundBeneficiary | null>(null)
  // שערי המחלקות (פתוח/סגור) — נטענים פעם אחת; חוסמים כפתורי בקשה של מחלקות סגורות.
  // ⚠️ holidays נכלל בברירת המחדל, בהתאמה ל-DEFAULT_GATES בשרת. בלעדיו הערך
  // undefined עד שהשערים נטענים, והשורה של חלוקת החגים לא הייתה מוצגת כלל
  // אם הבקשה נכשלת — כלומר ערוץ פתוח היה נעלם בשקט.
  // ⚠️ ברירת מחדל *סגור* (false) עד שהשערים נטענים מהשרת: בקשת המנהל היא
  // ששום מחלקה סגורה לא תופיע — עדיף להסתיר לרגע מלהבהב מחלקה סגורה כפתוחה.
  // אם ה-fetch נכשל, נשארים מוסתרים (בטוח) עד רענון.
  const [deptGates, setDeptGates] = useState<Record<string, boolean>>({ maternity: false, gemach: false, financial_aid: false, widows: false, holidays: false })
  // האם השערים כבר נטענו מהשרת. משמש כדי לא "לנקות" כוונת deep-link (?action=)
  // לפני שידוע מצב המחלקה — אחרת קישור לגיטימי למחלקה פתוחה היה מפוספס בזמן
  // שברירת המחדל עדיין סגורה.
  const [gatesLoaded, setGatesLoaded] = useState(false)
  // ⚠️ "הקפאה זמנית": מחלקה סגורה שנקבעה לה הודעת סגירה בהגדרות ממשיכה להופיע
  // באזור האישי, ולחיצה עליה פותחת חלונית עם ההודעה (כמו "הרישום סגור" בחגים).
  // מחלקה סגורה בלי הודעה — מוסתרת כמו קודם.
  const [closedMessages, setClosedMessages] = useState<Record<string, string>>({})
  const [deptClosedNotice, setDeptClosedNotice] = useState<{ title: string; text: string } | null>(null)
  // ⚠️ קוד תצוגה מוקדמת (?preview=) — נשלח לשרת, והוא מחזיר את השערים כאילו
  // המחלקות פתוחות. כך אפשר לעבור על הזרימה של מחלקה סגורה מקצה לקצה לפני
  // הפתיחה לציבור, בלי לפתוח אותה לכל מי שנכנס לאתר באותן דקות.
  // נקרא פעם אחת מ-window.location כדי לא לחייב Suspense של useSearchParams.
  const [previewCode, setPreviewCode] = useState('')
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('preview') ?? ''
    setPreviewCode(code)
    // ⚠️ קישור בדיקה מצומצם למחלקה אחת. קודם ?preview= פתח *את כל* המחלקות,
    // ולכן קישור הבדיקה של הגמ"ח הציב מול הבודק גם יולדות וסיוע רפואי — כל
    // האפשרויות, במקום זו שהוא בא לבדוק. המחלקה נגזרת מה-?action= שבקישור,
    // כך שאין פרמטר נוסף לתחזק והקישור מצמצם את עצמו למה שהוא פותח.
    const scope = ACTION_DEPARTMENT[params.get('action') ?? '']
    const qs = new URLSearchParams()
    if (code) qs.set('preview', code)
    if (code && scope) qs.set('only', scope)
    const url = qs.size ? `/api/portal/department-gates?${qs}` : '/api/portal/department-gates'
    fetch(url).then(r => r.json())
      .then(d => {
        if (d.gates) setDeptGates(d.gates)
        if (d.closedMessages) setClosedMessages(d.closedMessages)
      })
      .catch(() => {})
      .finally(() => setGatesLoaded(true))
  }, [])
  // בודק אם מחלקה פתוחה; אם סגורה — חוסם בשקט (מחזיר false) בלי להזכיר את
  // המחלקה כלל. ⚠️ בקשת המנהל: מחלקה סגורה לא מוזכרת בשום מקום. הקוראים
  // מטפלים ב-false ע"י חזרה/הישארות באזור האישי הרגיל (בלי טופס, בלי מודל).
  // ה-label נשמר בחתימה לתאימות הקריאות הקיימות אך אינו מוצג.
  const gateAllows = (dept: string, _label?: string): boolean => !!deptGates[dept]
  const [childMatch, setChildMatch] = useState<ChildMatchData | null>(null)
  // רישום כילד רשום — השיוך נקבע אוטומטית מההורה
  const [childParentLineage, setChildParentLineage] = useState<ParentLineage | null>(null)
  // נתוני הילד ברישום מהיר — ימולאו לבעל/אשה לפי המין רק אחרי בחירת מצב משפחתי
  const [childSelf, setChildSelf] = useState<ChildMatchData['childData'] | null>(null)
  const [requestType, setRequestType] = useState<'birth' | 'loan' | 'financial_aid' | null>(null)
  const [pendingConfirmed, setPendingConfirmed] = useState(false)

  // ── אימות כניסה לפורטל: סיסמה + "שכחתי סיסמה"/הגדרת סיסמה ראשונה ──
  const [pendingAuth, setPendingAuth] = useState<{ idType: 'id' | 'passport'; id: string } | null>(null)
  const [authMode, setAuthMode] = useState<'login' | 'reset'>('login')
  // מסך פתיחה לאחר זיהוי ת"ז: 'intro' = "כבר נרשמתם" + אפשרויות מייל; 'login' = הזנת סיסמה/קוד להגשת בקשה
  const [authView, setAuthView] = useState<'intro' | 'login'>('intro')
  // חלונית "נדרשת השלמת מסמכים" — קופצת מיד בכניסה למשפחה בסטטוס docs_pending.
  // ⚠️ עד כה החסימה הוצגה כשורת שגיאה קטנה בלבד, והמשתמש לא הבין למה
  // "ההגשה לא עובדת". החלונית מסבירה ומפנה ישירות להעלאת המסמכים.
  // מאיזו מחלקה הגיע הקישור (?action=). נשמר לכל אורך הכניסה כדי שבאזור
  // האישי תוצג *רק* הבקשה של אותה מחלקה — לכל מחלקה יש קישור משלה, ואין
  // סיבה להציג למי שהגיע לבקשת לידה גם הלוואה וסיוע.
  const [arrivedFor, setArrivedFor] = useState<'birth' | 'loan' | 'aid' | 'docs' | 'details' | 'holiday' | null>(null)
  // ⚠️ קישור רישום עם תוקף (?invite=). מסיר את חסימת הסגירה לחלוקה אחת, ואינו
  // מחליף את הזיהוי — המשפחה עדיין מתחברת בת"ז + קוד ונרשמת כעצמה.
  const [inviteToken, setInviteToken] = useState<string | null>(null)
  const [docsGateModal, setDocsGateModal] = useState(false)
  // בקשת הלוואה פתוחה — חוסמת הגשת בקשה נוספת עד לקבלת החלטה.
  // ⚠️ תצוגה בלבד; האכיפה בשרת (loan-request מחזיר 409). המסך רק חוסך
  // למשתמש למלא טופס שלם ורק אז לגלות שהוא נדחה.
  // ⚠️ פרטי הבקשה הפתוחה במלואם — לא רק ההודעה. המבקש צריך לראות *מה*
  // הוא הגיש (סכום, תשלומים, תאריך, סטטוס) בלי להתקשר למשרד כדי לברר.
  const [openLoanNotice, setOpenLoanNotice] = useState<{
    message: string
    since?: string
    status?: string
    amount?: number | null
    approvedAmount?: number | null
    installments?: number | null
    monthlyPayment?: number | null
    purpose?: string | null
  } | null>(null)
  const [openLoanModal, setOpenLoanModal] = useState(false)
  // 🔴 האם בדיקת ההלוואה הפתוחה כבר חזרה מהשרת.
  //
  // ⚠️ בלי הדגל הזה כניסה מקישור המייל (?action=loan) הייתה פותחת את טופס
  // ההגשה למי שכבר יש לו בקשה בתהליך: ה-deep-link רץ ברגע שהאזור האישי
  // נטען, בעוד בדיקת ההלוואה עדיין באוויר — ולכן openLoanNotice היה null
  // ונראה כאילו אין בקשה פתוחה. עכשיו ה-deep-link ממתין לתשובה.
  const [openLoanLoaded, setOpenLoanLoaded] = useState(false)
  // טיוטה שממתינה לטופס אישור רב — נשמרה כשהמבקש הוריד את הטופס.
  // ⚠️ כשהיא קיימת, הטופס נפתח *נעול*: רק העלאת הטופס החתום, בלי עריכה
  // של הסכום או המטרה — אחרת הפרטים היו משתנים אחרי שהרב כבר חתם עליהם.
  const [rabbiDraft, setRabbiDraft] = useState<{ loanId: string; amount: number | null; since?: string } | null>(null)
  const [rabbiSavedModal, setRabbiSavedModal] = useState(false)
  // חלונית הצגת הטופס — נשארת בתוך הכרטסת ולא נפתחת ככרטיסייה חדשה.
  const [rabbiFormView, setRabbiFormView] = useState<string | null>(null)
  const [rabbiFormFile, setRabbiFormFile] = useState<File | null>(null)
  const [rabbiDownloading, setRabbiDownloading] = useState(false)
  // 🔴 חלונית ההנחיות שלפני טופס בקשת ההלוואה.
  //
  // ⚠️ מוצגת *לפני* המילוי ולא אחריו: המבקש צריך לדעת מראש שעליו
  // להצטייד בצילום ת"ז ובטופס אישור רב חתום, ולהוריד את הטופס לפני
  // שהוא מתחיל למלא. קודם הוא גילה זאת רק בסוף, ונדרש לחזור בכניסה
  // נפרדת — ורבים לא חזרו.
  const [loanIntroModal, setLoanIntroModal] = useState(false)

  // בקשת תיקון סדר הדורות — ראו lib/lineageFixRequest.
  const [lineageFixOpen, setLineageFixOpen] = useState(false)
  const [lineageFixText, setLineageFixText] = useState('')
  const [lineageFixSending, setLineageFixSending] = useState(false)
  const [lineageFixErr, setLineageFixErr] = useState('')
  const [lineageFixDone, setLineageFixDone] = useState(false)
  /** האם התיקון נקלט בפועל, או נשאר לטיפול ידני (טקסט חופשי / עמימות). */
  const [lineageFixApplied, setLineageFixApplied] = useState(false)
  // 🔴 שרשרת הדורות שנבנתה בעורך שבאזור האישי.
  // ⚠️ נפרד מ-fixLineageResult (תיקון שהמשרד דרש, בזרימת המסמכים): שני
  // המסלולים יכולים להיות פתוחים בו-זמנית, ומצב משותף היה מערבב ביניהם.
  const [portalFixLineage, setPortalFixLineage] = useState<LineageResult | null>(null)
  const docsGateShown = useRef(false)
  const [authPassword, setAuthPassword] = useState('')
  const [authPassword2, setAuthPassword2] = useState('')
  const [authCode, setAuthCode] = useState('')
  const [authEmailHint, setAuthEmailHint] = useState('')
  // דגל דחייה + הסיבה, מזוהים כבר בשלב הזיהוי — להצגת מסך הדחייה במסך ה-intro.
  const [authRejected, setAuthRejected] = useState(false)
  const [authRejectReason, setAuthRejectReason] = useState('')
  const [authCodeSent, setAuthCodeSent] = useState(false)
  const [authIsSetup, setAuthIsSetup] = useState(false)
  // כניסה עם קוד בשיחה טלפונית (צינתוק המרכזיה)
  const [phoneStep, setPhoneStep] = useState<'' | 'choose' | 'code'>('')
  const [authPhones, setAuthPhones] = useState<{ index: number; hint: string }[]>([])
  const [authPhoneHint, setAuthPhoneHint] = useState('')
  // כניסה עם קוד זמני למייל: '' = מסך בחירה (מייל/טלפון); 'code' = הזנת הקוד שנשלח למייל
  const [emailStep, setEmailStep] = useState<'' | 'code'>('')
  // ספירה לאחור עד שמותר לבקש קוד כניסה חדש. המספר מגיע מהשרת (cooldown
  // בהצלחה, retryAfter בחסימה) — כאן רק סופרים אותו לאחור.
  const [codeCooldown, setCodeCooldown] = useState(0)

  // סטטוס הבקשות נשלח למייל הרשום (במקום הצגתן בפורטל — שמירה על פרטיות)
  const [statusSending, setStatusSending] = useState(false)
  const [statusSentTo, setStatusSentTo] = useState<string | null>(null)
  const [statusErr, setStatusErr] = useState('')
  // גוף זיהוי לבקשות מייל: לפי סשן (אחרי כניסה) או לפי ת"ז (לפני כניסה — נשלח רק לרשום)
  const authIdentity = useCallback(() => {
    if (beneficiary?.id) return { beneficiary_id: beneficiary.id }
    if (pendingAuth) return { idType: pendingAuth.idType, id: pendingAuth.id }
    return null
  }, [beneficiary?.id, pendingAuth])

  const sendStatusEmail = useCallback(async () => {
    const ident = authIdentity()
    if (!ident) return
    setStatusSending(true); setStatusErr('')
    try {
      const res = await fetch('/api/portal/request-status-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ident),
      })
      const d = await res.json()
      if (res.ok) setStatusSentTo(d.email || 'המייל הרשום במערכת')
      else setStatusErr(d.error || 'שליחת המייל נכשלה')
    } catch { setStatusErr('שגיאת רשת. נסה שוב.') }
    setStatusSending(false)
  }, [authIdentity])

  // שליחת מייל "רשימת הטבות וקישורי בקשות" מהאיגוד
  const [benefitsSending, setBenefitsSending] = useState(false)
  const [benefitsSentTo, setBenefitsSentTo] = useState<string | null>(null)
  const [benefitsErr, setBenefitsErr] = useState('')
  const sendBenefitsLink = useCallback(async () => {
    const ident = authIdentity()
    if (!ident) return
    setBenefitsSending(true); setBenefitsErr('')
    try {
      const res = await fetch('/api/portal/send-benefits-link', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ident),
      })
      const d = await res.json()
      if (res.ok) setBenefitsSentTo(d.email || 'המייל הרשום במערכת')
      else setBenefitsErr(d.error || 'שליחת המייל נכשלה')
    } catch { setBenefitsErr('שגיאת רשת. נסה שוב.') }
    setBenefitsSending(false)
  }, [authIdentity])

  // תזכורת השלמת שם הילד — לידות שסומנו עם מין אך ללא שם
  const [pendingNames, setPendingNames] = useState<{ id: string; baby_gender: string | null; birth_date: string | null }[]>([])
  const [nameInput, setNameInput] = useState('')
  const [savingName, setSavingName] = useState(false)
  useEffect(() => {
    if (step !== 'dashboard' || !beneficiary?.id) return
    fetch(`/api/portal/baby-name?beneficiary_id=${beneficiary.id}`)
      .then(r => r.json()).then(d => setPendingNames(d.pending ?? [])).catch(() => {})
  }, [step, beneficiary?.id])
  const saveBabyName = async () => {
    const m = pendingNames[0]
    if (!m || !nameInput.trim() || !beneficiary?.id) return
    setSavingName(true)
    try {
      const res = await fetch('/api/portal/baby-name', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, maternity_id: m.id, baby_name: nameInput.trim() }),
      })
      if (res.ok) { setPendingNames(prev => prev.slice(1)); setNameInput('') }
    } finally { setSavingName(false) }
  }

  const [showRegSuccess, setShowRegSuccess] = useState(false)
  const [regSuccessDetails, setRegSuccessDetails] = useState<{ name: string; idNumber: string; phone: string; email: string } | null>(null)

  // Registration form
  const [regForm, setRegForm] = useState({
    id_number: '', full_name: '', family_name: '', phone: '', phone2: '',
    email: '', address: '', city: '', birth_date: '', gender: '',
    marital_status: '', spouse_name: '', spouse_id_number: '', spouse_phone: '', spouse_birth_date: '',
    community_affiliation: '',
    children_count: '0', notes: '',
  })
  // רישום מהיר של ילד — מילוי הפרטים לבעל/אשה לפי המין, אחרי בחירת מצב משפחתי
  useEffect(() => {
    if (!childSelf || !regForm.marital_status) return
    const married = regForm.marital_status === 'נשואים'
    // ⚠️ מסונן לפני ההזרמה לטופס — ראה toDateInputValue.
    const childBirth = toDateInputValue(childSelf.birth_date)
    if (married && childSelf.gender === 'female') {
      setRegForm(f => ({ ...f, spouse_name: childSelf.name, spouse_id_number: childSelf.id_number, spouse_birth_date: childBirth, gender: 'female', full_name: '', id_number: '', birth_date: '' }))
    } else {
      setRegForm(f => ({ ...f, full_name: childSelf.name, id_number: childSelf.id_number, birth_date: childBirth, gender: childSelf.gender, spouse_name: '', spouse_id_number: '', spouse_birth_date: '' }))
    }

  }, [childSelf, regForm.marital_status])
  const [lineageResult, setLineageResult] = useState<LineageResult>({ valid: false, nodeId: null, ancestors: [], selfRelation: null, selfIsExisting: false })
  // מעגל תיקונים: תיקון עץ דורות מהאזור האישי — תוצאת המבורר + מצב שליחה
  const [fixLineageResult, setFixLineageResult] = useState<LineageResult>({ valid: false, nodeId: null, ancestors: [], selfRelation: null, selfIsExisting: false })
  const [fixLineageSubmitting, setFixLineageSubmitting] = useState(false)
  const [lineageNodeId, setLineageNodeId] = useState('')
  const [lineagePath, setLineagePath] = useState<string[]>([])
  const [manualLineage, setManualLineage] = useState<string[]>([])
  // הצהרת ייחוס (חובה בטופס הציבורי לפני בחירת סדר הדורות) + סימון בן/חתן לכל דור
  const [lineageDeclared, setLineageDeclared] = useState(false)
  const [declModalOpen, setDeclModalOpen] = useState(false)
  // קשרי בן/חתן שהנרשם מסמן — רק לדורות שהוא מציע (ידני / הוא עצמו)
  const [lineageRelations, setLineageRelations] = useState<Record<string, 'son' | 'son_in_law'>>({})
  // קשרי בן/חתן של הנתיב המאומת — מגיעים אוטומטית מהגדרת העץ בניהול
  const [pathRelations, setPathRelations] = useState<('son' | 'son_in_law' | null)[]>([])
  // Suggest new lineage node
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [suggestName, setSuggestName] = useState('')
  const [suggestParentId, setSuggestParentId] = useState('')
  const [suggestRelation, setSuggestRelation] = useState<'son' | 'son_in_law' | ''>('')
  const [suggestSubmitting, setSuggestSubmitting] = useState(false)
  const [suggestError, setSuggestError] = useState('')
  const [allLineageNodes, setAllLineageNodes] = useState<{ id: string; name: string; generation: number }[]>([])
  const [children, setChildren] = useState<ChildEntry[]>([])
  const [editingChildIdx, setEditingChildIdx] = useState<number | null>(null)
  const [idFieldError, setIdFieldError] = useState('')
  const [spouseIdError, setSpouseIdError] = useState('')
  const [spousePhoneError, setSpousePhoneError] = useState('')
  const [childIdErrors, setChildIdErrors] = useState<Record<number, string>>({})
  const [phoneError, setPhoneError] = useState('')
  const [emailError, setEmailError] = useState('')

  // אסימוני אימות מייל/טלפון (רישום)
  const [regEmailToken, setRegEmailToken] = useState<string | null>(null)
  const [regPhoneToken, setRegPhoneToken] = useState<string | null>(null)
  // אסימוני אימות לטלפון האשה והטלפון הנוסף (רב-אימות ברישום)
  const [regSpousePhoneToken, setRegSpousePhoneToken] = useState<string | null>(null)
  const [regPhone2Token, setRegPhone2Token] = useState<string | null>(null)
  // שדות אישור לטלפונים — בשימוש רק כשאימות הטלפון בשיחה כבוי
  const [phoneConfirm, setPhoneConfirm] = useState({ phone: '', spouse_phone: '', phone2: '' })
  // אסימוני אימות מייל/טלפון (עריכת פרטים בדשבורד)
  const [editEmailToken, setEditEmailToken] = useState<string | null>(null)
  const [editPhoneToken, setEditPhoneToken] = useState<string | null>(null)
  const [editSpousePhoneToken, setEditSpousePhoneToken] = useState<string | null>(null)
  const [editPhone2Token, setEditPhone2Token] = useState<string | null>(null)
  const [declaredReg, setDeclaredReg] = useState(false)
  // חתימה דיגיטלית — נלכדת בחלונית כשמסמנים את ההצהרה, ונשמרת בכרטסת הצאצא
  const [regSignature, setRegSignature] = useState<string>('')
  const [sigModalOpen, setSigModalOpen] = useState(false)
  // הטבות שהתקבלו בעבר מאיגוד הצאצאים
  const [pastBenefits, setPastBenefits] = useState({
    // none = "לא קיבלתי הטבות בעבר". בלעדי — סימונו מנקה את כל השאר.
    none: false,
    recovery_home: false, food_card: false, holiday_grant: false, catering: false,
    tishrei_5786: false, pesach_5786: false, shavuot_5786: false,
    loan: false, loan_amount: '', other: false, other_details: '', notes: '',
    update_topics: [] as string[],
  })
  const [regSuccess, setRegSuccess] = useState(false)

  // Docs upload (for pending users)
  const [existingDocs, setExistingDocs] = useState<Record<string, { url: string; name: string }>>({})
  const [docFiles, setDocFiles] = useState<Record<string, File | null>>({})

  // ⚠️ אזהרת "החלפת מסמך קיים" הוסרה.
  //
  // היא נבנתה כדי למנוע מחיקה בטעות, אבל בפועל הופיעה דווקא כשהמערכת
  // *ביקשה* מהמבקש להעלות מסמכים מחדש — כלומר בדיוק כשההחלפה מכוונת.
  // הודעת "המסמך הקיים יימחק לצמיתות" באמצע השלמת מסמכים נדרשים היא
  // רעש שמפחיד את הפונה בלי שיש מה להחליט.
  //
  // ⚠️ המחיקה עצמה נשארת בשרת (upload-docs): העלאה חדשה מחליפה את
  // הקודמת. זו התנהגות מכוונת, רק בלי לשאול.
  const setDocFile = (key: string, f: File | null) => {
    setDocFiles(prev => ({ ...prev, [key]: f }))
    // בחירת קובץ ראשי מאפסת קבצים נוספים שנבחרו קודם לאותה קטגוריה
    if (!f) setExtraDocs(prev => ({ ...prev, [key]: [] }))
  }

  // 🔴 קבצים *נוספים* לאותה קטגוריה — נשמרים בנפרד מהקובץ הראשי.
  //
  // ⚠️ ת"ז אינה תמיד קובץ אחד: ספח מרובה עמודים, צילום קדמי ואחורי, או
  // מסמך שנסרק לשניים. עד כה כל בחירה חדשה דרסה את הקודמת, ולכן מסמכים
  // נשלחו חסרים — הפונה נאלץ לבחור איזה עמוד "שווה יותר".
  //
  // ⚠️ מבנה נפרד ולא מערך אחד: הקובץ הראשי הוא מה שמחליף את הקיים, בעוד
  // הנוספים תמיד מצטרפים. ערבובם היה מחייב לדעת מי מהם "הראשון".
  const [extraDocs, setExtraDocs] = useState<Record<string, File[]>>({})

  const addExtraDoc = (key: string, f: File) =>
    setExtraDocs(prev => ({ ...prev, [key]: [...(prev[key] ?? []), f] }))

  const removeExtraDoc = (key: string, i: number) =>
    setExtraDocs(prev => ({ ...prev, [key]: (prev[key] ?? []).filter((_, j) => j !== i) }))
  const { docTypes: dynDocTypes } = useDocTypes()
  // תווית מסמך: עדיפות לתוויות המתארות, ואז לסוגים מותאמים מההגדרות
  const docLabel = (d: string) => DOC_LABELS[d] ?? dynDocTypes.find(t => t.value === d)?.label ?? 'מסמך'
  const [docsUploading, setDocsUploading] = useState(false)
  const [docsPendingReason, setDocsPendingReason] = useState<'birth' | 'loan' | null>(null)
  // מסמכים שכבר הועלו בעבר (מוצגים בעת כניסה חוזרת לקישור השלמת המסמכים)
  const [replaceDoc, setReplaceDoc] = useState<Record<string, boolean>>({})
  // בורר מצב משפחתי — "אחר" פותח את שאר האפשרויות
  const [showOtherMarital, setShowOtherMarital] = useState(false)

  // Deep-link action from email buttons (?action=birth|loan|docs) — applied after ID lookup
  const intendedAction = useRef<'birth' | 'loan' | 'docs' | 'aid' | 'details' | 'holiday' | null>(null)
  // מונה ניסיונות לפתיחת ה-deep-link — מגן מפני לולאת רינדור (ראו ה-effect)
  const deepLinkTries = useRef(0)
  // הגיעו מטופס הסיוע (?next=/medical): אחרי הכניסה חוזרים אליו במקום לאזור האישי.
  // ref ללוגיקה (גם בשחזור הסשן שב-effect הראשון), state לתצוגה
  const portalNextRef = useRef<PortalNext | null>(null)
  const [portalNext, setPortalNext] = useState<PortalNext | null>(null)

  // Loan modal
  const [loanModalOpen, setLoanModalOpen] = useState(false)
  // מודל ההלוואה נשלט בדגל נפרד (ולא ב-step), ולכן הבורר ב-/edit פותח
  // אותו במפורש. חייב לשבת אחרי ההצהרה — אחרת שגיאת TDZ בזמן ריצה.
  useEffect(() => {
    if (!editMode) return
    setLoanModalOpen(forceStep === 'new-loan')
  }, [editMode, forceStep])

  // Financial aid modal
  const [aidModalOpen, setAidModalOpen] = useState(false)
  const [aidReason, setAidReason] = useState('')
  const [aidFile, setAidFile] = useState<File | null>(null)

  // Birth request form
  const [birthForm, setBirthForm] = useState({
    birth_date: '', baby_name: '', baby_gender: '', recovery_home: '', notes: '',
    baby_id_number: '', baby_id_type: 'id',
  })
  const [birthCertFile, setBirthCertFile] = useState<File | null>(null)
  // אישור לידה של התאום השני — בתאומים יש שני מסמכים נפרדים, לא אחד משותף.
  const [birthCertFile2, setBirthCertFile2] = useState<File | null>(null)
  const [noBabyName, setNoBabyName] = useState(false)   // סימון "עדיין אין שם" — להשלמה בכניסה הבאה
  const [babyIdError, setBabyIdError] = useState('')
  // תאריך הלידה של ילד קיים שזוהה לפי ת"ז (תינוק ראשון / תאום שני). כשקיים —
  // תאריך הלידה בטופס ננעל, ומוצגת הודעת "כבר רשום". משמש גם לחסימת 30 יום.
  const [existingBabyBirthDate, setExistingBabyBirthDate] = useState('')
  const [existingBaby2BirthDate, setExistingBaby2BirthDate] = useState('')
  // חלונית "שם חסר" — נפתחת בעת הגשה כשלא מולא שם. לא חוסמת: אפשר להשלים
  // אחר כך. שומרת את אירוע ה-submit כדי להמשיך בו אם המשתמש בחר "אשלים אחר כך".
  const [nameReminderOpen, setNameReminderOpen] = useState(false)
  // תזכורת "רכה" להשלמת שם בבקשות מאגפים אחרים (הלוואה/סיוע): קופצת פעם אחת
  // כשיש לידה עם שם חסר, אך מאפשרת להמשיך. שומרת את פעולת ההגשה להמשך.
  const [softNameReminder, setSoftNameReminder] = useState<null | (() => void)>(null)
  const [softNameAck, setSoftNameAck] = useState(false)
  // לידת תאומים — תינוק שני (baby2) + מצבי שגיאה/שם משלו
  const [isTwins, setIsTwins] = useState(false)
  const [baby2, setBaby2] = useState({ baby_gender: '', baby_name: '', baby_id_number: '', baby_id_type: 'id' })
  const [noBaby2Name, setNoBaby2Name] = useState(false)
  const [baby2IdError, setBaby2IdError] = useState('')
  const [recoveryHomes, setRecoveryHomes] = useState<string[]>(RECOVERY_HOMES_DEFAULT)
  const [recoveryHomesSilent, setRecoveryHomesSilent] = useState<string[]>([])
  // ── חלוקת חגים ──
  // ⚠️ נטען בכל כניסה לאזור האישי: הרישום נפתח ונסגר מהניהול, והכפתור חייב
  // לשקף את המצב *כרגע* ולא מצב שנשמר בכניסה קודמת.
  const [holiday, setHoliday] = useState<{
    open: boolean; name: string; year?: string | null
    registered: boolean; registeredAt?: string | null
    /** ⚠️ נשלח גם כשהרישום סגור — שלב בחירת המוקד מתרחש דווקא אז. */
    centersOpen?: boolean
    centerId?: string | null
    centerName?: string | null
    /** הונפק שובר — מאפשר הורדה. */
    hasVoucher?: boolean
    recipientId?: string | null
    /** 🔴 שער האיסוף — "אפשר כבר לבוא למוקד". נפרד מ-centersOpen. */
    pickupOpen?: boolean
    pickupNote?: string | null
    /** ⚠️ מגיעים מהשרת רק כש-pickupOpen — ראו holiday-register. */
    centerAddress?: string | null
    centerHours?: string | null
    centerPhone?: string | null
    /** 🔴 הרישום לחלוקה בטלפון בלבד — אין כפתור רישום, רק הודעה בולטת. */
    phoneOnly?: boolean
    phoneNumber?: string | null
  } | null>(null)
  const [holidaySaving, setHolidaySaving] = useState(false)
  // פופאפ מלא לחלוקה: הזמנה להירשם (מקישור המייל), הצלחה חדשה, "כבר רשומים",
  // או "הרישום סגור" (נכנסו מהקישור אך המחלקה/החלוקה סגורה כעת).
  // ── בחירת מוקד ──
  // 🔴 שני שלבים בכוונה: בחירה, ואז אישור סופי. הבחירה אינה הפיכה,
  // והמשפחה לא תוכל לקבל את הכרטיס במוקד אחר — לכן היא לא נשמרת
  // בלחיצה אחת.
  const [centerPicker, setCenterPicker] = useState(false)
  const [centerData, setCenterData] = useState<{
    regions: { key: string; label: string; cities: { city: string; centers: { id: string; name: string; city: string; full: boolean }[] }[] }[]
    warning: string
    /** ⚠️ המועד האחרון — null = ללא הגבלה. ראו lib/centerDeadline. */
    deadline: string | null
    /** 🔴 למה סגור. null = פתוח. */
    closedReason: 'closed' | 'not_approved' | 'deadline' | 'phone_only' | null
    /** מספר הקו לבחירת מוקד בטלפון (מכללי החלוקה). */
    phoneNumber: string | null
  } | null>(null)
  const [centerConfirm, setCenterConfirm] = useState<{ id: string; label: string } | null>(null)
  const [centerSaving, setCenterSaving] = useState(false)
  const [centerDone, setCenterDone] = useState<string | null>(null)

  const [holidayModal, setHolidayModal] = useState<{ mode: 'invite' | 'created' | 'already' | 'closed'; name: string; registeredAt?: string | null } | null>(null)
  const [holidayLoaded, setHolidayLoaded] = useState(false)

  // לידה שקטה
  const [silentForm, setSilentForm] = useState({ birth_date: '', recovery_home: '', notes: '' })
  const [showSilentInfo, setShowSilentInfo] = useState(false)
  // בחירת ההטבות: כרטיס מזון ו/או בית החלמה. ברירת מחדל — לא מסומן,
  // היולדת בוחרת בעצמה מה היא רוצה. רשימת בתי ההחלמה נפתחת רק כש"בית החלמה" מסומן.
  const [wantsFoodCard, setWantsFoodCard] = useState(false)
  const [wantsRecovery, setWantsRecovery] = useState(false)
  // מוקד איסוף הכרטיס — היולדת בוחרת אחד מראש; הכרטיס ניתן לאיסוף רק שם.
  const [cardCenters, setCardCenters] = useState<{ id: string; name: string; city: string | null; address?: string | null; pickup_days?: string | null; pickup_hours?: string | null }[]>([])
  const [cardCenterId, setCardCenterId] = useState('')
  useEffect(() => {
    fetch('/api/portal/recovery-homes').then(r => r.json()).then(d => {
      if (Array.isArray(d.regular) && d.regular.length) setRecoveryHomes(d.regular)
      if (Array.isArray(d.silent)) setRecoveryHomesSilent(d.silent)
    }).catch(() => {})
    fetch('/api/portal/card-centers').then(r => r.json()).then(d => {
      if (Array.isArray(d.centers)) setCardCenters(d.centers)
    }).catch(() => {})
  }, [])

  // שער ההרשמה הציבורית — סגור/פתוח (+ קוד עוקף סודי ?signup=CODE לטסטים)
  const [registrationOpen, setRegistrationOpen] = useState(true)
  const [signupCode, setSignupCode] = useState('')
  // מצב אימות המייל של המחובר. null = טרם נבדק. משמש גם לחיווי "לא מאומת"
  // ליד הכתובת וגם להקפצת חלונית האימות בכניסה.
  const [emailVerified, setEmailVerified] = useState<boolean | null>(null)
  const [showEmailVerifyModal, setShowEmailVerifyModal] = useState(false)

  // סיבת הסגירה שהוזנה בהגדרות הניהול. השרת מחזיר אותה רק כשההרשמה סגורה,
  // וכבר עם נוסח ברירת המחדל כשלא הוגדרה סיבה — כאן רק מציגים.
  const [registrationClosedMessage, setRegistrationClosedMessage] =
    useState('ההרשמה למערכת סגורה כעת. לפרטים ניתן לפנות למזכירות.')
  // האם אימות המייל חובה לסיום רישום. ⚠️ ברירת המחדל true — אם הבקשה נכשלת
  // עדיף לדרוש אימות מאשר לכבות אותו בשקט בגלל תקלת רשת.
  const [emailVerifyRequired, setEmailVerifyRequired] = useState(true)
  // מצב גיבוי: כשהוא כבוי אין חובה לאמת טלפון בשיחה, ואימות המייל הופך לחובה.
  const [phoneVerifyRequired, setPhoneVerifyRequired] = useState(true)
  // מצב תקלת דואר (מתג בהגדרות) — מסתיר כל פעולה שתוצאתה "נשלח לך מייל".
  // ⚠️ ברירת המחדל false: אם הבקשה נכשלת עדיף להציג ערוץ שעובד מאשר להסתיר אותו.
  const [mailChannelOff, setMailChannelOff] = useState(false)
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('signup') ?? ''
    setSignupCode(code)
    fetch(`/api/portal/registration-status${code ? `?signup=${encodeURIComponent(code)}` : ''}`)
      .then(r => r.json()).then(d => {
        setRegistrationOpen(d.open !== false)
        if (typeof d.emailVerificationRequired === 'boolean') setEmailVerifyRequired(d.emailVerificationRequired)
        if (typeof d.phoneVerificationRequired === 'boolean') setPhoneVerifyRequired(d.phoneVerificationRequired)
        if (typeof d.emailChannelDisabled === 'boolean') setMailChannelOff(d.emailChannelDisabled)
        if (typeof d.closedMessage === 'string' && d.closedMessage.trim()) {
          setRegistrationClosedMessage(d.closedMessage.trim())
        }
      }).catch(() => {})
  }, [])

  // מצב אימות המייל — נטען בכניסה לאזור האישי. מי שטרם אימת מקבל חלונית.
  // ⚠️ נכשל-"מאומת": אם הבדיקה נופלת לא מקפיצים כלום. עדיף לא לבקש מאשר
  // להקפיץ חלונית אימות למי שהמייל שלו מאומת ועובד.
  useEffect(() => {
    if (step !== 'dashboard' || !beneficiary?.id) return
    let cancelled = false
    fetch('/api/portal/verify-email')
      .then(r => r.json())
      .then(d => {
        if (cancelled || typeof d?.verified !== 'boolean') return
        setEmailVerified(d.verified)
        if (!d.verified) setShowEmailVerifyModal(true)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [step, beneficiary?.id])

  // Loan request form
  const [loanForm, setLoanForm] = useState({
    amount: '', installments: '', purpose: '', purpose_details: '', declaration: '', notes: '',
  })
  const [loanWeddingFile, setLoanWeddingFile] = useState<File | null>(null)
  const [loanOtherFile, setLoanOtherFile] = useState<File | null>(null)
  const WEDDING_PURPOSE = 'נישואי הבן/הבת'

  // עדכון פרטים (משפחה מאושרת)
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState({ phone: '', phone2: '', spouse_phone: '', address: '', city: '', email: '', marital_status: '' })
  const [editChildren, setEditChildren] = useState<ChildEntry[]>([])
  const [editChildIdErrors, setEditChildIdErrors] = useState<Record<number, string>>({})
  const [editSaving, setEditSaving] = useState(false)
  const [editRow, setEditRow] = useState<string | null>(null)
  const [savedMsg, setSavedMsg] = useState('')
  // האם מספר טלפון כבר מאומת עבור הנרשם (מתוך verified_phones)
  const isVerifiedPhone = (v: string) => {
    const n = (v ?? '').replace(/\D/g, '')
    return n.length >= 9 && (beneficiary?.verified_phones ?? []).some(x => (x ?? '').replace(/\D/g, '') === n)
  }
  const pdReset = () => {
    if (!beneficiary) return
    setEditForm({
      phone: beneficiary.phone ?? '', phone2: beneficiary.phone2 ?? '', spouse_phone: beneficiary.spouse_phone ?? '',
      address: beneficiary.address ?? '',
      city: beneficiary.city ?? '', email: beneficiary.email ?? '', marital_status: beneficiary.marital_status ?? '',
    })
    setEditChildren((beneficiary.children ?? []).map(c => ({
      name: c.name ?? '', id_number: c.id_number ?? '', gender: c.gender ?? '',
      // ⚠️ מסונן — ערך פגום מהמאגר מפיל את בורר התאריך ואיתו את הדף כולו
      birth_date: toSafeDateValue(c.birth_date), marital_status: c.marital_status ?? '',
      id_doc_type: c.id_doc_type === 'passport' ? 'passport' as const : 'id' as const,
      existing: true,   // ת"ז נעולה — נקבעה בעת ההוספה
    })))
    setEditChildIdErrors({})
    setEditEmailToken(null); setEditPhoneToken(null); setEditSpousePhoneToken(null); setEditPhone2Token(null)
    setError('')
  }
  const openEditDetails = () => {
    if (!beneficiary) return
    pdReset(); setEditRow(null); setSavedMsg(''); setEditOpen(true)
  }
  const handleUpdateDetails = async (opts?: { children?: ChildEntry[] }) => {
    const kids = opts?.children ?? editChildren
    if (!beneficiary) return
    // שינוי מייל/טלפון מחייב אימות הערך החדש
    const emailChanged = (editForm.email ?? '').trim().toLowerCase() !== (beneficiary.email ?? '').trim().toLowerCase()
    const phoneChanged = (editForm.phone ?? '').replace(/\D/g, '') !== (beneficiary.phone ?? '').replace(/\D/g, '')
    if (emailChanged && editForm.email && !editEmailToken) { setError('יש לאמת את כתובת המייל החדשה בקוד שנשלח אליה.'); return }
    // ⚠️ מספר שכבר מאומת אצל המשפחה אינו דורש אימות חוזר. הממשק מסתיר
    // עבורו את כפתור האימות (ובצדק — אין מה לאמת), אבל השמירה עדיין
    // דרשה אסימון, והמשתמש נחסם בלי שום דרך להתקדם: הודעה שמבקשת לאמת,
    // ואין כפתור לאמת בו. כך נתקעו משפחות שהחליפו טלפון ראשי במספר
    // שכבר היה רשום ומאומת אצלן (15.09).
    if (phoneChanged && editForm.phone && !editPhoneToken && !isVerifiedPhone(editForm.phone)) {
      setError('יש לאמת את מספר הטלפון החדש בקוד שיוקרא בשיחה.'); return
    }
    // טלפון נוסף לא יכול להיות זהה לטלפון הבעל או האשה
    if (editForm.phone2 && editForm.phone2.trim()) {
      const ep2 = editForm.phone2.replace(/\D/g, '')
      if (editForm.phone && ep2 === editForm.phone.replace(/\D/g, '')) {
        setError('טלפון נוסף זהה לטלפון הבעל — יש להזין מספר אחר'); return
      }
      if (editForm.spouse_phone && ep2 === editForm.spouse_phone.replace(/\D/g, '')) {
        setError('טלפון נוסף זהה לטלפון האשה — יש להזין מספר אחר'); return
      }
    }
    // אימות פרטי הילדים — כל ילד שמולא חייב שם + תעודת זהות תקינה
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i]
      const passport = c.id_doc_type === 'passport'
      const cid = passport ? (c.id_number || '').trim() : (c.id_number || '').replace(/\D/g, '')
      // ⚠️ שם *אינו* חובה: ילד שנפתח מבקשת לידה וטרם נקרא בשם הוא מצב תקין,
      // וזו בדיוק הרשומה שהמשפחה נכנסת להשלים. קודם נדרש שם, ורשומה בלי שם
      // סוננה מהמשלוח — כלומר עדכון טלפון בלבד מחק ילד מהרשימה.
      if (!c.name && !cid) continue   // שורה ריקה לגמרי — תסונן מהמשלוח
      if (!cid) { setError(`יש להזין ${passport ? 'מספר דרכון' : 'תעודת זהות'} עבור ילד ${i + 1}`); return }
      if (!childIdValid(c)) {
        setEditChildIdErrors(er => ({ ...er, [i]: passport ? 'מספר הדרכון שהזנתם אינו תקין' : 'תעודת הזהות שהזנתם אינה תקינה' }))
        setError(`${passport ? 'מספר הדרכון' : 'תעודת הזהות'} של ילד ${i + 1} אינו תקין`); return
      }
    }
    setEditSaving(true); setError('')
    try {
      // כל טלפון שאומת כעת (זוגות ערך+אסימון) → יתווסף לרשימת המספרים המאומתים
      const phoneTokens = [
        { value: editForm.phone, token: editPhoneToken },
        { value: editForm.spouse_phone, token: editSpousePhoneToken },
        { value: editForm.phone2, token: editPhone2Token },
      ].filter(p => p.value && p.value.trim() && p.token)
      // מסננים רק שורות ריקות. ילד בלי שם *נשמר* — הוא רשומה אמיתית שממתינה
      // להשלמת שם, לא רשומה פגומה שיש למחוק.
      const childrenPayload = kids.filter(c => c.id_number).map(c => ({
        name: c.name, id_number: c.id_number, gender: c.gender, birth_date: c.birth_date, marital_status: c.marital_status,
        id_doc_type: c.id_doc_type ?? 'id',
      }))
      const res = await fetch('/api/portal/update-details', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, ...editForm, email_verify_token: editEmailToken, phone_verify_token: editPhoneToken, phone_tokens: phoneTokens,
          children: childrenPayload, children_count: childrenPayload.length }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בעדכון'); setEditSaving(false); return }
      // מספרים שאומתו עכשיו נרשמים כמאומתים מקומית; האסימונים חד-פעמיים ולכן מתאפסים
      const newlyVerified = phoneTokens.map(p => p.value.trim())
      setBeneficiary(b => b ? { ...b, ...editForm, children: childrenPayload, children_count: childrenPayload.length,
        verified_phones: [...(b.verified_phones ?? []), ...newlyVerified] } : b)
      setEditEmailToken(null); setEditPhoneToken(null); setEditSpousePhoneToken(null); setEditPhone2Token(null)
      setEditChildren(kids.filter(c => c.id_number).map(c => ({ ...c, existing: true })))
      setEditChildIdErrors({})
      setSavedMsg(PD_SAVED[editRow ?? ''] ?? 'השינוי נשמר.')
      setEditRow(null)
    } catch { setError('שגיאת רשת') }
    setEditSaving(false)
  }

  // ─── עזרים לחלונית "הפרטים שלכם" (עריכה בשורה) ───
  const pdStart = (key: string) => { pdReset(); setEditRow(key); setSavedMsg('') }
  const pdBar = (extra?: React.ReactNode) => (
    <>
      {error && <div className="pd-err" role="alert">{error}</div>}
      <div className="bar">
        <button type="button" className="btn btn-pri" disabled={editSaving} onClick={() => handleUpdateDetails()}>
          {editSaving ? <Loader2 size={16} className="animate-spin" /> : null}שמירה
        </button>
        <button type="button" className="btn btn-ghost" disabled={editSaving} onClick={() => { pdReset(); setEditRow(null) }}>ביטול</button>
        {extra}
      </div>
    </>
  )
  const pdPhoneRow = (
    key: 'phone' | 'spouse_phone' | 'phone2', label: string,
    setToken: (t: string | null) => void, token: string | null, valid: (v: string) => boolean,
  ) => {
    const val = editForm[key]
    const verified = Boolean(val) && isVerifiedPhone(val)
    if (editRow !== key) return (
      <div className="row" key={key}><span className="k">{label}</span>
        {val
          ? <span className="v"><span className="ltr num">{val}</span>{verified && <span className="chip chip-ok"><Check size={14} />מאומת</span>}</span>
          : <span className="v empty">לא הוזן</span>}
        <span className="act"><button className="ebtn" type="button" onClick={() => pdStart(key)}>{val ? 'עריכה' : 'הוספה'}</button></span></div>
    )
    return (
      <div className="row edit" key={key}><span className="k">{label}</span>
        <div className="ed">
          <TextInput value={val} onChange={e => setEditForm(f => ({ ...f, [key]: e.target.value }))} dir="ltr" inputMode="tel" aria-label={label} />
          {val && valid(val) && verified && token === null
            ? <p className="pd-ok"><CheckCircle2 size={14} /> מספר מאומת</p>
            : <VerifyControl channel="phone" value={val} valid={valid(val)} onToken={setToken} />}
          {pdBar()}
        </div></div>
    )
  }

  const setReg = (k: keyof typeof regForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setRegForm(f => ({ ...f, [k]: e.target.value }))

  const setBirth = (k: keyof typeof birthForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setBirthForm(f => ({ ...f, [k]: e.target.value }))

  // האם חלף חלון ההגשה (30 יום) עבור ילד קיים שזוהה. נגזר מתאריכי הלידה
  // שנמסרו מ-lookup (תינוק ראשון / תאום שני) — חוסם את ההגשה מבעוד מועד.
  const birthWindowClosedForExisting = [existingBabyBirthDate, existingBaby2BirthDate].some(iso => {
    if (!iso) return false
    const bd = new Date(iso); bd.setHours(0, 0, 0, 0)
    if (isNaN(bd.getTime())) return false
    const today = new Date(); today.setHours(0, 0, 0, 0)
    return today.getTime() > bd.getTime() + MATERNITY_SUBMIT_DAYS * 86400000
  })

  const setLoan = (k: keyof typeof loanForm) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setLoanForm(f => ({ ...f, [k]: e.target.value }))

  // שדות מספריים עם תקרה — חוסם הקלדה מעבר למקסימום (סכום עד 30,000, תשלומים עד 60)
  const setLoanClamped = (k: keyof typeof loanForm, max: number) =>
    (e: React.ChangeEvent<HTMLInputElement>) => {
      let v = e.target.value
      if (v !== '') {
        const n = Number(v)
        if (!Number.isNaN(n) && n > max) v = String(max)
      }
      setLoanForm(f => ({ ...f, [k]: v }))
    }

  const showSpouseFields = MARRIED_STATUSES.includes(regForm.marital_status)
  const regGender = genderFromMarital(regForm.marital_status)

  // Set page title
  useEffect(() => { document.title = 'היכל החתם סופר' }, [])

  // Load recovery homes
  useEffect(() => {
    if (step === 'new-birth') {
      fetch('/api/portal/hebrewdate').catch(() => {})
    }
  }, [step])

  // ── Lookup ──
  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = idInput.trim()
    if (docType === 'id') {
      const digits = raw.replace(/\D/g, '')
      if (!digits || digits.length < 5) { setError('אנא הזן מספר תעודת זהות'); return }
      if (!validateIsraeliId(digits)) { setError('תעודת הזהות שהזנתם אינה תקינה'); return }
      setError('')
      setLoading(true)
      try {
        const res = await fetch(`/api/portal/lookup?id=${encodeURIComponent(digits)}`)
        const data = await res.json()
        if (!res.ok) { setError(data.error || 'שגיאת שרת'); return }
        if (data.found) {
          // נדרש קוד זמני (מייל/טלפון) לפני חשיפת פרטי המוטב — אין יותר סיסמה קבועה
          setPendingAuth({ idType: 'id', id: digits })
          setAuthEmailHint(data.emailHint || '')
          setAuthRejected(!!data.isRejected)
          setAuthRejectReason(data.rejectionReason || '')
          setAuthMode('login')
          setPhoneStep(''); setEmailStep(''); setAuthCode('')
          setAuthView(intendedAction.current || portalNextRef.current ? 'login' : 'intro')
          setBenefitsSentTo(null); setBenefitsErr(''); setStatusSentTo(null); setStatusErr('')
          setStep('portal-auth')
        }
        else if (data.foundAsChild) {
          setChildMatch({ parentName: data.parentName, childData: data.childData, parentLineage: data.parentLineage })
          setStep('found-as-child')
        }
        else { setRegForm(f => ({ ...f, id_number: digits })); setStep('not-found') }
      } catch { setError('שגיאת רשת. אנא נסה שוב.') }
      setLoading(false)
    } else {
      if (!raw || raw.length < 5) { setError('אנא הזן מספר דרכון'); return }
      setError('')
      setLoading(true)
      try {
        const res = await fetch(`/api/portal/lookup?passport=${encodeURIComponent(raw)}`)
        const data = await res.json()
        if (!res.ok) { setError(data.error || 'שגיאת שרת'); return }
        if (data.found) {
          setPendingAuth({ idType: 'passport', id: raw })
          setAuthEmailHint(data.emailHint || '')
          setAuthRejected(!!data.isRejected)
          setAuthRejectReason(data.rejectionReason || '')
          setAuthMode('login')
          setPhoneStep(''); setEmailStep(''); setAuthCode('')
          setAuthView(intendedAction.current || portalNextRef.current ? 'login' : 'intro')
          setBenefitsSentTo(null); setBenefitsErr(''); setStatusSentTo(null); setStatusErr('')
          setStep('portal-auth')
        }
        else { setRegDocType('passport'); setRegForm(f => ({ ...f, id_number: raw })); setStep('not-found') }
      } catch { setError('שגיאת רשת. אנא נסה שוב.') }
      setLoading(false)
    }
  }

  // ── אימות פורטל: כניסה עם סיסמה / הגדרת סיסמה דרך קוד למייל ──
  const enterDashboard = (b: FoundBeneficiary, docs: Record<string, { url: string; name: string }>) => {
    // העוגייה כבר נקבעה בכניסה, והטופס יתמלא ממנה
    if (portalNextRef.current) { window.location.assign(portalNextRef.current); return }
    setBeneficiary(b)
    setExistingDocs(docs ?? {})
    setReplaceDoc({})
    setAuthPassword(''); setAuthPassword2(''); setAuthCode('')
    setPhoneStep(''); setAuthPhones([]); setAuthPhoneHint('')
    setStep('dashboard')
  }

  // שליחת קוד זמני למייל → מסך הזנת קוד → כניסה (ללא סיסמה קבועה)
  useEffect(() => {
    if (codeCooldown <= 0) return
    const t = setTimeout(() => setCodeCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [codeCooldown])

  const handleSendCode = async () => {
    if (!pendingAuth) return
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/send-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id }),
      })
      const data = await res.json()
      if (!res.ok) {
        // חסימת קירור מגיעה עם retryAfter — מסנכרנים אליו את הספירה, וגם
        // פותחים את שדה הקוד: הקוד הקודם עדיין בתוקף והמשתמש יכול להשתמש בו.
        if (typeof data.retryAfter === 'number' && data.retryAfter > 0) {
          setCodeCooldown(Math.ceil(data.retryAfter)); setEmailStep('code')
        } else {
          // 🔴 C1: שליחה שנכשלה (למשל 502) השאירה את מסך הקוד פתוח מניסיון
          // קודם, והמשתמש ראה "שלחנו קוד" ירוק יחד עם "שליחת המייל נכשלה".
          // השרת כבר החליף את הקוד, כך שגם הקוד הקודם אינו תקף — חוזרים למסך הבחירה.
          setEmailStep(''); setAuthCode('')
        }
        setError(data.error || 'שגיאת שרת'); setLoading(false); return
      }
      if (data.emailHint) setAuthEmailHint(data.emailHint)
      if (typeof data.cooldown === 'number') setCodeCooldown(Math.ceil(data.cooldown))
      setAuthCode(''); setEmailStep('code')
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  // אימות קוד המייל הזמני → כניסה (סשן), ללא סיסמה קבועה
  const handleVerifyEmailCode = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!pendingAuth) return
    if (!authCode) { setError('אנא הזן את הקוד שנשלח למייל'); return }
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/verify-email-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id, code: authCode }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאת שרת'); setLoading(false); return }
      enterDashboard(data.beneficiary, data.documents)
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pendingAuth) return
    if (authPassword !== authPassword2) { setError('הסיסמאות אינן תואמות'); return }
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/set-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id, code: authCode, password: authPassword }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאת שרת'); setLoading(false); return }
      enterDashboard(data.beneficiary, data.documents)
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  // ── כניסה עם קוד בשיחה טלפונית (צינתוק המרכזיה) ──
  const handleListPhones = async () => {
    if (!pendingAuth) return
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/send-phone-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאת שרת'); setLoading(false); return }
      if (!data.phones || data.phones.length === 0) {
        setError('לא נמצא מספר טלפון במערכת עבור משתמש זה. אנא היכנס עם סיסמה או פנה למשרד.'); setLoading(false); return
      }
      setAuthPhones(data.phones); setPhoneStep('choose')
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  const handleSendPhoneCode = async (index: number) => {
    if (!pendingAuth) return
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/send-phone-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id, phoneIndex: index }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאת שרת'); setLoading(false); return }
      setAuthPhoneHint(data.phoneHint || ''); setAuthCode(''); setPhoneStep('code')
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  const handleVerifyPhoneCode = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!pendingAuth) return
    if (!authCode) { setError('אנא הזן את הקוד שהוקרא בשיחה'); return }
    setError(''); setLoading(true)
    try {
      const res = await fetch('/api/portal/auth/verify-phone-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idType: pendingAuth.idType, id: pendingAuth.id, code: authCode }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאת שרת'); setLoading(false); return }
      enterDashboard(data.beneficiary, data.documents)
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  // אימות אוטומטי כשמזינים קוד מלא (6 ספרות) — מייל או טלפון — בלי ללחוץ "כניסה".
  // ה-ref מונע הפעלה חוזרת על אותו קוד (מחיקה+הקלדה מחדש).
  const autoSubmittedCode = useRef('')
  useEffect(() => {
    const inCodeScreen = emailStep === 'code' || phoneStep === 'code'
    if (!inCodeScreen || loading) return
    if (authCode.length !== 6) { autoSubmittedCode.current = ''; return }
    if (autoSubmittedCode.current === authCode) return
    autoSubmittedCode.current = authCode
    if (emailStep === 'code') handleVerifyEmailCode()
    else handleVerifyPhoneCode()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authCode, emailStep, phoneStep, loading])

  // ── סדר הדורות המלא: דור 1 (החתם סופר, נעול) → נתיב מהעץ → דורות ידניים → הנרשם עצמו ──
  // לכל דור אחרי הראשון יש סימון בן/חתן (relKey). השם של הנרשם נכנס אוטומטית כדור האחרון.
  // שם הנרשם לעץ הדורות — שם פרטי תחילה, ובזוג נשוי כולל את שם האשה: "שלמה ושרה ניימאן"
  // האם כבר אומת לפחות טלפון אחד — קובע אם להציג הבהרה שאימות שאר הטלפונים אינו חובה
  const anyPhoneVerified = Boolean(regPhoneToken || regSpousePhoneToken || regPhone2Token)
  const phoneOptionalHint = 'אימות מספר זה אינו חובה — אימתם כבר מספר טלפון אחד, ודי בכך להשלמת הרישום. אמתו מספר זה רק אם תרצו שגם באמצעותו ניתן יהיה לקבל בעתיד קוד כניסה למערכת.'

  // ⚠️ אותו ניסוח אחיד כמו בהוספה ידנית: «רבי משה ומרת חיה כהן». בלי זה
  // הנרשם עצמו היה נכנס לעץ בפורמט אחר מכל שאר הדורות, ונראה כמו חריג.
  const selfDisplayName = composeLineageName({
    husband: regForm.full_name || '',
    wife: (showSpouseFields && regForm.spouse_name) ? regForm.spouse_name : '',
    family: regForm.family_name || '',
  })
  const buildLineageChain = () => {
    const chain: { generation: number; name: string; relKey: string | null; relation: 'son' | 'son_in_law' | null }[] = []
    lineagePath.forEach((name, i) => {
      // דור 1 (שורש) ללא קשר; שאר הנתיב המאומת — קשר אוטומטי מהגדרת העץ בניהול (לא נסמן ע"י הנרשם)
      chain.push({ generation: i + 1, name, relKey: null, relation: i === 0 ? null : (pathRelations[i] ?? null) })
    })
    // מספור עקבי לפי סדר הדורות שמולאו (כולל דילוג על שורות ריקות) — מונע כפילות דור
    let gen = lineagePath.length
    manualLineage.forEach((name, i) => {
      if (!name.trim()) return
      gen += 1
      const relKey = `m${i}`
      chain.push({ generation: gen, name: name.trim(), relKey, relation: lineageRelations[relKey] ?? null })
    })
    chain.push({
      generation: gen + 1,
      name: selfDisplayName, relKey: 'self', relation: lineageRelations['self'] ?? null,
    })
    return chain
  }

  // צבעי בן/חתן — אחידים בכל המערכת: בן = כחול בהיר · חתן = ענבר בהיר
  const REL_CLS = {
    son: 'bg-blue-50 text-blue-700 border-blue-200',
    son_in_law: 'bg-amber-50 text-amber-700 border-amber-200',
  } as const
  const REL_SEL = {
    son: 'bg-blue-100 text-blue-800 border-blue-400',
    son_in_law: 'bg-amber-100 text-amber-800 border-amber-400',
  } as const

  // בורר בן/חתן שהנרשם מסמן (לדור שהוא מציע)
  const renderRelToggle = (relKey: string) => (
    <div className="flex gap-1.5 flex-shrink-0">
      {(['son', 'son_in_law'] as const).map(r => (
        <button type="button" key={r}
          onClick={() => setLineageRelations(prev => ({ ...prev, [relKey]: r }))}
          className={`text-xs px-3 py-1 rounded-full border transition-all duration-150 font-semibold ${
            lineageRelations[relKey] === r ? REL_SEL[r] : 'bg-white text-slate-400 border-slate-300 hover:border-slate-400'
          }`}>
          {r === 'son' ? 'בן' : 'חתן'}
        </button>
      ))}
    </div>
  )

  // תווית קשר אוטומטית (מהגדרת העץ בניהול) — קריאה בלבד
  const renderRelAuto = (r: 'son' | 'son_in_law' | null) => (
    <span className={`text-xs px-3 py-1 rounded-full border font-semibold flex-shrink-0 ${r ? REL_CLS[r] : 'bg-slate-50 text-slate-400 border-slate-200'}`}>
      {r === 'son' ? 'בן' : r === 'son_in_law' ? 'חתן' : '—'}
    </span>
  )

  // ── Registration ──
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!regForm.full_name || !regForm.family_name || !regForm.phone) {
      setError('אנא מלא את כל שדות החובה: שם פרטי, שם משפחה וטלפון')
      return
    }
    // כתובת מלאה חובה — עיר, רחוב, מספר בית ומספר דירה.
    // הכתובת נשמרת כמחרוזת "רחוב בית/דירה" (למשל "הרצל 12/3").
    if (!regForm.city.trim()) { setError('אנא בחר עיר מגורים'); return }
    {
      const addr = (regForm.address || '').trim()
      // רחוב + מספר בית (+ "/דירה" אופציונלי בסוף)
      const m = addr.match(/^(.*?)\s*(\d[\d\-א-ת\s]*)(?:\/([^/]+))?$/)
      const streetPart = (m ? m[1] : addr).trim()
      const housePart = (m ? m[2] : '').trim()
      const aptPart = (m?.[3] ?? '').trim()
      if (!streetPart) { setError('אנא הזן שם רחוב'); return }
      if (!housePart) { setError('אנא הזן מספר בית'); return }
      if (!aptPart) { setError('אנא הזן מספר דירה'); return }
    }
    // השתייכות קהילתית — שדה חובה
    if (!regForm.community_affiliation.trim()) { setError('אנא הזן השתייכות קהילתית'); return }
    // ברישום כילד רשום — השיוך אוטומטי מההורה. אחרת — דרך בורר הדורות.
    if (!childParentLineage) {
      if (!lineageDeclared) {
        setError('יש לאשר את הצהרת הייחוס לפני בחירת סדר הדורות')
        return
      }
      if (!lineageResult.valid) {
        setError('יש להשלים את סדר הדורות עד הדור שלך, לסמן בן/חתן בכל דור וללחוץ "הוסף אותי"')
        return
      }
    }
    if (regDocType === 'id' && regForm.id_number && !validateIsraeliId(regForm.id_number)) {
      setIdFieldError('תעודת הזהות שהזנתם אינה תקינה'); setError('אנא תקן את שגיאות הטופס'); return
    }
    if (showSpouseFields && regForm.spouse_id_number) {
      if (spouseDocType === 'id' && !validateIsraeliId(regForm.spouse_id_number)) {
        setSpouseIdError('תעודת הזהות שהזנתם אינה תקינה'); setError('אנא תקן את שגיאות הטופס'); return
      }
      const sIdClean = spouseDocType === 'passport' ? regForm.spouse_id_number.trim() : regForm.spouse_id_number.replace(/\D/g, '')
      const hIdClean = regDocType === 'passport' ? regForm.id_number.trim() : regForm.id_number.replace(/\D/g, '')
      if (sIdClean === hIdClean) {
        setSpouseIdError('המספר שהזנת זהה לזה של הבעל'); setError('אנא תקן את שגיאות הטופס'); return
      }
      // Check if spouse ID already exists in DB
      try {
        const chkParam = spouseDocType === 'passport' ? `passport=${encodeURIComponent(sIdClean)}` : `id=${sIdClean}`
        const chkRes = await fetch(`/api/portal/lookup?${chkParam}`)
        const chkData = await chkRes.json()
        if (chkData.found) {
          setSpouseIdError('מספר זה כבר רשום במערכת — לא ניתן לרשום אותו שוב'); setError('אנא תקן את שגיאות הטופס'); return
        }
      } catch { /* network error — continue */ }
    }
    // טלפון האשה אינו חובה — מאמתים רק אם הוזן (פורמט + מניעת כפילות עם הבעל)
    if (showSpouseFields && regForm.spouse_phone && regForm.spouse_phone.trim()) {
      if (!validatePhone(regForm.spouse_phone)) {
        setSpousePhoneError('אנא הזן מספר נייד תקין המתחיל ב-05'); setError('אנא תקן את שגיאות הטופס'); return
      }
      if (regForm.phone && regForm.spouse_phone.replace(/\D/g, '') === regForm.phone.replace(/\D/g, '')) {
        setSpousePhoneError('מספר הטלפון של האישה זהה למספר הטלפון של הבעל'); setError('אנא תקן את שגיאות הטופס'); return
      }
    }
    if (regForm.phone && !validatePhone(regForm.phone)) {
      setPhoneError('אנא הזן מספר נייד תקין המתחיל ב-05'); setError('אנא תקן את שגיאות הטופס'); return
    }
    if (regForm.phone2 && regForm.phone2.trim() && !validatePhoneOrLandline(regForm.phone2)) {
      setError('טלפון נוסף אינו תקין — נייד (10 ספרות, 05) או קו נייח (9 ספרות עם קידומת אזורית)'); return
    }
    // טלפון נוסף לא יכול להיות זהה לטלפון הבעל או האשה
    if (regForm.phone2 && regForm.phone2.trim()) {
      const p2 = regForm.phone2.replace(/\D/g, '')
      if (regForm.phone && p2 === regForm.phone.replace(/\D/g, '')) {
        setError('טלפון נוסף זהה לטלפון הבעל — יש להזין מספר אחר'); return
      }
      if (regForm.spouse_phone && p2 === regForm.spouse_phone.replace(/\D/g, '')) {
        setError('טלפון נוסף זהה לטלפון האשה — יש להזין מספר אחר'); return
      }
    }
    if (regForm.email && !validateEmail(regForm.email)) {
      setEmailError('אנא הזן כתובת מייל תקינה'); setError('אנא תקן את שגיאות הטופס'); return
    }
    // ⚠️ נחסם רק כשהמתג בהגדרות דורש אימות. כשהוא כבוי אפשר לסיים רישום בלי
    // אימות מייל, והנרשם יתבקש לאמת בכניסה הבאה לאזור האישי. השרת אוכף את
    // אותו מתג — כאן רק כדי שהטופס לא יחסום את מה שהשרת מתיר.
    if ((emailVerifyRequired || !phoneVerifyRequired) && !regEmailToken) { setError('יש לאמת את כתובת המייל בקוד שנשלח אליה (כפתור "שליחת קוד אימות למייל").'); return }
    // טלפונים — חייב לפחות אחד ממולא, ולפחות אחד מאומת (המשתמש בוחר אילו לאמת)
    const regPhoneEntries = [
      { value: regForm.phone, token: regPhoneToken },
      { value: regForm.spouse_phone, token: regSpousePhoneToken },
      { value: regForm.phone2, token: regPhone2Token },
    ].filter(p => p.value && p.value.trim())
    if (regPhoneEntries.length === 0) { setError('אנא הזן לפחות מספר טלפון אחד'); return }
    // אימות הטלפון כבוי: כל טלפון מוזן פעמיים, והשניים חייבים להיות זהים
    const confirmErr = phoneConfirmError({ phoneVerificationRequired: phoneVerifyRequired }, [
      { label: 'טלפון', value: regForm.phone, confirm: phoneConfirm.phone },
      { label: 'טלפון האישה', value: showSpouseFields ? regForm.spouse_phone : '', confirm: phoneConfirm.spouse_phone },
      { label: 'טלפון נוסף', value: regForm.phone2, confirm: phoneConfirm.phone2 },
    ])
    if (confirmErr) { setError(confirmErr); return }
    if (phoneVerifyRequired && !regPhoneEntries.some(p => p.token)) {
      setError('יש לאמת לפחות מספר טלפון אחד — לחצו על "קבלת קוד אימות בשיחה" ליד אחד הטלפונים.'); return
    }
    if (!regForm.birth_date) { setError('אנא הזן תאריך לידה'); return }
    if (showSpouseFields && !regForm.spouse_birth_date) { setError('אנא הזן תאריך לידה של האשה'); return }

    // הטבות בעבר — חובה לסמן לפחות אפשרות אחת (או "לא קיבלתי הטבות בעבר").
    // בלי זה אי אפשר להבחין בין "לא קיבל" לבין "שכח למלא".
    {
      const pb = pastBenefits
      const picked = pb.none || pb.recovery_home || pb.food_card || pb.holiday_grant
        || pb.catering || pb.tishrei_5786 || pb.pesach_5786 || pb.shavuot_5786
        || pb.loan || pb.other
      if (!picked) {
        setError('בשאלה על הטבות שהתקבלו בעבר — יש לסמן לפחות אפשרות אחת, או לסמן "לא קיבלתי הטבות בעבר".')
        return
      }
      if (pb.holiday_grant && !pb.tishrei_5786 && !pb.pesach_5786 && !pb.shavuot_5786) {
        setError('סימנתם "מענק לקראת החגים" — יש לבחור באילו חגים קיבלתם אותו.')
        return
      }
    }
    if (!declaredReg) { setError('אנא אשר את ההצהרה'); return }
    setError('')
    setLoading(true)
    try {
      // ייחוס לשליחה: ברישום כילד רשום — נגזר אוטומטית מההורה (שרשרת ההורה + הנרשם כדור אחרון)
      const pc = childParentLineage?.lineage_chain
      const lineageData = childParentLineage && pc
        ? {
            lineage_node_id: childParentLineage.lineage_node_id,
            lineage_manual: [],
            lineage_chain: [...pc, { generation: (pc[pc.length - 1]?.generation ?? 0) + 1, name: selfDisplayName, relation: 'son' as const }],
            lineage_new_nodes: [{ name: selfDisplayName, relation: 'son' as const }],
          }
        : (() => {
            // מבורר הדורות: דור 1 (החתם סופר) + האבות שנבחרו + הנרשם
            const anc = lineageResult.ancestors
            // ⚠️ כשהנרשם סימן "זה אני", הצומת האחרון בשרשרת *הוא* הוא — ולכן
            // אין להוסיף לו דור נוסף ואין ליצור צומת חדש. יצירה כזו הייתה
            // מוסיפה עותק שני של אדם שכבר רשום בעץ, וזה מקור הכפילויות.
            const selfExisting = lineageResult.selfIsExisting
            const chainPayload = [
              { generation: 1, name: 'רבינו החתם סופר', relation: null as 'son' | 'son_in_law' | null },
              ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation })),
              ...(selfExisting ? [] : [{ generation: anc.length + 2, name: selfDisplayName, relation: lineageResult.selfRelation }]),
            ]
            return {
              lineage_node_id: lineageResult.nodeId,
              lineage_manual: anc.filter(a => a.isNew).map(a => a.name),
              lineage_chain: chainPayload,
              lineage_new_nodes: [
                ...anc.filter(a => a.isNew).map(a => ({ name: a.name, relation: a.relation })),
                ...(selfExisting ? [] : [{ name: selfDisplayName, relation: lineageResult.selfRelation }]),
              ],
            }
          })()
      const res = await fetch('/api/portal/public-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...regForm,
          bypass: signupCode,
          phone_confirm: phoneConfirm.phone,
          spouse_phone_confirm: showSpouseFields ? phoneConfirm.spouse_phone : '',
          phone2_confirm: phoneConfirm.phone2,
          email_verify_token: regEmailToken,
          phone_verify_token: regPhoneToken,
          // כל הטלפונים שאומתו (זוגות ערך+אסימון) — נשמרים כמספרים המאומתים
          phone_tokens: [
            { value: regForm.phone, token: regPhoneToken },
            { value: regForm.spouse_phone, token: regSpousePhoneToken },
            { value: regForm.phone2, token: regPhone2Token },
          ].filter(p => p.value && p.value.trim() && p.token),
          id_doc_type: regDocType,
          children_count: children.length,
          children: children.map(c => ({ name: c.name, id_number: c.id_number, gender: c.gender, birth_date: c.birth_date, marital_status: c.marital_status, id_doc_type: c.id_doc_type ?? 'id' })),
          ...lineageData,
          past_benefits: pastBenefits,
          spouse_name: showSpouseFields ? regForm.spouse_name : null,
          spouse_id_number: showSpouseFields ? regForm.spouse_id_number : null,
          spouse_id_doc_type: showSpouseFields ? spouseDocType : null,
          spouse_phone: showSpouseFields ? regForm.spouse_phone : null,
          spouse_birth_date: showSpouseFields ? (regForm.spouse_birth_date || null) : null,
          signature: regSignature || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בשמירת הנתונים'); return }
      setRegSuccess(true)

      // Show confetti popup with registrant details
      const fullName = [regForm.family_name, regForm.full_name].filter(Boolean).join(' ')
      setRegSuccessDetails({ name: fullName, idNumber: regForm.id_number, phone: regForm.phone, email: regForm.email })
      setShowRegSuccess(true)
      setStep('register-success')

      // Auto-reset after 5s
      setTimeout(() => {
        setShowRegSuccess(false)
        setRegSuccessDetails(null)
        backToHome()
      }, 5000)
    } catch {
      setError('שגיאת רשת. אנא נסה שוב.')
    } finally {
      setLoading(false)
    }
  }

  // ── Suggest lineage node ──
  const handleSuggestLineage = async () => {
    if (!suggestName.trim()) { setSuggestError('נא להזין שם'); return }
    if (!suggestParentId) { setSuggestError('נא לבחור הורה בעץ'); return }
    if (!suggestRelation) { setSuggestError('נא לסמן האם הוא בן או חתן'); return }
    setSuggestSubmitting(true); setSuggestError('')
    try {
      const res = await fetch('/api/portal/suggest-lineage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: suggestName.trim(), parent_id: suggestParentId || null, relation: suggestRelation }),
      })
      const data = await res.json()
      if (!res.ok) { setSuggestError(data.error || 'שגיאה'); return }
      // Select the new pending node automatically
      const node = data.node
      setLineageNodeId(node.id)
      setLineagePath([...allLineageNodes.find(n => n.id === suggestParentId)
        ? [`דור ${node.generation - 1} — ${allLineageNodes.find(n => n.id === suggestParentId)?.name ?? ''}`]
        : [], `${node.name} (ממתין לאימות)`])
      setSuggestOpen(false); setSuggestName(''); setSuggestParentId('')
    } catch { setSuggestError('שגיאת רשת') }
    finally { setSuggestSubmitting(false) }
  }

  // ── Birth request ──
  // העלאת צילומי ת.ז הנדרשים יחד עם הבקשה (בצאצא שטרם אושר).
  // מחזיר null בהצלחה, או את הודעת השגיאה להצגה.
  //
  // 🔴 מחזיר את *הסיבה* ולא true/false.
  // ⚠️ קודם כל כשל הוצג כ"שגיאה בהעלאת תעודת הזהות. אנא נסה שוב" — גם
  // כשהקובץ היה מסוג לא נתמך או גדול מדי, וגם כשפג החיבור (401). ניסיון
  // חוזר לא יכול היה לעזור באף אחד מהמקרים, ובלוג נראו 5 ניסיונות רצופים
  // מאותה משפחה. עכשיו היא קוראת מה בדיוק לתקן.
  //
  // forceFresh — מעלה *כל* קובץ שנבחר, גם אם כבר קיים אחד במערכת.
  // ⚠️ בלי זה הקובץ החדש היה נזרק בשקט: התנאי `!existingDocs[d]` דילג על
  // כל מסמך שכבר קיים, ובבקשת הלוואה זו בדיוק המטרה — לדרוס אותו בעדכני.
  const uploadRequiredIdDocs = async (forceFresh = false): Promise<string | null> => {
    if (!beneficiary) return 'שגיאה בהעלאת תעודת הזהות. אנא נסו שוב.'
    const fd = new FormData()
    fd.append('beneficiary_id', beneficiary.id)
    let any = false
    for (const d of requiredDocs) {
      if ((forceFresh || !existingDocs[d]) && docFiles[d]) {
        // בדיקה מקומית לפני השליחה — חוסכת העלאה מלאה שתידחה בסופה
        const bad = uploadFileError(docFiles[d] as File)
        if (bad) return `${docLabel(d)}: ${bad}`
        fd.append(d, docFiles[d] as File); any = true
      }
    }
    if (!any) return null
    const res = await fetchWithRetry('/api/portal/upload-docs', { method: 'POST', body: fd })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      return (data as { error?: string }).error || 'שגיאה בהעלאת תעודת הזהות. אנא נסו שוב.'
    }

    // ── קבצים נוספים לאותה קטגוריה ──
    //
    // 🔴 בקריאה *שנייה* עם append=1, אחרי שהראשונה הצליחה. הקריאה הראשונה
    // מוחקת את הקבצים הישנים מאותו סוג; אילו הנוספים נשלחו יחד איתה, הם
    // היו נמחקים על ידה או מוחקים זה את זה — כל קובץ נוסף היה דורס את
    // קודמו, ורק האחרון היה שורד.
    const extras = new FormData()
    extras.append('beneficiary_id', beneficiary.id)
    extras.append('append', '1')
    let anyExtra = false
    for (const d of requiredDocs) {
      // רק לקטגוריות שבאמת הועלו עכשיו — אחרת הנוסף היה מצטרף לקובץ ישן
      if (!((forceFresh || !existingDocs[d]) && docFiles[d])) continue
      for (const xf of extraDocs[d] ?? []) { extras.append(d, xf); anyExtra = true }
    }
    if (!anyExtra) return null

    // ⚠️ כשל בקבצים הנוספים אינו מפיל את ההגשה: המסמך העיקרי כבר נשמר,
    // וחסימת הבקשה כאן הייתה מאבדת גם אותו.
    const extraRes = await fetch('/api/portal/upload-docs', { method: 'POST', body: extras })
    if (!extraRes.ok) console.error('[portal] העלאת קבצים נוספים נכשלה')
    return null
  }
  // המסמכים שעדיין חסרים להגשת הבקשה (לא קיימים וגם לא נבחר קובץ)
  // חסרים מבין מסמכי החובה. ת"ז (הבעל/האשה) — כל אחד חובה בנפרד. ספח ת"ז
  // (id_husband_appx / id_wife_appx) — מספיק אחד מהם (בעל *או* אשה); אם קיים
  // לפחות ספח אחד, שניהם אינם נחשבים חסרים.
  // freshOnly — בבקשת הלוואה קובץ *קיים* אינו מספיק: נדרש קובץ חדש
  // שהועלה עכשיו. אחרת הבקשה נשענת על ספח ישן שאינו משקף את הרכב
  // המשפחה כיום, וזו בדיוק הסיבה שהדרישה קיימת.
  const has = (d: string, freshOnly = false) =>
    freshOnly ? !!docFiles[d] : (!!existingDocs[d] || !!docFiles[d])
  const missingRequestIdDocs = (freshOnly = false) => {
    const appxKeys = requiredDocs.filter(d => d.endsWith('_appx'))
    const hasAnyAppx = appxKeys.length > 0 && appxKeys.some(d => has(d, freshOnly))
    return requiredDocs.filter(d => {
      if (d.endsWith('_appx')) return !hasAnyAppx   // מספיק ספח אחד
      return !has(d, freshOnly)
    })
  }

  const handleBirthRequest = async (e?: React.FormEvent) => {
    e?.preventDefault()
    // ⚠️ חסימה קשה: אי אפשר לפתוח בקשת לידה *נוספת* כל עוד נשאר שם ריק
    // מלידה קודמת. חייבים להשלים קודם את השם הקודם (התזכורת בדשבורד).
    if (pendingNames.length > 0) {
      const d = pendingNames[0].birth_date ? new Date(pendingNames[0].birth_date).toLocaleDateString('he-IL') : ''
      setError(`יש להשלים תחילה את שם התינוק מהלידה הקודמת${d ? ` (${d})` : ''} לפני הגשת בקשת לידה נוספת. ניתן להשלים אותו בתזכורת שבראש האזור האישי.`)
      return
    }
    if (!birthForm.birth_date) { setError('אנא הזן תאריך לידה'); return }
    // ⚠️ שם חסר בבקשה הנוכחית — לא חוסם, אבל קופצת חלונית תזכורת. המשתמש
    // יכול "להשלים אחר כך" (ממשיך) או לחזור למלא. birthConfirmedNoName מדלג
    // על החלונית אחרי שכבר אישר.
    if (!isTwins && !birthForm.baby_name.trim() && !noBabyName && !nameReminderOpen) {
      setNameReminderOpen(true)
      return
    }
    // חלון ההגשה: 30 יום מהלידה. (הכרטיס תקף 6 שבועות — ההגשה נסגרת מוקדם
    // יותר בכוונה, כדי שיישאר מרווח בין האישור לבין תום התוקף.)
    {
      const bd = new Date(birthForm.birth_date); bd.setHours(0, 0, 0, 0)
      const today = new Date(); today.setHours(0, 0, 0, 0)
      const deadline = new Date(bd.getTime() + MATERNITY_SUBMIT_DAYS * 86400000)
      if (today > deadline) {
        setError('ניתן להגיש בקשה עד 30 יום מתאריך הלידה. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד.')
        return
      }
    }
    if (!birthForm.baby_gender) { setError(isTwins ? 'אנא בחר בן או בת עבור התינוק הראשון' : 'אנא בחר בן או בת'); return }
    // שם הנולד/ת אינו חובה — ניתן להשלים בכניסה הבאה
    if (!birthForm.baby_id_number.trim()) { setError('אנא הזן תעודת זהות או דרכון של הנולד/ת'); return }
    if (birthForm.baby_id_type === 'id' && !validateIsraeliId(birthForm.baby_id_number)) { setError('תעודת הזהות של הנולד/ת אינה תקינה'); return }
    if (babyIdError) { setError(babyIdError); return }
    // תאומים — אימות התינוק השני
    if (isTwins) {
      if (!baby2.baby_gender) { setError('אנא בחר בן או בת עבור התינוק השני'); return }
      if (!baby2.baby_id_number.trim()) { setError('אנא הזן תעודת זהות או דרכון של התינוק השני'); return }
      if (baby2.baby_id_type === 'id' && !validateIsraeliId(baby2.baby_id_number)) { setError('תעודת הזהות של התינוק השני אינה תקינה'); return }
      if (baby2IdError) { setError(baby2IdError); return }
      const id1 = birthForm.baby_id_number.replace(/\D/g, '') || birthForm.baby_id_number.trim()
      const id2 = baby2.baby_id_number.replace(/\D/g, '') || baby2.baby_id_number.trim()
      if (id1 && id1 === id2) { setError('שני התאומים חייבים להיות עם תעודות זהות שונות'); return }
    }
    if (!wantsFoodCard && !wantsRecovery) { setError('אנא בחרו לפחות אחת מההטבות: כרטיס מזון או בית החלמה'); return }
    if (wantsRecovery && !birthForm.recovery_home) { setError('אנא בחר בית החלמה'); return }
    if (wantsFoodCard && !cardCenterId) { setError('אנא בחרו מוקד לאיסוף כרטיס המזון'); return }
    if (!birthCertFile) { setError('אנא צרף אישור לידה'); return }
    // בתאומים יש שני אישורי לידה נפרדים — אחד לכל תינוק, לא מסמך משותף.
    if (isTwins && !birthCertFile2) { setError('אנא צרפו אישור לידה עבור כל אחד משני התאומים'); return }
    if (!beneficiary) return
    // ⚠️ חובה: צילומי תעודות הזהות (הבעל והאשה) הם תנאי להגשת הבקשה למשפחה
    // שטרם אושרה. לא ניתן להתקדם בלעדיהם — לא קיימים במערכת וגם לא הועלו כעת.
    if (needsIdWithRequest) {
      const miss = missingRequestIdDocs()
      if (miss.length) { setError(`חובה לצרף את כל צילומי תעודות הזהות והספחים כדי להגיש את הבקשה: ${miss.map(docLabel).join(', ')}`); return }
    }
    setError('')
    setLoading(true)
    try {
      // צירוף צילומי ת.ז (בקשה ראשונה לפני אישור)
      const idUploadErr = needsIdWithRequest ? await uploadRequiredIdDocs() : null
      if (idUploadErr) {
        setError(idUploadErr); setLoading(false); return
      }
      // Upload birth certificate first
      // ⚠️ כשל בהעלאה עוצר את ההגשה. קודם התעלמנו ממנו בשקט (`if (upRes.ok)`)
      // והבקשה נשלחה עם כתובת ריקה — כך נקלטו בקשות לידה בלי אישור לידה כלל,
      // והיולדת הייתה משוכנעת שצירפה. ההודעה מציגה את סיבת הכשל האמיתית
      // (קובץ גדול מדי / סוג לא נתמך), ולא "צרפו אישור לידה" על קובץ שכן צורף.
      const fd = new FormData()
      fd.append('file', birthCertFile)
      fd.append('beneficiary_id', beneficiary.id)
      fd.append('doc_type', 'birth_cert')
      const upRes = await fetchWithRetry('/api/portal/upload-docs', { method: 'POST', body: fd })
      const upData = await upRes.json().catch(() => ({}))
      const certUrl = upRes.ok ? (upData.url ?? '') : ''
      if (!certUrl) {
        setError(upData.error || 'שגיאה בהעלאת אישור הלידה. אנא נסו שוב או צרפו קובץ אחר.')
        setLoading(false); return
      }

      // בתאומים — אישור הלידה השני של התינוק השני, בנפרד מהראשון.
      let certUrl2 = ''
      if (isTwins && birthCertFile2) {
        const fd2 = new FormData()
        fd2.append('file', birthCertFile2)
        fd2.append('beneficiary_id', beneficiary.id)
        fd2.append('doc_type', 'birth_cert')
        const upRes2 = await fetchWithRetry('/api/portal/upload-docs', { method: 'POST', body: fd2 })
        const upData2 = await upRes2.json().catch(() => ({}))
        certUrl2 = upRes2.ok ? (upData2.url ?? '') : ''
        if (!certUrl2) {
          setError(upData2.error || 'שגיאה בהעלאת אישור הלידה השני. אנא נסו שוב או צרפו קובץ אחר.')
          setLoading(false); return
        }
      }

      // רשימת התינוקות — תינוק אחד בלידה רגילה, שניים בתאומים
      const babies = [
        { name: birthForm.baby_name, gender: birthForm.baby_gender, id_type: birthForm.baby_id_type, id_number: birthForm.baby_id_number },
        ...(isTwins ? [{ name: baby2.baby_name, gender: baby2.baby_gender, id_type: baby2.baby_id_type, id_number: baby2.baby_id_number }] : []),
      ]
      const res = await fetchWithRetry(`/api/portal/birth-request${previewCode ? `?preview=${encodeURIComponent(previewCode)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, ...birthForm, wants_food_card: wantsFoodCard, wants_recovery: wantsRecovery, card_center_id: wantsFoodCard ? cardCenterId : null, is_twins: isTwins, babies, birth_certificate_url: certUrl, birth_certificate_url_2: certUrl2 || undefined, baby_name_pending: noBabyName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || `שגיאה בשליחת הבקשה (קוד ${res.status}). אנא נסה שוב או פנה למשרד.`); setLoading(false); return }
      setRequestType('birth')
      setStep('request-sent')
    } catch {
      setError(CONNECTION_LOST_MESSAGE)
    }
    setLoading(false)
  }

  // תזכורת רכה להשלמת שם — לבקשות מאגפים אחרים (לא לידה). אם יש לידה עם שם
  // חסר וטרם אישרו — מציגה חלונית ושומרת את ההמשך; אחרת מחזירה false (לא חוסם).
  const maybeSoftNameReminder = (proceed: () => void): boolean => {
    if (pendingNames.length > 0 && !softNameAck) {
      setSoftNameReminder(() => proceed)
      return true
    }
    return false
  }

  // ── Loan request ──
  const handleLoanRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (maybeSoftNameReminder(() => { void handleLoanRequest(e) })) return
    if (!loanForm.amount || !loanForm.installments || !loanForm.purpose) {
      setError('אנא מלא את כל שדות החובה')
      return
    }
    if (Number(loanForm.amount) > LOAN_MAX_AMOUNT) { setError(`הסכום המרבי הוא ${LOAN_MAX_AMOUNT.toLocaleString('en-US')}$`); return }
    if (Number(loanForm.installments) > 60) { setError('מספר התשלומים המרבי הוא 60'); return }
    if (loanForm.purpose && loanForm.purpose !== WEDDING_PURPOSE && !loanForm.purpose_details.trim()) { setError('אנא פרט את מטרת ההלוואה'); return }
    if (loanForm.purpose === WEDDING_PURPOSE && !loanWeddingFile) { setError('יש לצרף הזמנה של החתונה'); return }
    if (!loanForm.declaration) { setError('אנא בחר תשובה: האם פנית בעבר לגמ"ח חתם סופר?'); return }
    if (!beneficiary) return
    if (needsIdWithRequest) {
      const miss = missingRequestIdDocs()
      if (miss.length) { setError(`לאישור ראשוני אנא צרף גם: ${miss.map(docLabel).join(', ')}`); return }
    }
    setError('')
    setLoading(true)
    try {
      const idUploadErr = needsIdWithRequest ? await uploadRequiredIdDocs() : null
      if (idUploadErr) {
        setError(idUploadErr); setLoading(false); return
      }
      // העלאת מסמך מצורף (הזמנת חתונה — חובה לנישואין; מסמך תומך — לא חובה לשאר) ושיוכו לבקשה
      const documentUrls: { url: string; name: string }[] = []
      const isWedding = loanForm.purpose === WEDDING_PURPOSE
      const fileToUpload = isWedding ? loanWeddingFile : loanOtherFile
      if (fileToUpload) {
        const wf = new FormData()
        wf.append('file', fileToUpload)
        wf.append('beneficiary_id', beneficiary.id)
        wf.append('doc_type', isWedding ? 'wedding_invite' : 'loan_doc')
        const wRes = await fetch('/api/portal/upload-docs', { method: 'POST', body: wf })
        const wData = await wRes.json()
        if (!wRes.ok || !wData.url) { setError('שגיאה בהעלאת המסמך. אנא נסה שוב.'); setLoading(false); return }
        documentUrls.push({ url: wData.url, name: fileToUpload.name })
      }
      // ⚠️ קוד התצוגה המוקדמת נגרר גם להגשה עצמה. בלעדיו הטופס היה נפתח
      // (השערים הוחזרו כפתוחים) אבל השליחה נחסמה בשרת — בדיקה חלקית שאינה
      // מוכיחה שהזרימה עובדת.
      const res = await fetch(`/api/portal/loan-request${previewCode ? `?preview=${encodeURIComponent(previewCode)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, ...loanForm, document_urls: documentUrls }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בשליחת הבקשה'); setLoading(false); return }
      setLoanModalOpen(false)
      setLoanWeddingFile(null)
      setRequestType('loan')
      setStep('request-sent')
    } catch {
      setError('שגיאת רשת. אנא נסה שוב.')
    }
    setLoading(false)
  }

  const handleFinancialAidRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (maybeSoftNameReminder(() => { void handleFinancialAidRequest(e) })) return
    if (!aidReason.trim()) { setError('אנא פרט את סיבת הבקשה'); return }
    if (!aidFile) { setError('אנא צרף מסמך'); return }
    if (!beneficiary) return
    // משפחה שטרם אושרה — חובה שיהיו צילומי ת.ז (מצורפים כעת או שכבר התקבלו במערכת); נשלחים לגורם המאשר
    if (!isApproved) {
      const miss = requiredDocs.filter(d => !docFiles[d] && !existingDocs[d])
      if (miss.length) { setError(`המשפחה טרם אושרה — חובה לצרף ${miss.map(docLabel).join(', ')}`); return }
    }
    setError(''); setLoading(true)
    try {
      if (!isApproved) {
        const fdId = new FormData()
        fdId.append('beneficiary_id', beneficiary.id)
        let any = false
        for (const d of requiredDocs) { if (docFiles[d]) { fdId.append(d, docFiles[d] as File); any = true } }
        if (any) {
          const r = await fetch('/api/portal/upload-docs', { method: 'POST', body: fdId })
          if (!r.ok) { setError('שגיאה בהעלאת תעודת הזהות. אנא נסה שוב.'); setLoading(false); return }
        }
      }
      const fd = new FormData()
      fd.append('beneficiary_id', beneficiary.id)
      fd.append('reason', aidReason.trim())
      fd.append('file', aidFile)
      const res = await fetch(`/api/portal/financial-aid-request${previewCode ? `?preview=${encodeURIComponent(previewCode)}` : ''}`, { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בשליחת הבקשה'); setLoading(false); return }
      setAidModalOpen(false); setAidReason(''); setAidFile(null)
      setRequestType('financial_aid')
      setStep('request-sent')
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setLoading(false)
  }

  // בדיקת בקשת הלוואה פתוחה — נטענת ברגע שיש מוטב מזוהה בסשן, כדי שההתראה
  // תהיה מוכנה לפני שהמשתמש לוחץ על "בקשת הלוואה".
  const beneficiaryId = beneficiary?.id
  // ⚠️ אין setState סינכרוני בגוף ה-effect (react-hooks/set-state-in-effect).
  // גם אין צורך: בלי סשן ה-API מחזיר openLoan:false, וה-.then מאפס ממילא.
  useEffect(() => {
    if (!beneficiaryId) return
    let cancelled = false
    fetch('/api/portal/open-loan')
      .then(r => r.json())
      .then(d => {
        if (cancelled) return
        // ⚠️ מאפס גם כשאין בקשה פתוחה: אחרת התראה של משתמש קודם הייתה
        // נשארת על המסך אחרי החלפת משתמש באותו דפדפן.
        setOpenLoanNotice(d?.openLoan ? {
          message: d.message, since: d.since, status: d.status,
          amount: d.amount, approvedAmount: d.approvedAmount,
          installments: d.installments, monthlyPayment: d.monthlyPayment,
          purpose: d.purpose,
        } : null)
        setRabbiDraft(d?.awaitingRabbiForm
          ? { loanId: String(d.loanId), amount: d.amount ?? null, since: d.since }
          : null)
      })
      // ⚠️ הדגל נדלק גם בכישלון: אחרת תקלת רשת הייתה משאירה את ה-deep-link
      // ממתין לנצח, והמבקש היה נתקע באזור האישי בלי שהטופס ייפתח.
      // החסימה האמיתית יושבת בשרת ממילא, כך שאין כאן סיכון לבקשה כפולה.
      .catch(() => {})
      .finally(() => { if (!cancelled) setOpenLoanLoaded(true) })
    return () => { cancelled = true }
  }, [beneficiaryId])

  // ─── Status badge ───
  const isPending = beneficiary?.eligibility_status === 'pending' || beneficiary?.eligibility_status === 'review'
  const isDocsPending = beneficiary?.eligibility_status === 'docs_pending'
  const isApproved = beneficiary?.eligibility_status === 'approved'
  const isRejected = beneficiary?.eligibility_status === 'rejected'

  // ⚠️ נקודת ההתראה על טאב "בית": יש פעולה שהמשרד ממתין לה. בלעדיה
  // המשפחה עוברת לטאב אחר ולא רואה שביקשו ממנה משהו — וזו בדיוק
  // הסיבה שהתזכורות יושבות ב"בית" ולא בטאב נפרד.

  // Which documents are required — secretary's checklist takes priority, else by marital status
  // ת"ז + ספח כשני קבצים נפרדים לכל בן זוג — הספח (הדף הנלווה, שבו מופיעים
  // הילדים) נדרש לאימות הזהות ולא ניתן להסתפק בצילום התעודה בלבד.
  const docsByMaritalStatus = (() => {
    const ms = beneficiary?.marital_status ?? ''
    if (ms === 'נשואים') return ['id_husband', 'id_husband_appx', 'id_wife', 'id_wife_appx']
    if (['גרוש', 'אלמן'].includes(ms)) return ['id_husband', 'id_husband_appx']
    if (['גרושה', 'אלמנה'].includes(ms)) return ['id_wife', 'id_wife_appx']
    return ['id_husband', 'id_husband_appx']
  })()

  const requiredDocs: string[] = (() => {
    // ⚠️ בבקשת הלוואה הרשימה נגזרת *תמיד* מהמצב המשפחתי ולא מהצ'ק-ליסט
    // של המזכירות: הצ'ק-ליסט נקבע לצורך אישור הרישום ועשוי להיות מצומצם
    // (או ריק, אם כבר הושלם), ואילו כאן נדרשים הצילומים המעודכנים במלואם
    // בכל הגשה — כולל הספח עם כל פרטי הילדים.
    //
    // 🔴 אותו כלל חל על בקשת לידה (רגילה ושקטה): עד כה נדרש אישור לידה
    // בלבד, וצילומי הת"ז נדרשו רק ממשפחה שטרם אושרה — כלומר משפחה מאושרת
    // הגישה בקשה בלי שום מסמך מזהה, והמסמכים נאספו ידנית מחוץ למערכת.
    if (loanModalOpen || step === 'new-birth' || step === 'new-silent-birth') return docsByMaritalStatus
    const rd = (beneficiary?.required_docs ?? '').split(',').map(s => s.trim()).filter(Boolean)
    return rd.length ? rd : docsByMaritalStatus
  })()
  const displayName = beneficiary
    ? [beneficiary.family_name, beneficiary.full_name].filter(Boolean).join(' ')
    : ''

  // קישור mailto ל-igud עם הת"ז (שאיתה התחבר) בשורת הנושא — כדי שהמענה האוטומטי יזהה אוטומטית
  const igudMailto = `mailto:igud@chasamsofer.info?subject=${encodeURIComponent('תעודת זהות ' + (beneficiary?.id_number || pendingAuth?.id || ''))}`
  // מייל המשרד (office) — לבירורי דחייה. נפרד מ-igud (שמשמש לרישום/הטבות).
  const officeMailto = `mailto:office@chasamsofer.info?subject=${encodeURIComponent('בירור דחיית רישום ' + (beneficiary?.id_number || pendingAuth?.id || ''))}`

  // צאצא שטרם אושר — בהגשת הבקשה הראשונה נצרף גם צילומי תעודת זהות (אם עוד לא הועלו).
  //
  // 🔴 בבקשת לידה (רגילה ושקטה) הצילומים נדרשים *תמיד*, גם ממשפחה מאושרת:
  // עד כה נדרש אישור לידה בלבד, ולכן משפחה מאושרת הגישה בקשה בלי שום מסמך
  // מזהה והמסמכים נאספו ידנית מחוץ למערכת. אותו כלל שכבר חל על הלוואות.
  const isBirthRequest = step === 'new-birth' || step === 'new-silent-birth'
  // שלבי הכניסה שלפני האזור האישי — כולם בעיצוב א׳ · מלוטש
  const hpShell = step === 'id-lookup' || step === 'portal-auth' || step === 'not-found' || step === 'found-as-child'
  const needsIdWithRequest = !!beneficiary
    && (!isApproved || isBirthRequest)
    && requiredDocs.some(d => !existingDocs[d])
  // האם עדיין חסרים מסמכים נדרשים (לכרטיס "העלאת מסמכים נדרשים" בדשבורד)
  const docsMissing = !!beneficiary && requiredDocs.some(d => !existingDocs[d])

  // בקשת הבראה ליולדת — זמינה רק לרשומים במצב נשואים
  const canRequestBirth = !!beneficiary?.marital_status && MARRIED_STATUSES.includes(beneficiary.marital_status)

  // מחזירה true רק אם הטופס אכן נפתח — הקפיצה האוטומטית מסתמכת על זה
  // כדי לא לאבד את הכוונה כשהנתונים עדיין לא נטענו.
  const goToBirthForm = (): boolean => {
    if (!gateAllows('maternity', 'עזר יולדות')) return false
    if (!canRequestBirth) { setError('בקשת הבראה ליולדת זמינה לרשומים במצב נשואים בלבד.'); return false }
    if (isDocsPending) { setDocsGateModal(true); return false }
    setError(''); setBabyIdError(''); setNoBabyName(false)
    setIsTwins(false); setBaby2({ baby_gender: '', baby_name: '', baby_id_number: '', baby_id_type: 'id' }); setNoBaby2Name(false); setBaby2IdError('')
    setBirthForm({ birth_date: '', baby_name: '', baby_gender: '', recovery_home: '', notes: '', baby_id_number: '', baby_id_type: 'id' })
    setExistingBabyBirthDate(''); setExistingBaby2BirthDate('')
    setBirthCertFile(null)
    setDocFiles({})
    setCardCenterId('')
    setStep('new-birth')
    return true
  }
  // ⚠️ נטען פעם אחת לכל כניסה של משפחה מזוהה לאזור האישי. אין polling: המצב
  // משתנה נדיר (פתיחה/סגירה מהניהול), ורענון הדף מביא אותו מחדש.
  useEffect(() => {
    if (step !== 'dashboard' || !beneficiary?.id) return
    let alive = true
    const t = setTimeout(() => {
      // הטוקן נשלח גם כאן: בלעדיו השרת יבדוק את החלוקה *הפתוחה* ויחזיר "סגור",
      // והמשפחה שהגיעה מהקישור הייתה רואה מסך סגור למרות שהקישור תקף.
      const qs = `beneficiary_id=${beneficiary.id}${inviteToken ? `&token=${encodeURIComponent(inviteToken)}` : ''}`
      void fetch(`/api/portal/holiday-register?${qs}`, { cache: 'no-store' })
        .then(r => r.json())
        .then(d => {
          if (!alive) return
          // 🔴 נשמר גם כשהרישום סגור: המשפחה עדיין צריכה לראות שהיא
          // רשומה, לבחור מוקד, ולהוריד שובר. קודם הכל נזרק ל-null
          // והמסך נשאר ריק.
          setHoliday(d?.active
            ? {
                open: !!d.open,
                name: String(d.distribution?.name ?? 'חלוקת חגים'),
                year: d.distribution?.year ?? null,
                registered: !!d.registered,
                registeredAt: d.registeredAt ?? null,
                centersOpen: !!d.centersOpen,
                centerId: d.centerId ?? null,
                centerName: d.centerName ?? null,
                hasVoucher: !!d.hasVoucher,
                recipientId: d.recipientId ?? null,
                // 🔴 שער האיסוף ופרטי המוקד. ⚠️ הכתובת והשעות מגיעות
                // מהשרת רק כששער האיסוף פתוח — ראו holiday-register.
                pickupOpen: !!d.pickupOpen,
                pickupNote: d.pickupNote ?? null,
                centerAddress: d.centerAddress ?? null,
                centerHours: d.centerHours ?? null,
                centerPhone: d.centerPhone ?? null,
                phoneOnly: !!d.phoneOnly,
                phoneNumber: d.phoneNumber ?? null,
              }
            : null)
          // ⚠️ סימון שהנתונים *נטענו* — כדי להבחין בין "עדיין טוען" (holiday=null
          // כברירת מחדל) לבין "נטען, והמחלקה/החלוקה סגורה". בלי זה, מי שנכנס מקישור
          // החלוקה כשהיא סגורה לא קיבל שום משוב.
          setHolidayLoaded(true)
        })
        .catch(() => {})
    }, 0)
    return () => { alive = false; clearTimeout(t) }
  }, [step, beneficiary?.id, inviteToken])

  // רישום לחלוקת החגים מהאזור האישי (ערוץ "ממשק דיגיטלי")
  const registerHoliday = async () => {
    if (!beneficiary?.id) return
    setHolidaySaving(true)
    try {
      const res = await fetch('/api/portal/holiday-register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // ⚠️ הטוקן נשלח גם ברישום עצמו, ולא רק בבדיקה: הוא מה שמתיר לשרת
        // לרשום כשהרישום סגור. בלעדיו הרישום היה נדחה אחרי שהמסך כבר הציג
        // "פתוח" — והמשפחה הייתה מקבלת שגיאה על קישור תקין.
        body: JSON.stringify({ beneficiary_id: beneficiary.id, ...(inviteToken ? { token: inviteToken } : {}) }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error || 'הרישום נכשל'); setHolidaySaving(false); return }
      setHoliday(h => h ? { ...h, registered: true } : h)
      setError('')
      // פופאפ מלא: הצלחה חדשה, או "כבר רשומים" עם תאריך הרישום המקורי
      setHolidayModal({
        mode: d.already ? 'already' : 'created',
        name: String(d.distribution ?? holiday?.name ?? 'חלוקת החגים'),
        registeredAt: d.registeredAt ?? null,
      })
    } catch { setError('שגיאת רשת — נסו שוב') }
    setHolidaySaving(false)
  }

  const goToSilentBirthForm = () => {
    if (!gateAllows('maternity', 'עזר יולדות')) return
    if (!canRequestBirth) { setError('בקשה זו זמינה לרשומים במצב נשואים בלבד.'); return }
    if (isDocsPending) { setDocsGateModal(true); return }
    setError(''); setShowSilentInfo(false)
    setSilentForm({ birth_date: '', recovery_home: '', notes: '' })
    setBirthCertFile(null)
    setCardCenterId('')
    setStep('new-silent-birth')
  }
  const handleSilentBirthRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!beneficiary) return
    if (!silentForm.birth_date) { setError('אנא הזן תאריך לידה'); return }
    if (!wantsFoodCard && !wantsRecovery) { setError('אנא בחרו לפחות אחת מההטבות: כרטיס מזון או בית החלמה'); return }
    if (wantsRecovery && !silentForm.recovery_home) { setError('אנא בחר בית החלמה'); return }
    if (wantsFoodCard && !cardCenterId) { setError('אנא בחרו מוקד לאיסוף כרטיס המזון'); return }
    if (!birthCertFile) { setError('אנא צרף מסמך אישור'); return }
    // ⚠️ צילומי הת"ז והספח — אותה דרישה כמו בלידה רגילה ובהלוואה.
    if (needsIdWithRequest) {
      const miss = missingRequestIdDocs()
      if (miss.length) { setError(`חובה לצרף את כל צילומי תעודות הזהות והספחים כדי להגיש את הבקשה: ${miss.map(docLabel).join(', ')}`); return }
    }
    setError(''); setLoading(true)
    try {
      const idUploadErr = needsIdWithRequest ? await uploadRequiredIdDocs() : null
      if (idUploadErr) {
        setError(idUploadErr); setLoading(false); return
      }
      // ⚠️ כמו בלידה רגילה — כשל בהעלאה עוצר, ולא נשלח בשקט בלי מסמך
      const fd = new FormData()
      fd.append('file', birthCertFile)
      fd.append('beneficiary_id', beneficiary.id)
      fd.append('doc_type', 'birth_cert')
      const upRes = await fetchWithRetry('/api/portal/upload-docs', { method: 'POST', body: fd })
      const upData = await upRes.json().catch(() => ({}))
      const certUrl = upRes.ok ? (upData.url ?? '') : ''
      if (!certUrl) {
        setError(upData.error || 'שגיאה בהעלאת המסמך. אנא נסו שוב או צרפו קובץ אחר.')
        setLoading(false); return
      }

      const res = await fetchWithRetry(`/api/portal/birth-request${previewCode ? `?preview=${encodeURIComponent(previewCode)}` : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: beneficiary.id, birth_type: 'silent', birth_date: silentForm.birth_date, recovery_home: silentForm.recovery_home, wants_food_card: wantsFoodCard, wants_recovery: wantsRecovery, card_center_id: wantsFoodCard ? cardCenterId : null, notes: silentForm.notes, birth_certificate_url: certUrl }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || `שגיאה בשליחת הבקשה (קוד ${res.status}). אנא נסה שוב או פנה למשרד.`); setLoading(false); return }
      setRequestType('birth')
      setStep('request-sent')
    } catch {
      setError(CONNECTION_LOST_MESSAGE)
    }
    setLoading(false)
  }
  // ── הורדת טופס אישור הרב ──
  //
  // 🔴 אינו שומר טיוטה ואינו דורש שדה כלשהו.
  //
  // ⚠️ קודם הפונקציה הזו אימתה את כל הטופס ושמרה בקשה בסטטוס
  // awaiting_rabbi_form — כי הטופס נשא את הסכום ומספר התשלומים, ולא
  // ניתן היה להפיקו לפני שנקבעו. משם נגזר כל הסדר הישן: מילוי → הגשה
  // → קבלת הטופס → חזרה בכניסה נפרדת. רבים לא חזרו, והבקשה נותרה
  // טיוטה תקועה שהקפיצה חלונית השלמה בכל כניסה.
  //
  // הסכום והתשלומים הוסרו מהטופס (הרב מאשר ייחוס, לא תנאי הלוואה),
  // ולכן הוא נגזר מפרטי המוטב בלבד וניתן להורדה מיד — עוד לפני
  // שהמבקש מילא דבר.
  const handleDownloadRabbiForm = async () => {
    if (!beneficiary) return
    setError('')
    setRabbiDownloading(true)
    try {
      // ⚠️ מסמן "הצג את הטופס" בלבד. קודם הושמה כאן כתובת מלאה, בעוד
      // שאר הקוד מרכיב ממנו `?loan=<ערך>` — כך נוצרה כתובת מקוננת
      // (`?loan=%2Fapi%2Fportal%2Frabbi-form...`). המסלול מתעלם מהפרמטר
      // ולכן התצוגה שרדה, אך ההורדה נשברה.
      setRabbiFormView('blank')
    } catch {
      setError('שגיאת רשת. אנא נסו שוב.')
    } finally {
      setRabbiDownloading(false)
    }
  }

  // ── הגשת בקשת ההלוואה — פעולה אחת שלמה ──
  //
  // 🔴 מחליפה את הזוג הישן (שמירת טיוטה → העלאת טופס בכניסה נפרדת).
  // המבקש קיבל את טופס אישור הרב בחלונית ההנחיות, החתים אותו, וכעת
  // מגיש הכול יחד: פרטי הבקשה, צילומי הת"ז, והטופס החתום.
  const handleSubmitLoan = async () => {
    if (!beneficiary) return

    // ── ולידציה: כל מה שחסר נאמר לפני שנשלח משהו ──
    if (!loanForm.amount || !loanForm.installments || !loanForm.purpose) {
      setError('יש למלא סכום, מספר תשלומים ומטרה'); return
    }
    if (Number(loanForm.amount) > LOAN_MAX_AMOUNT) {
      setError(`הסכום המרבי הוא ${LOAN_MAX_AMOUNT.toLocaleString('en-US')}$`); return
    }
    if (loanForm.purpose !== WEDDING_PURPOSE && !loanForm.purpose_details.trim()) {
      setError('אנא פרטו את מטרת ההלוואה'); return
    }
    if (!loanForm.declaration) {
      setError('אנא בחרו תשובה: האם פנית בעבר לגמ"ח חתם סופר?'); return
    }
    // ⚠️ צילומי ת"ז מעודכנים — חובה בכל בקשה, גם למשפחה מאושרת שכבר
    // העלתה בעבר. freshOnly: קובץ קיים אינו מספיק.
    const missingIds = missingRequestIdDocs(true)
    if (missingIds.length) {
      setError(`חובה להעלות צילום תעודת זהות מעודכן: ${missingIds.map(idDocLabel).join(', ')}`)
      return
    }
    // ⚠️ שדה חובה: בלי הטופס החתום הבקשה אינה ניתנת לטיפול, ושליחתה
    // הייתה יוצרת בדיוק את מצב הביניים שהתהליך הזה בא לבטל.
    if (!rabbiFormFile) {
      setError('חובה לצרף את טופס אישור הרב החתום'); return
    }

    setError('')
    setLoading(true)
    try {
      // ⚠️ forceFresh — דורס את הקבצים הקיימים בכרטסת. זו המטרה: מרגע
      // ההגשה הצילומים החדשים הם המעודכנים.
      const idUploadErr = await uploadRequiredIdDocs(true)
      if (idUploadErr) {
        setError(idUploadErr)
        return
      }

      const fd = new FormData()
      fd.append('file', rabbiFormFile)
      fd.append('beneficiary_id', beneficiary.id)
      fd.append('doc_type', 'rabbi_form')
      const upRes = await fetch('/api/portal/upload-docs', { method: 'POST', body: fd })
      const upData = await upRes.json()
      if (!upRes.ok || !upData.url) { setError('שגיאה בהעלאת הטופס. אנא נסו שוב.'); return }

      // ⚠️ הבקשה נוצרת ישירות כ-pending ומגיעה למזכיר. אין עוד שלב
      // ביניים — הטופס החתום כבר בידינו.
      const res = await fetch(`/api/portal/loan-draft${previewCode ? `?preview=${encodeURIComponent(previewCode)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beneficiary_id: beneficiary.id,
          ...loanForm,
          rabbi_form_url: upData.url,
          submission_source: 'portal',
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בהגשת הבקשה'); return }

      setRabbiFormFile(null)
      setLoanModalOpen(false)
      setRequestType('loan')
      setStep('request-sent')
    } catch {
      setError('שגיאת רשת. אנא נסו שוב.')
    } finally {
      setLoading(false)
    }
  }

  const goToLoanForm = () => {
    if (!gateAllows('gemach', 'גמ"ח ההלוואות')) {
      if (closedMessages.gemach) setDeptClosedNotice({ title: 'בקשות הלוואה', text: closedMessages.gemach })
      return
    }
    if (isDocsPending) { setDocsGateModal(true); return }
    // ⚠️ לפני הטופס ולא אחריו: הבקשה הפתוחה חוסמת ממילא בשרת, ואין טעם
    // לתת למשפחה למלא סכום, תשלומים ומסמכים כדי לקבל דחייה בסוף.
    if (openLoanNotice) { setOpenLoanModal(true); return }
    setError('')
    setLoanForm({ amount: '', installments: '', purpose: '', purpose_details: '', declaration: '', notes: '' })
    setDocFiles({})
    setRabbiFormFile(null)
    // 🔴 חלונית ההנחיות קודמת לטופס.
    //
    // ⚠️ זה לב היפוך התהליך: קודם המבקש מילא טופס שלם, הגיש, וקיבל את
    // טופס אישור הרב רק בסוף — ואז נדרש לחזור בכניסה נפרדת כדי להעלותו.
    // בפועל רבים לא חזרו, והבקשה נותרה טיוטה תקועה.
    // עכשיו הוא רואה מראש מה נדרש, מוריד את הטופס לפני שמילא דבר,
    // ומגיש פעם אחת עם הכול בפנים.
    setLoanIntroModal(true)
  }
  // פתיחת מודל בקשת הסיוע — חסום אם המחלקה סגורה (חלונית "בפיתוח")
  // 🔴 13.12.2026: נכד מחובר עובר לטופס הסיוע המלא (/medical), שמזהה אותו מהסשן וממלא את פרטיו.
  // החלונית הישנה לא ביקשה פרטי חשבון בנק (חובה) ולא סימנה "נכד החת"ס", ולכן אינה נפתחת עוד.
  const goToAidForm = () => {
    if (!gateAllows('financial_aid', 'סיוע')) return
    setError(''); window.location.assign('/medical')
  }

  // Read the intended action from the URL once on mount (from the email buttons)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const a = params.get('action')
    if (a === 'birth' || a === 'loan' || a === 'docs' || a === 'aid' || a === 'details' || a === 'holiday') {
      intendedAction.current = a
      setArrivedFor(a)
    }
    // ⚠️ קישור רישום עם תוקף. נשמר ב-state ולא ב-ref, כי הבקשה לשרת תלויה בו
    // ו-ref אינו מפעיל את ה-effect מחדש — הטוקן היה מגיע אחרי שהבקשה כבר יצאה.
    const inv = params.get('invite')
    if (inv) setInviteToken(inv)

    // הגיעו מטופס הסיוע: אותה כניסה בדיוק, ואחריה חזרה לטופס. מי שכבר מחובר חוזר מיד.
    const next = sanitizePortalNext(params.get('next'))
    if (next) {
      portalNextRef.current = next
      setPortalNext(next)
      fetch('/api/portal/session', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (d?.ok && d.beneficiary) window.location.assign(next) })
        .catch(() => {})
    }

    // קישור חתום מהמייל (/my/...): הנתיב כבר קבע סשן, כאן משחזרים את המנוי ופותחים את המסך.
    // בלי סשן תקף נשארים בכניסה הרגילה, עם הודעה ידידותית אם הקישור פג.
    const go = params.get('go')
    if (isPortalScreen(go)) {
      const target = SCREEN_TARGETS[go]
      const link = params.get('link')
      if (link === 'expired') setError('הקישור במייל פג תוקף. אפשר להיכנס עם קוד זמני ולהמשיך מאותו מקום.')
      else if (link === 'invalid') setError('הקישור במייל אינו תקין. אפשר להיכנס עם קוד זמני.')
      fetch('/api/portal/session', { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!d?.ok || !d.beneficiary) return
          if (target.action) { intendedAction.current = target.action; setArrivedFor(target.action) }
          if (target.openLineageFix) setLineageFixOpen(true)
          enterDashboard(d.beneficiary, d.documents ?? {})
        })
        .catch(() => {})
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Once the beneficiary reaches their dashboard, jump straight to the intended form
  useEffect(() => {
    if (!intendedAction.current || !beneficiary || step !== 'dashboard') return
    const a = intendedAction.current
    // 🔴 מגן ברזל מפני לולאה אינסופית.
    //
    // ה-effect תלוי ב-`beneficiary` וב-`deptGates` — *אובייקטים*, שזהותם
    // מתחלפת בכל טעינה מחדש — וגם קורא ל-setState. די בכך שאחד מהם ייווצר
    // מחדש כדי שהמחזור יתחיל שוב. הניקוי הלוגי (clearIntent) מטפל במקרה
    // הרגיל, אבל הוא נשען על כך שהחישוב תמיד מכריע נכון; אם מסלול כלשהו
    // יחזיר "לא הוכרע" בטעות — הלשונית מתה.
    // המונה חוסם את זה מכל כיוון: אחרי 3 ניסיונות מוותרים, גם במחיר
    // שהטופס לא ייפתח אוטומטית. דף שנשאר חי עדיף על לשונית שקורסת.
    //
    // 🔴 הוויתור *מנקה את הכוונה*. גרסה קודמת עשתה כאן `return` בלבד,
    // וזו הייתה בדיוק הלולאה שהמגן בא למנוע: הכוונה נשארה דרוכה לנצח,
    // וכל שינוי זהות של beneficiary/deptGates הפעיל את ה-effect מחדש.
    if (deepLinkTries.current > 3) { intendedAction.current = null; return }
    deepLinkTries.current += 1
    // ⚠️ מנקים את הכוונה *רק אחרי* שהפעולה אכן נפתחה. קודם היא נוקתה מיד,
    // ולכן אם הפתיחה נחסמה (נתונים שטרם נטענו, שער מחלקה) — הכוונה אבדה
    // לתמיד והמשתמש נשאר באזור האישי בלי שהטופס ייפתח, בלי הסבר ובלי ניסיון
    // חוזר. עכשיו ה-effect רץ שוב כששערי המחלקות נטענים ומנסה שנית.
    // 🔴 הכוונה מנוקה בכל תוצאה *חוץ* מהמתנה לנתונים שטרם הגיעו.
    //
    // הבאג שהיה כאן: `opened` נגזר מ-goToBirthForm(), שמחזירה false גם כשהיא
    // *הכריעה* (שער סגור / לא נשוי / מסמכים חסרים) — ולא רק כשהיא ממתינה.
    // כך הכוונה לא נוקתה לעולם, ה-effect (שתלוי ב-step) רץ שוב על אותם
    // נתונים, קרא שוב ל-setState, וזה הפעיל אותו מחדש: לולאת רינדור
    // אינסופית שהרגה את הלשונית — "This page couldn't load" בכניסה מקישור
    // המייל ?action=birth. ההכרעה עברה ל-lib/deepLinkAction (נבדקת ביחידה).
    const decision = resolveDeepLinkAction(a, {
      gatesLoaded, holidayLoaded,
      canRequestBirth,
      gateOpen: gateAllows(ACTION_DEPARTMENT[a] ?? ''),
      isDocsPending,
    })
    // ⚠️ בקשת הלוואה שממתינה לבדיקת "הלוואה פתוחה" אינה הכרעה: הכוונה
    // חייבת להישאר דרוכה כדי שה-effect ינסה שוב כשהתשובה תגיע (הוא תלוי
    // ב-openLoanLoaded). ניקוי כאן היה משאיר את המבקש באזור האישי בשקט.
    const opened = a === 'loan' && !openLoanLoaded ? false : decision.clearIntent
    if (decision.error) setError(decision.error)
    if (decision.open === 'docs-gate-modal') setDocsGateModal(true)
    else if (a === 'birth' && decision.open === 'birth-form') goToBirthForm()
    // 🔴 הלוואה: ממתינים לתשובת בדיקת ההלוואה הפתוחה לפני שמחליטים.
    //
    // ⚠️ בלי ההמתנה, מי שכבר יש לו בקשה בתהליך נכנס מקישור המייל וקיבל את
    // טופס ההגשה — כי הבדיקה עוד לא חזרה ו-openLoanNotice היה null. הוא מילא
    // בקשה שלמה ורק בשליחה גילה שהיא נחסמת בשרת.
    // כשיש בקשה פתוחה מציגים את חלונית הפרטים במקום הטופס.
    else if (a === 'loan') {
      if (!openLoanLoaded) { /* opened=false — ה-effect ינסה שוב כשהתשובה תגיע */ }
      else if (openLoanNotice) setOpenLoanModal(true)
      else if (decision.open === 'loan-intro' || (gatesLoaded && !deptGates.gemach && closedMessages.gemach)) goToLoanForm()
    }
    else if (a === 'aid') { if (decision.open === 'aid-modal') goToAidForm() }
    else if (a === 'docs') { setError(''); setDocsPendingReason(null); setStep('docs-needed') }
    // קישור "עדכון פרטים אישיים" מהמייל — פותח ישירות את מסך העריכה
    else if (a === 'details') openEditDetails()
    // ⚠️ קישור חלוקת החגים אינו פותח טופס — אין טופס, יש כפתור אחד בכרטיס.
    // לכן גוללים אליו ומדגישים אותו. אם החלוקה עוד לא נטענה (הבקשה מקבילה
    // לכניסה) — לא מנקים את הכוונה, וה-effect ינסה שוב כשהיא תגיע.
    else if (a === 'holiday') {
      // ⚠️ מחכים שנתוני החלוקה ייטענו לפני שמחליטים מה להציג (holidayLoaded).
      // עד אז — לא מנקים את הכוונה, וה-effect ינסה שוב כשהם יגיעו.
      if (!holidayLoaded) { /* opened=false כבר נקבע ב-decision */ }
      else if (!holiday) {
        // אין חלוקה פעילה כלל (או שהמחלקה סגורה בהגדרות) — כיבוי מוחלט.
        setHolidayModal({ mode: 'closed', name: 'חלוקת החגים' })
      } else if (holiday.registered) {
        // 🔴 רשום — מציגים את מצבו: המוקד שנבחר, בחירה פתוחה, או שובר.
        //
        // ⚠️ זה החלון שבו המשפחה הכי זקוקה למידע, והוא מגיע *אחרי*
        // סגירת הרישום. קודם היא לא ראתה כאן דבר.
        setHolidayModal({
          mode: 'already',
          name: `${holiday.name}${holiday.year ? ` ${holiday.year}` : ''}`,
          registeredAt: holiday.registeredAt,
        })
      } else if (!holiday.open && !holiday.centersOpen) {
        // ⚠️ הרישום נסגר והמשפחה אינה רשומה — אין לה מה לעשות כאן,
        // אבל היא חייבת לדעת למה.
        //
        // 🔴 centersOpen נבדק כאן: "הרישום סגור" ו"בחירת המוקדים סגורה"
        // הם שני שערים נפרדים, ושלב בחירת המוקד מתרחש *דווקא* אחרי
        // שהרישום נסגר. בדיקת holiday.open לבדה הראתה "הרישום סגור כעת"
        // למשפחות בזמן שבחירת המוקדים הייתה פתוחה לרווחה — כלומר חסמה
        // את המסך בדיוק בשלב שבו הן נדרשו לפעול.
        setHolidayModal({ mode: 'closed', name: `${holiday.name}${holiday.year ? ` ${holiday.year}` : ''}` })
      } else if (!holiday.open) {
        // ⚠️ הרישום סגור אך בחירת המוקדים פתוחה, והמשפחה אינה רשומה.
        // אסור להציג "להגשת בקשת רישום" — הרישום סגור והכפתור ייכשל;
        // ואסור להציג "הרישום סגור" בלבד, כי זה מסתיר שהשלב הפעיל הוא
        // בחירת המוקד. לכן: מצב סגור, עם הסבר שמפריד בין השניים.
        setHolidayModal({ mode: 'closed', name: `${holiday.name}${holiday.year ? ` ${holiday.year}` : ''}` })
      } else {
        // פופאפ מלא — הזמנה להירשם לחלוקה הפתוחה, עם כפתור
        setHolidayModal({ mode: 'invite', name: `${holiday.name}${holiday.year ? ` ${holiday.year}` : ''}` })
      }
    }
    if (opened) intendedAction.current = null
    // ⚠️ openLoanLoaded/openLoanNotice בתלויות: בלעדיהם ה-effect לא היה רץ
    // שוב כשבדיקת ההלוואה חוזרת, והכוונה הייתה נשארת דרוכה בלי שיקרה דבר.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, beneficiary, deptGates, gatesLoaded, holiday, openLoanLoaded, openLoanNotice])

  // ── טעינת רשימת המוקדים ──
  // ⚠️ נטענת רק כשהבורר נפתח: רשימה של 26 מוקדים בכל כניסה לאזור
  // האישי היא בקשה מיותרת עבור הרוב, שלא יבחרו מוקד כלל.
  useEffect(() => {
    if (!centerPicker || !holiday?.recipientId || centerData) return
    let alive = true
    void fetch(`/api/portal/holiday-center?recipient_id=${holiday.recipientId}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        if (!alive || !d?.regions) return
        setCenterData({
          regions: d.regions,
          warning: d.warning ?? '',
          deadline: d.deadline ?? null,
          closedReason: d.closedReason ?? null,
          phoneNumber: d.phoneNumber ?? null,
        })
      })
      .catch(() => {})
    return () => { alive = false }
  }, [centerPicker, holiday?.recipientId, centerData])

  /** שמירת הבחירה — אחרי האישור הסופי. */
  const saveCenter = async () => {
    if (!centerConfirm || !holiday?.recipientId) return
    setCenterSaving(true)
    try {
      const r = await fetch('/api/portal/holiday-center', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient_id: holiday.recipientId, center_id: centerConfirm.id }),
      })
      const d = await r.json()
      if (!r.ok) {
        // ⚠️ 409 = מישהו הקדים (טלפון / לשונית אחרת). מרעננים את המצב
        // כדי שהמשפחה תראה את המוקד שנבחר בפועל, ולא הודעת שגיאה בלבד.
        alert(d?.error ?? 'השמירה נכשלה')
        if (r.status === 409) window.location.reload()
        return
      }
      // 🔴 הפופאפ שביקשת: אישור מסודר שהבחירה נקלטה.
      setCenterDone(d.label ?? centerConfirm.label)
      setCenterConfirm(null)
      setCenterPicker(false)
      // ⚠️ עדכון מקומי — כדי שכניסה חוזרת תציג "כבר בחרת" בלי רענון.
      setHoliday(h => h ? { ...h, centerName: d.label ?? centerConfirm.label, centerId: centerConfirm.id } : h)
    } catch {
      alert('שגיאת תקשורת — הבחירה לא נשמרה')
    } finally {
      setCenterSaving(false)
    }
  }

  // משפחה בהשלמת מסמכים — התראה מיידית בכניסה לאזור האישי, פעם אחת.
  useEffect(() => {
    if (step !== 'dashboard' || !beneficiary || !isDocsPending || docsGateShown.current) return
    docsGateShown.current = true
    setDocsGateModal(true)

  }, [step, beneficiary, isDocsPending])

  const handleDocsUpload = async () => {
    if (!beneficiary) return
    // מסמך נחשב קיים אם הועלה קובץ חדש או שכבר התקבל בעבר במערכת
    for (const d of requiredDocs) {
      if (!docFiles[d] && !existingDocs[d]) { setError(`אנא העלה: ${docLabel(d)}`); return }
    }
    setError(''); setDocsUploading(true)
    try {
      const newDocs = requiredDocs.filter(d => docFiles[d])
      // אין קבצים חדשים — כל הנדרש כבר קיים במערכת. אין צורך בהעלאה חוזרת,
      // אבל במעגל תיקונים (docs_pending) חייבים להריץ את בדיקת ההשלמה בצד שרת —
      // אחרת הצאצא נשאר תקוע ב"השלמת מסמכים" בלי שאף אחד יידע שסיים.
      if (newDocs.length === 0) {
        if (beneficiary.eligibility_status === 'docs_pending') {
          try {
            const r = await fetch('/api/portal/docs-complete', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ beneficiary_id: beneficiary.id }),
            })
            const d = await r.json()
            if (r.ok && d.returned) {
              setBeneficiary(b => b ? { ...b, eligibility_status: 'docs_returned', required_docs: '' } : b)
            }
          } catch { /* לא חוסם — הבדיקה תרוץ שוב בפעולה הבאה */ }
        }
        setStep('dashboard')
        setDocsUploading(false)
        return
      }
      const fd = new FormData()
      fd.append('beneficiary_id', beneficiary.id)
      for (const d of newDocs) fd.append(d, docFiles[d] as File)
      const res = await fetch('/api/portal/upload-docs', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בהעלאת המסמכים'); return }
      // עדכון מקומי של המסמכים שהוחלפו, כדי שיוצגו ככבר-קיימים
      setExistingDocs(prev => {
        const next = { ...prev }
        for (const d of newDocs) next[d] = { url: data.url ?? '', name: (docFiles[d] as File).name }
        return next
      })
      setDocFiles({}); setReplaceDoc({})
      // מעגל תיקונים: הסטטוס מתחלף ל"הוחזר תיקון" רק כשהשרת אישר שהכול הושלם
      // (כל המסמכים + תיקון דורות אם נדרש). אם עוד נדרש תיקון דורות — נשארים
      // במסך כדי שהצאצא ישלים גם אותו.
      if (beneficiary.eligibility_status === 'docs_pending' && data.returned) {
        setBeneficiary(b => b ? { ...b, eligibility_status: 'docs_returned', required_docs: '' } : b)
      }
      if (!(beneficiary.lineage_fix_required && !beneficiary.lineage_fixed_at)) setStep('dashboard')
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setDocsUploading(false)
  }

  // ── מעגל תיקונים: תיקון עץ הדורות מהאזור האישי ──
  // המזכירות סימנה שהדורות דורשים תיקון; הצאצא בונה מחדש את השרשרת באותו מבורר
  // כמו בהרשמה, והתיקון נשלח לשרת (השרשרת הישנה נשמרת שם להשוואה).
  const lineageFixNeeded = !!beneficiary?.lineage_fix_required && !beneficiary?.lineage_fixed_at
  // רק הדור שהבדיקה קבעה כשגוי מסומן באדום, כל השאר בלי צבע
  const failedLineageGen = useFailedGeneration(lineageFixNeeded, JSON.stringify(beneficiary?.lineage_chain ?? null))

  // שם הצאצא לדור האחרון בשרשרת — כמו בהרשמה: "שלמה ושרה ניימאן"
  const fixSelfName = (() => {
    if (!beneficiary) return ''
    const married = (beneficiary.marital_status ?? '').startsWith('נשו')
    const given = married && beneficiary.spouse_name
      ? `${beneficiary.full_name} ו${beneficiary.spouse_name}`.trim()
      : (beneficiary.full_name || '')
    return [given, beneficiary.family_name].filter(Boolean).join(' ').trim()
  })()

  // 🔴 הטעינה מראש של בורר התיקון: השרשרת הממוינת (displayChain, כמו בכל המסכים) בלי
  // הנרשם עצמו — כמו בקישור התיקון (prefillForBuilder). ⚠️ השרשרת השמורה מסתיימת בנרשם,
  // וטעינתו כ"אב" גרמה לו להוסיף את עצמו שוב: נרשם פעמיים ודור אחד למטה מדי.
  const fixPrefill = prefillForBuilder(displayChain(beneficiary?.lineage_chain ?? null, null))
    .map(c => ({ name: c.name, relation: rel(c.relation) }))

  const handleFixLineageSubmit = async () => {
    if (!beneficiary) return
    if (!fixLineageResult.valid) { setError('יש להשלים את שרשרת הדורות — כולל הוספת עצמך כדור האחרון וסימון בן/חתן.'); return }
    setError(''); setFixLineageSubmitting(true)
    try {
      const anc = fixLineageResult.ancestors
      // ⚠️ כמו בהרשמה: כשהנרשם סימן "זה אני" הצומת האחרון הוא הוא — לא מוסיפים דור
      // ולא צומת חדש, אחרת הוא נרשם פעמיים ומוזז דור אחד למטה.
      const selfExisting = fixLineageResult.selfIsExisting
      const chain = [
        { generation: 1, name: 'רבינו החתם סופר', relation: null as 'son' | 'son_in_law' | null },
        ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation })),
        ...(selfExisting ? [] : [{ generation: anc.length + 2, name: fixSelfName, relation: fixLineageResult.selfRelation }]),
      ]
      const res = await fetch('/api/portal/fix-lineage', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beneficiary_id: beneficiary.id,
          lineage_node_id: fixLineageResult.nodeId,
          lineage_manual: anc.filter(a => a.isNew).map(a => a.name),
          lineage_chain: chain,
          lineage_new_nodes: [
            ...anc.filter(a => a.isNew).map(a => ({ name: a.name, relation: a.relation })),
            ...(selfExisting ? [] : [{ name: fixSelfName, relation: fixLineageResult.selfRelation }]),
          ],
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'שגיאה בשליחת התיקון'); return }
      setBeneficiary(b => b ? {
        ...b,
        lineage_fixed_at: new Date().toISOString(),
        lineage_chain: chain,
        ...(data.returned ? { eligibility_status: 'docs_returned' as const, required_docs: '' } : {}),
      } : b)
    } catch { setError('שגיאת רשת. אנא נסה שוב.') }
    setFixLineageSubmitting(false)
  }

  // הצגת שדה מסמך זהות: קובץ חדש שנבחר / קובץ שכבר התקבל (עם אפשרות החלפה) / שדה העלאה
  // forceFresh — חובה להעלות קובץ *חדש*, גם אם כבר קיים אחד במערכת.
  //
  // ⚠️ בבקשת הלוואה זו דרישה מהותית ולא נוחות: הקובץ הקיים עשוי להיות
  // ישן, והספח חייב לשקף את הרכב המשפחה *כיום*. הצגת "הקובץ כבר התקבל"
  // הייתה אומרת למבקש שאין לו מה לעשות, והבקשה הייתה נשענת על מסמך לא
  // עדכני. במצב הזה לא מוצג הקובץ הקיים כלל — רק משבצת העלאה.
  const renderIdDocSlot = (docType: string, label: string, forceFresh = false) => {
    const file = docFiles[docType] ?? null
    const setFile = (f: File | null) => setDocFile(docType, f)
    const existing = forceFresh ? undefined : existingDocs[docType]
    const replacing = !!replaceDoc[docType]
    return (
      <div className="border border-slate-200 rounded-xl p-4">
        <p className="text-sm font-semibold text-slate-700 mb-1 flex items-center gap-2 flex-wrap">
          {label}
          {/* ספח — מספיק אחד מבין הבעל/האשה. מסומן כלא-חובה-בנפרד */}
          {docType.endsWith('_appx') && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">מספיק ספח אחד (בעל או אשה)</span>
          )}
        </p>
        {/* ת"ז והספח הם שני קבצים נפרדים — ההנחיה משתנה לפי המשבצת */}
        {docType.endsWith('_appx') ? (
          <div className="mb-3">
            {/* 🔴 הדרישה המרכזית, בשורה נפרדת ובולטת.
                ⚠️ קודם היא הייתה משפט אחד בתוך פסקה, ולכן נבלעה — משפחות
                העלו ספח חלקי (עמוד ראשון בלבד, בלי הילדים), והמסמך הוחזר.
                כל החזרה כזו היא סבב נוסף מול המשפחה ועיכוב בבקשה. */}
            <p className="flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[13px] font-extrabold text-red-700">
              <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
              <span>חובה להעלות ספח מלא — כולל כל דפי הילדים.</span>
            </p>
            <p className="text-xs text-slate-500 mt-1.5">
              הספח הוא הדף הנלווה לתעודת הזהות. יש לצלם את כל העמודים שבהם רשומים הילדים.
              מספיק ספח אחד (של הבעל או של האשה); ניתן לצרף גם את שניהם.
            </p>
          </div>
        ) : (
          <p className="text-xs font-bold text-red-600 mb-3">צילום ברור של תעודת הזהות עצמה</p>
        )}
        {file ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-3 py-2">
              <span className="text-sm text-green-700 flex items-center gap-2 min-w-0">
                <CheckCircle2 size={14} className="flex-shrink-0" />
                <span className="truncate">{file.name}</span>
              </span>
              <button type="button" onClick={() => setFile(null)} className="text-red-400 hover:text-red-600 flex-shrink-0">
                <X size={14} />
              </button>
            </div>

            {/* קבצים נוספים לאותה קטגוריה */}
            {(extraDocs[docType] ?? []).map((xf, i) => (
              <div key={i} className="flex items-center justify-between bg-green-50/70 border border-green-200 rounded-lg px-3 py-2">
                <span className="text-sm text-green-700 flex items-center gap-2 min-w-0">
                  <CheckCircle2 size={14} className="flex-shrink-0" />
                  <span className="truncate">{xf.name}</span>
                </span>
                <button type="button" onClick={() => removeExtraDoc(docType, i)}
                  className="text-red-400 hover:text-red-600 flex-shrink-0">
                  <X size={14} />
                </button>
              </div>
            ))}

            {/* 🔴 הוספת קובץ נוסף — לספח מרובה עמודים, צילום דו-צדדי, או
                מסמך שנסרק לשניים. עד כה כל בחירה דרסה את הקודמת. */}
            <label className="flex items-center justify-center gap-1.5 cursor-pointer rounded-lg border border-dashed border-emerald-300 bg-emerald-50/50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 transition-colors">
              <Plus size={13} /> הוספת קובץ נוסף לאותו מסמך
              <input type="file" accept={UPLOAD_ACCEPT} className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0]
                  if (f) addExtraDoc(docType, f)
                  // ⚠️ איפוס הערך: בלעדיו בחירת אותו קובץ פעמיים ברצף
                  // אינה מפעילה onChange כלל.
                  e.target.value = ''
                }} />
            </label>
          </div>
        ) : existing && !replacing ? (
          <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-3 py-2.5">
            <span className="text-sm text-green-700 flex items-center gap-2 min-w-0">
              <CheckCircle2 size={14} className="flex-shrink-0" />
              <span className="truncate">הקובץ כבר התקבל במערכת</span>
            </span>
            <div className="flex items-center gap-3 flex-shrink-0">
              {existing.url && (
                <ViewDocButton url={existing.url} name={existing.name}
                  className="text-xs text-indigo-600 hover:text-indigo-800 underline">צפייה</ViewDocButton>
              )}
              {existing.url && (
                <button type="button" onClick={() => { downloadDocDirect(existing.url!, existing.name).catch(() => {}) }}
                  className="text-xs text-emerald-600 hover:text-emerald-800 underline">הורדה</button>
              )}
              <button type="button" onClick={() => setReplaceDoc(p => ({ ...p, [docType]: true }))}
                className="text-xs text-slate-500 hover:text-slate-700 underline">החלף קובץ</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 cursor-pointer bg-slate-50 hover:bg-indigo-50 border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl px-4 py-3 transition-all duration-150">
              <Upload size={16} className="text-slate-400" />
              <span className="text-sm text-slate-500">לחץ להעלאת קובץ</span>
              <input type="file" accept={UPLOAD_ACCEPT} className="hidden"
                onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <p className="text-xs text-slate-400">{UPLOAD_HINT}</p>
            {existing && replacing && (
              <button type="button" onClick={() => setReplaceDoc(p => ({ ...p, [docType]: false }))}
                className="text-xs text-slate-400 hover:text-slate-600 self-start">ביטול — השאר את הקובץ הקיים</button>
            )}
          </div>
        )}
      </div>
    )
  }

  // קטע העלאת צילומי ת"ז — מוצג בראש כל טופס בקשה כשהמשפחה טרם אושרה (לפני הבקשה עצמה).
  const idDocLabel = (d: string) => {
    const married = beneficiary?.marital_status === 'נשואים'
    if (d === 'id_husband') return married ? 'תעודת זהות — הבעל' : 'תעודת זהות שלך'
    if (d === 'id_husband_appx') return married ? 'ספח תעודת הזהות — הבעל' : 'ספח תעודת הזהות שלך'
    if (d === 'id_wife') return 'תעודת זהות — האשה'
    if (d === 'id_wife_appx') return 'ספח תעודת הזהות — האשה'
    return docLabel(d)
  }
  // forceFresh — בבקשת הלוואה הצילומים נדרשים *מחדש* בכל הגשה, גם ממשפחה
  // מאושרת. לכן הקטע מוצג תמיד ולא רק לפני אישור.
  // 🔴 בבקשת לידה (רגילה ושקטה) הקטע מוצג גם למשפחה מאושרת — השרת דורש
  // את הצילומים, ובלי הקטע לא היה איפה להעלות אותם (ראו portalIdDocsSection).
  // bare — בתוך כרטיס "מסמכים" של מעטפת הבקשה (RequestShell): בלי Card משלו.
  // משבצת קומפקטית לכרטיס "מסמכים" של מעטפת הבקשה — אותה התנהגות בדיוק כמו
  // renderIdDocSlot (קובץ נוסף, קובץ קיים + החלפה), בעיצוב קצר ומסודר.
  const renderIdDocCompact = (docType: string, label: string, forceFresh: boolean) => {
    const file = docFiles[docType] ?? null
    const setFile = (f: File | null) => setDocFile(docType, f)
    const existing = forceFresh ? undefined : existingDocs[docType]
    const replacing = !!replaceDoc[docType]
    const isAppx = docType.endsWith('_appx')
    // מספיק ספח אחד — אחרי שצורף ספח של בן הזוג, המשבצת הזו אינה חובה
    const optional = isAppx && !file && requiredDocs.some(x => x !== docType && x.endsWith('_appx') && has(x, forceFresh))
    const okRow =(text: string, onClear?: () => void, extra?: React.ReactNode) => (
      <div className="flex items-center gap-2.5 px-3 py-2.5 border border-[#2c6a4e] bg-[#e3efe8] rounded-md min-h-[52px]">
        <CheckCircle2 size={18} className="text-[#2c6a4e] flex-shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[#16213a]">{text}</span>
        {extra}
        {onClear && <button type="button" onClick={onClear} aria-label="הסרה" className="text-[#9b2c2c] p-1 rounded hover:bg-white/60"><X size={15} /></button>}
      </div>
    )
    return (
      <div className="flex flex-col gap-1.5 min-w-0">
        <span className="text-sm font-semibold text-[#16213a]">
          {label}{optional ? <span className="text-xs font-normal text-[#6f6a5e] ms-1.5">(לא חובה — כבר צורף ספח)</span> : <span className="text-[#a87a2f] ms-0.5">*</span>}
        </span>
        {file ? (
          <>
            {okRow(file.name, () => setFile(null))}
            {(extraDocs[docType] ?? []).map((xf, i) => (
              <div key={i}>{okRow(xf.name, () => removeExtraDoc(docType, i))}</div>
            ))}
            {/* 🔴 קובץ נוסף — לספח מרובה עמודים או צילום דו-צדדי */}
            <label className="self-start inline-flex items-center gap-1 cursor-pointer text-xs font-bold text-[#2c6a4e] hover:underline">
              <Plus size={13} /> הוספת עמוד נוסף
              <input type="file" accept={UPLOAD_ACCEPT} className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) addExtraDoc(docType, f); e.target.value = '' }} />
            </label>
          </>
        ) : existing && !replacing ? (
          okRow('כבר במערכת', undefined, (
            <span className="flex items-center gap-2.5 text-xs flex-shrink-0">
              {existing.url && <ViewDocButton url={existing.url} name={existing.name} className="text-[#1e3d73] underline">צפייה</ViewDocButton>}
              <button type="button" onClick={() => setReplaceDoc(p => ({ ...p, [docType]: true }))} className="text-[#465068] underline">החלפה</button>
            </span>
          ))
        ) : (
          <>
            <label className="flex items-center gap-2.5 px-3 py-2.5 min-h-[52px] border border-dashed border-[#cbbfa8] bg-white rounded-md cursor-pointer hover:border-[#1e3d73] transition">
              <span className="w-8 h-8 rounded-full bg-[#e9edf5] text-[#132a52] grid place-items-center flex-none"><Upload size={15} /></span>
              <span className="min-w-0">
                <b className="block text-sm font-semibold text-[#16213a]">לחצו להעלאה</b>
                <small className="block text-xs text-[#6f6a5e] truncate">{isAppx ? 'כל העמודים שבהם רשומים הילדים' : 'צילום ברור של התעודה עצמה'}</small>
              </span>
              <input type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={e => setFile(e.target.files?.[0] ?? null)} />
            </label>
            {existing && replacing && (
              <button type="button" onClick={() => setReplaceDoc(p => ({ ...p, [docType]: false }))}
                className="self-start text-xs text-[#6f6a5e] hover:text-[#16213a]">ביטול — השארת הקובץ הקיים</button>
            )}
          </>
        )}
      </div>
    )
  }

  const renderIdDocsSection = (forceFresh = false, bare = false) => {
    if (!shouldShowIdDocsSection({ hasBeneficiary: !!beneficiary, isApproved, isBirthRequest, forceFresh })) return null
    // ── גרסה קומפקטית לכרטיס "מסמכים" (בקשת יולדת / הלוואה) ──
    if (bare) {
      const hasAppx = requiredDocs.some(d => d.endsWith('_appx'))
      return (
        <div className="border-t border-[#e3dbcc] pt-4 flex flex-col gap-3">
          <div>
            <div className="text-[15px] font-bold text-[#16213a]">תעודות זהות וספח</div>
            <p className="text-[13px] text-[#6f6a5e] m-0">
              {forceFresh
                ? 'בכל בקשת הלוואה מעלים צילומים עדכניים, גם אם כבר שלחתם בעבר. הם יחליפו את הקיימים.'
                : 'צילומים ברורים. מספיק ספח אחד — של הבעל או של האשה.'}
            </p>
          </div>
          {hasAppx && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-md border border-[#f0c9c9] bg-[#fbeeee] text-[13px] font-extrabold text-[#9b2c2c]">
              <AlertCircle size={15} className="flex-shrink-0" />
              חובה להעלות ספח מלא — כולל כל דפי הילדים
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
            {requiredDocs.map(d => (
              <div key={d}>{renderIdDocCompact(d, idDocLabel(d), forceFresh)}</div>
            ))}
          </div>
        </div>
      )
    }
    const wrap = (inner: React.ReactNode) => bare
      ? <div className="border-t border-[#e3dbcc] pt-4">{inner}</div>
      : <Card>{inner}</Card>
    return wrap(
      <>
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center flex-shrink-0">
            <FileText size={20} className="text-amber-600" />
          </div>
          <div>
            <p className="font-semibold text-slate-900 mb-1">צילומי תעודות זהות</p>
            {forceFresh ? (
              <p className="text-sm text-slate-600 leading-relaxed">
                לצורך הגשת הבקשה יש להעלות צילום תעודת זהות מעודכן, כולל ספח מלא עם כל פרטי הילדים.
              </p>
            ) : (
              <p className="text-sm text-slate-600 leading-relaxed">
                לצורך הגשת בקשה למערכת יש להעלות תחילה צילומי תעודות זהות. לאחר מכן ניתן למלא את הבקשה למטה — הבקשה והמסמכים יישלחו יחד.
              </p>
            )}
          </div>
        </div>

        {/* 🔴 בהלוואה — הבהרה שאין להסתמך על מסמך קיים.
            ⚠️ בלי זה המבקש רואה משבצת העלאה ריקה ומניח שמדובר בתקלה,
            כי הוא *יודע* שהעלה מסמכים בעבר. ההסבר הופך את הדרישה למכוונת. */}
        {forceFresh && (
          <div className="mb-4 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
            <AlertCircle size={15} className="flex-shrink-0 mt-0.5 text-red-600" />
            <p className="text-[13px] font-bold text-red-700 leading-relaxed">
              חובה להעלות את הצילומים מחדש עבור בקשה זו — גם אם כבר העליתם בעבר.
              המסמכים החדשים יחליפו את הקיימים בכרטסת.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-4">
          {requiredDocs.map(d => (
            <div key={d}>{renderIdDocSlot(d, idDocLabel(d), forceFresh)}</div>
          ))}
        </div>
      </>
    )
  }
  // האם צילומי הת"ז נדרשים בטופס הנוכחי, והאם כולם כבר צורפו
  const idDocsDone = (forceFresh = false) =>
    !shouldShowIdDocsSection({ hasBeneficiary: !!beneficiary, isApproved, isBirthRequest, forceFresh })
    || missingRequestIdDocs(forceFresh).length === 0

  // פרטי המשפחה לפאנל הכחול של טופסי הבקשה
  // בדיקת סדר הדורות בטפסי לידה והלוואה: הודעה, הצגה וכפתור תיקון.
  // השרת דוחה בפועל סדר דורות שגוי — ראו lib/lineageGate.
  const lineageCheckCard = beneficiary ? (
    <LineageCheckCard
      chain={beneficiary.lineage_chain}
      selfName={fixSelfName}
      onChainUpdated={c => setBeneficiary(b => b ? { ...b, lineage_chain: c } : b)}
    />
  ) : null

  const familyInfo: FamilyInfo = (() => {
    const b = beneficiary
    if (!b) return { familyName: '' }
    const fam = b.family_name?.trim()
    const self = [b.full_name, fam].filter(Boolean).join(' ')
    const femaleHead = ['גרושה', 'אלמנה'].includes(b.marital_status ?? '')
    return {
      familyName: fam ? `משפחת ${fam}` : b.full_name,
      husband: femaleHead ? undefined : self,
      husbandId: femaleHead ? undefined : b.id_number,
      wife: femaleHead ? self : b.spouse_name || undefined,
      wifeId: femaleHead ? b.id_number : b.spouse_id_number || undefined,
      phone: b.phone,
      email: b.email,
      address: [b.address, b.city].filter(Boolean).join(', ') || undefined,
    }
  })()

  const backToDashboard = () => {
    setStep('dashboard')
    setError('')
    setPendingConfirmed(false)
  }

  // שליחת בקשת תיקון סדר הדורות. ההצעה ממתינה לאישור המנהל ואינה
  // משנה את העץ — ראו app/api/portal/lineage-fix.
  const submitLineageFix = async () => {
    setLineageFixErr('')
    setLineageFixSending(true)
    try {
      // ⚠️ אותו מבנה בדיוק כמו בהרשמה ובתיקון שהמשרד דורש (ראו
      // handleFixLineageSubmit): דור 1 הוא רבינו החתם סופר, אחריו
      // האבות לפי הסדר, והמבקש עצמו אחרון.
      // ─────────────────────────────────────────────────────────────────
      // 🔴 השרשרת נשלחת גם כשאינה "valid" — כאן זה *תיקון*, לא הרשמה.
      //
      // ⚠️ valid דורש שהמבקש יוסיף את עצמו כדור נוסף ויבחר בן/חתן. זה
      // נכון בהרשמה, אבל מי שבא לתקן שם בדור 4 אינו מוסיף את עצמו —
      // ולכן valid נשאר false, השרשרת המתוקנת *לא נשלחה כלל*, ולמשרד
      // הגיעה הערה חופשית בלבד. המשפחות דיווחו שהתיקון "לא עובד",
      // והוא באמת לא הגיע (15.09).
      //
      // ⚠️ מספיק שיש דור אחד עם שם. תקינות מלאה נבדקת במשרד ממילא —
      // זו בקשה לאישור, לא כתיבה ישירה לעץ.
      //
      // ⚠️ המבקש עצמו נוסף רק כשבחר קשר, אחרת היינו מוסיפים לו דור
      // שהוא לא ביקש.
      // ─────────────────────────────────────────────────────────────────
      const anc = (portalFixLineage?.ancestors ?? []).filter(a => a.name?.trim())
      const selfRel = portalFixLineage?.selfRelation as string | null
      // ⚠️ "זה אני": הדור האחרון באבות הוא המבקש עצמו — לא מוסיפים אותו שוב
      const selfExisting = !!portalFixLineage?.selfIsExisting
      const chain = anc.length ? [
        { generation: 1, name: 'רבינו החתם סופר', relation: null as string | null },
        ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation as string | null })),
        ...(!selfExisting && selfRel && fixSelfName?.trim()
          ? [{ generation: anc.length + 2, name: fixSelfName, relation: selfRel }]
          : []),
      ] : null

      const res = await fetch('/api/portal/lineage-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lineageFixText, ...(chain ? { chain } : {}) }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setLineageFixErr(d.error ?? 'שליחת הבקשה נכשלה'); return }

      // 🔴 השרשרת המעודכנת נכנסת למסך מיד.
      //
      // ⚠️ עד כה המצב המקומי לא התעדכן, והמוטב המשיך לראות את הייחוס
      // הישן עד רענון ידני — כלומר שלח תיקון, ראה שלא השתנה כלום,
      // ודיווח שהמערכת לא עובדת. התיקון כן נשמר.
      if (Array.isArray(d.lineage_chain)) {
        setBeneficiary(b => b ? { ...b, lineage_chain: d.lineage_chain } : b)
      }

      // 🔴 עדיין פחות משבעה דורות: נשאר נדחה, והעורך נשאר פתוח עם ההסבר
      if (d.tooFew) { setLineageFixErr(d.message ?? 'שימו לב, יש טעות בסדר הדורות שלכם'); return }

      // ⚠️ מבחין בין קליטה מיידית לבין בקשה שנשארה לטיפול ידני:
      // טקסט חופשי בלי שרשרת מובנית, או מקרה עמימות שההחלה נכשלה בו.
      // הודעת "נשמר" על בקשה שלא הוחלה היא בדיוק השקר שגרם לבלבול.
      setLineageFixApplied(d.applied === true)
      setLineageFixDone(true)
      setLineageFixText('')
      setPortalFixLineage(null)
    } catch {
      setLineageFixErr('שגיאת רשת — נסו שוב')
    } finally {
      setLineageFixSending(false)
    }
  }

  /**
   * סגירת טופס בקשה.
   *
   * 🔴 מי שהגיע מקישור ייעודי (?action=loan וכדומה) יוצא מהמערכת, ולא
   * נוחת באזור האישי.
   *
   * ⚠️ הקישור שבמייל מיועד לפעולה אחת — הגשת בקשה למחלקה מסוימת. מי
   * שביטל אותה לא ביקש לראות את התיק המלא שלו, ונחיתה שם היא מסך שלא
   * ביקש. מי שרוצה לאזור האישי נכנס בקישור הראשי.
   *
   * ⚠️ מי שנכנס בדרך הרגילה כן חוזר לאזור האישי — שם הוא היה קודם.
   */
  const closeRequestForm = () => {
    if (arrivedFor) backToHome()
    else backToDashboard()
  }
  const backToHome = () => {
    setStep('id-lookup')
    setIdInput('')
    setError('')
    setRegDocType('id')
    setSpouseDocType('id')
    setBeneficiary(null)
    setPendingConfirmed(false)
    setExistingDocs({})
    setReplaceDoc({})
    setDocFiles({})
    setShowOtherMarital(false)
    setChildMatch(null)
    setChildParentLineage(null)
    setChildSelf(null)
    setLineageResult({ valid: false, nodeId: null, ancestors: [], selfRelation: null, selfIsExisting: false })
  }

  return (
    <EditProvider editing={!!editMode} texts={texts ?? {}} setKey={(k, v) => onTextChange?.(k, v)}>
    <div className={`min-h-screen flex flex-col ${hpShell ? 'hp-root' : 'bg-gradient-to-br from-slate-50 via-indigo-50 to-slate-100'}`} dir="rtl">
      {hpShell && (<><style>{HP_CSS}</style><div className="hp-halo" /></>)}

      {/* חלון הצהרת ייחוס — לפני בחירת סדר הדורות (טופס ציבורי) */}
      {declModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl">
          {/* ⚠️ הכל חייב להיכנס לחלונית בלי גלילה: זו הצהרה שחייבים *לראות*
              במלואה לפני שמסמנים אותה, וגלילה מסתירה בדיוק את האזהרה החזקה
              שמעל הסימון. לכן הריווח והגדלים צפופים, והגלילה נשארת רק כרשת
              ביטחון למסכים נמוכים במיוחד. */}
          <div className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[95vh] overflow-y-auto p-4 sm:p-5"
            style={{ animation: 'pop-in 0.25s ease-out' }}>
            <h2 className="text-lg sm:text-xl font-extrabold text-center text-indigo-900 mb-2.5">שלום וברכה!</h2>
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 mb-2.5">
              <p className="text-[14.5px] font-bold text-amber-900 mb-1.5 text-center leading-snug">
                הרישום מיועד אך ורק לנכדי רבינו החתם סופר!
              </p>
              <p className="text-[12.5px] text-amber-900 leading-snug mb-2">
                אך ורק למי שיש בידיהם יחוס ברור ומוסמך דור אחר דור עד החתם סופר, אין להתבסס בשום אופן על השערות או שמועות,
                ולא על חצאי עדויות.
              </p>
              {/* ⚠️ ההסתייגות הזו היא הלב: מי שקיבל בעבר אישור או הטבה מניח שסדר
                  היחוס שלו אושר. לכן היא מודגשת חזק — טקסט כבד, רקע אדמדם ומסגרת. */}
              <p className="text-[13.5px] font-extrabold text-red-900 leading-[1.5] bg-red-50 border-2 border-red-300 rounded-lg px-3 py-2.5" style={{ fontFamily: 'David, "Frank Ruhl Libre", Georgia, serif' }}>
                גם אלו שבעבר קיבלו מאיתנו אישור או הטבה מסוימת, אין לראות בכך אישור על סדר הייחוס. ואין להם בשום אופן להרשם כעת עד שיהיה בידם סדר יחוס מוסמך ודאי ומוחלט דור אחר דור עד החתם סופר.
              </p>
            </div>
            {/* אזהרה חזקה במיוחד — בכל ספק אין להירשם. מודגשת מאוד, ממש לפני ההצהרה. */}
            <div className="rounded-xl border-[3px] border-red-500 bg-red-600 p-3 mb-2.5 shadow-lg">
              <p className="text-[15.5px] font-black text-white text-center leading-snug" style={{ fontFamily: 'David, "Frank Ruhl Libre", Georgia, serif' }}>
                ⚠️ בכל ספק או פקפוק בסדר היחוס —<br />
                אין להירשם בשום אופן!
              </p>
              <p className="mt-1.5 text-[13px] font-bold text-white text-center leading-snug">
                עד לבירור הספק, ועד שיהיה בידכם סדר היחוס הוודאי מדור לדור,
                בלי שום ספק או פקפוק!
              </p>
            </div>
            <label className="flex items-center gap-2.5 cursor-pointer rounded-xl border-2 border-indigo-200 bg-indigo-50/60 px-3 py-2.5 mb-2.5 hover:bg-indigo-50 transition-all duration-150">
              <input type="checkbox" checked={lineageDeclared}
                onChange={e => setLineageDeclared(e.target.checked)}
                className="w-5 h-5 accent-indigo-600 flex-shrink-0" />
              <span className="text-[13.5px] font-bold text-slate-800">הרינו מצהירים כי אנו עומדים בקריטריון הנ&quot;ל</span>
            </label>
            <button type="button" disabled={!lineageDeclared} onClick={() => setDeclModalOpen(false)}
              className="w-full bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] active:scale-[0.98] disabled:shadow-none disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl py-2.5 text-[14.5px] transition-all duration-150">
              להמשך — בחירת סדר הדורות
            </button>
          </div>
        </div>
      )}

      {/* חלון הסבר — בקשה לאחר לידה שקטה */}
      {showSilentInfo && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl">
          <div className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto p-6"
            style={{ animation: 'pop-in 0.25s ease-out' }}>
            <button type="button" onClick={() => setShowSilentInfo(false)}
              className="absolute top-4 left-4 text-slate-400 hover:text-slate-600">
              <X size={20} />
            </button>
            <div className="w-14 h-14 mx-auto bg-rose-100 rounded-2xl flex items-center justify-center mb-4">
              <Heart size={26} className="text-rose-600" />
            </div>
            <h2 className="text-xl font-extrabold text-center text-rose-900 mb-4">בקשה לאחר לידה שקטה</h2>
            <div className="rounded-2xl border-2 border-rose-200 bg-rose-50 p-5 mb-5 text-sm text-rose-900 leading-relaxed space-y-3">
              <p>
                אנו משתתפים בצערכם. הסיוע מיועד לאמהות שעברו <strong>לידה שקטה משבוע 22 ואילך</strong>,
                ומאפשר שהייה והבראה בבית החלמה לצורך החלמה גופנית ונפשית.
              </p>
              <p>
                בבקשה זו <strong>אין צורך</strong> להזין שם, תעודת זהות או פרטי תינוק — אנא צרפו מסמך אישור בלבד.
                פרטי האם נלקחים מהרישום הקיים שלכם במערכת.
              </p>
              <p className="font-semibold">
                הסיוע ניתן בדיסקרטיה מלאה ובהבנה מירבית לרגישות התקופה.
              </p>
            </div>
            <button type="button" onClick={goToSilentBirthForm}
              className="w-full bg-gradient-to-b from-rose-500 to-rose-700 hover:from-rose-600 hover:to-rose-800 disabled:from-rose-300 disabled:to-rose-300 shadow-[0_6px_16px_-6px_rgba(225,29,72,0.5)] hover:shadow-[0_10px_22px_-8px_rgba(225,29,72,0.6)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-semibold rounded-xl py-3 transition-all duration-150">
              להמשך הבקשה
            </button>
          </div>
        </div>
      )}

      {/* ⚠️ הוסר: חלונית "המערכת בפיתוח" למחלקה סגורה. לפי בקשת המנהל, מחלקה
          סגורה אינה מוזכרת כלל — קישור ישן למחלקה סגורה פשוט חוזר לאזור האישי
          בשקט (gateAllows מחזיר false בלי מודל). */}

      {/* תזכורת השלמת שם — נפתחת בהגשת לידה כשלא מולא שם. לא חוסמת. */}
      {nameReminderOpen && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl">
          <div className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6"
            style={{ animation: 'pop-in 0.25s ease-out' }}>
            <div className="w-14 h-14 mx-auto bg-indigo-100 rounded-2xl flex items-center justify-center mb-4">
              <Baby size={26} className="text-indigo-600" />
            </div>
            <h2 className="text-lg font-extrabold text-center text-slate-900 mb-2">עדיין לא מולא שם התינוק</h2>
            <p className="text-sm text-slate-600 text-center mb-5 leading-relaxed">
              לא הזנתם את שם התינוק/ת. ניתן להשלים עכשיו, או להמשיך ולהשלים מאוחר יותר
              מהאזור האישי. <strong>לתשומת לבכם:</strong> כדי להגיש בקשת לידה נוספת בעתיד,
              יש להשלים תחילה את השם הזה.
            </p>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => setNameReminderOpen(false)}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl py-2.5 transition-colors">
                אמלא את השם עכשיו
              </button>
              <button type="button"
                onClick={() => { setNoBabyName(true); setNameReminderOpen(false); void handleBirthRequest() }}
                className="w-full border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold rounded-xl py-2.5 transition-colors">
                אשלים את השם אחר כך
              </button>
            </div>
          </div>
        </div>
      )}

      {/* תזכורת רכה — בבקשה מאגף אחר כשיש לידה עם שם חסר. מאפשרת להמשיך. */}
      {softNameReminder && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl">
          <div className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md p-6"
            style={{ animation: 'pop-in 0.25s ease-out' }}>
            <div className="w-14 h-14 mx-auto bg-amber-100 rounded-2xl flex items-center justify-center mb-4">
              <Baby size={26} className="text-amber-600" />
            </div>
            <h2 className="text-lg font-extrabold text-center text-slate-900 mb-2">תזכורת — שם תינוק חסר</h2>
            <p className="text-sm text-slate-600 text-center mb-5 leading-relaxed">
              נותר להשלים את שם התינוק/ת מלידה קודמת. ניתן להשלים בכל עת מהתזכורת
              שבראש האזור האישי. תוכלו להמשיך בבקשה הנוכחית כרגיל.
            </p>
            <div className="flex flex-col gap-2">
              <button type="button"
                onClick={() => { const go = softNameReminder; setSoftNameAck(true); setSoftNameReminder(null); go?.() }}
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl py-2.5 transition-colors">
                הבנתי, המשך בבקשה
              </button>
              <button type="button" onClick={() => setSoftNameReminder(null)}
                className="w-full border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold rounded-xl py-2.5 transition-colors">
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registration success popup */}
      {showRegSuccess && regSuccessDetails && (
        <ConfettiSuccess
          title="הרישום התקבל בהצלחה!"
          subtitle="הפרטים הועברו לטיפול המזכירות — תקבל עדכון בהקדם."
          details={[
            `שם: ${regSuccessDetails.name}`,
            `ת.ז.: ${regSuccessDetails.idNumber}`,
            ...(regSuccessDetails.phone ? [`טלפון: ${regSuccessDetails.phone}`] : []),
            ...(regSuccessDetails.email ? [`מייל: ${regSuccessDetails.email}`] : []),
          ]}
        />
      )}

      {/* Header */}
      <header className="bg-white border-b border-slate-200 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl overflow-hidden flex-shrink-0">
            <img src="/logo.png" alt="לוגו" className="w-full h-full object-contain" />
          </div>
          <div className="flex-1">
            <h1 className="font-bold text-slate-900 text-base leading-tight">היכל החתם סופר</h1>
          </div>
          {(step === 'dashboard' || step === 'new-birth' || step === 'new-silent-birth' || step === 'new-loan' || step === 'request-sent') && (
            <button onClick={backToHome} className="text-xs text-slate-400 hover:text-indigo-600 underline">
              יציאה
            </button>
          )}
        </div>
      </header>

      {/* new-birth — מעטפת הבקשה (פאנל + טופס) צריכה רוחב מלא; בנייד בלי ריווח
          חיצוני, כי למעטפת ריווח משלה. */}
      <main className={step === 'id-lookup' ? 'hp-main' : hpShell ? 'hp-main hp-flow' : step === 'new-birth' ? 'mx-auto lg:px-4 lg:py-8 max-w-[1240px]' : `mx-auto px-4 py-8 ${step === 'dashboard' ? 'max-w-2xl lg:max-w-[1200px]' : 'max-w-2xl'}`}>

        {/* ─── Step: ID Lookup ─── (גרסה א׳ · מלוטש — סגנון תחת .hp-root) */}
        {step === 'id-lookup' && (
          <div className="hp-col">
            <div className="hp-head">
              <div className="hp-seal">
                <img src="/logo.png" alt="לוגו" />
              </div>
              <EditableText k="welcome.eyebrow" as="div" className="hp-eyebrow" />
              <EditableText k="welcome.title" as="h2" className="hp-h1" />
              <EditableText k="welcome.sub" as="p" className="hp-sub" />
            </div>

            <div className="hp-card">
              <div className="hp-notice">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 8v5M12 16h.01" /></svg>
                <EditableText k="welcome.notice" as="span" />
              </div>

              <form onSubmit={handleLookup}>
                <div className="hp-seg" role="tablist" data-v={docType}>
                  <span className="hp-pill" />
                  {([['id', 'welcome.tab.id'], ['passport', 'welcome.tab.passport']] as const).map(([v, tk]) => (
                    <button key={v} type="button" role="tab" aria-selected={docType === v}
                      onClick={() => { setDocType(v); setIdInput(''); setError('') }}
                    ><EditableText k={tk} /></button>
                  ))}
                </div>

                <label className="hp-lbl" htmlFor="hp-id-input">
                  <span>
                    <EditableText k={docType === 'id' ? 'welcome.id.label' : 'welcome.passport.label'} />
                    <span className="hp-req">*</span>
                  </span>
                  <small style={{ visibility: docType === 'id' ? 'visible' : 'hidden' }}>{idInput.length}/9</small>
                </label>
                {docType === 'id' ? (
                  <input id="hp-id-input" className="hp-inp hp-num"
                    value={idInput}
                    onChange={e => setIdInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000000" inputMode="numeric" maxLength={9} dir="ltr" autoComplete="off" />
                ) : (
                  <input id="hp-id-input" className="hp-inp hp-pass"
                    value={idInput}
                    onChange={e => setIdInput(e.target.value.toUpperCase())}
                    placeholder="12345678" dir="ltr" autoComplete="off" />
                )}
                <p className="hp-hint">
                  {docType === 'id' ? <EditableText k="welcome.id.hint" /> : 'כפי שמופיע בדרכון, באותיות לטיניות ובספרות'}
                </p>

                {error && <div className="hp-err"><ErrorBox message={error} /></div>}
                <button type="submit" disabled={loading} className="hp-go">
                  {loading ? t('welcome.submitting') : <EditableText k="welcome.submit" />}
                  {loading
                    ? <Loader2 size={18} className="animate-spin" />
                    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>}
                </button>
              </form>
            </div>

            <p className="hp-trust">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
              <EditableText k="welcome.footer" />
            </p>

            {portalNext && (
              <div className="hp-next">
                <p>אחרי הכניסה תחזרו לטופס בקשת הסיוע, והפרטים ימולאו מהכרטיס.</p>
                <a href={skipLoginHref(portalNext)}>אין לי כניסה, המשך לטופס המלא</a>
              </div>
            )}
          </div>
        )}

        {/* ─── Step: Portal Auth (סיסמה) ─── */}
        {step === 'portal-auth' && pendingAuth && (
          <div className="flex flex-col gap-6">
            <div className="text-center">
              <div className="w-16 h-16 rounded-2xl overflow-hidden mx-auto mb-3">
                <img src="/logo.png" alt="לוגו" className="w-full h-full object-contain" />
              </div>
              <EditableText
                k={authMode === 'login' ? 'auth.title.login' : authIsSetup ? 'auth.title.setup' : 'auth.title.reset'}
                as="h2" className="text-xl font-bold text-slate-900 mb-1"
              />
              <p className="text-sm text-slate-500 ltr-num">{pendingAuth.id}</p>
            </div>

            <Card>
              {phoneStep === 'choose' ? (
                  <div className="flex flex-col gap-3">
                    <EditableText k="auth.phone.choose" as="p" className="text-sm text-slate-600 text-center leading-relaxed" />
                    {authPhones.map((p) => (
                      <button key={p.index} type="button" disabled={loading}
                        onClick={() => handleSendPhoneCode(p.index)}
                        className="flex items-center justify-center gap-2 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-800 font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base ltr-num">
                        <Phone size={18} /> {p.hint}
                      </button>
                    ))}
                    {error && <ErrorBox message={error} />}
                    <button type="button" onClick={() => { setError(''); setPhoneStep('') }}
                      className="text-sm text-slate-500 hover:text-slate-700 underline mx-auto"><EditableText k="auth.back" /></button>
                  </div>
                ) : phoneStep === 'code' ? (
                  <form onSubmit={handleVerifyPhoneCode} className="flex flex-col gap-4">
                    <div className="bg-green-50 border border-green-200 rounded-xl px-3 py-3 text-center text-sm text-green-700 leading-relaxed">
                      <EditableText k="auth.call.incoming" as="p" className="font-semibold mb-1" />
                      <p>
                        המספר המתקשר: <span className="font-black ltr-num" dir="ltr">02-376-6363</span> <span className="font-bold text-red-700">(שימו לב! המספר הוחלף)</span>
                        {authPhoneHint && <> · אל <span className="font-semibold ltr-num">{authPhoneHint}</span></>}
                      </p>
                      <p className="mt-1 text-green-600">
                        לאחר המענה יש להמתין מספר שניות עד שהמערכת תקריא את הקוד, ואז להזין אותו בשדה שלמטה.
                      </p>
                      <EditableText k="auth.call.valid" as="p" className="mt-1 text-xs text-green-600" />
                    </div>
                    <Field label={<EditableText k="auth.code.label" />} required hint={<EditableText k="auth.code.hint" />}>
                      <TextInput value={authCode}
                        onChange={e => setAuthCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="000000" inputMode="numeric" maxLength={6} dir="ltr"
                        className="text-center text-lg font-semibold tracking-widest" />
                    </Field>
                    {error && <ErrorBox message={error} />}
                    <button type="submit" disabled={loading}
                      className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base">
                      {loading ? <Loader2 size={20} className="animate-spin" /> : <Search size={20} />}
                      {loading ? 'מאמת...' : 'כניסה'}
                    </button>
                    <div className="flex items-center justify-center gap-4">
                      <button type="button" onClick={() => { setError(''); setPhoneStep('choose') }} disabled={loading}
                        className="text-sm text-slate-500 hover:text-slate-700 underline"><EditableText k="auth.call.again" /></button>
                      <button type="button" onClick={() => { setError(''); setPhoneStep('') }}
                        className="text-sm text-slate-500 hover:text-slate-700 underline"><EditableText k="auth.back" /></button>
                    </div>
                  </form>
                ) : authMode === 'login' ? (
                authRejected ? (
                /* רשומה שנדחתה — הודעת דחייה כללית כבר בשלב הזיהוי. הסיבה המפורטת
                   נחשפת רק אחרי כניסה מלאה. אין המשך לשום פעולה. */
                <div className="flex flex-col items-center text-center gap-4 py-4">
                  <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center">
                    <AlertCircle size={34} className="text-red-600" />
                  </div>
                  <div className="w-full">
                    <h2 className="text-xl font-bold text-slate-900 mb-1">הרישום שלכם נדחה</h2>
                    {authRejectReason.trim() ? (
                      <div className="mt-3 w-full rounded-2xl border-2 border-red-200 bg-red-50 px-5 py-4 text-right">
                        <p className="text-xs font-semibold text-red-500 uppercase mb-1">סיבת הדחייה</p>
                        <p className="text-[15px] font-semibold text-red-900 leading-relaxed whitespace-pre-wrap">{authRejectReason}</p>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">לא ניתן להמשיך בהגשת בקשות.</p>
                    )}
                  </div>
                  <p className="text-sm text-slate-500 leading-relaxed">
                    לבירורים נוספים ניתן לפנות למשרד האיגוד במייל:
                    <br />
                    <a href={officeMailto} className="font-semibold text-indigo-600">office@chasamsofer.info</a>
                  </p>
                </div>
                ) : authView === 'intro' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center flex-shrink-0">
                      <CheckCircle2 size={20} className="text-indigo-600" />
                    </div>
                    <div className="flex-1">
                      <EditableText k="already.title" as="p" className="font-bold text-slate-900 mb-1" />
                      <p className="text-sm text-slate-600 leading-relaxed">
                        לפי המידע במערכת אתם נמנים עם רשומי <span className="font-semibold">איגוד הצאצאים</span>.
                        כדי להגיש בקשות לסיוע בעת שמחה, לגמ״ח ולשאר ההטבות — שלחו מייל לכתובת{' '}
                        <a href={igudMailto} className="font-semibold text-indigo-600 break-all">igud@chasamsofer.info</a>,
                        או קבלו כעת קישור ישירות למייל שלכם:
                      </p>
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2 leading-relaxed">
                        בשליחת מייל לאיגוד — <span className="font-semibold">חובה לכתוב בשורת הנושא את מספר תעודת הזהות במלואו (כולל ספרת ביקורת)</span> כדי שנוכל לשלוח אליכם את הפרטים. (בלחיצה על הקישור למעלה הנושא ימולא אוטומטית.)
                      </p>
                      {authEmailHint && (
                        <p className="text-xs text-slate-500 mt-2">
                          המייל יישלח לכתובת הרשומה על שמכם: <span className="font-semibold text-slate-700" dir="ltr">{authEmailHint}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* ─────────────────────────────────────────────────────────
                      🔴 כניסה לאזור האישי — הפעולה הראשית, ומוצגת לכל מי שכבר רשום.
                      עד כה הוצגה רק למי שהגיע מקישור פעולה שבמייל, מתוך הנחה
                      שמי שכבר רשום "מקבל קישור/סטטוס למייל" ואינו מגיש מכאן.
                      ⚠️ ההנחה הזו נשברה: כשמסירת המיילים מתעכבת, שני הכפתורים
                      שמתחת מובילים לשום מקום — הנרשם לוחץ, נאמר לו "נשלח מייל",
                      והמייל לא מגיע. הכניסה לאזור האישי אינה תלויה בדואר כלל,
                      ובתוכה ממילא נמצאים כל כפתורי הבקשות של המחלקות הפתוחות.
                      ───────────────────────────────────────────────────────── */}
                  <button type="button" onClick={() => { setError(''); setAuthView('login') }}
                    className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-600 hover:to-emerald-800 shadow-[0_6px_16px_-6px_rgba(16,185,129,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(16,185,129,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] text-white font-semibold rounded-xl px-4 py-3.5 transition-all duration-150 text-base">
                    <Shield size={18} /> כניסה לאזור האישי והגשת בקשות
                  </button>
                  <p className="text-[11px] text-slate-400 text-center -mt-2 leading-relaxed">
                    באזור האישי אפשר להגיש את כל הבקשות ישירות, בלי להמתין למייל.
                  </p>

                  {/* ⚠️ שתי האפשרויות שמסתיימות ב"נשלח לך מייל" מוסתרות במצב
                      תקלת דואר (מתג בהגדרות): כשהמסירה מתעכבת הן מובילות
                      לשומקום — הנרשם לוחץ, נאמר לו "נשלח", ושום דבר לא מגיע.
                      הכניסה לאזור האישי שלמעלה אינה תלויה בדואר. */}
                  {!mailChannelOff && (<>
                  {benefitsSentTo ? (
                    <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700">
                      <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                      <span>מייל עם רשימת ההטבות וקישורי הבקשות נשלח לכתובת הרשומה על שמכם (<span dir="ltr">{benefitsSentTo}</span>). בדקו את תיבת הדואר (כולל ספאם).</span>
                    </div>
                  ) : (
                    <>
                      <button type="button" onClick={sendBenefitsLink} disabled={benefitsSending}
                        className="hp-sec w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-3 transition-all duration-150 text-sm">
                        {benefitsSending ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />}
                        <EditableText k="already.benefits" />
                      </button>
                      {benefitsErr && <p className="text-xs text-red-600">{benefitsErr}</p>}
                    </>
                  )}

                  {statusSentTo ? (
                    <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700">
                      <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                      <span>הודעה עם פירוט סטטוס בקשתכם נשלחה כעת לכתובת המייל הרשומה על שמכם (<span dir="ltr">{statusSentTo}</span>).</span>
                    </div>
                  ) : (
                    <>
                      <button type="button" onClick={sendStatusEmail} disabled={statusSending}
                        className="w-full flex items-center justify-center gap-2 border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 font-semibold rounded-xl px-4 py-3 transition-all duration-150 text-sm">
                        {statusSending ? <Loader2 size={18} className="animate-spin" /> : <FileText size={18} />}
                        <EditableText k="already.status" />
                      </button>
                      {statusErr && <p className="text-xs text-red-600">{statusErr}</p>}
                    </>
                  )}
                  </>)}

                </div>
                ) : emailStep === 'code' ? (
                <form onSubmit={handleVerifyEmailCode} className="flex flex-col gap-4">
                  <div className="bg-green-50 border border-green-200 rounded-xl px-3 py-2 text-center text-sm text-green-700">
                    שלחנו קוד זמני למייל שלך{authEmailHint ? <> <span className="font-semibold ltr-num" dir="ltr">{authEmailHint}</span></> : ''} · הקוד תקף ל-30 דקות בלבד
                  </div>
                  <Field label={<EditableText k="auth.emailcode.label" />} required hint={<EditableText k="auth.emailcode.hint" />}>
                    <TextInput value={authCode}
                      onChange={e => setAuthCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="000000" inputMode="numeric" maxLength={6} dir="ltr"
                      className="text-center text-lg font-semibold tracking-widest" />
                  </Field>
                  {error && <ErrorBox message={error} />}
                  <button type="submit" disabled={loading}
                    className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base">
                    {loading ? <Loader2 size={20} className="animate-spin" /> : <Search size={20} />}
                    {loading ? 'מאמת...' : <EditableText k="auth.emailcode.submit" />}
                  </button>
                  <div className="flex items-center justify-center gap-4">
                    {/* ⚠️ מוסתר עד תום הקירור ולא רק מושבת: קישור שנראה על המסך
                        מזמין לחיצה, וכל לחיצה מייצרת קוד חדש שמבטל את הקודם —
                        כך שגם המייל שכן הגיע מפסיק לעבוד. */}
                    {codeCooldown > 0 ? (
                      <span className="text-sm text-slate-400">
                        אפשר לבקש קוד חדש בעוד {Math.floor(codeCooldown / 60)}:{String(codeCooldown % 60).padStart(2, '0')}
                      </span>
                    ) : (
                      <button type="button" onClick={handleSendCode} disabled={loading}
                        className="text-sm text-slate-500 hover:text-slate-700 underline"><EditableText k="auth.emailcode.again" /></button>
                    )}
                    <button type="button" onClick={() => { setError(''); setEmailStep('') }}
                      className="text-sm text-slate-500 hover:text-slate-700 underline"><EditableText k="auth.back" /></button>
                  </div>
                </form>
                ) : (
                <div className="flex flex-col gap-4">
                  <p className="text-sm text-slate-600 leading-relaxed text-center">
                    {mailChannelOff
                      ? <>לכניסה לאזור האישי נשלח אליך <span className="font-semibold">קוד זמני בשיחה לטלפון</span>.</>
                      : <>לכניסה לאזור האישי נשלח אליך <span className="font-semibold">קוד זמני</span>. בחרו כיצד לקבל אותו:</>}
                  </p>
                  {error && <ErrorBox message={error} />}
                  {/* ⚠️ הקוד למייל מוסתר במצב תקלת דואר: מסלול כניסה שתלוי
                      בהודעה שלא מגיעה הוא מבוי סתום, ומי שיבחר בו יישאר בחוץ.
                      הכניסה בשיחה לטלפון עובדת ואינה תלויה בדואר כלל. */}
                  {!mailChannelOff && (
                    <button type="button" onClick={handleSendCode} disabled={loading}
                      className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base">
                      {loading ? <Loader2 size={20} className="animate-spin" /> : <Mail size={20} />}
                      קבלת קוד זמני למייל
                    </button>
                  )}
                  {/* מתג אימות הטלפון כבוי = ערוץ השיחות בתקלה: במקום הכפתור מסבירים. */}
                  {phoneVerifyRequired ? (
                    <>
                      <button type="button" onClick={handleListPhones} disabled={loading}
                        className={`flex items-center justify-center gap-2 font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base ${
                          mailChannelOff
                            ? 'bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 text-white shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] disabled:opacity-50'
                            : 'border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50'
                        }`}>
                        <Phone size={18} /> קבלת קוד זמני בשיחה לטלפון
                      </button>
                      <p className="text-xs text-slate-400 text-center leading-relaxed">
                        {mailChannelOff
                          ? 'הקוד יוקרא בשיחה למספר טלפון מאומת שלך.'
                          : 'הקוד תקף ל-30 דקות בלבד. הקוד למייל יישלח לכתובת הרשומה במערכת; הקוד בשיחה יוקרא למספר טלפון מאומת שלך.'}
                      </p>
                    </>
                  ) : (
                    <p className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-sm text-amber-800 text-center leading-relaxed">
                      {PHONE_LOGIN_OFF_MESSAGE}
                    </p>
                  )}
                </div>
                )
              ) : (
                <div className="flex flex-col gap-4">
                  {!authCodeSent ? (
                    <>
                      <p className="text-sm text-slate-600 leading-relaxed text-center">
                        {authIsSetup
                          ? 'כדי להגדיר סיסמה לראשונה, נשלח קוד אימות לכתובת המייל הרשומה שלך.'
                          : 'נשלח קוד אימות לכתובת המייל הרשומה שלך לאיפוס הסיסמה.'}
                        {authEmailHint && <><br /><span dir="ltr" className="inline-block font-semibold">{authEmailHint}</span></>}
                      </p>
                      {error && <ErrorBox message={error} />}
                      <button type="button" onClick={handleSendCode} disabled={loading}
                        className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base">
                        {loading && <Loader2 size={20} className="animate-spin" />}
                        {loading ? 'שולח...' : 'שליחת קוד למייל'}
                      </button>
                      {phoneVerifyRequired && (<button type="button" onClick={handleListPhones} disabled={loading}
                        className="flex items-center justify-center gap-2 border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 font-semibold py-2.5 px-4 rounded-xl transition-all duration-150 text-sm">
                        <Phone size={16} /> קבלת קוד זמני בשיחה לטלפון
                      </button>)}
                    </>
                  ) : (
                    <form onSubmit={handleSetPassword} className="flex flex-col gap-4">
                      <div className="bg-green-50 border border-green-200 rounded-xl px-3 py-2 text-center text-sm text-green-700">
                        קוד נשלח אל <span dir="ltr" className="inline-block">{authEmailHint || 'המייל שלך'}</span> · תקף ל-30 דקות
                      </div>
                      <Field label="קוד אימות" required hint="6 ספרות שהתקבלו במייל">
                        <TextInput value={authCode}
                          onChange={e => setAuthCode(e.target.value.replace(/\D/g, ''))}
                          placeholder="000000" inputMode="numeric" maxLength={6} dir="ltr"
                          className="text-center text-lg font-semibold tracking-widest" />
                      </Field>
                      <Field label="סיסמה חדשה" required hint="לפחות 10 תווים, אות באנגלית וספרה">
                        <TextInput type="password" value={authPassword}
                          onChange={e => setAuthPassword(e.target.value)}
                          dir="ltr" autoComplete="new-password" className="text-center text-lg" />
                      </Field>
                      <Field label="אימות סיסמה" required>
                        <TextInput type="password" value={authPassword2}
                          onChange={e => setAuthPassword2(e.target.value)}
                          dir="ltr" autoComplete="new-password" className="text-center text-lg" />
                      </Field>
                      {error && <ErrorBox message={error} />}
                      <button type="submit" disabled={loading}
                        className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base">
                        {loading && <Loader2 size={20} className="animate-spin" />}
                        {loading ? 'שומר...' : 'שמירת סיסמה וכניסה'}
                      </button>
                      <button type="button" onClick={handleSendCode} disabled={loading}
                        className="text-sm text-slate-500 hover:text-slate-700 underline mx-auto">
                        שליחת קוד חדש
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* כפתור "חזרה" גלובלי — מוסתר בכל מסך שיש בו כבר "חזרה" פנימי:
                  קוד המייל, וגם מסכי השיחה הטלפונית (בחירת מספר / הזנת הקוד).
                  ⚠️ קודם נבדק רק מסך קוד המייל, ולכן במסך קוד השיחה הופיעו שני
                  כפתורי "חזרה" זה מתחת לזה. */}
              {emailStep !== 'code' && !phoneStep && (
                <button type="button"
                  onClick={() => { setError(''); setStep('id-lookup'); setPendingAuth(null); setAuthPassword(''); setAuthPassword2(''); setAuthCode(''); setAuthCodeSent(false); setPhoneStep(''); setAuthPhones([]); setAuthPhoneHint('') }}
                  className="text-sm text-slate-400 hover:text-slate-600 mx-auto mt-3 block">
                  חזרה
                </button>
              )}
            </Card>
          </div>
        )}

        {/* ─── Step: Not Found ─── */}
        {step === 'not-found' && (
          <div className="flex flex-col gap-4">
            <Card>
              <div className="text-center mb-5">
                <div className="w-16 h-16 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <AlertCircle size={30} className="text-amber-600" />
                </div>
                <EditableText k="notfound.title" as="h2" className="text-xl font-bold text-slate-900 mb-2" />
                <p className="text-slate-600 text-sm leading-relaxed">
                  {docType === 'passport' ? 'מספר הדרכון' : 'מספר תעודת הזהות'}{' '}
                  <span className="font-semibold text-slate-800" dir="ltr">{idInput}</span>
                  {' '}אינו רשום במערכת שלנו.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                {registrationOpen ? (
                  <button
                    onClick={() => { setError(''); setStep('register') }}
                    className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150"
                  >
                    <User size={18} />
                    <EditableText k="notfound.register" />
                  </button>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 text-center leading-relaxed whitespace-pre-line">
                    {registrationClosedMessage}
                  </div>
                )}
                <button
                  onClick={backToHome}
                  className="flex items-center justify-center gap-2 text-slate-500 hover:text-slate-700 py-2 text-sm"
                >
                  <ArrowRight size={16} />
                  <EditableText k="notfound.back" />
                </button>
              </div>
            </Card>
          </div>
        )}

        {/* ─── Step: Found as Child ─── */}
        {step === 'found-as-child' && childMatch && (
          <div className="flex flex-col gap-4">
            <Card>
              <div className="text-center mb-5">
                <div className="w-16 h-16 bg-indigo-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Users size={28} className="text-indigo-600" />
                </div>
                <EditableText k="child.title" as="h2" className="text-xl font-bold text-slate-900 mb-3" />
                <p className="text-slate-600 text-sm leading-relaxed mb-1">
                  אתה רשום אצלינו במערכת בתור בן של
                </p>
                <p className="text-lg font-bold text-indigo-700 mb-4">{childMatch.parentName}</p>
                {/* פרטי הילד הרשום */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-right grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm mb-4">
                  <p className="col-span-2"><span className="text-slate-400 text-xs block">שם</span><span className="font-medium text-slate-800">{childMatch.childData.name || '—'}</span></p>
                  <p><EditableText k="child.field.id" className="text-slate-400 text-xs block" /><span className="ltr-num text-slate-700">{childMatch.childData.id_number}</span></p>
                  {childMatch.childData.birth_date && fmtBirthDate(childMatch.childData.birth_date) && (
                    <p><EditableText k="child.field.birthDate" className="text-slate-400 text-xs block" />
                      <span className="text-slate-700 ltr-num">{fmtBirthDate(childMatch.childData.birth_date)}</span></p>
                  )}
                </div>
                <p className="text-slate-500 text-sm">
                  כדי שתירשם אתה בעצמך, עבור לרישום מהיר.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                {registrationOpen ? (
                  <button
                    onClick={() => {
                      // שמירת נתוני הילד — ימולאו לבעל/אשה לפי המין רק אחרי בחירת מצב משפחתי
                      setChildSelf(childMatch.childData)
                      setRegForm(f => ({
                        ...f,
                        id_number: '', full_name: '', birth_date: '', gender: '', marital_status: '',
                        spouse_name: '', spouse_id_number: '', spouse_birth_date: '',
                      }))
                      setChildParentLineage(childMatch.parentLineage?.lineage_chain?.length ? childMatch.parentLineage : null)
                      setError('')
                      setStep('register')
                    }}
                    className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150"
                  >
                    <User size={18} />
                    רישום מהיר
                  </button>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 text-center leading-relaxed whitespace-pre-line">
                    {registrationClosedMessage}
                  </div>
                )}
                <button onClick={backToHome}
                  className="flex items-center justify-center gap-2 text-slate-500 hover:text-slate-700 py-2 text-sm">
                  <ArrowRight size={16} />
                  חזרה לכניסה
                </button>
              </div>
            </Card>
          </div>
        )}

        {/* ─── Step: Register ─── */}
        {step === 'register' && (
          <form onSubmit={handleRegister} className="flex flex-col gap-4">

            <div className="flex items-center gap-3 mb-1">
              <button type="button" onClick={() => setStep('not-found')} className="text-slate-400 hover:text-slate-600">
                <ArrowRight size={20} />
              </button>
              <EditableText k="register.title" as="h2" className="font-bold text-slate-900 text-lg" />
            </div>

            {/* הבהרה — רישום פעם אחת בלבד */}
            <div className="bg-red-50 border-2 border-red-200 rounded-2xl px-4 py-3.5 text-sm text-red-800 leading-relaxed">
              <EditableText k="register.once.title" as="p" className="font-bold mb-1" />
              <p>
                <EditableText k="register.once.body1" />{' '}
                <strong><EditableText k="register.once.bold1" /></strong>
                <EditableText k="register.once.body2" />{' '}
                <strong><EditableText k="register.once.warn" /></strong>
              </p>
            </div>

            {/* Marital — FIRST */}
            <Card>
              <div className="flex items-center gap-2 mb-3">
                <Heart size={18} className="text-indigo-600" />
                <EditableText k="register.marital.title" as="h3" className="font-semibold text-slate-900" />
              </div>
              {/* הבהרה — ראשי משפחה בלבד */}
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800 leading-relaxed mb-4">
                <EditableText k="register.heads.title" as="p" className="font-bold mb-0.5" />
                <p>
                  <EditableText k="register.heads.body" />{' '}
                  <strong><EditableText k="register.heads.warn" /></strong>
                </p>
              </div>
              {(() => {
                const otherActive = showOtherMarital || OTHER_MARITAL_OPTIONS.some(o => o.value === regForm.marital_status)
                const btnCls = (active: boolean) =>
                  `px-4 py-2 rounded-lg border text-sm font-medium transition-all duration-150 ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400 hover:bg-indigo-50'
                  }`
                return (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => { setShowOtherMarital(false); setRegForm(f => ({ ...f, marital_status: 'נשואים', gender: genderFromMarital('נשואים') })) }}
                        className={btnCls(regForm.marital_status === 'נשואים')}
                      >נשואים</button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowOtherMarital(true)
                          if (!OTHER_MARITAL_OPTIONS.some(o => o.value === regForm.marital_status)) {
                            setRegForm(f => ({ ...f, marital_status: '', gender: '' }))
                          }
                        }}
                        className={btnCls(otherActive)}
                      >אחר</button>
                    </div>
                    {otherActive && (
                      <div className="flex flex-wrap gap-2 mt-2 pr-1 border-r-2 border-indigo-100">
                        {OTHER_MARITAL_OPTIONS.map(opt => (
                          <button
                            key={opt.value} type="button"
                            onClick={() => setRegForm(f => ({ ...f, marital_status: opt.value, gender: genderFromMarital(opt.value) }))}
                            className={btnCls(regForm.marital_status === opt.value)}
                          >{opt.label}</button>
                        ))}
                      </div>
                    )}
                  </>
                )
              })()}
            </Card>

            {/* Personal — only after marital chosen */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-4">
                  <User size={18} className="text-indigo-600" />
                  <h3 className="font-semibold text-slate-900">
                    {showSpouseFields ? 'פרטי הבעל' : (regGender === 'female' ? 'פרטי האשה' : 'פרטים אישיים')}
                  </h3>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.firstName" />} required>
                      <TextInput value={regForm.full_name} onChange={setReg('full_name')} placeholder="ישראל" required />
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.lastName" />} required>
                      <TextInput value={regForm.family_name} onChange={setReg('family_name')} placeholder="ישראלי" required />
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={regDocType === 'passport' ? 'מספר דרכון' : 'תעודת זהות'} required>
                      <TextInput
                        value={regForm.id_number}
                        onChange={e => { setReg('id_number')(e); setIdFieldError('') }}
                        onBlur={() => {
                          if (regDocType === 'id' && regForm.id_number && !validateIsraeliId(regForm.id_number))
                            setIdFieldError('תעודת הזהות שהזנתם אינה תקינה')
                          else setIdFieldError('')
                        }}
                        placeholder={regDocType === 'passport' ? 'AA000000' : '000000000'}
                        inputMode={regDocType === 'passport' ? 'text' : 'numeric'}
                        maxLength={regDocType === 'passport' ? 20 : 9}
                        dir="ltr" required
                        className={idFieldError ? 'border-red-400 focus:ring-red-400' : ''}
                      />
                      {idFieldError && <p className="text-xs text-red-600 mt-1">{idFieldError}</p>}
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.birthDate" />} required>
                      <HebrewDatePicker value={regForm.birth_date} onChange={iso => setRegForm(f => ({ ...f, birth_date: iso }))} maxToday yearFirst birthYearRange={{ minAge: 18, maxAge: 50 }} />
                    </Field>
                  </div>
                  <div className="col-span-2">
                    <Field label={<EditableText k="reg.community" />} required>
                      <TextInput value={regForm.community_affiliation} onChange={setReg('community_affiliation')} placeholder="לדוגמה: קהילה / חסידות / בית כנסת" required />
                      <p className="mt-1 text-xs text-slate-500">נחוץ לצורך היערכות להטבות שונות בהמשך</p>
                    </Field>
                  </div>
                </div>

              </Card>
            )}

            {/* Spouse (wife) — own card, right after husband, only if married */}
            {regForm.marital_status && showSpouseFields && (
              <Card>
                <div className="flex items-center gap-2 mb-4">
                  <User size={18} className="text-indigo-600" />
                  <EditableText k="reg.wife.title" as="h3" className="font-semibold text-slate-900" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  {/* סוג מסמך זיהוי — שורה נפרדת מלאה כדי שכל השדות יישארו מיושרים */}
                  <div className="col-span-2">
                    <Field label={<EditableText k="reg.wife.docType" />} required>
                      <div className="flex rounded-xl border border-slate-200 overflow-hidden w-full sm:max-w-xs">
                        {([['id', 'תעודת זהות'], ['passport', 'דרכון']] as const).map(([v, l]) => (
                          <button key={v} type="button"
                            onClick={() => { setSpouseDocType(v); setReg('spouse_id_number')({ target: { value: '' } } as React.ChangeEvent<HTMLInputElement>); setSpouseIdError('') }}
                            className={`flex-1 py-1.5 text-xs font-medium transition-all duration-150 ${spouseDocType === v ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-indigo-50'}`}
                          >{l}</button>
                        ))}
                      </div>
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.firstName" />} required>
                      <TextInput value={regForm.spouse_name} onChange={setReg('spouse_name')} placeholder="שם מלא" required />
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={spouseDocType === 'passport' ? 'מספר דרכון' : 'תעודת זהות'} required>
                      <TextInput
                        value={regForm.spouse_id_number}
                        onChange={e => { setReg('spouse_id_number')(e); setSpouseIdError('') }}
                        onBlur={async () => {
                          const sid = regForm.spouse_id_number.trim()
                          if (!sid) { setSpouseIdError(''); return }
                          if (spouseDocType === 'id' && !validateIsraeliId(sid)) {
                            setSpouseIdError('תעודת הזהות שהזנתם אינה תקינה'); return
                          }
                          const cleanSid = spouseDocType === 'passport' ? sid : sid.replace(/\D/g, '')
                          if (cleanSid === (regDocType === 'passport' ? regForm.id_number.trim() : regForm.id_number.replace(/\D/g, ''))) {
                            setSpouseIdError('המספר שהזנת זהה לזה של הבעל'); return
                          }
                          // בדיקה מול המערכת
                          try {
                            const param = spouseDocType === 'passport' ? `passport=${encodeURIComponent(cleanSid)}` : `id=${cleanSid}`
                            const res = await fetch(`/api/portal/lookup?${param}`)
                            const d = await res.json()
                            if (d.found) { setSpouseIdError('מספר זה כבר קיים במערכת — לא ניתן לרשום אותו שוב'); return }
                          } catch { /* network error — ignore on blur */ }
                          setSpouseIdError('')
                        }}
                        placeholder={spouseDocType === 'passport' ? 'AA000000' : '000000000'}
                        inputMode={spouseDocType === 'passport' ? 'text' : 'numeric'}
                        maxLength={spouseDocType === 'passport' ? 20 : 9}
                        dir="ltr" required
                        className={spouseIdError ? 'border-red-400 focus:ring-red-400' : ''}
                      />
                      {spouseIdError && <p className="text-xs text-red-600 mt-1">{spouseIdError}</p>}
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.wife.birthDate" />} required>
                      <HebrewDatePicker value={regForm.spouse_birth_date} onChange={iso => setRegForm(f => ({ ...f, spouse_birth_date: iso }))} maxToday yearFirst birthYearRange={{ minAge: 18, maxAge: 50 }} />
                    </Field>
                  </div>
                </div>
              </Card>
            )}

            {/* Contact — email + all phone numbers (husband required, wife/extra optional) */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-3">
                  <Phone size={18} className="text-indigo-600" />
                  <EditableText k="reg.contact.title" as="h3" className="font-semibold text-slate-900" />
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800 leading-relaxed mb-4">
                  <p className="font-bold">שימו לב — יש לדייק בפרטי הקשר</p>
                  <p>הקפידו להזין מספר טלפון וכתובת מייל <strong>תקינים</strong>, שכן כל ההודעות והעדכונים יישלחו למספר ולכתובת שתמלאו כאן.</p>
                  {phoneVerifyRequired && <p className="mt-2"><strong>אימות טלפון:</strong> יש למלא ולאמת <strong>לפחות טלפון אחד</strong>. אימות מספר מאפשר לקבל אליו בעתיד קוד כניסה למערכת — מספר שלא אומת לא יוכל לקבל קוד. ניתן לאמת יותר ממספר אחד.</p>}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k={showSpouseFields ? 'reg.phone.husband' : 'reg.phone.main'} />} hint={<EditableText k="reg.phone.hint" />}>
                      <TextInput type="tel" value={regForm.phone}
                        onChange={e => { setReg('phone')(e); setPhoneError('') }}
                        onBlur={() => {
                          if (regForm.phone && !validatePhone(regForm.phone)) { setPhoneError('אנא הזן מספר נייד תקין המתחיל ב-05'); return }
                          setPhoneError('')
                          // התרעה מיידית: הטלפון כבר בשימוש אצל צאצא אחר
                          // התרעה מיידית על טלפון זהה בין הבעל לאשה
                          if (regForm.phone && regForm.spouse_phone && regForm.phone.replace(/\D/g, '') === regForm.spouse_phone.replace(/\D/g, '')) {
                            setSpousePhoneError('מספר הטלפון של האישה זהה למספר הטלפון של הבעל')
                          } else if (spousePhoneError === 'מספר הטלפון של האישה זהה למספר הטלפון של הבעל') {
                            setSpousePhoneError('')
                          }
                        }}
                        placeholder="0500000000" dir="ltr" maxLength={11}
                        className={phoneError ? 'border-red-400 focus:ring-red-400' : ''}
                      />
                      {phoneError && <p className="text-xs text-red-600 mt-1">{phoneError}</p>}
                      {phoneVerifyRequired && <VerifyControl channel="phone" value={regForm.phone} valid={validatePhone(regForm.phone)} onToken={setRegPhoneToken} />}
                      {!phoneVerifyRequired && (
                        <>
                          <TextInput type="tel" value={phoneConfirm.phone} onChange={e => setPhoneConfirm(c => ({ ...c, phone: e.target.value }))}
                            placeholder="הזן שוב את הטלפון" aria-label="הזן שוב את הטלפון" dir="ltr" maxLength={11}
                            aria-invalid={phoneConfirmMismatch(regForm.phone, phoneConfirm.phone)}
                            className={`mt-2 ${phoneConfirmMismatch(regForm.phone, phoneConfirm.phone) ? 'border-red-400 focus:ring-red-400' : ''}`} />
                          {phoneConfirmMismatch(regForm.phone, phoneConfirm.phone) && <p role="alert" className="text-xs text-red-600 mt-1">המספרים לא תואמים, יש לתקן</p>}
                        </>
                      )}
                    </Field>
                  </div>
                  {showSpouseFields && (
                    <div className="col-span-2 sm:col-span-1">
                      <Field label={<EditableText k="reg.phone.wife" />} hint={<EditableText k="reg.optional" />}>
                        <TextInput type="tel"
                          value={regForm.spouse_phone}
                          onChange={e => { setReg('spouse_phone')(e); setSpousePhoneError('') }}
                          onBlur={() => {
                            const sp = regForm.spouse_phone.trim()
                            if (sp && !validatePhone(sp)) { setSpousePhoneError('אנא הזן מספר נייד תקין המתחיל ב-05') }
                            else if (sp && regForm.phone && sp.replace(/\D/g, '') === regForm.phone.replace(/\D/g, '')) { setSpousePhoneError('מספר הטלפון של האישה זהה למספר הטלפון של הבעל') }
                            else { setSpousePhoneError('') }
                          }}
                          placeholder="0500000000" dir="ltr" maxLength={11}
                          className={spousePhoneError ? 'border-red-400 focus:ring-red-400' : ''}
                        />
                        {spousePhoneError && <p className="text-xs text-red-600 mt-1">{spousePhoneError}</p>}
                        {phoneVerifyRequired && <VerifyControl channel="phone" value={regForm.spouse_phone} valid={validatePhone(regForm.spouse_phone)} onToken={setRegSpousePhoneToken} optionalHint={anyPhoneVerified ? phoneOptionalHint : undefined} />}
                      {!phoneVerifyRequired && (
                        <>
                          <TextInput type="tel" value={phoneConfirm.spouse_phone} onChange={e => setPhoneConfirm(c => ({ ...c, spouse_phone: e.target.value }))}
                            placeholder="הזן שוב את הטלפון" aria-label="הזן שוב את הטלפון" dir="ltr" maxLength={11}
                            aria-invalid={phoneConfirmMismatch(regForm.spouse_phone, phoneConfirm.spouse_phone)}
                            className={`mt-2 ${phoneConfirmMismatch(regForm.spouse_phone, phoneConfirm.spouse_phone) ? 'border-red-400 focus:ring-red-400' : ''}`} />
                          {phoneConfirmMismatch(regForm.spouse_phone, phoneConfirm.spouse_phone) && <p role="alert" className="text-xs text-red-600 mt-1">המספרים לא תואמים, יש לתקן</p>}
                        </>
                      )}
                      </Field>
                    </div>
                  )}
                  <div className="col-span-2 sm:col-span-1">
                    <Field label={<EditableText k="reg.phone.extra" />} hint={<EditableText k="reg.optional" />}>
                      <TextInput type="tel" value={regForm.phone2} onChange={setReg('phone2')} placeholder="0500000000 או 025381234" dir="ltr" maxLength={11} />
                      {phoneVerifyRequired && <VerifyControl channel="phone" value={regForm.phone2} valid={validatePhoneOrLandline(regForm.phone2)} onToken={setRegPhone2Token} optionalHint={anyPhoneVerified ? phoneOptionalHint : undefined} />}
                      {!phoneVerifyRequired && (
                        <>
                          <TextInput type="tel" value={phoneConfirm.phone2} onChange={e => setPhoneConfirm(c => ({ ...c, phone2: e.target.value }))}
                            placeholder="הזן שוב את הטלפון" aria-label="הזן שוב את הטלפון" dir="ltr" maxLength={11}
                            aria-invalid={phoneConfirmMismatch(regForm.phone2, phoneConfirm.phone2)}
                            className={`mt-2 ${phoneConfirmMismatch(regForm.phone2, phoneConfirm.phone2) ? 'border-red-400 focus:ring-red-400' : ''}`} />
                          {phoneConfirmMismatch(regForm.phone2, phoneConfirm.phone2) && <p role="alert" className="text-xs text-red-600 mt-1">המספרים לא תואמים, יש לתקן</p>}
                        </>
                      )}
                    </Field>
                  </div>
                  <div className="col-span-2">
                    <Field label={<EditableText k="reg.email" />} required>
                      <EmailInput value={regForm.email} onChange={v => setRegForm(f => ({ ...f, email: v }))} placeholder="your@email.com" required />
                      {/* ⚠️ ללא optionalHint. ההבהרה "אפשר להמשיך בלי אימות" נוספה
                          בזמן תקלת המסירה, כשקוד האימות לא הגיע ונרשמים נתקעו.
                          המסירה חזרה לעבוד (מסלול Workspace), והטקסט רק מזמין
                          לדלג על אימות שכעת עובד. */}
                      <VerifyControl channel="email" value={regForm.email} valid={validateEmail(regForm.email)} onToken={setRegEmailToken} />
                    </Field>
                  </div>
                </div>
              </Card>
            )}

            {/* Address */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-4">
                  <MapPin size={18} className="text-indigo-600" />
                  <EditableText k="reg.address.title" as="h3" className="font-semibold text-slate-900" />
                </div>
                <CityStreetPicker
                  city={regForm.city}
                  address={regForm.address}
                  onCityChange={v => setRegForm(f => ({ ...f, city: v }))}
                  onAddressChange={v => setRegForm(f => ({ ...f, address: v }))}
                  cityRequired
                  addressRequired
                  houseRequired
                  apartmentRequired
                />
              </Card>
            )}

            {/* Lineage */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-1">
                  <GitBranch size={18} className="text-indigo-600" />
                  <h3 className="font-semibold text-slate-900"><EditableText k="reg.lineage.title" /> <span className="text-red-500">*</span></h3>
                </div>
                <p className="text-xs text-slate-500 mb-4">בנו את סדר הייחוס דור אחר דור עד רבינו החתם סופר זיע&quot;א, וסמנו בכל דור בן/חתן.</p>

                {childParentLineage && childParentLineage.lineage_chain ? (
                  /* שיוך אוטומטי — הנרשם הוא ילד רשום, הייחוס נגזר מההורה */
                  <div className="rounded-2xl border-2 border-green-200 bg-green-50/60 p-4">
                    <p className="text-sm font-bold text-green-800 mb-1">השיוך שלכם נקבע אוטומטית</p>
                    <p className="text-xs text-green-700 mb-4 leading-relaxed">
                      אתם רשומים במערכת כבן של <strong>{childParentLineage.parentName}</strong>. סדר הייחוס שלכם נגזר אוטומטית — אין צורך למלא ידנית.
                    </p>
                    {/* ציר הדורות — כל דור בשורה וצבע נפרדים, מחוברים בקו */}
                    {(() => {
                      const rows = [
                        ...childParentLineage.lineage_chain!.map(c => ({ name: c.name, relation: c.relation, isSelf: false })),
                        { name: selfDisplayName || childMatch?.childData.name || 'אתה', relation: null as 'son' | 'son_in_law' | null, isSelf: true },
                      ]
                      return (
                        <div className="flex flex-col">
                          {rows.map((row, i) => {
                            const col = genStyle(i)
                            const last = i === rows.length - 1
                            return (
                              <div key={i} className="flex items-stretch gap-3">
                                {/* עמודת הקו + הנקודה */}
                                {/* ⚠️ סימון "זה אתם" נשאר ירוק ואינו נגזר מהפלטה:
                                    הוא אומר *מי אתה בשרשרת*, לא *באיזה דור* —
                                    בדיוק ההפרדה בין גוון-דור לסטטוס שהפלטה
                                    המשותפת שומרת עליה במפורש. */}
                                <div className="flex flex-col items-center w-5 flex-shrink-0">
                                  <span className={`w-3 h-3 rounded-full mt-2.5 ${row.isSelf ? 'bg-green-600 ring-2 ring-green-200' : ''}`}
                                    style={row.isSelf ? undefined : col.dot} />
                                  {!last && <span className="w-0.5 flex-1 bg-slate-200 my-0.5" />}
                                </div>
                                {/* כרטיס הדור */}
                                <div className={`flex-1 mb-2 rounded-xl border px-3 py-2 flex items-center gap-2 ${row.isSelf ? 'bg-green-600 border-green-600' : ''}`}
                                  style={row.isSelf ? undefined : col.card}>
                                  <span className={`text-[10px] font-bold flex-shrink-0 opacity-70 ${row.isSelf ? 'text-green-100' : ''}`}
                                    style={row.isSelf ? undefined : col.text}>דור {i + 1}</span>
                                  <span className={`text-sm font-semibold flex-1 truncate ${row.isSelf ? 'text-white' : ''}`}
                                    style={row.isSelf ? undefined : col.text}>{row.name}</span>
                                  {(row.relation === 'son' || row.relation === 'son_in_law') && (
                                    <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 flex-shrink-0 ${row.relation === 'son' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>{row.relation === 'son' ? 'בן' : 'חתן'}</span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )
                    })()}
                  </div>
                ) : !lineageDeclared ? (
                  /* שער הצהרה — חוסם את בחירת הדורות עד אישור */
                  <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 text-center">
                    <p className="text-sm font-bold text-amber-900 mb-2">לפני בחירת סדר הדורות נדרשת הצהרה</p>
                    <p className="text-xs text-amber-700 mb-4 leading-relaxed">הרישום מיועד אך ורק לנכדי רבינו החתם סופר בעלי יחוס ברור ומוסמך דור אחר דור.</p>
                    <button type="button" onClick={() => setDeclModalOpen(true)}
                      className="inline-flex items-center gap-2 bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 shadow-[0_6px_16px_-6px_rgba(217,119,6,0.5)] hover:shadow-[0_10px_22px_-8px_rgba(217,119,6,0.6)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] text-white text-sm font-semibold rounded-xl px-5 py-2.5 transition-all duration-150">
                      הקישו כאן למעבר לקריאת ההצהרה ובחירת סדר הדורות
                    </button>
                  </div>
                ) : (
                <LineageBuilder selfName={selfDisplayName} onChange={setLineageResult} />
                )}
              </Card>
            )}

            {/* Children */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-4">
                  <Users size={18} className="text-indigo-600" />
                  <EditableText k="reg.children.title" as="h3" className="font-semibold text-slate-900" />
                </div>

                {/* Count field */}
                <div className="mb-4">
                  <Field label={<EditableText k="reg.children.count" />}>
                    <TextInput
                      type="number" min="0" max="20"
                      value={children.length === 0 && regForm.children_count === '0' ? '' : String(children.length)}
                      placeholder="0"
                      inputMode="numeric"
                      className="w-28"
                      onChange={e => {
                        const n = Math.max(0, Math.min(20, parseInt(e.target.value || '0', 10) || 0))
                        setRegForm(f => ({ ...f, children_count: String(n) }))
                        setChildren(cs => {
                          if (n > cs.length) {
                            const added = [...cs, ...Array.from({ length: n - cs.length }, emptyChild)]
                            setEditingChildIdx(cs.length)
                            return added
                          }
                          if (n < cs.length) { setEditingChildIdx(null); return cs.slice(0, n) }
                          return cs
                        })
                      }}
                    />
                  </Field>
                </div>

                <div className="flex flex-col gap-2">
                  {children.map((child, idx) => (
                    editingChildIdx === idx ? (
                      /* Expanded edit form */
                      <div key={idx} className="border border-indigo-200 rounded-xl p-4 bg-indigo-50">
                        <div className="flex items-center justify-between mb-3">
                          <span className="text-sm font-semibold text-slate-700">ילד {idx + 1}</span>
                          <button type="button" onClick={() => { setChildren(cs => cs.filter((_, i) => i !== idx)); setEditingChildIdx(null) }}
                            className="text-red-400 hover:text-red-600 p-1 rounded-lg hover:bg-red-50 transition-all duration-150">
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="col-span-2 sm:col-span-1">
                            <Field label={childNameLabel(child.gender)} required>
                              <TextInput value={child.name} placeholder="שם מלא" required
                                onChange={e => setChildren(cs => cs.map((c, i) => i === idx ? { ...c, name: e.target.value } : c))} />
                            </Field>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <Field label={child.id_doc_type === 'passport' ? 'מספר דרכון' : 'תעודת זהות'} required>
                              {/* ת"ז או דרכון — כמו בפרטי הנרשם ובן/בת הזוג */}
                              <div className="flex rounded-lg border border-slate-200 overflow-hidden mb-2">
                                {([['id', 'תעודת זהות'], ['passport', 'דרכון']] as const).map(([v, l]) => (
                                  <button key={v} type="button"
                                    onClick={() => { setChildren(cs => cs.map((c, i) => i === idx ? { ...c, id_doc_type: v, id_number: '' } : c)); setChildIdErrors(e => ({ ...e, [idx]: '' })) }}
                                    className={`flex-1 py-1.5 text-xs font-medium transition-all duration-150 ${(child.id_doc_type ?? 'id') === v ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-indigo-50'}`}
                                  >{l}</button>
                                ))}
                              </div>
                              <TextInput value={child.id_number}
                                placeholder={child.id_doc_type === 'passport' ? 'AA000000' : '000000000'}
                                inputMode={child.id_doc_type === 'passport' ? 'text' : 'numeric'}
                                maxLength={child.id_doc_type === 'passport' ? 20 : 9} dir="ltr" required
                                className={childIdErrors[idx] ? 'border-red-400 focus:ring-red-400' : ''}
                                onChange={e => { const raw = child.id_doc_type === 'passport' ? e.target.value : e.target.value.replace(/\D/g,''); setChildren(cs => cs.map((c, i) => i === idx ? { ...c, id_number: raw } : c)); setChildIdErrors(er => ({ ...er, [idx]: '' })) }}
                                onBlur={async () => {
                                  const passport = child.id_doc_type === 'passport'
                                  const val = passport ? (child.id_number || '').trim() : (child.id_number || '').replace(/\D/g, '')
                                  if (!passport && val && !validateIsraeliId(val)) {
                                    setChildIdErrors(e => ({ ...e, [idx]: 'תעודת הזהות שהזנתם אינה תקינה' })); return
                                  }
                                  setChildIdErrors(e => ({ ...e, [idx]: '' }))
                                  // בדיקה מיידית — האם הילד כבר רשום במערכת (כצאצא או כילד אצל מישהו)
                                  if (passport ? val.length >= 4 : val.length === 9) {
                                    try {
                                      const param = passport ? `passport=${encodeURIComponent(val)}` : `id=${val}`
                                      const r = await fetch(`/api/portal/lookup?${param}`)
                                      const d = await r.json()
                                      // ילד שמסומן נשוי — מותר להוסיפו, וזו אינה כפילות.
                                      if ((d.found || d.foundAsChild) && !childMarked(child)) {
                                        setChildIdErrors(e => ({ ...e, [idx]: childRegisteredSeparatelyMessage(child.name?.trim() || 'הילד/ה', child) }))
                                      }
                                    } catch { /* בדיקת שרת תיתפס בעת השליחה */ }
                                  }
                                }} />
                              {childIdErrors[idx] && <p className="text-xs text-red-600 mt-1">{childIdErrors[idx]}</p>}
                            </Field>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <Field label={<EditableText k="reg.birthDate" />} required>
                              <HebrewDatePicker value={child.birth_date}
                                onChange={iso => setChildren(cs => cs.map((c, i) => i === idx ? { ...c, birth_date: iso } : c))} maxToday yearFirst />
                            </Field>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <Field label="מין" required>
                              <div className="flex gap-2">
                                {[{ v: 'male', l: 'בן' }, { v: 'female', l: 'בת' }].map(({ v, l }) => (
                                  <button key={v} type="button"
                                    onClick={() => setChildren(cs => cs.map((c, i) => i === idx ? { ...c, gender: v, marital_status: '' } : c))}
                                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-all duration-150 ${
                                      child.gender === v ? GENDER_BTN_SEL[v] : GENDER_BTN_UNSEL
                                    }`}
                                  >{l}</button>
                                ))}
                              </div>
                            </Field>
                          </div>
                          {child.gender && (
                          <div className="col-span-2">
                            <Field label="מצב משפחתי" required>
                              <div className="flex gap-2 flex-wrap">
                                {maritalFor(child.gender).map(({ v, l }) => (
                                  <button key={v} type="button"
                                    onClick={() => {
                                      setChildren(cs => cs.map((c, i) => i === idx ? { ...c, marital_status: v } : c))
                                      // ⚠️ בלי זה ההודעה נשארת על המסך אחרי שהמשתמש עשה בדיוק
                                      // מה שהתבקש, והוא היה צריך לחזור לשדה הת"ז כדי לנקות אותה.
                                      if (CHILD_MARRIED.has(v)) setChildIdErrors(e => ({ ...e, [idx]: '' }))
                                    }}
                                    className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all duration-150 ${
                                      child.marital_status === v
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400 hover:bg-indigo-50'
                                    }`}
                                  >{l}</button>
                                ))}
                              </div>
                            </Field>
                          </div>
                          )}
                        </div>
                        <button type="button" onClick={() => {
                          if (!child.name || !child.id_number || !child.birth_date || !child.gender || !child.marital_status) {
                            alert('אנא מלא את כל שדות הילד'); return
                          }
                          // ⚠️ childIdValid ולא validateIsraeliId — ילד עם דרכון נחסם קודם כי
                          // בדיקת ת"ז ישראלית נכשלה על מספר דרכון (אותיות), והשורה לא נסגרה.
                          // childIdValid מטפל גם בדרכון (אורך ≥4). זה חסם רישום ילדים עם דרכון
                          // (כולל ילדים נשואים שנולדו בחו"ל).
                          if (!childIdValid(child)) {
                            setChildIdErrors(e => ({ ...e, [idx]: child.id_doc_type === 'passport' ? 'מספר הדרכון שהזנתם אינו תקין' : 'תעודת הזהות שהזנתם אינה תקינה' })); return
                          }
                          setEditingChildIdx(null)
                        }}
                          className="mt-4 w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-medium py-2 rounded-lg text-sm transition-all duration-150">
                          <Check size={14} /> שמור
                        </button>
                      </div>
                    ) : (
                      /* Collapsed row */
                      <div key={idx} className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 bg-indigo-100 rounded-full flex items-center justify-center flex-shrink-0">
                            <span className="text-xs font-bold text-indigo-600">{idx + 1}</span>
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-slate-800">{child.name || `ילד ${idx + 1}`}</p>
                            <p className="text-xs text-slate-500">
                              {[child.gender === 'male' ? 'בן' : child.gender === 'female' ? 'בת' : '', child.birth_date, child.marital_status].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => setEditingChildIdx(idx)}
                            className="text-xs text-indigo-500 hover:text-indigo-700 px-2 py-1 rounded-lg hover:bg-indigo-50">עריכה</button>
                          <button type="button" onClick={() => setChildren(cs => cs.filter((_, i) => i !== idx))}
                            className="text-red-400 hover:text-red-600 p-1 rounded-lg hover:bg-red-50">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </Card>
            )}

            {/* הטבות שהתקבלו בעבר */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-center gap-2 mb-3">
                  <Gift size={18} className="text-indigo-600" />
                  <h3 className="font-semibold text-slate-900">האם בעבר קיבלתם הטבות כלשהן מ&quot;איגוד הצאצאים&quot;?</h3>
                </div>
                <p className="text-xs text-slate-500 mb-3">סמנו את כל ההטבות שקיבלתם — ניתן לבחור יותר מאפשרות אחת. חובה לסמן לפחות אפשרות אחת:</p>
                <div className="flex flex-col gap-2">
                  {/* "לא קיבלתי" — בלעדי. סימונו מנקה את כל השאר, וסימון של
                      הטבה כלשהי מבטל אותו. */}
                  <label className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm font-medium ${pastBenefits.none ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    <input
                      type="checkbox"
                      checked={pastBenefits.none}
                      onChange={e => {
                        const on = e.target.checked
                        setPastBenefits(p => on
                          ? {
                              ...p, none: true,
                              recovery_home: false, food_card: false, holiday_grant: false,
                              catering: false, tishrei_5786: false, pesach_5786: false,
                              shavuot_5786: false, loan: false, loan_amount: '',
                              other: false, other_details: '',
                            }
                          : { ...p, none: false })
                      }}
                      className="w-4 h-4 accent-emerald-600"
                    />
                    לא קיבלתי הטבות בעבר
                  </label>

                  <div className="h-px bg-slate-100 my-1" />

                  {/* יולדות */}
                  {([
                    ['recovery_home', 'בית החלמה ליולדות'],
                    ['food_card', 'כרטיס מזון ליולדות'],
                  ] as const).map(([k, label]) => (
                    <label key={k} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm ${pastBenefits[k] ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                      <input
                        type="checkbox"
                        checked={pastBenefits[k] as boolean}
                        onChange={e => setPastBenefits(p => ({ ...p, [k]: e.target.checked, none: false }))}
                        className="w-4 h-4 accent-indigo-600"
                      />
                      {label}
                    </label>
                  ))}

                  {/* מענק החגים — והחגים נפתחים מיד תחתיו, לפני הקייטרינג */}
                  <label className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm ${pastBenefits.holiday_grant ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    <input
                      type="checkbox"
                      checked={pastBenefits.holiday_grant}
                      onChange={e => setPastBenefits(p => ({
                        ...p,
                        holiday_grant: e.target.checked,
                        none: false,
                        // ביטול המענק מנקה גם את החגים שתחתיו
                        ...(e.target.checked
                          ? {}
                          : { tishrei_5786: false, pesach_5786: false, shavuot_5786: false }),
                      }))}
                      className="w-4 h-4 accent-indigo-600"
                    />
                    מענק לקראת החגים
                  </label>

                  {pastBenefits.holiday_grant && (
                    <div className="mr-6 pr-3 border-r-2 border-indigo-200 flex flex-col gap-2">
                      <p className="text-xs text-slate-500">באילו חגים קיבלתם את המענק?</p>
                      {([
                        ['tishrei_5786', 'תשרי תשפ"ו'],
                        ['pesach_5786', 'פסח תשפ"ו'],
                        ['shavuot_5786', 'שבועות תשפ"ו'],
                      ] as const).map(([k, label]) => (
                        <label key={k} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm ${pastBenefits[k] ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                          <input
                            type="checkbox"
                            checked={pastBenefits[k] as boolean}
                            onChange={e => setPastBenefits(p => ({ ...p, [k]: e.target.checked, none: false }))}
                            className="w-4 h-4 accent-indigo-600"
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  )}

                  {/* קייטרינג — אחרי החגים */}
                  <label className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm ${pastBenefits.catering ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                    <input
                      type="checkbox"
                      checked={pastBenefits.catering}
                      onChange={e => setPastBenefits(p => ({ ...p, catering: e.target.checked, none: false }))}
                      className="w-4 h-4 accent-indigo-600"
                    />
                    קייטרינג מוזל &quot;ויגילו בשמחה&quot;
                  </label>
                  {/* הלוואה + סכום */}
                  <div className={`rounded-lg border ${pastBenefits.loan ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200'}`}>
                    <label className="flex items-center gap-2.5 px-3 py-2 cursor-pointer text-sm">
                      <input type="checkbox" checked={pastBenefits.loan} onChange={e => setPastBenefits(p => ({ ...p, loan: e.target.checked, none: false }))} className="w-4 h-4 accent-indigo-600" />
                      <span className={pastBenefits.loan ? 'text-indigo-800 font-medium' : 'text-slate-600'}>הלוואה</span>
                    </label>
                    {pastBenefits.loan && (
                      <div className="px-3 pb-2.5">
                        {/* ההלוואות במטבע דולר — סימן $ קבוע לצד הסכום */}
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-semibold pointer-events-none">$</span>
                          <TextInput value={pastBenefits.loan_amount} onChange={e => setPastBenefits(p => ({ ...p, loan_amount: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="סכום ההלוואה בדולרים" dir="ltr" inputMode="numeric" className="pl-8" />
                        </div>
                      </div>
                    )}
                  </div>
                  {/* עזרה אחרת + פירוט */}
                  <div className={`rounded-lg border ${pastBenefits.other ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200'}`}>
                    <label className="flex items-center gap-2.5 px-3 py-2 cursor-pointer text-sm">
                      <input type="checkbox" checked={pastBenefits.other} onChange={e => setPastBenefits(p => ({ ...p, other: e.target.checked, none: false }))} className="w-4 h-4 accent-indigo-600" />
                      <span className={pastBenefits.other ? 'text-indigo-800 font-medium' : 'text-slate-600'}>עזרה אחרת</span>
                    </label>
                    {pastBenefits.other && (
                      <div className="px-3 pb-2.5">
                        <TextInput value={pastBenefits.other_details} onChange={e => setPastBenefits(p => ({ ...p, other_details: e.target.value }))} placeholder="פרטו..." />
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-3">
                  <label className="text-xs font-medium text-slate-600 mb-1 block">הערות</label>
                  <textarea value={pastBenefits.notes} onChange={e => setPastBenefits(p => ({ ...p, notes: e.target.value }))} rows={3}
                    placeholder="כל מידע נוסף שתרצו להוסיף..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                </div>

                {/* הרשמה לעדכונים שוטפים — מוסתר זמנית לבקשת הלקוח (יופעל מחדש בהמשך עם התוכן הסופי) */}
                {false && (
                <div className="mt-4 pt-4 border-t border-slate-100">
                  <div className="flex items-center gap-2 mb-1">
                    <Mail size={18} className="text-indigo-600" />
                    <h3 className="font-semibold text-slate-900">האם תרצו להירשם לקבל עדכונים שוטפים?</h3>
                  </div>
                  <p className="text-xs text-slate-500 mb-3">בחרו את הנושאים שתרצו לקבל עליהם עדכונים — ניתן לבחור יותר מאפשרות אחת (לא חובה):</p>
                  <div className="flex flex-col gap-2">
                    {['עזר יולדות', 'הלוואות (גמ"ח)', 'סיוע רפואי', 'עזר לחגים', 'אלמנות ויתומים', 'הודעות כלליות'].map(topic => {
                      const checked = pastBenefits.update_topics.includes(topic)
                      return (
                        <label key={topic} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition-all duration-150 text-sm ${checked ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                          <input type="checkbox" checked={checked}
                            onChange={e => setPastBenefits(p => ({ ...p, update_topics: e.target.checked ? [...p.update_topics, topic] : p.update_topics.filter(t => t !== topic) }))}
                            className="w-4 h-4 accent-indigo-600" />
                          {topic}
                        </label>
                      )
                    })}
                  </div>
                </div>
                )}
              </Card>
            )}

            {/* Declaration + digital signature */}
            {regForm.marital_status && (
              <Card>
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox" id="decl" checked={declaredReg}
                    onChange={e => {
                      if (e.target.checked) {
                        // סימון ההצהרה פותח חלונית חתימה; ההצהרה תאושר רק לאחר חתימה
                        if (regSignature) setDeclaredReg(true)
                        else setSigModalOpen(true)
                      } else {
                        setDeclaredReg(false); setRegSignature('')
                      }
                    }}
                    className="mt-0.5 w-4 h-4 accent-indigo-600"
                  />
                  <label htmlFor="decl" className="text-sm text-slate-700 leading-relaxed cursor-pointer">
                    הננו מצהירים שהפרטים שמסרנו נכונים ומדויקים, ואנו מסכימים לאחסון המידע לצרכי ניהול המערכת ומאשרים קבלת דיוור במייל ובטלפון.
                  </label>
                </div>
                {regSignature && (
                  <div className="mt-3 flex items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3">
                    <span className="text-xs font-medium text-slate-500 flex-shrink-0">החתימה שלכם:</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={regSignature} alt="חתימה" className="h-12 bg-white border border-slate-200 rounded-lg" />
                    <button type="button" onClick={() => setSigModalOpen(true)}
                      className="text-xs text-indigo-600 hover:text-indigo-800 underline flex-shrink-0">חתימה מחדש</button>
                  </div>
                )}
              </Card>
            )}
            <SignaturePad
              open={sigModalOpen}
              onConfirm={dataUrl => { setRegSignature(dataUrl); setDeclaredReg(true); setSigModalOpen(false) }}
              onCancel={() => { setSigModalOpen(false); if (!regSignature) setDeclaredReg(false) }}
            />

            {error && <ErrorBox message={error} />}

            {regForm.marital_status && (
              <button
                type="submit" disabled={loading}
                className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base"
              >
                {loading ? <Loader2 size={20} className="animate-spin" /> : <CheckCircle2 size={20} />}
                {loading ? 'שולחים...' : 'שלחו טופס רישום'}
              </button>
            )}
          </form>
        )}

        {/* ─── Step: Register Success (פופאפ מודאלי) ─── */}
        {step === 'register-success' && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl">
            {/* Confetti overlay */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-start justify-center">
              <div className="relative">
                {Array.from({ length: 60 }).map((_, i) => (
                  <div key={i} style={{
                    position: 'absolute',
                    width: Math.random() * 8 + 4,
                    height: Math.random() * 8 + 4,
                    borderRadius: Math.random() > 0.5 ? '50%' : '2px',
                    background: ['#6366F1','#EC4899','#F59E0B','#10B981','#3B82F6','#8B5CF6'][i % 6],
                    left: `${Math.random() * 400 - 200}px`,
                    top: `${Math.random() * -100}px`,
                    animation: `confetti-fall ${1.5 + Math.random() * 2}s linear ${Math.random() * 0.8}s forwards`,
                  }} />
                ))}
              </div>
            </div>

            <div
              className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90vh] overflow-y-auto p-6"
              style={{ animation: 'pop-in 0.25s ease-out' }}
            >
              <div className="text-center py-2">
                <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
                  <CheckCircle2 size={38} className="text-green-600" />
                </div>
                <EditableText k="regdone.title" as="h2" className="text-xl font-bold text-slate-900 mb-2" />
                <p className="text-slate-600 mb-5 leading-relaxed">
                  מעכשיו ניתן להגיש בקשות ישירות דרך הפורטל האישי שלך.<br />
                  בהגשה הראשונה יתבקשו ממך גם צילומי תעודת זהות.
                </p>
              </div>

              {/* תזכורת ספאם — לוודא שההודעות מהמערכת מתקבלות */}
              <div className="text-right bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
                <EditableText k="regdone.mail.title" as="p" className="text-sm font-bold text-amber-800 mb-1" />
                <p className="text-xs text-amber-700 leading-relaxed">
                  <EditableText k="regdone.mail.body" /><strong><EditableText k="regdone.mail.spam" /></strong><EditableText k="regdone.mail.body2" />
                </p>
              </div>

              {(() => {
                const rows: { label: string; value: string }[] = [
                  { label: 'שם פרטי', value: regForm.full_name },
                  { label: 'שם משפחה', value: regForm.family_name },
                  { label: 'תעודת זהות', value: regForm.id_number },
                  { label: 'מצב משפחתי', value: regForm.marital_status },
                  ...(showSpouseFields ? [
                    { label: 'שם בן/בת הזוג', value: regForm.spouse_name },
                    { label: 'ת"ז בן/בת הזוג', value: regForm.spouse_id_number },
                  ] : []),
                  { label: 'טלפון', value: regForm.phone },
                  { label: 'טלפון נוסף', value: regForm.phone2 },
                  { label: 'דוא"ל', value: regForm.email },
                  { label: 'כתובת', value: [regForm.address, regForm.city].filter(Boolean).join(', ') },
                  { label: 'תאריך לידה', value: regForm.birth_date },
                  { label: 'מספר ילדים', value: children.length ? String(children.length) : '' },
                  { label: 'שיוך (יוחסין)', value: [...lineagePath, ...manualLineage].join(' ← ') },
                  { label: 'הערות', value: regForm.notes },
                ].filter(r => r.value && r.value.trim() !== '')
                return rows.length > 0 ? (
                  <div className="mb-5">
                    <p className="text-xs font-semibold text-slate-500 mb-2">הפרטים שנקלטו:</p>
                    <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                      {rows.map((r, i) => (
                        <div key={i} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                          <span className="text-slate-500 flex-shrink-0">{r.label}</span>
                          <span className="text-slate-900 font-medium text-left break-words">{r.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null
              })()}

              {/* ── מה זמין להגשה עכשיו ──
                  ⚠️ הנרשם סיים רישום ולא ידע שיש לו מה לעשות הלאה: הפופאפ הציג
                  רק "חזרה לדף הכניסה", ומי שלא הכיר את המערכת פשוט סגר אותו.
                  כאן הוא רואה מיד אילו מחלקות פתוחות לו.
                  ⚠️ הכפתורים מובילים לכניסה ולא ישירות לטופס: בשלב הזה הנרשם
                  עדיין אינו מזוהה בסשן, והגשה מחייבת זיהוי. */}
              {(() => {
                const openDepts = [
                  { on: deptGates.holidays, icon: <Gift size={16} className="text-teal-600" />, label: 'רישום לחלוקת החגים', hint: 'הרשמה לחלוקה הפעילה' },
                  { on: deptGates.maternity, icon: <Baby size={16} className="text-pink-600" />, label: 'בקשת הבראה ליולדת', hint: 'ימי החלמה וכרטיס מזון' },
                  { on: deptGates.gemach, icon: <Landmark size={16} className="text-sky-600" />, label: 'בקשת הלוואה', hint: 'גמ״ח חתם סופר' },
                  { on: deptGates.financial_aid, icon: <HandCoins size={16} className="text-emerald-600" />, label: 'בקשת סיוע רפואי', hint: 'סיוע רפואי או כספי' },
                ].filter(d => d.on)
                if (!openDepts.length) return null
                return (
                  <div className="mb-4 text-right">
                    <p className="text-xs font-semibold text-slate-500 mb-2">זמין להגשה עכשיו:</p>
                    <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                      {openDepts.map((d, i) => (
                        <button key={i} onClick={backToHome}
                          className="w-full flex items-center gap-3 px-3 py-2.5 text-right hover:bg-slate-50 transition-colors">
                          <span className="flex-shrink-0">{d.icon}</span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm font-medium text-slate-800">{d.label}</span>
                            <span className="block text-[11px] text-slate-500">{d.hint}</span>
                          </span>
                          <ChevronLeft size={16} className="text-slate-300 flex-shrink-0" />
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                      להגשה יש להיכנס לאזור האישי עם תעודת הזהות שנרשמה.
                    </p>
                  </div>
                )
              })()}

              <button onClick={backToHome}
                className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-medium rounded-xl py-3 text-sm transition-all duration-150">
                <ArrowRight size={16} /> כניסה לאזור האישי
              </button>
            </div>
          </div>
        )}

        {/* ─── Step: Dashboard ─── */}
        {/* ─── צאצא שנדחה: מסך חוסם ───────────────────────────────────────────
            רשומה שנדחתה (eligibility_status='rejected') אינה יכולה להתקדם לשום
            פעולה. מוצג מסך דחייה בלבד עם הסיבה שנשמרה, במקום הדשבורד. */}
        {step === 'dashboard' && beneficiary && isRejected && (
          <div className="flex flex-col gap-4">
            <Card>
              <div className="flex flex-col items-center text-center gap-4 py-4">
                <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center">
                  <AlertCircle size={34} className="text-red-600" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900 mb-1">הרישום שלכם נדחה</h2>
                  <p className="text-sm text-slate-500">לא ניתן להמשיך בהגשת בקשות דרך המערכת.</p>
                </div>
                {(beneficiary.rejection_reason ?? '').trim() ? (
                  <div className="w-full rounded-2xl border-2 border-red-200 bg-red-50 px-5 py-4 text-right">
                    <p className="text-xs font-semibold text-red-500 uppercase mb-1">סיבת הדחייה</p>
                    <p className="text-[15px] font-semibold text-red-900 leading-relaxed whitespace-pre-wrap">
                      {beneficiary.rejection_reason}
                    </p>
                  </div>
                ) : (
                  <div className="w-full rounded-2xl border-2 border-red-200 bg-red-50 px-5 py-4 text-center">
                    <p className="text-[15px] font-semibold text-red-900">הרישום נדחה. לפרטים נוספים ניתן לפנות למשרד.</p>
                  </div>
                )}
                <p className="text-sm text-slate-500 leading-relaxed">
                  לבירורים נוספים ניתן לפנות למשרד האיגוד במייל:
                  <br />
                  <a href={igudMailto} className="font-semibold text-indigo-600">igud@chasamsofer.info</a>
                </p>
              </div>
            </Card>
          </div>
        )}

        {showEmailVerifyModal && beneficiary && (
          <EmailVerifyModal
            initialEmail={beneficiary.email ?? ''}
            onClose={() => setShowEmailVerifyModal(false)}
            onVerified={(addr) => {
              setEmailVerified(true)
              setBeneficiary(b => b ? { ...b, email: addr } : b)
            }}
          />
        )}

        {step === 'dashboard' && beneficiary && !isRejected && (
          <div className="flex flex-col gap-4">



            <PersonalArea
              beneficiary={beneficiary}
              docsCount={Object.keys(existingDocs).length}
              contacts={PORTAL_CONTACTS}
              openDepartments={[
                ...(gateAllows('maternity') && canRequestBirth ? ['maternity' as const] : []),
                ...(gateAllows('gemach') || closedMessages.gemach ? ['gemach' as const] : []),
                ...(gateAllows('financial_aid') ? ['financial_aid' as const] : []),
                ...(holiday?.open && !holiday.registered && !holiday.phoneOnly ? ['holidays' as const] : []),
              ]}
              onStartRequest={(k) => {
                if (k === 'maternity') goToBirthForm()
                else if (k === 'gemach') goToLoanForm()
                else if (k === 'financial_aid') goToAidForm()
                else registerHoliday()
              }}
              onDeleted={backToHome}
              onFixLineage={() => document.getElementById('pa-tree')?.scrollIntoView({ behavior: 'smooth' })}
              lineageSelfName={fixSelfName}
              onLineageUpdated={c => setBeneficiary(p => p ? { ...p, lineage_chain: c as typeof p.lineage_chain } : p)}
              emailUnverified={emailVerified === false}
              onVerifyEmail={() => setShowEmailVerifyModal(true)}
              onBirthDateSaved={(who, iso) => setBeneficiary(p => p ? { ...p, [who === 'self' ? 'birth_date' : 'spouse_birth_date']: iso } : p)}
              onEditDetails={openEditDetails}
              onPickCenter={() => setCenterPicker(true)}
              onOpenDocs={() => document.getElementById('pa-docs')?.scrollIntoView({ behavior: 'smooth' })}
            />


            {error && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</div>}

            {/* תזכורת — השלמת שם הילד ללידות שסומנו ללא שם */}
            {pendingNames.length > 0 && (
              <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4" dir="rtl">
                <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden">
                  <div className="bg-gradient-to-l from-pink-500 to-rose-500 px-6 py-4">
                    <EditableText k="babyname.title" as="h2" className="text-white font-bold text-lg" />
                    <EditableText k="babyname.subtitle" as="p" className="text-pink-100 text-xs mt-0.5" />
                  </div>
                  <div className="px-6 py-5 flex flex-col gap-4">
                    <div className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      לידה מתאריך {pendingNames[0].birth_date ? new Date(pendingNames[0].birth_date).toLocaleDateString('he-IL') : ''} ({pendingNames[0].baby_gender === 'female' ? 'בת' : 'בן'})
                    </div>
                    <input value={nameInput} onChange={e => setNameInput(e.target.value)}
                      placeholder={pendingNames[0].baby_gender === 'female' ? 'שם הנולדת' : 'שם הנולד'}
                      className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pink-400"
                      onKeyDown={e => e.key === 'Enter' && saveBabyName()}
                      autoFocus />
                    <div className="flex items-center gap-2">
                      <button onClick={saveBabyName} disabled={savingName || !nameInput.trim()}
                        className="flex-1 flex items-center justify-center gap-2 bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-2.5 text-sm transition-all duration-150">
                        {savingName ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} שמור שם והמשך
                      </button>
                    </div>
                    {pendingNames.length > 1 && <p className="text-[11px] text-slate-400 text-center">נותרו {pendingNames.length} לידות להשלמת שם</p>}
                  </div>
                </div>
              </div>
            )}

            {/* מעגל תיקונים: התיקון הוגש במלואו וממתין לבדיקת המשרד */}
            {beneficiary.eligibility_status === 'docs_returned' && (
              <div className="flex items-start gap-2 bg-teal-50 border border-teal-200 rounded-xl px-4 py-3 text-sm text-teal-700">
                <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                <span>כבר התקבלה בקשת רישום שלכם לחלוקה זו, נעדכן אתכם בהמשך על אופן החלוקה, בהצלחה.</span>
              </div>
            )}



            {/* סטטוס הבקשות — נשלח למייל הרשום במערכת (לא מוצג כאן, לשמירה על פרטיות)
                ⚠️ מוסתר במצב תקלת דואר, מאותה סיבה: הפעולה היחידה כאן היא
                שליחת מייל, ובזמן תקלה היא מבטיחה משהו שלא יגיע. */}
            {!mailChannelOff && (
            <Card>
              <div className="flex items-center gap-2 mb-3">
                <FileText size={16} className="text-indigo-500" />
                <EditableText k="dash.status.title" as="h3" className="font-semibold text-slate-800 text-sm" />
              </div>
              {statusSentTo ? (
                <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700">
                  <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                  <span>סטטוס הבקשות שלך נשלח למייל הרשום במערכת (<span dir="ltr">{statusSentTo}</span>). בדקו את תיבת הדואר (כולל תיקיית ספאם).</span>
                </div>
              ) : (
                <>
                  <button
                    onClick={sendStatusEmail}
                    disabled={statusSending}
                    className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-3 transition-all duration-150 text-sm"
                  >
                    {statusSending ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />}
                    לקבלת סטטוס הבקשה שלכם למייל המעודכן במערכת על שמכם — הקישו כאן
                  </button>
                  {statusErr && <p className="text-xs text-red-600 mt-2">{statusErr}</p>}
                </>
              )}
            </Card>
            )}

            <div id="pa-docs" className="-mt-4" />
            {/* צאצא במעגל תיקונים (docs_pending) — כניסה מהדשבורד למסך ההשלמה/תיקון דורות.
                הבלוק הכללי למטה מוסתר ב-docs_pending, ובלי הכרטיס הזה הצאצא היה תלוי
                אך ורק בקישור מהמייל (?action=docs) — ואם סגר אותו, נתקע. */}
            {/* 🔴 06.12 (שלמה): נשלח בירור ולא טופל — "ממתין לתיקון". כל הגשת בקשה חסומה בשרת עד שיטפל. */}
            {isAwaitingFix(beneficiary) && (
              <div role="alert" className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-5 text-right shadow-sm">
                <p className="font-bold text-rose-800 text-base">נשלחה אליכם בקשה לבירור — יש לטפל בה</p>
                <p className="text-sm text-rose-700 mt-1 leading-relaxed">{AWAITING_FIX_MESSAGE}</p>
              </div>
            )}

            {isDocsPending && (
              <button
                onClick={() => { setError(''); setDocsPendingReason(null); setStep('docs-needed') }}
                className="flex items-center gap-4 bg-amber-50 rounded-2xl border-2 border-amber-200 p-5 hover:border-amber-400 transition-all duration-150 text-right shadow-sm group"
              >
                <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-amber-200 transition-all duration-150">
                  {beneficiary.lineage_fix_required && !beneficiary.lineage_fixed_at
                    ? <GitBranch size={22} className="text-amber-600" />
                    : <FileText size={22} className="text-amber-600" />}
                </div>
                <div className="flex-1">
                  <p className="font-semibold text-slate-900">
                    {beneficiary.lineage_fix_required && !beneficiary.lineage_fixed_at ? 'השלמת מסמכים ותיקון דורות' : 'השלמת מסמכים נדרשים'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">המשרד ממתין להשלמה מצידך — לחצו כאן</p>
                </div>
                <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 rounded-full px-2 py-0.5 flex-shrink-0">נדרש</span>
                <ChevronLeft size={18} className="text-slate-300 group-hover:text-amber-400" />
              </button>
            )}

            {/* אזור אישי: השלמת מסמכים (לא מאושר) + עדכון פרטים אישיים. הגשת בקשות נעשית
                דרך הקישורים שבמיילים (?action=...), לא מהדשבורד. */}
            {/* ⚠️ קודם היה כאן גם !isDocsPending, כך שמשפחה בהשלמת מסמכים לא ראתה
                כלל את "עדכון פרטים אישיים" — דווקא היא שצריכה לתקן טלפון או מייל.
                השרת ממילא חוסם רק משפחה שנדחתה, אז הממשק החמיר ממנו ללא סיבה. */}
            {!isRejected && (
              <div className="flex flex-col gap-3">
                {/* תזכורת השלמת מסמכים — למי שעדיין לא אושר */}
                {!isApproved && (
                  <>
                    <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">עליך עדיין להשלים את המסמכים הנדרשים:</p>
                    <button
                      onClick={() => { setError(''); setDocsPendingReason(null); setStep('docs-needed') }}
                      className="flex items-center gap-4 bg-amber-50 rounded-2xl border-2 border-amber-200 p-5 hover:border-amber-400 transition-all duration-150 text-right shadow-sm group"
                    >
                      <div className="w-12 h-12 bg-amber-100 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-amber-200 transition-all duration-150">
                        <FileText size={22} className="text-amber-600" />
                      </div>
                      <div className="flex-1">
                        <p className="font-semibold text-slate-900">העלאת מסמכים נדרשים</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {docsMissing ? 'צילומי תעודת זהות והמסמכים הנדרשים' : 'המסמכים התקבלו — ניתן לצפות או להחליף'}
                        </p>
                      </div>
                      {docsMissing
                        ? <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 rounded-full px-2 py-0.5 flex-shrink-0">נדרש</span>
                        : <CheckCircle2 size={16} className="text-green-500 flex-shrink-0" />}
                      <ChevronLeft size={18} className="text-slate-300 group-hover:text-amber-400" />
                    </button>
                  </>
                )}

                {/* ─────────────────────────────────────────────────────────────
                    הגשת בקשות — ישירות מהאזור האישי.
                    ⚠️ עד כה הכפתורים האלה *לא היו כאן*: הכניסה לטופס נעשתה רק
                    בקפיצה אוטומטית מקישור ?action= שבמייל. ברגע שהקפיצה לא
                    התרחשה (מחלקה סגורה, מצב משפחתי, השלמת מסמכים, או פשוט
                    כניסה ישירה לקישור) — המשתמש נחת כאן בלי שום דרך להמשיך.
                    עכשיו האפשרות תמיד גלויה.
                    ───────────────────────────────────────────────────────── */}
                {/* ⚠️ הכפתור מוצג *תמיד*, וכשאי אפשר להגיש — מוצגת הסיבה על הכפתור
                    עצמו. הסתרה שקטה היא בדיוק מה שהשאיר את המשתמש בלי מושג למה
                    "ההגשה לא עובדת": הקישור מהמייל נחסם בשקט ולא היה שום רמז. */}
                {/* ⚠️ מוצג לכל מי שנכנס, ולא רק למי שהגיע מקישור ייעודי.
                    התנאי היה arrivedFor==='birth' בלבד — כלומר מי שנכנס לאזור
                    האישי בדרך הרגילה לא ראה שום דרך להגיש בקשה, גם כשהמחלקה
                    פתוחה. התנאי עכשיו הוא מצב המחלקה: פתוחה → הכפתור שם. */}
                {/* ⚠️ מחלקה סגורה — לא מוזכרת כלל (לא כפתור, לא "תיפתח בקרוב"):
                    בקשת המנהל היא ששום מחלקה סגורה לא תופיע באתר. כשפתוחה,
                    הכפתור מוצג ומסביר על הכפתור אם יש חסם אחר (מצב משפחתי/מסמכים). */}
                {/* 🔴 אין כאן כפתורי הגשה.
                    כניסה מקישור ייעודי (?action=) פותחת את הטופס אוטומטית,
                    ולכן כפתור נוסף רק שכפל את הפעולה — והוא נחת בטאב "מסמכים"
                    שאינו קשור אליה. ההגשה מהאזור האישי נעשית דרך הקישורים
                    שנשלחים למייל, לכל מחלקה קישור משלה. */}

                {/* ── רישום לחלוקת חגים ──
                    מוצג רק כשהרישום פתוח בניהול. מי שכבר רשום רואה אישור ולא
                    כפתור — רישום כפול אינו יוצר שורה נוספת, אבל אין סיבה להזמין
                    אותו. ⚠️ הכפתור אינו חוסם לפי סטטוס אישור: מטרת השלב הזה היא
                    לדעת מי מבקש להשתתף, וההכרעה מי זכאי נעשית אחר כך בניהול. */}
                {holiday?.open && (
                  <div id="holiday-card"
                    className={`rounded-2xl border-2 p-5 transition-shadow duration-300 ${holiday.registered ? 'border-green-200 bg-green-50' : 'border-teal-200 bg-teal-50'}`}>
                    <div className="flex items-start gap-4">
                      <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${holiday.registered ? 'bg-green-100' : 'bg-teal-100'}`}>
                        <Gift size={22} className={holiday.registered ? 'text-green-600' : 'text-teal-600'} />
                      </div>
                      <div className="flex-1">
                        <p className="font-semibold text-slate-900">
                          {holiday.name}{holiday.year ? ` ${holiday.year}` : ''}
                        </p>
                        {holiday.registered ? (
                          <>
                            <p className="text-sm font-bold text-green-700 mt-1">✓ רישומכם נקלט בהצלחה</p>
                            <p className="text-xs text-green-700 mt-1 leading-relaxed">
                              בעזרת השם, במהלך חודש אלול תקבלו עדכון מדויק על אופן החלוקה. אין צורך בפעולה נוספת.
                            </p>
                            <button type="button"
                              onClick={() => setHolidayModal({ mode: 'already', name: `${holiday.name}${holiday.year ? ` ${holiday.year}` : ''}`, registeredAt: holiday.registeredAt })}
                              className="mt-2 text-xs font-bold text-green-700 underline underline-offset-2 hover:text-green-800">
                              צפייה בפרטי הרישום
                            </button>
                          </>
                        ) : holiday.phoneOnly ? (
                          // 🔴 רישום בטלפון בלבד — הדגשה בולטת, בלי כפתור רישום.
                          <div className="mt-2 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4">
                            <p className="flex items-center gap-2 text-base font-black text-amber-900">
                              <Phone size={20} className="shrink-0" />
                              הרישום לחלוקה זו בטלפון בלבד!
                            </p>
                            {holiday.phoneNumber && (
                              <a href={`tel:${holiday.phoneNumber.replace(/\D/g, '')}`}
                                className="mt-2 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-lg font-black text-white shadow-sm ltr-num" dir="ltr">
                                {holiday.phoneNumber}
                              </a>
                            )}
                            <p className="mt-2 text-sm font-bold leading-relaxed text-amber-900">
                              הרישום מתבצע <u>אך ורק</u> בשלוחה הטלפונית. אין אפשרות להירשם באתר, במייל או בנדרים פלוס.
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-amber-800">
                              בשיחה תתבקשו להקיש תעודת זהות, תאריך לידה ומספר הטלפון המעודכן במערכת, ולאחר מכן לבחור מוקד חלוקה.
                              אישור על הזכאות יישלח במייל, וניתן לבדוק אותו גם בקו הטלפוני.
                            </p>
                          </div>
                        ) : (
                          <>
                            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                              הרישום לחלוקה פתוח כעת. לחיצה אחת ואתם רשומים — אין צורך למלא פרטים.
                            </p>
                            <button type="button" onClick={registerHoliday} disabled={holidaySaving}
                              className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-teal-500 to-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-all duration-150 hover:from-teal-600 hover:to-teal-700 active:scale-[0.98] disabled:opacity-50">
                              {holidaySaving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                              הרשמו לחלוקה
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* עדכון פרטים אישיים — זמין לכל הסטטוסים */}
                <button
                  onClick={openEditDetails}
                  className="flex items-center gap-4 bg-indigo-50 rounded-2xl border-2 border-indigo-200 p-5 hover:border-indigo-400 transition-all duration-150 text-right shadow-sm group"
                >
                  <div className="w-12 h-12 bg-indigo-100 rounded-xl flex items-center justify-center flex-shrink-0 group-hover:bg-indigo-200 transition-all duration-150">
                    <User size={22} className="text-indigo-600" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-slate-900">עדכון פרטים אישיים</p>
                    <p className="text-xs text-slate-500 mt-0.5">טלפון, כתובת, מייל ומצב משפחתי</p>
                  </div>
                  <ChevronLeft size={18} className="text-slate-300 group-hover:text-indigo-400" />
                </button>
              </div>
            )}


            {/* ═══ סעיף: צור קשר ═══
                ⚠️ רשימת כתובות ולא טופס פנייה: התיבות נקראות בידי אנשי
                המשרד, ומענה מגיע אליהן. טופס באתר היה מוסיף ערוץ שלישי
                שאיש אינו עוקב אחריו. */}
              <Card>
                <div className="flex items-center gap-2 mb-3">
                  <Mail size={16} className="text-indigo-500" />
                  <h3 className="font-semibold text-slate-800 text-sm">כתובות המחלקות</h3>
                </div>
                <div className="flex flex-col">
                  {PORTAL_CONTACTS.map((c, i) => (
                    <a key={c.email} href={`mailto:${c.email}`}
                      className={`flex items-center gap-3 py-3 ${i > 0 ? 'border-t border-slate-100' : ''}`}>
                      <span className="w-1.5 h-9 rounded-full flex-shrink-0" style={{ backgroundColor: c.color }} />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">{c.label}</span>
                        <span className="block text-xs text-slate-500 break-all" dir="ltr">{c.email}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </Card>

            <div className="text-center pt-2">
              <p className="text-xs text-slate-400">
                נרשמת ב-{new Date(beneficiary.created_at).toLocaleDateString('he-IL')}
              </p>
            </div>

          </div>
        )}

        {/* ─── Step: Widow Dashboard ─── */}
        {step === 'widow-dashboard' && beneficiary && (
          <WidowPortal beneficiary={beneficiary} onBack={backToHome} />
        )}

        {/* ─── Step: Docs Needed ─── */}
        {step === 'docs-needed' && beneficiary && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3 mb-1">
              <button type="button" onClick={() => { setStep('dashboard'); setError('') }} className="text-slate-400 hover:text-slate-600">
                <ArrowRight size={20} />
              </button>
              <EditableText k="docs.title" as="h2" className="font-bold text-slate-900 text-lg" />
            </div>

            {/* חלק המסמכים — מוסתר כשהסבב הוא תיקון דורות בלבד (לא סומנו מסמכים חסרים) */}
            {!(isDocsPending && beneficiary.lineage_fix_required && !(beneficiary.required_docs ?? '').trim()) && (
            <Card>
              <div className="flex items-start gap-3 mb-5">
                <div className="w-10 h-10 bg-indigo-100 rounded-xl flex items-center justify-center flex-shrink-0">
                  <FileText size={20} className="text-indigo-600" />
                </div>
                <div>
                  {(() => {
                    const allExist = requiredDocs.every(d => existingDocs[d])
                    return (
                      <>
                        <p className="font-semibold text-slate-900 mb-1">
                          {allExist ? 'המסמכים שלך כבר התקבלו' : 'נדרשת העלאת מסמכים'}
                        </p>
                        <p className="text-sm text-slate-600 leading-relaxed">
                          {allExist
                            ? 'הקבצים שהעלית כבר נמצאים במערכת ומוצגים למטה. אם תרצה ניתן להחליף אותם — אחרת אין צורך בפעולה נוספת.'
                            : 'כדי להגיש בקשה יש לאמת את זהותך. אנא העלה את המסמכים הבאים:'}
                        </p>
                      </>
                    )
                  })()}
                </div>
              </div>

              {/* 🔴 אזהרת הספח, לפני המשבצות ולא בתוכן.
                  ⚠️ הסיבה השכיחה ביותר להחזרת מסמכים היא ספח חלקי — עמוד
                  ראשון בלבד, בלי דפי הילדים. כשההנחיה מופיעה רק ליד המשבצת,
                  המשפחה כבר בחרה קובץ לפני שקראה אותה. כאן היא נקראת קודם. */}
              {requiredDocs.some(d => d.endsWith('_appx')) && (
                <div className="mb-4 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3">
                  <p className="flex items-start gap-2 font-extrabold text-red-700">
                    <AlertCircle size={17} className="flex-shrink-0 mt-0.5" />
                    <span>חובה להעלות ספח מלא — כולל כל דפי הילדים</span>
                  </p>
                  <p className="text-[13px] text-red-800/90 mt-1.5 leading-relaxed pr-6">
                    ספח חלקי (העמוד הראשון בלבד) יוחזר, והבקשה תתעכב. יש לצלם את כל
                    העמודים שבהם רשומים הילדים.
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-4">
                {requiredDocs.map(d => (
                  <div key={d}>
                    {renderIdDocSlot(d, idDocLabel(d))}
                  </div>
                ))}
              </div>

              {error && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</div>}

              {(() => {
                const allExist = requiredDocs.every(d => existingDocs[d])
                const hasNew = requiredDocs.some(d => docFiles[d])
                const label = docsUploading
                  ? (hasNew ? 'שולח מסמכים...' : 'מעבד...')
                  : hasNew ? 'שלח מסמכים לאישור' : (allExist ? 'המשך' : 'שלח מסמכים לאישור')
                return (
                  <button type="button" onClick={handleDocsUpload} disabled={docsUploading}
                    className="mt-5 w-full flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-indigo-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150">
                    {docsUploading ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
                    {label}
                  </button>
                )
              })()}

              <p className="text-xs text-slate-400 text-center mt-3">
                לאחר בדיקת המסמכים במזכירות תקבלו על כך הודעה מסודרת.
              </p>
            </Card>
            )}

            {/* מעגל תיקונים: תיקון עץ הדורות שביקשה המזכירות */}
            {beneficiary.lineage_fix_required && (
              <Card>
                <div className="flex items-start gap-3 mb-4">
                  <div className="w-10 h-10 bg-violet-100 rounded-xl flex items-center justify-center flex-shrink-0">
                    <GitBranch size={20} className="text-violet-600" />
                  </div>
                  <div>
                    <EditableText k="docs.lineage.title" as="p" className="font-semibold text-slate-900 mb-1" />
                    <EditableText k="docs.lineage.body" as="p" className="text-sm text-slate-600 leading-relaxed" />
                  </div>
                </div>

                {beneficiary.lineage_fix_note && (
                  <div className="bg-violet-50 border border-violet-200 rounded-xl px-4 py-3 text-sm text-violet-800 mb-4">
                    <span className="font-bold">הערת המשרד: </span>{beneficiary.lineage_fix_note}
                  </div>
                )}

                {!lineageFixNeeded ? (
                  <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700">
                    <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
                    <span>תיקון הדורות נשלח וממתין לבדיקת המשרד. אין צורך בפעולה נוספת.</span>
                  </div>
                ) : (
                  <>
                    {Array.isArray(beneficiary.lineage_chain) && beneficiary.lineage_chain.length > 0 && (
                      <div className="mb-4">
                        <p className="text-xs font-semibold text-slate-500 mb-1.5">השרשרת הנוכחית (הדורשת תיקון):</p>
                        <div className="flex items-center gap-1 flex-wrap">
                          {beneficiary.lineage_chain.map((c, i) => (
                            <span key={i} className="flex items-center gap-1">
                              {i > 0 && <ChevronLeft size={11} className="text-slate-300" />}
                              <span className={`text-xs px-2 py-0.5 rounded-full border ${failedLineageGen != null && (c as { generation?: number }).generation === failedLineageGen ? 'bg-red-100 text-red-700 border-red-400 font-semibold' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>{c.name}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <p className="text-sm font-semibold text-slate-800 mb-2">בנו מחדש את שרשרת הדורות המתוקנת:</p>
                    <LineageBuilder selfName={fixSelfName} onChange={setFixLineageResult}
                      prefillChain={fixPrefill.length ? fixPrefill : null} />

                    {error && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</div>}

                    <button type="button" onClick={handleFixLineageSubmit} disabled={fixLineageSubmitting || !fixLineageResult.valid}
                      className="mt-4 w-full flex items-center justify-center gap-2 bg-gradient-to-b from-violet-500 to-violet-700 hover:from-violet-600 hover:to-violet-800 disabled:from-violet-300 disabled:to-violet-300 shadow-[0_6px_16px_-6px_rgba(124,58,237,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(124,58,237,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150">
                      {fixLineageSubmitting ? <Loader2 size={18} className="animate-spin" /> : <GitBranch size={18} />}
                      שליחת תיקון הדורות
                    </button>
                    <p className="text-xs text-slate-400 text-center mt-3">
                      שמות חדשים שיתווספו ייכנסו לעץ בסטטוס "ממתין לאימות" עד לבדיקת המשרד.
                    </p>
                  </>
                )}
              </Card>
            )}
          </div>
        )}

        {/* ─── Step: New Birth ───
            עיצוב "כיוון ג׳ · סיכום חי" לפי המוקאפ שאושר 22.11.2026.
            ⚠️ הלוגיקה לא השתנתה — רק המעטפת והסידור בכרטיסים. */}
        {step === 'new-birth' && (() => {
          const babyDone = (g: string, n: string, idn: string, noN: boolean, err: string) => !!(g && idn.trim() && (n.trim() || noN) && !err)
          const sec2 = babyDone(birthForm.baby_gender, birthForm.baby_name, birthForm.baby_id_number, noBabyName, babyIdError)
            && (!isTwins || babyDone(baby2.baby_gender, baby2.baby_name, baby2.baby_id_number, noBaby2Name, baby2IdError))
          const sec4 = (wantsFoodCard || wantsRecovery) && (!wantsFoodCard || !!cardCenterId) && (!wantsRecovery || !!birthForm.recovery_home)
          const sec5 = !!birthCertFile && (!isTwins || !!birthCertFile2) && idDocsDone()
          const babyText = (g: string, n: string, noN: boolean) =>
            [g === 'male' ? 'בן' : g === 'female' ? 'בת' : '', noN ? 'טרם ניתן שם' : n.trim()].filter(Boolean).join(' · ')
          const bd = birthForm.birth_date ? new Date(birthForm.birth_date) : null
          const summary: SummaryRow[] = [
            ['סוג לידה', isTwins ? 'תאומים' : 'רגילה'],
            ['תינוק', babyText(birthForm.baby_gender, birthForm.baby_name, noBabyName)],
            ...(isTwins ? [['תינוק שני', babyText(baby2.baby_gender, baby2.baby_name, noBaby2Name)] as SummaryRow] : []),
            ['תאריך לידה', bd && !isNaN(bd.getTime()) ? bd.toLocaleDateString('he-IL') : ''],
            ['עזרה', [wantsFoodCard && 'כרטיס מזון', wantsRecovery && ('החלמה' + (birthForm.recovery_home ? ' · ' + birthForm.recovery_home : ''))].filter(Boolean).join(' + ')],
            ['אישור לידה', birthCertFile && (!isTwins || birthCertFile2) ? 'צורף' : ''],
            ...(shouldShowIdDocsSection({ hasBeneficiary: !!beneficiary, isApproved, isBirthRequest, forceFresh: false })
              ? [['ת״ז וספח', idDocsDone() ? 'צורפו' : ''] as SummaryRow] : []),
          ]
          return (
          <form onSubmit={handleBirthRequest}>
            <RequestShell
              dept="עזר יולדות"
              title={<EditableText k="birth.title" />}
              intro="ממלאים פעם אחת, והבקשה עוברת ישר למשרד. אפשר להגיש עד 30 יום מתאריך הלידה."
              family={familyInfo}
              summary={summary}
              submitLabel="שליחת הבקשה למשרד"
              loading={loading}
              disabled={birthWindowClosedForExisting}
              onBack={closeRequestForm}
              onEditDetails={openEditDetails}
              footer={<>
                {error && <ErrorBox message={error} />}
                {/* חלף חלון ה-30 יום עבור ילד קיים שזוהה — אזהרה חוסמת */}
                {birthWindowClosedForExisting && (
                  <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 text-sm text-red-700">
                    <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
                    <span>שימו לב — לא ניתן להגיש בקשת לידה לאחר {MATERNITY_SUBMIT_DAYS} יום מהלידה. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד.</span>
                  </div>
                )}
                {/* קישור ללידה שקטה — גלוי אבל עדין (בקשת המנהל 22.11: קודם לא נראה כלל) */}
                <button type="button" onClick={() => { setError(''); setShowSilentInfo(true) }}
                  className="w-full flex items-center justify-center gap-2 rounded-[14px] border border-dashed border-[#e2c6cc] bg-[#fbf4f5] px-4 py-3 text-sm text-[#7d4652] hover:bg-[#f7eaed] transition">
                  <Heart size={15} className="text-[#b5677a]" /> עברת לידה שקטה? להגשת בקשה מותאמת — לחצי כאן
                </button>
              </>}
            >
              {lineageCheckCard}
              {/* 1 · סוג הלידה */}
              <RequestSection n={1} title={<EditableText k="birth.type.label" />} done>
                <div className="flex gap-1 p-1 border border-[#cbbfa8] rounded-md bg-white">
                  {[{ v: false, l: 'לידה רגילה' }, { v: true, l: 'לידת תאומים' }].map(({ v, l }) => (
                    <button key={String(v)} type="button" aria-pressed={isTwins === v}
                      onClick={() => {
                        setIsTwins(v)
                        // חזרה ל"לידה רגילה" — לנקות את פרטי התאום השני כדי
                        // שזיהוי ילד קיים/אזהרה לא יישארו תקועים.
                        if (!v) {
                          setBaby2({ baby_gender: '', baby_name: '', baby_id_number: '', baby_id_type: 'id' })
                          setNoBaby2Name(false); setBaby2IdError(''); setExistingBaby2BirthDate('')
                          setBirthCertFile2(null)
                        }
                      }}
                      className={`flex-1 min-h-[42px] rounded text-[15px] transition ${
                        isTwins === v ? 'bg-[#132a52] text-white font-semibold' : 'text-[#16213a] font-medium hover:bg-[#e9edf5]'
                      }`}
                    >{l}</button>
                  ))}
                </div>
                {isTwins && (
                  <div className="mt-3 px-4 py-3 border-s-[3px] border-[#a87a2f] bg-[#f3e9d3] rounded-e-md text-[15px] text-[#4d3a17]">
                    <EditableText k="birth.twins.note" />
                  </div>
                )}
              </RequestSection>

              {/* 2 · פרטי התינוק — ת"ז ראשונה (מזהה ילד קיים וממלאת אוטומטית) */}
              <RequestSection n={2} title={<EditableText k="birth.details.title" />} done={sec2}>
                <div className="grid grid-cols-2 gap-4">
                  <BabyFields
                    title={isTwins ? 'תינוק ראשון' : undefined}
                    gender={birthForm.baby_gender} name={birthForm.baby_name}
                    idType={birthForm.baby_id_type} idNumber={birthForm.baby_id_number}
                    noName={noBabyName} idError={babyIdError}
                    onChange={(field, value) => setBirthForm(f => ({ ...f, [field]: value }))}
                    setNoName={setNoBabyName} setIdError={setBabyIdError}
                    currentBeneficiaryId={beneficiary?.id}
                    existingChildBirthDate={existingBabyBirthDate}
                    onExistingChild={child => {
                      setExistingBabyBirthDate(child?.birth_date ?? '')
                      // מילוי אוטומטי של תאריך הלידה מהילד הקיים (אם קיים תאריך תקין)
                      if (child?.birth_date) setBirthForm(f => ({ ...f, birth_date: child.birth_date }))
                    }}
                  />
                  {/* תינוק שני — רק בתאומים. תאומים חולקים תאריך לידה אחד. */}
                  {isTwins && (
                    <BabyFields
                      title="תינוק שני" accent="violet"
                      gender={baby2.baby_gender} name={baby2.baby_name}
                      idType={baby2.baby_id_type} idNumber={baby2.baby_id_number}
                      noName={noBaby2Name} idError={baby2IdError}
                      onChange={(field, value) => setBaby2(b => ({ ...b, [field]: value }))}
                      setNoName={setNoBaby2Name} setIdError={setBaby2IdError}
                      currentBeneficiaryId={beneficiary?.id}
                      existingChildBirthDate={existingBaby2BirthDate}
                      onExistingChild={child => {
                        setExistingBaby2BirthDate(child?.birth_date ?? '')
                        if (child?.birth_date) setBirthForm(f => ({ ...f, birth_date: child.birth_date }))
                      }}
                    />
                  )}
                </div>
              </RequestSection>

              {/* 3 · תאריך הלידה — אותו לוח עברי/לועזי של הרישום. כשמזוהה ילד
                  קיים לפי ת"ז התאריך מולא אוטומטית וננעל. */}
              <RequestSection n={3} title={<EditableText k="birth.date.label" />} done={!!birthForm.birth_date}>
                <div className="max-w-sm">
                  <Field label={<EditableText k="birth.date.label" />} required hint={`עד ${MATERNITY_SUBMIT_DAYS} יום אחורה מהיום`}>
                    <HebrewDatePicker
                      value={birthForm.birth_date}
                      onChange={iso => setBirthForm(f => ({ ...f, birth_date: iso }))}
                      maxToday
                      minDaysBack={MATERNITY_SUBMIT_DAYS}
                      minDateMessage="שימו לב: ניתן להגיש בקשה עד 30 יום מתאריך הלידה. התאריך שנבחר מוקדם מכך, ולכן אינו זמין לבחירה. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד."
                      disabled={!!(existingBabyBirthDate || existingBaby2BirthDate)}
                    />
                  </Field>
                </div>
              </RequestSection>

              {/* 4 · במה נעזור — כרטיס מזון ו/או בית החלמה */}
              <RequestSection n={4} title="במה נעזור" done={sec4}>
                <div className="flex flex-col gap-4">
                  <Field label="במה תרצו להיעזר?" required>
                    <BenefitChoices
                      wantsFoodCard={wantsFoodCard} wantsRecovery={wantsRecovery}
                      onToggleFoodCard={() => setWantsFoodCard(v => { const nv = !v; if (!nv) setCardCenterId(''); return nv })}
                      onToggleRecovery={() => setWantsRecovery(v => { const nv = !v; if (!nv) setBirthForm(f => ({ ...f, recovery_home: '' })); return nv })}
                    />
                  </Field>
                  {wantsFoodCard && (
                    <CardCenterPicker centers={cardCenters} value={cardCenterId} onChange={setCardCenterId} />
                  )}
                  {wantsRecovery && (
                    <Field label={<EditableText k="birth.home.label" />} required>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {recoveryHomes.map(h => (
                          <ChoiceTile key={h} radio label={h} checked={birthForm.recovery_home === h}
                            onClick={() => setBirthForm(f => ({ ...f, recovery_home: f.recovery_home === h ? '' : h }))} />
                        ))}
                      </div>
                    </Field>
                  )}
                  <Field label="הערות">
                    <textarea value={birthForm.notes} onChange={setBirth('notes')} rows={3}
                      placeholder="כל דבר שחשוב שנדע"
                      className="rounded-md border border-[#cbbfa8] px-3.5 py-2.5 text-[15px] text-slate-900 bg-white focus:outline-none focus:border-[#1e3d73] focus:ring-[3px] focus:ring-[#1e3d73]/15 resize-y w-full" />
                  </Field>
                </div>
              </RequestSection>

              {/* 5 · מסמכים — אישור/י לידה + צילומי ת"ז וספח (כשנדרשים) */}
              <RequestSection n={5} title="מסמכים" done={sec5}>
                <div className="flex flex-col gap-4">
                  <div className={`grid gap-4 ${isTwins ? 'sm:grid-cols-2' : ''}`}>
                    <Field label={isTwins ? 'אישור לידה — תינוק ראשון' : <EditableText k="birth.cert.label" />} required hint="אישור הלידה מבית החולים">
                      <UploadBox file={birthCertFile} onFile={setBirthCertFile} onClear={() => setBirthCertFile(null)} accept={UPLOAD_ACCEPT} hint={UPLOAD_HINT} />
                    </Field>
                    {/* אישור לידה שני — רק בתאומים. מסמך נפרד לכל תינוק. */}
                    {isTwins && (
                      <Field label="אישור לידה — תינוק שני" required hint="אישור הלידה מבית החולים">
                        <UploadBox file={birthCertFile2} onFile={setBirthCertFile2} onClear={() => setBirthCertFile2(null)} accept={UPLOAD_ACCEPT} hint={UPLOAD_HINT} />
                      </Field>
                    )}
                  </div>
                  {renderIdDocsSection(false, true)}
                </div>
              </RequestSection>
            </RequestShell>
          </form>
          )
        })()}

        {/* ─── Step: New Silent Birth ─── */}
        {step === 'new-silent-birth' && (
          <form onSubmit={handleSilentBirthRequest} className="flex flex-col gap-4">
            <div className="flex items-center gap-3 mb-1">
              <button type="button" onClick={closeRequestForm} className="text-slate-400 hover:text-slate-600">
                <ArrowRight size={20} />
              </button>
              <EditableText k="silent.title" as="h2" className="font-bold text-slate-900 text-lg" />
            </div>

            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 leading-relaxed">
              בבקשה זו אין צורך בפרטי תינוק (שם / ת.ז). אנא מלאו את תאריך הלידה, בחרו בית החלמה וצרפו מסמך אישור.
            </div>

            {lineageCheckCard}
            {renderIdDocsSection()}

            <Card>
              <div className="flex items-center gap-2 mb-4">
                <Heart size={18} className="text-rose-500" />
                <EditableText k="silent.details.title" as="h3" className="font-semibold text-slate-900" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2 sm:col-span-1">
                  <Field label={<EditableText k="birth.date.label" />} required>
                    <HebrewDatePicker
                      value={silentForm.birth_date}
                      onChange={iso => setSilentForm(f => ({ ...f, birth_date: iso }))}
                      maxToday
                      minDaysBack={MATERNITY_SUBMIT_DAYS}
                      minDateMessage="שימו לב: ניתן להגיש בקשה עד 30 יום מתאריך הלידה. התאריך שנבחר מוקדם מכך, ולכן אינו זמין לבחירה. אם קיימות נסיבות מיוחדות, נשמח לסייע — אנא פנו למשרד."
                    />
                  </Field>
                </div>
                {/* בחירת ההטבות — כרטיס מזון ו/או בית החלמה */}
                <div className="col-span-2">
                  <Field label="במה תרצו להיעזר?" required>
                    <BenefitChoices
                      wantsFoodCard={wantsFoodCard} wantsRecovery={wantsRecovery}
                      onToggleFoodCard={() => setWantsFoodCard(v => { const nv = !v; if (!nv) setCardCenterId(''); return nv })}
                      onToggleRecovery={() => setWantsRecovery(v => { const nv = !v; if (!nv) setSilentForm(f => ({ ...f, recovery_home: '' })); return nv })}
                    />
                  </Field>
                </div>
                {wantsFoodCard && (
                  <div className="col-span-2">
                    <CardCenterPicker centers={cardCenters} value={cardCenterId} onChange={setCardCenterId} />
                  </div>
                )}
                {wantsRecovery && (
                  <div className="col-span-2">
                    <Field label={<EditableText k="birth.home.label" />} required>
                      <div className="flex flex-wrap gap-2">
                        {recoveryHomesSilent.map(h => (
                          <button key={h} type="button"
                            onClick={() => setSilentForm(f => ({ ...f, recovery_home: f.recovery_home === h ? '' : h }))}
                            className={`px-4 py-2 rounded-xl border text-sm font-medium transition-all duration-150 ${
                              silentForm.recovery_home === h
                                ? 'bg-rose-100 text-rose-800 border-rose-300'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-rose-300 hover:bg-rose-50'
                            }`}
                          >{h}</button>
                        ))}
                      </div>
                      {recoveryHomesSilent.length === 0 && (
                        <p className="text-xs text-slate-400 mt-1">לא הוגדרו בתי החלמה ללידה שקטה. אנא פנו למזכירות.</p>
                      )}
                    </Field>
                  </div>
                )}
                <div className="col-span-2">
                  <Field label="הערות">
                    <textarea value={silentForm.notes} onChange={e => setSilentForm(f => ({ ...f, notes: e.target.value }))} rows={3}
                      placeholder="כל מידע רלוונטי נוסף..."
                      className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-transparent resize-none w-full"
                    />
                  </Field>
                </div>
                <div className="col-span-2">
                  <Field label="מסמך אישור" required hint={`אישור רפואי / מסמך מבית החולים. ${UPLOAD_HINT}`}>
                    {birthCertFile ? (
                      <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-3 py-2">
                        <span className="text-sm text-green-700 flex items-center gap-2">
                          <CheckCircle2 size={14} /> {birthCertFile.name}
                        </span>
                        <button type="button" onClick={() => setBirthCertFile(null)} className="text-red-400 hover:text-red-600">
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <label className="flex items-center gap-2 cursor-pointer bg-slate-50 hover:bg-rose-50 border-2 border-dashed border-slate-300 hover:border-rose-400 rounded-xl px-4 py-3 transition-all duration-150">
                        <Upload size={16} className="text-slate-400" />
                        <span className="text-sm text-slate-500">לחץ להעלאת מסמך אישור</span>
                        <input type="file" accept={UPLOAD_ACCEPT} className="hidden"
                          onChange={e => setBirthCertFile(e.target.files?.[0] ?? null)} />
                      </label>
                    )}
                  </Field>
                </div>
              </div>
            </Card>


            {error && <ErrorBox message={error} />}

            <button type="submit" disabled={loading}
              className="flex items-center justify-center gap-2 bg-gradient-to-b from-rose-500 to-rose-700 hover:from-rose-600 hover:to-rose-800 disabled:from-rose-300 disabled:to-rose-300 shadow-[0_6px_16px_-6px_rgba(225,29,72,0.5)] hover:shadow-[0_10px_22px_-8px_rgba(225,29,72,0.6)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-rose-400 text-white font-semibold py-3 px-4 rounded-xl transition-all duration-150 text-base"
            >
              {loading ? <Loader2 size={20} className="animate-spin" /> : <CheckCircle2 size={20} />}
              {loading ? 'שולח...' : 'שלח בקשה'}
            </button>
          </form>
        )}

        {/* ─── Loan — עמוד מלא בעיצוב "כיוון ג׳ · סיכום חי" (מוקאפ 22.11.2026) ───
            ⚠️ נשאר תחת loanModalOpen (כל הכניסות וה-deep-link עובדים כמו קודם),
            אבל מוצג כשכבה במסך מלא במקום חלונית צרה. הלוגיקה לא השתנתה. */}
        {loanModalOpen && (() => {
          const closeLoan = () => { setLoanModalOpen(false); setError(''); if (arrivedFor) backToHome() }
          const isWedding = loanForm.purpose === WEDDING_PURPOSE
          const sec1 = !!loanForm.purpose && (isWedding || !!loanForm.purpose_details.trim())
          const sec2 = !!loanForm.amount && !!loanForm.installments
          const sec4 = !!rabbiFormFile && (!isWedding || !!loanWeddingFile) && idDocsDone(true)
          const summary: SummaryRow[] = [
            ['מטרה', loanForm.purpose ? displayPurpose(loanForm.purpose) : ''],
            ['סכום', loanForm.amount ? `${Number(loanForm.amount).toLocaleString('en-US')}$` : ''],
            ['תשלומים', loanForm.installments ? `${loanForm.installments} תשלומים` : ''],
            ['פנייה קודמת', loanForm.declaration],
            ['טופס רב', rabbiFormFile ? 'צורף' : ''],
            ['ת״ז וספח', idDocsDone(true) ? 'צורפו' : ''],
            ...(isWedding ? [['הזמנת חתונה', loanWeddingFile ? 'צורפה' : ''] as SummaryRow] : []),
          ]
          return (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-[#f2efe8]" dir="rtl">
            <form onSubmit={handleLoanRequest} className="max-w-[1240px] mx-auto lg:p-6">
              <RequestShell
                dept="גמ״ח חתם סופר"
                title={<EditableText k="loan.modal.title" />}
                intro={`הלוואה בדולרים, עד ${LOAN_MAX_AMOUNT.toLocaleString('en-US')}$ ועד 60 תשלומים. הכסף עצמו ניתן ומוחזר בשקלים, לפי שער הדולר.`}
                family={familyInfo}
                summary={summary}
                submitLabel="שליחת הבקשה לגמ״ח"
                loading={loading}
                onSubmitClick={handleSubmitLoan}
                onBack={closeLoan}
                onEditDetails={openEditDetails}
                footer={error ? <ErrorBox message={error} /> : null}
              >
                {lineageCheckCard}
                {/* 1 · מטרת ההלוואה */}
                <RequestSection n={1} title={<EditableText k="loan.purpose.label" />} done={sec1}>
                  <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {LOAN_PURPOSES.map(p => (
                        <ChoiceTile key={p.value} radio label={displayPurpose(p.value)} checked={loanForm.purpose === p.value}
                          onClick={() => setLoanForm(f => ({ ...f, purpose: p.value }))} />
                      ))}
                    </div>
                    {loanForm.purpose && LOAN_PURPOSES.find(p => p.value === loanForm.purpose)?.desc && (
                      <div className="px-4 py-3 border-s-[3px] border-[#a87a2f] bg-[#f3e9d3] rounded-e-md text-[15px] text-[#4d3a17]">
                        {LOAN_PURPOSES.find(p => p.value === loanForm.purpose)?.desc}
                      </div>
                    )}
                    {loanForm.purpose && !isWedding && (
                      <Field label={<EditableText k="loan.purposeDetails.label" />} required hint="פרטו בהרחבה על מטרת ההלוואה והצורך">
                        <textarea value={loanForm.purpose_details} onChange={setLoan('purpose_details')} rows={4}
                          placeholder={t('loan.purposeDetails.placeholder')}
                          className="rounded-md border border-[#cbbfa8] px-3.5 py-2.5 text-[15px] text-slate-900 bg-white focus:outline-none focus:border-[#1e3d73] focus:ring-[3px] focus:ring-[#1e3d73]/15 resize-y w-full" />
                      </Field>
                    )}
                  </div>
                </RequestSection>

                {/* 2 · סכום ותשלומים */}
                <RequestSection n={2} title="סכום ותשלומים" done={sec2}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label={<EditableText k="loan.amount.label" />} required hint={<EditableText k="loan.amount.hint" />}>
                      <TextInput
                        type="number" min="100" max={LOAN_MAX_AMOUNT} step="100"
                        value={loanForm.amount} onChange={setLoanClamped('amount', LOAN_MAX_AMOUNT)}
                        placeholder="5000" required dir="ltr"
                      />
                    </Field>
                    <Field label={<EditableText k="loan.installments.label" />} required hint={<EditableText k="loan.installments.hint" />}>
                      <TextInput
                        type="number" min="1" max="60"
                        value={loanForm.installments} onChange={setLoanClamped('installments', 60)}
                        placeholder="12" required dir="ltr"
                      />
                    </Field>
                    {/* ⚠️ "תשלום חודשי משוער" הוסר לבקשת המנהל (גם במוקאפ 22.11). */}
                    <div className="sm:col-span-2 px-4 py-3 border-s-[3px] border-[#1e3d73] bg-[#e9edf5] rounded-e-md text-[15px] text-[#16213a]">
                      <EditableText k="loan.currency.notice" />
                    </div>
                  </div>
                </RequestSection>

                {/* 3 · פנייה קודמת */}
                <RequestSection n={3} title="פנייה קודמת" done={!!loanForm.declaration}>
                  <Field label={<EditableText k="loan.declaration.label" />} required>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {LOAN_DECLARATIONS.map(opt => (
                        <ChoiceTile key={opt} radio label={opt} checked={loanForm.declaration === opt}
                          onClick={() => setLoanForm(f => ({ ...f, declaration: opt }))} />
                      ))}
                    </div>
                  </Field>
                </RequestSection>

                {/* 4 · מסמכים — טופס רב (חובה), ת"ז וספח (חדשים בכל הגשה),
                    הזמנת חתונה / מסמך תומך, והערות */}
                <RequestSection n={4} title="מסמכים" done={sec4}>
                  <div className="flex flex-col gap-4">
                    {/* ⚠️ קישור ההורדה גם כאן ולא רק בחלונית ההנחיות: מי שסגר
                        אותה חייב דרך להשיג את הטופס בלי להתחיל מחדש. */}
                    <button type="button" onClick={handleDownloadRabbiForm} disabled={rabbiDownloading}
                      className="self-start inline-flex items-center gap-2 font-semibold text-[#1e3d73] border-b border-current pb-px">
                      {rabbiDownloading ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />}
                      הורדת טופס האישור להחתמת הרב
                    </button>
                    {/* 🔴 הטופס החתום מצורף כאן, וההגשה נעשית פעם אחת. */}
                    <Field label="טופס אישור רב חתום" required hint="העלו את הטופס לאחר החתמת הרב">
                      <UploadBox file={rabbiFormFile} onFile={setRabbiFormFile} onClear={() => setRabbiFormFile(null)} accept={UPLOAD_ACCEPT} hint={UPLOAD_HINT} />
                    </Field>
                    {isWedding && (
                      <Field label="הזמנה של החתונה" required hint="נדרש בהלוואה לנישואי הילדים">
                        <UploadBox file={loanWeddingFile} onFile={setLoanWeddingFile} onClear={() => setLoanWeddingFile(null)} accept={UPLOAD_ACCEPT} hint={UPLOAD_HINT} />
                      </Field>
                    )}
                    {loanForm.purpose && !isWedding && (
                      <Field label="מסמך תומך (לא חובה)" hint="כל מסמך שעוזר להבין את הבקשה">
                        <UploadBox file={loanOtherFile} onFile={setLoanOtherFile} onClear={() => setLoanOtherFile(null)} accept={UPLOAD_ACCEPT} hint={UPLOAD_HINT} />
                      </Field>
                    )}
                    {/* ⚠️ forceFresh — בהלוואה הצילומים נדרשים מחדש בכל הגשה. */}
                    {renderIdDocsSection(true, true)}
                    <Field label={<EditableText k="loan.notes.label" />}>
                      <textarea value={loanForm.notes} onChange={setLoan('notes')} rows={3}
                        placeholder={t('loan.notes.placeholder')}
                        className="rounded-md border border-[#cbbfa8] px-3.5 py-2.5 text-[15px] text-slate-900 bg-white focus:outline-none focus:border-[#1e3d73] focus:ring-[3px] focus:ring-[#1e3d73]/15 resize-y w-full" />
                    </Field>
                  </div>
                </RequestSection>
              </RequestShell>
            </form>
          </div>
          )
        })()}

        {/* ─── חלונית הטופס — הצגה, הדפסה והורדה בתוך הכרטסת ───
            ⚠️ iframe ולא כרטיסייה חדשה: פתיחת כרטיסייה נחסמת ע"י חוסמי
            פופ-אפים, ובנייד היא מוציאה את המשתמש מהתהליך. */}
        {rabbiFormView && (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-6" dir="rtl">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl h-[90vh] flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2">
                  <FileText size={18} className="text-indigo-600" />
                  <h3 className="font-bold text-slate-900 text-sm sm:text-base">טופס אישור רב</h3>
                </div>
                <button type="button" onClick={() => setRabbiFormView(null)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100">
                  <X size={20} />
                </button>
              </div>

              <div className="px-5 py-3 border-b border-slate-100 bg-amber-50/70 shrink-0">
                <p className="text-[13px] text-amber-900 leading-relaxed">
                  הדפיסו את הטופס, החתימו את הרב, וסרקו אותו <strong>ישר ובאיכות טובה</strong>.
                  לאחר מכן חזרו לכאן והעלו אותו.
                </p>
              </div>

              {/* 🔴 מצויר על canvas ולא ב-iframe: נטפרי חוסם PDF ב-iframe
                  ומציג מסך "נשלח לבדיקה" במקום הטופס. הציור על canvas הוא
                  ציור מקומי בדפדפן ואינו נתפס כניווט למסמך — אותה גישה
                  שכבר עובדת בתצוגת אישורי הלידה.
                  ⚠️ direct — הפורטל אינו סשן צוות, ולכן המשיכה ישירה. */}
              <div className="rabbi-form-print flex-1 w-full overflow-y-auto bg-slate-100">
                <PdfCanvasView
                  url={rabbiFormView === 'blank'
                    ? '/api/portal/rabbi-form'
                    : `/api/portal/rabbi-form?loan=${encodeURIComponent(rabbiFormView)}`}
                  name="טופס אישור רב"
                  direct
                  className="w-full"
                />
              </div>

              <div className="flex gap-2 px-5 py-3.5 border-t border-slate-100 shrink-0">
                {/* 🔴 משיכה ישירה כ-blob, לא downloadDocDirect.
                    downloadDocDirect מיועד לקבצים בדלי האחסון: הוא מפרק את
                    הכתובת לנתיב אחסון ומושך דרך /api/files/data. הטופס אינו
                    קובץ מאוחסן אלא נוצר דינמית ב-/api/portal/rabbi-form,
                    ולכן הנתיב "נמצא" היה הכתובת עצמה — 404, ובפורטל גם 401.
                    ה-catch הריק בלע את השגיאה, והכפתור פשוט לא עשה כלום.
                    ⚠️ blob ולא <a download>: ניווט ישיר ל-PDF נתפס ע"י
                    נטפרי ונשלח לבדיקה. */}
                <button type="button"
                  onClick={async () => {
                    try {
                      const src = rabbiFormView === 'blank'
                        ? '/api/portal/rabbi-form'
                        : `/api/portal/rabbi-form?loan=${encodeURIComponent(rabbiFormView)}`
                      const res = await fetch(src, { credentials: 'include' })
                      if (!res.ok) throw new Error(String(res.status))
                      const blob = await res.blob()
                      const href = URL.createObjectURL(blob)
                      const a = document.createElement('a')
                      a.href = href
                      a.download = 'טופס-אישור-רב.pdf'
                      document.body.appendChild(a)
                      a.click()
                      a.remove()
                      // ⚠️ שחרור מושהה: ביטול מיידי מבטל את ההורדה בחלק
                      // מהדפדפנים לפני שהספיקו לקרוא את ה-blob.
                      setTimeout(() => URL.revokeObjectURL(href), 10_000)
                    } catch {
                      setError('הורדת הטופס נכשלה. אנא נסו שוב.')
                    }
                  }}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors">
                  <Upload size={16} className="rotate-180" /> הורדה
                </button>
                <button type="button"
                  onClick={() => {
                    // ⚠️ ההדפסה מציירת את הקנבס לחלון הדפסה נקי, ולא דרך
                    // iframe: נטפרי חוסם ניווט ל-PDF, ולכן window.open על
                    // הקובץ היה מגיע למסך "נשלח לבדיקה" במקום למדפסת.
                    const canvases = Array.from(
                      document.querySelectorAll<HTMLCanvasElement>('.rabbi-form-print canvas'),
                    )
                    if (!canvases.length) return
                    const w = window.open('', '_blank')
                    if (!w) return
                    const imgs = canvases
                      .map(c => `<img src="${c.toDataURL('image/png')}" style="width:100%;display:block;page-break-after:always"/>`)
                      .join('')
                    w.document.write(
                      `<!doctype html><html dir="rtl"><head><title>טופס אישור רב</title>` +
                      `<style>@page{margin:0}body{margin:0}img{width:100%}</style></head>` +
                      `<body onload="window.print();window.close()">${imgs}</body></html>`,
                    )
                    w.document.close()
                  }}
                  className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 text-white font-semibold rounded-xl px-4 py-2.5 transition-all duration-150 text-sm shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)]">
                  <FileText size={16} /> הדפסה
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── הנחיות לפני הגשת בקשת הלוואה ─────────────────────────────
            🔴 החלונית הראשונה שהמבקש רואה — לפני טופס הבקשה עצמו.

            ⚠️ קיימת כדי שהמבקש ידע *מראש* במה עליו להצטייד, וכדי שיוריד
            את טופס אישור הרב לפני שהתחיל למלא. קודם הוא גילה את דרישת
            הטופס רק בסוף התהליך, נדרש ללכת להחתים רב, ולחזור בכניסה
            נפרדת כדי להעלותו — ורבים לא חזרו כלל. */}
        {loanIntroModal && (
          <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setLoanIntroModal(false)}>
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col"
              onClick={e => e.stopPropagation()}>

              <div className="bg-gradient-to-l from-indigo-500 to-indigo-600 px-6 py-5 flex items-center justify-between">
                <h3 className="text-white font-bold text-lg">לפני הגשת הבקשה</h3>
                <button onClick={() => setLoanIntroModal(false)} className="text-white/80 hover:text-white">
                  <X size={20} />
                </button>
              </div>

              <div className="px-6 py-5 flex flex-col gap-4 overflow-y-auto">
                <p className="text-sm text-slate-700 font-medium">
                  שימו לב, לפני הגשת הבקשה עליכם להצטייד במסמכים הבאים:
                </p>

                <div className="flex gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">1</span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">צילום תעודת זהות כולל ספח</p>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      עם כל פרטי הילדים, מעודכן. הצילום יישמר גם בכרטסת המשפחה ויעדכן את המסמכים שברשותנו.
                    </p>
                  </div>
                </div>

                <div className="flex gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3">
                  <span className="flex-shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">2</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-900">טופס אישור רב</p>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      הטופס מוכן עם הפרטים שלכם וסדר הדורות. הורידו, הדפיסו, והחתימו את הרב.
                    </p>
                    {/* ⚠️ ההורדה כאן ולא בסוף התהליך: החתמת רב לוקחת ימים,
                        והמבקש צריך להתחיל בה לפני שהוא ממלא את הבקשה. */}
                    <button type="button" onClick={handleDownloadRabbiForm} disabled={rabbiDownloading}
                      className="mt-2.5 inline-flex items-center gap-2 bg-white border border-indigo-300 hover:border-indigo-500 text-indigo-700 font-bold rounded-lg px-3.5 py-2 text-xs transition-colors disabled:opacity-60">
                      {rabbiDownloading ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                      הורידו את הטופס שלכם
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-500 leading-relaxed border-r-2 border-slate-200 pr-3">
                  את שני המסמכים תצרפו בטופס הבקשה עצמו. ניתן להוריד את טופס אישור הרב גם משם, בכל עת.
                </p>
              </div>

              <div className="flex gap-2 px-6 py-4 border-t border-slate-100">
                <button onClick={() => { setLoanIntroModal(false); setLoanModalOpen(true) }}
                  className="flex-1 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 text-white font-bold rounded-xl px-4 py-2.5 text-sm shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] transition-all">
                  הבנתי, המשך לבקשה
                </button>
                <button onClick={() => setLoanIntroModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                  ביטול
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── אישור שמירת הטיוטה (אחרי הורדת טופס אישור הרב) ─── */}
        {rabbiSavedModal && (
          <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setRabbiSavedModal(false)}>
            <div className="bg-white rounded-2xl shadow-2xl border border-amber-200 w-full max-w-md overflow-hidden"
              onClick={e => e.stopPropagation()}>
              <div className="bg-amber-50 border-b border-amber-200 px-6 py-5 text-center">
                <div className="w-14 h-14 rounded-2xl bg-amber-100 flex items-center justify-center mx-auto mb-3">
                  <FileText size={26} className="text-amber-600" />
                </div>
                <h2 className="text-lg font-bold text-amber-900">הבקשה נשמרה</h2>
              </div>
              <div className="p-6 flex flex-col gap-4">
                <p className="text-sm text-slate-600 leading-relaxed text-center">
                  שימו לב, המערכת שומרת את ההלוואה במצב ממתין לטופס אישור רב.
                </p>
                <p className="text-xs text-slate-500 leading-relaxed text-center">
                  לאחר החתמת הרב, היכנסו שוב לבקשת הלוואה והעלו את הטופס החתום. רק אז הבקשה תישלח לטיפול.
                </p>
                <button type="button"
                  onClick={() => {
                    setRabbiSavedModal(false)
                    if (rabbiDraft) setRabbiFormView(rabbiDraft.loanId)
                  }}
                  className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-semibold rounded-xl px-4 py-3.5 transition-all duration-150 text-base shadow-[0_6px_16px_-6px_rgba(245,158,11,0.55)]">
                  <FileText size={18} /> להצגת הטופס והדפסתו
                </button>
                <button type="button" onClick={() => setRabbiSavedModal(false)}
                  className="text-sm text-slate-500 hover:text-slate-700 underline self-center">
                  סגירה
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Financial Aid modal ─── */}
        {aidModalOpen && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl">
            <div className="relative bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <HandCoins size={20} className="text-emerald-600" />
                  <h2 className="font-bold text-slate-900">בקשת סיוע רפואי</h2>
                </div>
                <button type="button" onClick={() => { setAidModalOpen(false); setError('') }} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
              </div>
              <form onSubmit={handleFinancialAidRequest} className="p-6 flex flex-col gap-4">
                {renderIdDocsSection()}
                <Field label="סיבת הבקשה" required hint="פרטו כמה שיותר על המקרה — הרקע, הצורך והנסיבות. אם מדובר במצב רפואי או דומה, נסחו בקצרה ובאופן ענייני (אבחנה, טיפול נדרש, עלויות).">
                  <textarea value={aidReason} onChange={e => setAidReason(e.target.value)} rows={5}
                    placeholder="לדוגמה: בעקבות אבחון רפואי נדרש טיפול בעלות גבוהה שאינו מכוסה... אנא פרטו את המצב, הצרכים והעלויות המשוערות."
                    className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none w-full" />
                </Field>
                <Field label="מסמך מצורף" required hint={`צרף מסמך תומך. ${UPLOAD_HINT}`}>
                  {aidFile ? (
                    <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-lg px-3 py-2.5">
                      <span className="text-sm text-green-700 flex items-center gap-2 min-w-0"><CheckCircle2 size={14} className="flex-shrink-0" /><span className="truncate">{aidFile.name}</span></span>
                      <button type="button" onClick={() => setAidFile(null)} className="text-red-400 hover:text-red-600"><X size={14} /></button>
                    </div>
                  ) : (
                    <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-lg px-3 py-4 text-sm text-slate-500 cursor-pointer hover:border-emerald-400 hover:bg-emerald-50/40">
                      <Upload size={16} /> לחץ להעלאת מסמך
                      <input type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={e => setAidFile(e.target.files?.[0] ?? null)} />
                    </label>
                  )}
                </Field>
                {!isApproved && (
                  <div className="border border-amber-200 bg-amber-50/60 rounded-xl p-4">
                    <p className="font-semibold text-slate-900 text-sm mb-1">אימות זהות — חובה</p>
                    <p className="text-xs text-slate-600 leading-relaxed mb-3">
                      המשפחה טרם אושרה. חובה לצרף צילומי תעודת זהות וספח — הבקשה והמסמכים יישלחו יחד לגורם המאשר.
                    </p>
                    <div className="flex flex-col gap-3">
                      {requiredDocs.map(d => (
                        <div key={d}>{renderIdDocSlot(d, d === 'id_husband' ? (beneficiary?.marital_status === 'נשואים' ? 'תעודת זהות — הבעל' : 'תעודת זהות שלך') : docLabel(d))}</div>
                      ))}
                    </div>
                  </div>
                )}
                {error && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</div>}
                <button type="submit" disabled={loading}
                  className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-emerald-500 to-emerald-700 hover:from-emerald-600 hover:to-emerald-800 disabled:from-emerald-300 disabled:to-emerald-300 shadow-[0_6px_16px_-6px_rgba(5,150,105,0.5)] hover:shadow-[0_10px_22px_-8px_rgba(5,150,105,0.6)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 disabled:bg-emerald-400 text-white font-semibold py-3 rounded-xl transition-all duration-150">
                  {loading ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />} שלח בקשה
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ─── פופאפ מלא לאחר רישום לחלוקה — הצלחה חדשה או "כבר רשומים" ───
            ⚠️ מרונדר ברמה הגלובלית העליונה (z-100), לא מקונן בתוך הדשבורד:
            מודאל מקונן עלול להיחתך/להיעלם בתוך container עם overflow/transform. */}
        {/* ═══ בורר המוקדים ═══ */}
        {centerPicker && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setCenterPicker(false)}>
            <div className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-3xl bg-white shadow-2xl"
              onClick={e => e.stopPropagation()}>
              <div className="border-b border-slate-100 p-5 text-center">
                <h2 className="text-lg font-extrabold text-slate-900">בחירת מוקד האיסוף</h2>
                {/* 🔴 האזהרה לפני הבחירה ולא רק באישור — כדי שהמשפחה
                    תבחר מתוך ידיעה ולא תופתע. */}
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                  {centerData?.warning || 'הבחירה סופית. לאחר האישור לא ניתן לשנות את המוקד.'}
                </p>

                {/* 🔴 הטיימר — אותו נוסח שנשמע בטלפון.
                    ⚠️ מוצג גם כשהבחירה עדיין פתוחה: זו כל מטרתו. */}
                {centerData?.deadline && (
                  <div className="mt-2 flex justify-center">
                    <DeadlineCountdown deadline={centerData.deadline} />
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-4">
                {!centerData ? (
                  <p className="py-8 text-center text-sm text-slate-400">טוען מוקדים…</p>
                ) : centerData.closedReason ? (
                  /* 🔴 חסום — ואומרים *למה*.
                     ⚠️ "לא ניתן לבחור" בלי סיבה שולח את המשפחה לטלפון
                     במשרד. משפחה שיודעת שבקשתה בבדיקה — ממתינה. */
                  <p className="mx-auto my-8 max-w-sm rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-[13px] font-semibold leading-relaxed text-amber-900">
                    {centerData.closedReason === 'phone_only'
                      ? `בחירת מוקד החלוקה נעשית בטלפון בלבד, בשלוחת החגים${centerData.phoneNumber ? ` בקו ${centerData.phoneNumber}` : ''}.`
                      : centerData.closedReason === 'not_approved'
                      ? 'בקשתכם לחלוקה עדיין בבדיקה. בחירת מוקד תתאפשר לאחר אישור הבקשה.'
                      : centerData.closedReason === 'deadline'
                        ? 'שימו לב, המערכת סגורה כעת לבחירת מוקדים. מי שבחר מוקד יקבל בימים הקרובים במייל ובטלפון עדכון מסודר לגבי השוברים, המועד והמיקום של החלוקה. אין צורך לפנות למשרד.'
                        : 'בחירת מוקד החלוקה אינה פתוחה כעת.'}
                  </p>
                ) : !centerData.regions.length ? (
                  <p className="py-8 text-center text-sm text-slate-400">אין מוקדים פתוחים כרגע.</p>
                ) : (
                  centerData.regions.map(region => (
                    <div key={region.key} className="mb-4">
                      <p className="mb-2 text-[11px] font-bold text-slate-400">{region.label}</p>
                      <div className="flex flex-col gap-1.5">
                        {region.cities.flatMap(c => c.centers).map(c => (
                          <button key={c.id} type="button" disabled={c.full}
                            onClick={() => setCenterConfirm({ id: c.id, label: c.city === c.name ? c.city : `${c.city} · ${c.name}` })}
                            className={`rounded-xl border px-4 py-2.5 text-right text-sm transition-colors ${
                              c.full
                                ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-400 hover:bg-indigo-50'}`}>
                            <span className="font-bold">{c.city}</span>
                            {c.name !== c.city && <span className="text-slate-500"> · {c.name}</span>}
                            {/* ⚠️ מוקד מלא מסומן ולא מוסתר: "המוקד שלי נעלם"
                                מבלבל יותר מ"המוקד מלא". */}
                            {c.full && <span className="mr-1.5 text-[11px] font-bold text-rose-400">מלא</span>}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="border-t border-slate-100 p-4">
                <button type="button" onClick={() => setCenterPicker(false)}
                  className="w-full rounded-2xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                  סגירה
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ═══ אישור סופי ═══ */}
        {/* 🔴 השלב שמונע בחירה בהיסח הדעת. ההשלכה נאמרת במפורש. */}
        {centerConfirm && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4" dir="rtl">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
                <span className="text-2xl">⚠️</span>
              </div>
              <h3 className="text-lg font-extrabold text-slate-900">לאשר את הבחירה?</h3>
              <p className="mt-2 text-sm font-bold text-indigo-700">{centerConfirm.label}</p>
              <p className="mt-3 text-[13px] leading-relaxed text-slate-600">
                לאחר האישור <strong>לא ניתן לשנות</strong> את המוקד,
                ולא ניתן לקבל את הכרטיס בשום מוקד אחר.
              </p>
              <div className="mt-5 flex flex-col gap-2">
                <button type="button" disabled={centerSaving} onClick={() => void saveCenter()}
                  className="w-full rounded-2xl bg-gradient-to-b from-indigo-500 to-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-all hover:from-indigo-600 hover:to-indigo-700 active:scale-[0.98] disabled:opacity-60">
                  {centerSaving ? 'שומר…' : 'כן, אני מאשר'}
                </button>
                <button type="button" disabled={centerSaving} onClick={() => setCenterConfirm(null)}
                  className="text-sm text-slate-500 underline hover:text-slate-700">
                  חזרה לרשימה
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ═══ הבחירה נקלטה ═══ */}
        {centerDone && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setCenterDone(null)}>
            <div className="w-full max-w-sm rounded-3xl bg-white p-7 text-center shadow-2xl"
              onClick={e => e.stopPropagation()}>
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
                <Check size={34} className="text-green-600" strokeWidth={3} />
              </div>
              <h2 className="text-xl font-extrabold text-slate-900">הבחירה התקבלה!</h2>
              <p className="mt-2 text-sm font-bold text-teal-700">{centerDone}</p>
              {/* 🔴 האזהרה על השעות היא עיקר ההודעה ולא הערת שוליים:
                  המוקדים הם משפחות שפתחו את ביתן בהתנדבות, והגעה בשעה
                  שלא צוינה מטילה עליהן טורח שאין להן דרך להתמודד איתו.
                  ⚠️ הוסרה ההבטחה ל"שובר" — אין שוברים בשלב זה, וההבטחה
                  שלחה משפחות לחפש מסמך שלא יגיע. */}
              <p className="mt-3 text-[13.5px] leading-relaxed text-slate-600">
                בעזרת השם תקבלו עדכון מסודר במייל ובטלפון על השעות והמיקום
                המדויק של המוקד.
              </p>
              <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-semibold leading-relaxed text-amber-900">
                שימו לב! אין לבוא בשום אופן בשעות וימים אחרים כפי שיצוין
                בהודעה — זה גורם עגמת נפש וטרחה למשפחות המוקדים שפתחו את
                ביתם בהתנדבות!
              </p>
              <button type="button" onClick={() => setCenterDone(null)}
                className="mt-5 w-full rounded-2xl bg-gradient-to-b from-teal-500 to-teal-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-all hover:from-teal-600 hover:to-teal-700 active:scale-[0.98]">
                הבנתי, תודה
              </button>
            </div>
          </div>
        )}

        {deptClosedNotice && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setDeptClosedNotice(null)}>
            <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl text-center" role="dialog" aria-modal="true"
              onClick={e => e.stopPropagation()}>
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100">
                <Landmark size={32} className="text-slate-400" />
              </div>
              <h2 className="text-xl font-extrabold text-slate-900 mb-3">{deptClosedNotice.title}</h2>
              <p className="text-[15px] leading-relaxed text-slate-600 mb-6 whitespace-pre-line">{deptClosedNotice.text}</p>
              <button onClick={() => setDeptClosedNotice(null)}
                className="w-full rounded-2xl bg-slate-900 py-3 text-sm font-bold text-white hover:bg-slate-800">
                סגירה
              </button>
            </div>
          </div>
        )}

        {holidayModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" dir="rtl"
            onClick={() => setHolidayModal(null)}>
            <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl text-center"
              onClick={e => e.stopPropagation()}>
              {/* ⚠️ שלושה מצבים:
                  • invite  — נכנסו מקישור החלוקה ועדיין לא רשומים → הזמנה + כפתור רישום.
                  • created — הרישום נקלט עכשיו.
                  • already — המשפחה כבר רשומה (הבעל או האישה — אותה כרטסת צאצא).
                  קודם המצב invite לא היה מטופל ונפל בטעות ל"אתם כבר רשומים" בלי
                  כפתור רישום, כך שמי שהוזמן מהקישור לא יכל להירשם. */}
              <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full ${holidayModal.mode === 'closed' ? 'bg-slate-100' : holidayModal.mode === 'invite' ? 'bg-teal-100' : 'bg-green-100'}`}>
                {holidayModal.mode === 'created'
                  ? <Check size={34} className="text-green-600" strokeWidth={3} />
                  : <Gift size={32} className={holidayModal.mode === 'closed' ? 'text-slate-400' : holidayModal.mode === 'invite' ? 'text-teal-600' : 'text-green-600'} />}
              </div>
              <h2 className="text-xl font-extrabold text-slate-900 mb-1.5">
                {holidayModal.mode === 'created' ? 'הבקשה התקבלה בהצלחה!'
                  : holidayModal.mode === 'invite' ? 'רישום לחלוקת החגים'
                  : holidayModal.mode === 'closed' ? 'הרישום סגור כעת'
                  : 'הבקשה שלכם כבר התקבלה'}
              </h2>
              <p className={`text-sm font-bold mb-3 ${holidayModal.mode === 'closed' ? 'text-slate-500' : 'text-teal-700'}`}>
                {holidayModal.name}
              </p>
              {holidayModal.mode === 'already' && holidayModal.registeredAt && (
                <p className="text-[13px] text-slate-500 mb-3">
                  נרשמתם בתאריך{' '}
                  <span className="font-bold text-slate-700">
                    {(() => { try { return new Date(holidayModal.registeredAt!).toLocaleString('he-IL', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return '' } })()}
                  </span>
                </p>
              )}

              {/* ── המוקד שנבחר ── */}
              {/* 🔴 הפרט החשוב ביותר למשפחה: לאן להגיע. מוצג בולט. */}
              {holidayModal.mode === 'already' && holiday?.centerName && (
                <div className="mb-4 rounded-2xl border-2 border-teal-200 bg-teal-50 px-4 py-3 text-right">
                  <p className="text-[11px] font-bold text-teal-700">מוקד האיסוף שלכם</p>
                  <p className="mt-0.5 text-sm font-extrabold text-teal-900">{holiday.centerName}</p>
                  {/* ⚠️ נאמר במפורש שהבחירה סופית — כדי שלא ינסו לשנות
                      ויתאכזבו, ולא יגיעו למוקד אחר. */}
                  <p className="mt-1 text-[11px] text-teal-700">הבחירה סופית ואינה ניתנת לשינוי</p>

                  {/* ── שער האיסוף פתוח: הכתובת המדויקת והשעות ── */}
                  {holiday?.pickupOpen && (holiday.centerAddress || holiday.centerHours) && (
                    <div className="mt-2.5 border-t border-teal-200 pt-2.5">
                      {holiday.centerAddress && (
                        <p className="text-[12.5px] font-bold text-teal-900">
                          📍 {holiday.centerAddress}
                        </p>
                      )}
                      {holiday.centerHours && (
                        <p className="mt-0.5 text-[12.5px] font-extrabold text-teal-900">
                          🕐 {holiday.centerHours}
                        </p>
                      )}
                      {holiday.centerPhone && (
                        <p className="mt-0.5 text-[11.5px] text-teal-700" dir="ltr">
                          ☎ {holiday.centerPhone}
                        </p>
                      )}
                      {holiday.pickupNote && (
                        <p className="mt-1.5 text-[11.5px] leading-relaxed text-teal-800">
                          {holiday.pickupNote}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ── האיסוף טרם נפתח ──
                  🔴 המשפחה יודעת לאן, אבל לא מתי. בלי אמירה מפורשת היא
                  מניחה שאפשר לבוא כבר עכשיו — ומגיעה לבית פרטי של מתנדב
                  שבועיים לפני שהכרטיסים הוטענו. */}
              {holidayModal.mode === 'already' && holiday?.centerName && !holiday?.pickupOpen && (
                <div className="mb-4 rounded-2xl border-2 border-amber-200 bg-amber-50 px-4 py-3 text-right">
                  <p className="text-[12.5px] leading-relaxed text-amber-900">
                    שימו לב, כשהמוקד ייפתח תקבלו עדכון מסודר בטלפון ובמייל,
                    ותוכלו גם להיכנס לכאן ולראות את המיקום המדויק והשעות של המוקד.
                  </p>
                  <p className="mt-1.5 text-[12.5px] font-bold leading-relaxed text-amber-900">
                    אין לבוא בשום אופן בשעות וימים אחרים — זה גורם עגמת נפש
                    וטרחה למשפחות המוקדים שפתחו את ביתם בהתנדבות!
                  </p>
                </div>
              )}

              {/* ── בחירת מוקד ── */}
              {holidayModal.mode === 'already' && holiday?.centersOpen && !holiday?.centerName && (
                <div className="mb-4">
                  <button type="button" onClick={() => { setHolidayModal(null); setCenterPicker(true) }}
                    className="w-full rounded-2xl bg-gradient-to-b from-indigo-500 to-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-all hover:from-indigo-600 hover:to-indigo-700 active:scale-[0.98]">
                    בחירת מוקד האיסוף
                  </button>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    יש לבחור את המוקד שממנו תאספו את הכרטיס
                  </p>
                </div>
              )}

              {/* ── הורדת השובר ── */}
              {/* ⚠️ רק כשהונפק בפועל: כפתור שמוביל לשגיאה גרוע מהיעדרו. */}
              {holidayModal.mode === 'already' && holiday?.hasVoucher && (
                <a href={`/api/portal/holiday-voucher`} target="_blank" rel="noopener noreferrer"
                  className="mb-4 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-5 py-3 text-sm font-bold text-emerald-800 transition-colors hover:bg-emerald-100">
                  הורדת השובר להדפסה
                </a>
              )}
              {/* ⚠️ הפסקה כולה מותנית: מחרוזת ריקה בתוך <p> משאירה רווח
                  תחתון (mb-5) שמנתק את הכפתור משאר החלונית. */}
              {/* ⚠️ הפסקה יורדת בשני מצבים, ומאותה סיבה: היא סותרת את מה
                  שמוצג מעליה.
                  · טרם נבחר מוקד ובחירה פתוחה → "אין צורך בפעולה" סותר את
                    כפתור הבחירה ושולח את המשפחה להמתין.
                  · כבר נבחר מוקד → הכרטיס הירוק כבר אומר הכל, ו"נשלח עדכון
                    לגבי ההמשך" רק מטשטש אותו. */}
              {!(holidayModal.mode === 'already'
                && ((holiday?.centersOpen && !holiday?.centerName) || !!holiday?.centerName)) && (
              <p className="text-[13.5px] leading-relaxed text-slate-600 mb-5">
                {holidayModal.mode === 'created'
                  ? 'הבקשה שלכם לחלוקה נקלטה בהצלחה. נשלח לכם עדכון מסודר לגבי ההמשך. אין צורך בפעולה נוספת.'
                  : holidayModal.mode === 'invite'
                  ? 'משפחתכם מוזמנת להירשם לחלוקה זו. לחצו על הכפתור להגשת בקשת הרישום — לאחר מכן יישלח אליכם עדכון בהמשך.'
                  : holidayModal.mode === 'closed'
                  // ⚠️ שתי הודעות ולא אחת: כשבחירת המוקדים פתוחה, "הרישום
                  // סגור, נעדכן אתכם" הוא מידע *שגוי* — הוא שולח את המשפחה
                  // להמתין בזמן שהשלב הפעיל דורש ממנה לפעול עכשיו.
                  ? (holiday?.centersOpen
                    ? 'הרישום לחלוקה נסגר, ובשלב זה נבחרים מוקדי האיסוף. רישומכם לא נמצא במערכת — אם נרשמתם ואתם רואים הודעה זו, אנא פנו אלינו.'
                    : 'הרישום לחלוקת החגים אינו פתוח כעת. כשייפתח נעדכן אתכם. נשמח לעמוד לרשותכם במועד הרישום.')
                  : 'הרישום שלכם לחלוקה זו כבר התקבל במערכת. נשלח לכם עדכון מסודר לגבי ההמשך.'}
              </p>
              )}
              {holidayModal.mode === 'invite' ? (
                <div className="flex flex-col gap-2">
                  <button type="button" disabled={holidaySaving}
                    onClick={() => void registerHoliday()}
                    className="w-full rounded-2xl bg-gradient-to-b from-teal-500 to-teal-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-all duration-150 hover:from-teal-600 hover:to-teal-700 active:scale-[0.98] disabled:opacity-60">
                    {holidaySaving ? 'רושם…' : 'להגשת בקשת הרישום'}
                  </button>
                  <button type="button" onClick={() => setHolidayModal(null)}
                    className="text-sm text-slate-500 hover:text-slate-700 underline self-center">
                    לא כעת
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setHolidayModal(null)}
                  className="w-full rounded-2xl bg-gradient-to-b from-teal-500 to-teal-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition-all duration-150 hover:from-teal-600 hover:to-teal-700 active:scale-[0.98]">
                  הבנתי, תודה
                </button>
              )}
            </div>
          </div>
        )}

        {/* ─── נדרשת השלמת מסמכים — חוסמת הגשת בקשות ─── */}
      {docsGateModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl"
          onClick={() => setDocsGateModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl border border-amber-200 w-full max-w-md overflow-hidden"
            onClick={e => e.stopPropagation()}>
            <div className="bg-amber-50 border-b border-amber-200 px-6 py-5 text-center">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 flex items-center justify-center mx-auto mb-3">
                <FileText size={26} className="text-amber-600" />
              </div>
              <h2 className="text-lg font-bold text-amber-900">נדרשת השלמת מסמכים</h2>
            </div>
            <div className="p-6 flex flex-col gap-4">
              <p className="text-sm text-slate-600 leading-relaxed text-center">
                לא ניתן להגיש בקשות חדשות עד להשלמת המסמכים שהתבקשו על ידי המזכירות.
                לאחר העלאתם ובדיקתם תיפתח האפשרות להגיש בקשות.
              </p>
              <button type="button"
                onClick={() => { setDocsGateModal(false); setError(''); setDocsPendingReason(null); setStep('docs-needed') }}
                className="w-full flex items-center justify-center gap-2 bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white font-semibold rounded-xl px-4 py-3.5 transition-all duration-150 text-base shadow-[0_6px_16px_-6px_rgba(245,158,11,0.55)]">
                <Upload size={18} /> להעלאת המסמכים הנדרשים
              </button>
              <button type="button" onClick={() => setDocsGateModal(false)}
                className="text-sm text-slate-500 hover:text-slate-700 underline self-center">
                סגירה
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── בקשת הלוואה פתוחה — אין להגיש בקשה נוספת ─── */}
      {openLoanModal && openLoanNotice && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl"
          onClick={() => setOpenLoanModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl border border-sky-200 w-full max-w-md overflow-hidden"
            onClick={e => e.stopPropagation()}>
            <div className="bg-sky-50 border-b border-sky-200 px-6 py-5 text-center">
              <div className="w-14 h-14 rounded-2xl bg-sky-100 flex items-center justify-center mx-auto mb-3">
                <Clock size={26} className="text-sky-600" />
              </div>
              <h2 className="text-lg font-bold text-sky-900">בקשה קיימת בתהליך בירור</h2>
            </div>
            <div className="p-6 flex flex-col gap-4">
              <p className="text-sm text-slate-600 leading-relaxed text-center">
                {openLoanNotice.message}
              </p>

              {/* פרטי הבקשה הקיימת — כדי שלא יצטרך להתקשר ולברר מה הגיש */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 divide-y divide-slate-200">
                {(() => {
                  const st = openLoanNotice.status
                  const label = st === 'approved' ? 'אושרה — ממתינה לביצוע'
                    : st === 'inquiry' ? 'בבירור — ממתינה לתשובתכם'
                    : 'ממתינה לטיפול'
                  const tone = st === 'approved' ? 'text-emerald-700' : 'text-amber-700'
                  const rows: [string, string][] = [['סטטוס', label]]
                  if (openLoanNotice.since) {
                    rows.push(['תאריך הגשה', new Date(openLoanNotice.since).toLocaleDateString('he-IL')])
                  }
                  if (openLoanNotice.amount != null) {
                    rows.push(['סכום מבוקש', `$${Math.round(Number(openLoanNotice.amount)).toLocaleString('en-US')}`])
                  }
                  if (openLoanNotice.approvedAmount != null) {
                    rows.push(['סכום שאושר', `$${Math.round(Number(openLoanNotice.approvedAmount)).toLocaleString('en-US')}`])
                  }
                  if (openLoanNotice.installments != null && Number(openLoanNotice.installments) > 0) {
                    rows.push(['מספר תשלומים', String(openLoanNotice.installments)])
                  }
                  if (openLoanNotice.monthlyPayment != null && Number(openLoanNotice.monthlyPayment) > 0) {
                    rows.push(['תשלום חודשי', `$${Math.round(Number(openLoanNotice.monthlyPayment)).toLocaleString('en-US')}`])
                  }
                  if (openLoanNotice.purpose) rows.push(['מטרת ההלוואה', openLoanNotice.purpose])
                  return rows.map(([k, v], i) => (
                    <div key={k} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="text-xs text-slate-500">{k}</span>
                      <span className={`text-sm font-bold ${i === 0 ? tone : 'text-slate-800'}`}>{v}</span>
                    </div>
                  ))
                })()}
              </div>
              <button type="button" onClick={() => setOpenLoanModal(false)}
                className="w-full bg-gradient-to-b from-sky-500 to-sky-600 hover:from-sky-600 hover:to-sky-700 text-white font-semibold rounded-xl px-4 py-3.5 transition-all duration-150 text-base shadow-[0_6px_16px_-6px_rgba(14,165,233,0.55)]">
                הבנתי
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── עדכון פרטים (משפחה מאושרת) — סיכום ועריכה בשורה ─── */}
        {editOpen && beneficiary && (
          <div className="pd-stage" dir="rtl" role="presentation">
            <style>{PD_CSS}</style>
            <div className="pd-modal" role="dialog" aria-labelledby="pd-title">
              <div className="pd-head">
                <div><h2 id="pd-title">הפרטים שלכם</h2><p>לחצו "עריכה" ליד מה שצריך לשנות. כל שורה נשמרת לבד.</p></div>
                <button type="button" className="pd-x" aria-label="סגירה" onClick={() => { setEditOpen(false); setEditRow(null); setError('') }}><X size={18} /></button>
              </div>
              <div className="pd-body">
                {savedMsg && <div className="saved" role="status"><Check size={16} />{savedMsg}</div>}
                <div className="rows">
                  <div className="grp"><h5>זהות</h5>
                    <div className="list">
                      <div className="row locked"><span className="k">שם</span><span className="v">{[beneficiary.family_name, beneficiary.full_name].filter(Boolean).join(' ')}</span>
                        <span className="act"><button className="ebtn" type="button" onClick={() => setEditRow(editRow === 'name' ? null : 'name')}>בקשת תיקון</button></span></div>
                      {editRow === 'name' && (
                        <div className="pd-namefix">
                          {/* 🔴 תיקון שם — טעון אישור הנהלה ולכן רכיב נפרד: שאר השדות נשמרים מיד */}
                          <NameChangeRequest
                            beneficiaryId={String(beneficiary.id)}
                            currentName={beneficiary.full_name ?? ''}
                            spouseName={beneficiary.spouse_name}
                            hasSpouse={Boolean(beneficiary.spouse_name)}
                          />
                        </div>
                      )}
                      <div className="row locked"><span className="k">ת.ז</span><span className="v"><span className="ltr num">{beneficiary.id_number ?? '—'}</span></span><span className="act"><span className="lock"><Lock size={12} />קבוע</span></span></div>
                      {beneficiary.spouse_name && (
                        <div className="row locked"><span className="k">בן/בת זוג</span><span className="v">{beneficiary.spouse_name}{beneficiary.spouse_id_number && <> · <span className="ltr num">{beneficiary.spouse_id_number}</span></>}</span><span className="act"><span className="lock"><Lock size={12} />קבוע</span></span></div>
                      )}
                    </div>
                  </div>

                  <div className="grp"><h5>יצירת קשר</h5>
                    <div className="list">
                      {pdPhoneRow('phone', 'טלפון בעל', setEditPhoneToken, editPhoneToken, validatePhone)}
                      {pdPhoneRow('spouse_phone', 'טלפון אשה', setEditSpousePhoneToken, editSpousePhoneToken, validatePhone)}
                      {pdPhoneRow('phone2', 'טלפון נוסף', setEditPhone2Token, editPhone2Token, validatePhoneOrLandline)}
                      {editRow === 'email' ? (
                        <div className="row edit"><span className="k">מייל</span>
                          <div className="ed">
                            <TextInput value={editForm.email} onChange={e => setEditForm(f => ({ ...f, email: e.target.value }))} dir="ltr" inputMode="email" aria-label="מייל" />
                            {(editForm.email ?? '').trim().toLowerCase() !== (beneficiary.email ?? '').trim().toLowerCase() && (
                              <VerifyControl channel="email" value={editForm.email} valid={validateEmail(editForm.email)} onToken={setEditEmailToken} />
                            )}
                            {pdBar()}
                          </div></div>
                      ) : (
                        <div className="row"><span className="k">מייל</span>
                          {editForm.email
                            ? <span className="v"><span className="ltr">{editForm.email}</span></span>
                            : <span className="v empty">לא הוזן</span>}
                          <span className="act"><button className="ebtn" type="button" onClick={() => pdStart('email')}>{editForm.email ? 'עריכה' : 'הוספה'}</button></span></div>
                      )}
                    </div>
                  </div>

                  <div className="grp"><h5>בית</h5>
                    <div className="list">
                      {editRow === 'address' ? (
                        <div className="row edit"><span className="k">כתובת</span>
                          <div className="ed">
                            <CityStreetPicker
                              city={editForm.city}
                              address={editForm.address}
                              onCityChange={v => setEditForm(f => ({ ...f, city: v }))}
                              onAddressChange={v => setEditForm(f => ({ ...f, address: v }))}
                            />
                            {pdBar()}
                          </div></div>
                      ) : (
                        <div className="row"><span className="k">כתובת</span>
                          {[editForm.address, editForm.city].filter(Boolean).length
                            ? <span className="v">{[editForm.address, editForm.city].filter(Boolean).join(', ')}</span>
                            : <span className="v empty">לא הוזנה</span>}
                          <span className="act"><button className="ebtn" type="button" onClick={() => pdStart('address')}>עריכה</button></span></div>
                      )}
                      {editRow === 'marital' ? (
                        <div className="row edit"><span className="k">מצב משפחתי</span>
                          <div className="ed">
                            <SelectInput value={editForm.marital_status} onChange={e => setEditForm(f => ({ ...f, marital_status: e.target.value }))} aria-label="מצב משפחתי">
                              <option value="">בחר…</option>
                              {MARITAL_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </SelectInput>
                            {pdBar()}
                          </div></div>
                      ) : (
                        <div className="row"><span className="k">מצב משפחתי</span>
                          {editForm.marital_status
                            ? <span className="v">{editForm.marital_status}</span>
                            : <span className="v empty">לא צוין</span>}
                          <span className="act"><button className="ebtn" type="button" onClick={() => pdStart('marital')}>עריכה</button></span></div>
                      )}
                    </div>
                  </div>

                  <div className="grp"><h5>ילדים · {editChildren.filter(c => c.existing).length}</h5>
                    <div className="list">
                      {editChildren.map((child, idx) => {
                        const missingName = child.existing && !child.name.trim()
                        const maritalLabel = child.gender ? maritalFor(child.gender).find(m => m.v === child.marital_status)?.l : undefined
                        if (editRow !== `child-${idx}`) return (
                          <div className="row" key={idx}>
                            <span className="k" style={missingName ? { color: 'var(--amb)', fontWeight: 700 } : undefined}>{missingName ? `ילד ${idx + 1} · חסר שם` : (child.name || `ילד ${idx + 1}`)}</span>
                            <span className="v" style={{ fontWeight: 400 }}><span className="ltr num">{child.id_number || '—'}</span>{maritalLabel ? <>· {maritalLabel}</> : child.gender ? <>· {child.gender === 'male' ? 'בן' : 'בת'}</> : null}</span>
                            <span className="act"><button className="ebtn" type="button" onClick={() => pdStart(`child-${idx}`)}
                              style={missingName ? { borderColor: '#EBC98A', background: 'var(--amb-50)' } : undefined}>{missingName ? 'השלמת שם' : 'עריכה'}</button></span>
                          </div>
                        )
                        return (
                          <div className="row edit" key={idx}>
                            <span className="k">{child.name || `ילד ${idx + 1}`}</span>
                            <div className="ed">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="col-span-2 sm:col-span-1">
                            <Field label={childNameLabel(child.gender)}>
                              <TextInput value={child.name} placeholder="שם מלא"
                                onChange={e => setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, name: e.target.value } : c))} />
                            </Field>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            {/* ת"ז של ילד קיים — לקריאה בלבד. שינויה מנתק את הילד
                                מבקשות הלידה שלו; נקבעת פעם אחת בעת ההוספה. */}
                            {child.existing ? (
                            <Field label="תעודת זהות (לא ניתן לשינוי)">
                              <div className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500 ltr-num text-left">
                                {child.id_number || '—'}
                              </div>
                            </Field>
                            ) : (
                            <Field label={child.id_doc_type === 'passport' ? 'מספר דרכון' : 'תעודת זהות'} required>
                              {/* ת"ז או דרכון — כמו בפרטי הנרשם. ילד שנולד בחו"ל
                                  או שטרם הוצאה לו ת"ז לא היה ניתן לרישום בלי זה. */}
                              <div className="flex rounded-lg border border-slate-200 overflow-hidden mb-2">
                                {([['id', 'תעודת זהות'], ['passport', 'דרכון']] as const).map(([v, l]) => (
                                  <button key={v} type="button"
                                    onClick={() => { setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, id_doc_type: v, id_number: '' } : c)); setEditChildIdErrors(er => ({ ...er, [idx]: '' })) }}
                                    className={`flex-1 py-1.5 text-xs font-medium transition-all duration-150 ${(child.id_doc_type ?? 'id') === v ? 'bg-indigo-600 text-white' : 'bg-white text-slate-600 hover:bg-indigo-50'}`}
                                  >{l}</button>
                                ))}
                              </div>
                              <TextInput value={child.id_number}
                                placeholder={child.id_doc_type === 'passport' ? 'AA000000' : '000000000'}
                                inputMode={child.id_doc_type === 'passport' ? 'text' : 'numeric'}
                                maxLength={child.id_doc_type === 'passport' ? 20 : 9} dir="ltr" required
                                className={editChildIdErrors[idx] ? 'border-red-400 focus:ring-red-400' : ''}
                                onChange={e => { const raw = child.id_doc_type === 'passport' ? e.target.value : e.target.value.replace(/\D/g,''); setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, id_number: raw } : c)); setEditChildIdErrors(er => ({ ...er, [idx]: '' })) }}
                                onBlur={async () => {
                                  const passport = child.id_doc_type === 'passport'
                                  const val = passport ? (child.id_number || '').trim() : (child.id_number || '').replace(/\D/g, '')
                                  if (!passport && val && !validateIsraeliId(val)) {
                                    setEditChildIdErrors(er => ({ ...er, [idx]: 'תעודת הזהות שהזנתם אינה תקינה' })); return
                                  }
                                  setEditChildIdErrors(er => ({ ...er, [idx]: '' }))
                                  if (passport ? val.length >= 4 : val.length === 9) {
                                    // בעריכה — ילד שכבר שייך למשפחה זו לא נחשב ככפילות מול עצמו
                                    const ownIds = (beneficiary?.children ?? []).map(c => String(c.id_number ?? '').trim())
                                    if (ownIds.includes(val) || ownIds.includes(val.replace(/\D/g, ''))) return
                                    try {
                                      const param = passport ? `passport=${encodeURIComponent(val)}` : `id=${val}`
                                      const r = await fetch(`/api/portal/lookup?${param}`)
                                      const d = await r.json()
                                      if ((d.found || d.foundAsChild) && !childMarked(child)) {
                                        setEditChildIdErrors(er => ({ ...er, [idx]: childRegisteredSeparatelyMessage(child.name?.trim() || 'הילד/ה', child) }))
                                      }
                                    } catch { /* בדיקת שרת תיתפס בעת השליחה */ }
                                  }
                                }} />
                              {editChildIdErrors[idx] && <p className="text-xs text-red-600 mt-1">{editChildIdErrors[idx]}</p>}
                            </Field>
                            )}
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <Field label={<EditableText k="reg.birthDate" />} required>
                              <HebrewDatePicker value={child.birth_date}
                                onChange={iso => setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, birth_date: iso } : c))} maxToday yearFirst />
                            </Field>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <Field label="מין" required>
                              <div className="flex gap-2">
                                {[{ v: 'male', l: 'בן' }, { v: 'female', l: 'בת' }].map(({ v, l }) => (
                                  <button key={v} type="button"
                                    onClick={() => setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, gender: v, marital_status: '' } : c))}
                                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-all duration-150 ${
                                      child.gender === v ? GENDER_BTN_SEL[v] : GENDER_BTN_UNSEL
                                    }`}
                                  >{l}</button>
                                ))}
                              </div>
                            </Field>
                          </div>
                          {child.gender && (
                          <div className="col-span-2">
                            <Field label="מצב משפחתי">
                              <div className="flex gap-2 flex-wrap">
                                {maritalFor(child.gender).map(({ v, l }) => (
                                  <button key={v} type="button"
                                    onClick={() => {
                                      setEditChildren(cs => cs.map((c, i) => i === idx ? { ...c, marital_status: v } : c))
                                      if (CHILD_MARRIED.has(v)) setEditChildIdErrors(er => ({ ...er, [idx]: '' }))
                                    }}
                                    className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all duration-150 ${
                                      child.marital_status === v
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400 hover:bg-indigo-50'
                                    }`}
                                  >{l}</button>
                                ))}
                              </div>
                            </Field>
                          </div>
                          )}
                        </div>
                              {pdBar(
                                <button type="button" className="btn btn-ghost pd-del" disabled={editSaving}
                                  onClick={() => {
                                    if (child.existing && !window.confirm('למחוק את הילד/ה מהרשימה?')) return
                                    const rest = editChildren.filter((_, i) => i !== idx)
                                    setEditChildIdErrors({})
                                    if (!child.existing) { setEditChildren(rest); setEditRow(null); setError(''); return }
                                    handleUpdateDetails({ children: rest })
                                  }}><Trash2 size={14} />הסרה</button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                      {!(editRow ?? '').startsWith('child-') && (
                        <div className="row"><span className="k" /><span className="v empty" />
                          <span className="act"><button className="ebtn" type="button" onClick={() => {
                            const n = (beneficiary.children ?? []).length
                            pdReset(); setEditChildren(cs => [...cs, emptyChild()]); setEditRow(`child-${n}`); setSavedMsg('')
                          }}>+ הוספת ילד</button></span></div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div className="pd-foot">
                <span className="note">אין צורך בשמירה כללית. כל שינוי נשמר בשורה שלו.</span>
                <button type="button" className="btn btn-ghost" onClick={() => { setEditOpen(false); setEditRow(null); setError('') }}>סגירה</button>
              </div>
            </div>
          </div>
        )}

        {/* ─── Step: Request Sent ─── */}
        {step === 'request-sent' && (
          <Card>
            <div className="text-center py-4">
              <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
                <CheckCircle2 size={38} className="text-green-600" />
              </div>
              <EditableText k="sent.title" as="h2" className="text-xl font-bold text-slate-900 mb-2" />
              <p className="text-slate-600 mb-6 leading-relaxed">
                <EditableText k="sent.body1" />
                <br />
                <EditableText k="sent.body2" />
              </p>
              <div className="flex flex-col gap-2">
                <button onClick={closeRequestForm}
                  className="flex items-center justify-center gap-2 bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-600 hover:to-indigo-800 disabled:from-indigo-300 disabled:to-indigo-300 shadow-[0_6px_16px_-6px_rgba(79,70,229,0.55)] hover:shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:shadow-none disabled:translate-y-0 text-white font-medium py-2.5 px-4 rounded-xl transition-all duration-150 text-sm"
                >
                  <User size={16} /> <EditableText k="sent.back" />
                </button>
                <button onClick={backToHome}
                  className="flex items-center justify-center gap-2 text-slate-500 hover:text-slate-700 py-2 text-sm">
                  <ArrowRight size={16} /> <EditableText k="sent.exit" />
                </button>
              </div>
            </div>
          </Card>
        )}

        {step !== 'id-lookup' && (
          <p className="text-center text-xs text-slate-400 mt-6 flex items-center justify-center gap-1">
            <Mail size={11} />
            <EditableText k="welcome.footer" />
          </p>
        )}
      </main>

      {/* קרדיט — מוצמד לתחתית הדף (mt-auto דוחף אותו למטה כשהתוכן קצר) */}
      <footer className="mt-auto border-t border-slate-200 bg-white/60 py-5">
        <p className="text-center text-sm text-slate-500">
          אפיון ופיתוח:{' '}
          <a
            href="https://r-lavan.com"
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold text-indigo-600 hover:text-indigo-800 hover:underline transition-colors"
          >
            r-lavan
          </a>
        </p>
      </footer>

    </div>
    </EditProvider>
  )
}
