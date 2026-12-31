'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import AidIcon from '@/components/admin/AidIcon'
import CityStreetPicker from '@/components/ui/CityStreetPicker'
import { REASONS, PUBLIC_REASONS, docsForRequest, KID_STATUSES, isOptionalDoc, MULTI_FILE_DOCS, MULTI_FILE_MAX, type AidReason, type FamilyKid, type KidStatus } from '@/lib/aidDepartmentV2'
import { MARITAL_STATUSES, MEDICAL_FILE_TYPES, MEDICAL_MAX_FILE } from '@/lib/medicalRequest'
import { fieldError, isMarried, personalErrors, type PersonalField, type PersonalInput } from '@/lib/aidApplyValidation'
import {
  WIDOW_MARITAL, ORPHAN, DECEASED_MARITAL, NO_COMMITMENT, NO_COMMITMENT_CONSENT, SELF_ONLY_NOTICE,
  widowAidType, toWidowMarital, validateWidowExtras,
} from '@/lib/aidWidows'
import { portalLoginHref } from '@/lib/portalNext'
import VerifyControl from '@/components/VerifyControl'
import EmailInput from '@/components/ui/EmailInput'
import type { StairGen } from '@/components/lineage/LineageStairs'
import { LineageSection, type FamilyChain } from '@/components/lineage/LineageSection'
import { docNumberError, type DocType } from '@/lib/idDocValidation'
import { explainSendFailure, snapshotFile, unreadableFileMessage } from '@/lib/fileSnapshot'
import { contactErrors, firstContactError, EMPTY_CONTACTS, referrerName, type AidContacts, type ContactField } from '@/lib/aidContacts'
import BankAccountFields from '@/components/ui/BankAccountFields'
import { BANK_REQUIRED_MSG, bankErrors, EMPTY_BANK, type AidBank, type BankField } from '@/lib/aidBank'
import { bankByCode } from '@/lib/israelBanks'
import { AID_ACTIVE_TITLE, AID_YEAR_TEXT, formatAidDate, type AidYearBlock } from '@/lib/aidYearLimit'
import { answerErrors, EMPTY_ANSWERS, isWeddingRequest, questionnaireKind, WEDDING_DOC, type AidAnswers, type AnswerField } from '@/lib/aidAnswers'

// טופס בקשת סיוע: שאלת פתיחה (צאצא רשום עובר לכניסה הראשית וחוזר לכאן, אחר ממשיך לטופס), ואז ארבעה שלבים.
// צאצא מחובר מקבל את הפרטים האישיים מהכרטיס; מי שהגיע מהקישור ממלא הכול.

export interface AidPrefill {
  first: string; last: string; id: string; birth: string
  phone: string; phone2: string; email: string; marital: string
  address: string; city: string
  wife: { name: string; id: string; birth: string; phone: string }
  kids: FamilyKid[]
  // סדר הדורות של הצאצא, מוצג לפני השליחה לבדיקה
  lineage?: StairGen[]
  /** אבות שהוזנו ידנית — מצורפים לתצוגה כמו בכרטסת. */
  lineageManual?: string[] | null
  /** שם הנרשם לדור האחרון בבורר — כמו בטפסים: "שלמה ושרה ניימאן". */
  lineageSelf?: string
  /** בקשה קודמת בשנה האחרונה — אי אפשר להגיש שוב (חלונית בכניסה לטופס) */
  yearBlock?: AidYearBlock | null
}

type StepKey = 'personal' | 'request' | 'send'
const STEP_LABEL: Record<StepKey, string> = { personal: 'פרטים אישיים', request: 'פרטי הבקשה', send: 'שליחה' }
const DEATH_CERT = 'תעודת פטירה'
const EXTRA_DOC = 'מסמך נוסף'
const YES_NO = [['yes', 'כן'], ['no', 'לא']] as const

// שאלת בחירה חובה בכרטיסי כפתורים (כן/לא או שתי אפשרויות), עם הודעת שגיאה מתחת
function Pick<T extends string>({ label, value, options, onPick, err }: {
  label: string; value: string; options: readonly (readonly [T, string])[]; onPick: (v: T) => void; err: string
}) {
  return (
    <div className="field" style={{ marginBottom: 'var(--s4)' }}>
      <label className="req">{label}</label>
      <div className="seg" role="group" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>{l}</button>
        ))}
      </div>
      {err && <small className="ferr" role="alert">{err}</small>}
    </div>
  )
}
const EMPTY_KID: FamilyKid = { name: '', id: '', birth: '', status: 'בבית' }
const ACCEPT = Object.keys(MEDICAL_FILE_TYPES).map(e => `.${e}`).join(',')
const digits = (v: string) => v.replace(/\D/g, '')
const num = (v: string) => Math.max(0, Number(v.replace(/[^\d.]/g, '')) || 0)
// בכרטיס כתוב לפעמים "נשוי" או "רווק". השרת מקבל רק את הסטטוסים של הטופס.
const toMarital = (m: string, widows: boolean) => (widows ? (toWidowMarital(m) === ORPHAN ? '' : toWidowMarital(m)) : isMarried(m) ? 'נשואים' : MARITAL_STATUSES.includes(m.trim()) ? m.trim() : '')

function F({ label, req, hint, err, children, wide }: { label: string; req?: boolean; hint?: string; err?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="field" style={wide ? { gridColumn: '1/-1' } : undefined}>
      <label className={req ? 'req' : undefined}>{label}</label>
      {children}
      {err ? <small className="ferr" role="alert">{err}</small> : hint && <small>{hint}</small>}
    </div>
  )
}

// חתימה באצבע או בעכבר. הקנבס נשמר כ-PNG בשליחה.
function SignPad({ canvasRef, onInk }: { canvasRef: React.RefObject<HTMLCanvasElement | null>; onInk: (v: boolean) => void }) {
  const drawing = useRef(false)
  const reset = () => {
    const c = canvasRef.current
    if (!c) return
    const r = window.devicePixelRatio > 1 ? 2 : 1
    c.width = c.clientWidth * r
    c.height = c.clientHeight * r
    const x = c.getContext('2d')!
    x.fillStyle = '#fff'
    x.fillRect(0, 0, c.width, c.height)
    x.setTransform(r, 0, 0, r, 0, 0)
    x.lineWidth = 2.4
    x.lineCap = 'round'
    x.lineJoin = 'round'
    x.strokeStyle = '#14213D'
    onInk(false)
  }
  useEffect(reset, []) // eslint-disable-line react-hooks/exhaustive-deps
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    return [e.clientX - b.left, e.clientY - b.top] as const
  }
  return (
    <div className="signpad">
      <canvas ref={canvasRef} aria-label="מסגרת חתימה"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const x = e.currentTarget.getContext('2d')!; x.beginPath(); x.moveTo(...at(e)) }}
        onPointerMove={e => { if (!drawing.current) return; const x = e.currentTarget.getContext('2d')!; x.lineTo(...at(e)); x.stroke(); onInk(true) }}
        onPointerUp={() => { drawing.current = false }}
        onPointerCancel={() => { drawing.current = false }} />
      <button type="button" className="signclear" onClick={reset}>ניקוי</button>
    </div>
  )
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby="aid-modal-t">
        <div className="modal-b">
          <h2 id="aid-modal-t">{title}</h2>
          {children}
        </div>
      </div>
    </>
  )
}


// office: הזנה במשרד בשם המבקש (/medical/new?office=1, צוות בלבד) — בלי מעבר לכניסה, בלי אימות קוד ובלי חתימה.
export default function AidWizard({ who, prefill, variant, skipLogin, office }: { who?: string; prefill?: AidPrefill; variant?: 'widows'; skipLogin?: boolean; office?: boolean }) {
  // סוג הבקשה נבחר בטופס עצמו. הקישור /aid/widows רק בוחר מראש "אלמנות"
  const [kind, setKind] = useState<'medical' | 'widows'>(variant === 'widows' ? 'widows' : 'medical')
  const widows = kind === 'widows'
  const registered = !!prefill
  const p = prefill
  // השרשרת המוצגת — מתעדכנת אחרי תיקון, בלי טעינה מחדש של הטופס
  const [lineage, setLineage] = useState<FamilyChain>(() => (prefill?.lineage ?? []).map(g => ({ generation: g.generation, name: g.name, relation: g.relation === 'son' || g.relation === 'son_in_law' ? g.relation : null })))
  const keys: StepKey[] = ['personal', 'request', 'send']
  // intro: הודעת "שימו לב" וכפתור המשך. skipLogin: חזרו מהכניסה הראשית ב"אין לי כניסה" — ענו "כן" על שאלת הפתיחה, ממשיכים ישר לטופס
  const [gate, setGate] = useState<'intro' | 'ask' | 'form'>(registered || skipLogin ? 'form' : office ? 'ask' : 'intro')
  const [claimed, setClaimed] = useState(registered || !!skipLogin)
  const [deceased, setDeceased] = useState('')
  const [noCommit, setNoCommit] = useState(false)
  const [step, setStep] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ no: number | null } | null>(null)
  const [thanksOpen, setThanksOpen] = useState(false)
  // 🔴 13.12.2026: בקשה אחת בשנה — חלונית מסודרת במקום שורת שגיאה
  const [yearBlock, setYearBlock] = useState<AidYearBlock | null>(prefill?.yearBlock ?? null)
  // 18.12.2026: הודעה שקופצת בכניסה לטופס — מי שקיבל סיוע בשנה האחרונה ייחסם. לא בהזנה במשרד.
  const [yearNotice, setYearNotice] = useState(!office)
  const [decl, setDecl] = useState(false)
  // לא רשום באיגוד: ת"ז או דרכון, ואימות טלפון ומייל בקוד
  const [idType, setIdType] = useState<DocType>('id')
  const [phoneTok, setPhoneTok] = useState<string | null>(null)
  const [emailTok, setEmailTok] = useState<string | null>(null)
  // המספר שהוזן כבר רשום באיגוד: מעבירים לכניסה
  // המזהה (סוג ומספר) שנמצא רשום באיגוד. ההודעה מוצגת רק כל עוד המזהה בשדה זהה לו
  const [foundKey, setFoundKey] = useState('')
  const [lineageOk, setLineageOk] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [signed, setSigned] = useState(false)
  const sigRef = useRef<HTMLCanvasElement | null>(null)
  const [touched, setTouched] = useState<Partial<Record<PersonalField, boolean>>>({})

  const [me, setMe] = useState({
    first: p?.first ?? '', last: p?.last ?? '', id: p?.id ?? '', birth: p?.birth ?? '',
    phone: p?.phone ?? '', phone2: p?.phone2 ?? '', email: p?.email ?? '',
    marital: toMarital(p?.marital ?? '', widows), address: p?.address ?? '', city: p?.city ?? '', relation: '',
  })
  const [wife, setWife] = useState(p?.wife ?? { name: '', id: '', birth: '', phone: '' })
  const [kids, setKids] = useState<FamilyKid[]>(p?.kids?.length ? p.kids : [{ ...EMPTY_KID }])
  // מספר הילדים לא חובה. ילדים רשומים בכרטיס ממלאים אותו ואת "בבית" ו"נשואים" מראש
  const [kidsTotal, setKidsTotal] = useState(p?.kids?.length ? String(p.kids.length) : '')
  const [kidsHome, setKidsHome] = useState(p?.kids?.length ? String(p.kids.filter(k => k.status !== 'נשוי').length) : '')
  const [kidsMarried, setKidsMarried] = useState(p?.kids?.length ? String(p.kids.filter(k => k.status === 'נשוי').length) : '')
  const [reason, setReason] = useState<AidReason>('medical')
  const [otherText, setOtherText] = useState('')
  const [answers, setAnswers] = useState<AidAnswers>(EMPTY_ANSWERS)
  const [answerTouched, setAnswerTouched] = useState<Partial<Record<AnswerField, boolean>>>({})
  const [story, setStory] = useState('')
  const [contacts, setContacts] = useState<AidContacts>(EMPTY_CONTACTS)
  const [contactTouched, setContactTouched] = useState<Partial<Record<ContactField, boolean>>>({})
  // לכל מסמך רשימת קבצים: רוב המסמכים קובץ אחד, דפי הבנק עד 3
  const [files, setFiles] = useState<Record<string, File[]>>({})
  // 🔴 16.12.2026 (שלמה): מתג "הת"ז והספח בקובץ אחד". כבוי — שדה לת"ז ושדה לספח
  const [idCombined, setIdCombined] = useState(false)
  const [bank, setBank] = useState<AidBank>(EMPTY_BANK)
  const [bankTouched, setBankTouched] = useState<Partial<Record<BankField, boolean>>>({})

  const own = registered
  const isOther = !widows && reason === 'other'
  const setA = (k: keyof AidAnswers, v: string) => setAnswers(a => ({ ...a, [k]: v }))
  const qKind = questionnaireKind(widows ? widowAidType(me.marital) : reason)
  const wedding = qKind === 'widows' && isWeddingRequest(answers)
  const aerr = (k: AnswerField) => (answerTouched[k] ? answerErrors(answers, { isOther, text: otherText }, qKind)[k] ?? '' : '')
  const ainv = (k: AnswerField) => ({ onBlur: () => setAnswerTouched(t => ({ ...t, [k]: true })), 'aria-invalid': !!aerr(k) || undefined })
  const reasonKey: AidReason = widows ? widowAidType(me.marital) : reason
  const isDeceased = DECEASED_MARITAL.includes(me.marital)
  const docs = useMemo(
    // נשואים: צילום ת"ז של הבעל ושל האישה (שניהם חובה). אחרת: צילום אחד של המבקש/ת
    () => [...docsForRequest(reasonKey, me.marital, idCombined).filter(d => !widows || d !== DEATH_CERT || isDeceased), ...(wedding ? [WEDDING_DOC] : [])],
    [reasonKey, me.marital, idCombined, widows, isDeceased, wedding],
  )
  const married = isMarried(me.marital)
  const pin: PersonalInput = {
    id: me.id, idType, first: me.first, last: me.last, birth: me.birth, marital: me.marital,
    phone: me.phone, phone2: me.phone2, email: me.email, city: me.city, address: me.address,
    wifeName: wife.name, wifeId: wife.id, wifePhone: wife.phone,
  }
  // שגיאה מוצגת ליד השדה רק אחרי שיצאו ממנו (או אחרי ניסיון להמשיך)
  const setC = (k: ContactField) => (e: React.ChangeEvent<HTMLInputElement>) => setContacts(c => ({ ...c, [k]: e.target.value }))
  const ownPhones = [me.phone, me.phone2]
  const cerr = (k: ContactField) => (contactTouched[k] ? contactErrors(contacts, ownPhones)[k] ?? '' : '')
  const cinv = (k: ContactField) => ({ onBlur: () => setContactTouched(t => ({ ...t, [k]: true })), 'aria-invalid': !!cerr(k) || undefined })
  const err = (f: PersonalField) => (touched[f] ? fieldError(f, pin) : '')
  const blur = (f: PersonalField) => () => setTouched(t => ({ ...t, [f]: true }))
  const inv = (f: PersonalField) => ({ onBlur: blur(f), 'aria-invalid': !!err(f) || undefined })

  const inSystem = !own && !office && foundKey !== '' && foundKey === `${idType}:${me.id.trim()}`
  // מספר תקין שכבר רשום באיגוד: הודעה, ואחרי רגע מעבר אוטומטי לכניסה בקוד בטלפון או במייל
  useEffect(() => {
    if (own || office || docNumberError(me.id, idType)) return
    const q = idType === 'passport' ? `passport=${encodeURIComponent(me.id.trim())}` : `id=${me.id.replace(/\D/g, '')}`
    const key = `${idType}:${me.id.trim()}`
    let live = true
    const t = setTimeout(async () => {
      try {
        const j = await (await fetch(`/api/portal/lookup?${q}`)).json()
        if (live && j?.found) setFoundKey(key)
      } catch { /* בלי חיבור: ממשיכים כלא רשום, והשרת בודק שוב */ }
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [me.id, idType, own, office])
  useEffect(() => {
    if (!inSystem) return
    const t = setTimeout(() => window.location.assign(portalLoginHref(widows ? '/aid/widows' : '/medical')), 4000)
    return () => clearTimeout(t)
  }, [inSystem, widows])

  const setM = (k: keyof typeof me) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setMe(s => ({ ...s, [k]: e.target.value }))
  const setW = (k: keyof typeof wife) => (e: React.ChangeEvent<HTMLInputElement>) => setWife(s => ({ ...s, [k]: e.target.value }))
  const setKid = (i: number, k: keyof FamilyKid, v: string) => setKids(ks => ks.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const intOf = (v: string) => Math.min(40, Math.trunc(num(v)))
  const named = kids.filter(k => k.name.trim()).length
  const kidCount = Math.max(intOf(kidsTotal), named)

  // כללי הקישור (מצב משפחתי, פטירה, יתומים). השרת בודק שוב.
  const extrasError = (final: boolean) => validateWidowExtras({
    maritalStatus: me.marital, deceasedDate: deceased, childrenCount: kidCount, consent: final ? (noCommit || !!office) : true,
    forOther: false, recipientId: me.id,
    declaration: final ? (decl || !!office) : true,
  })

  async function pickFile(label: string, list: FileList | null) {
    const picked = [...(list ?? [])]
    if (!picked.length) return
    for (const f of picked) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (!MEDICAL_FILE_TYPES[ext]) return setError('אפשר להעלות רק תמונה או PDF.')
      if (f.size > MEDICAL_MAX_FILE) return setError('הקובץ גדול מ-10MB.')
    }
    const multi = MULTI_FILE_DOCS.includes(label)
    const next = multi ? [...(files[label] ?? []), ...picked] : picked.slice(0, 1)
    if (next.length > MULTI_FILE_MAX) return setError(`אפשר לצרף עד ${MULTI_FILE_MAX} קבצים למסמך הזה.`)
    setError('')
    // הקובץ נקרא לזיכרון כבר עכשיו: אם יימחק או יועבר עד השליחה, הבקשה עדיין תישלח
    const ready: File[] = []
    for (const f of multi ? picked : next) {
      const copy = await snapshotFile(f)
      if (!copy) return setError(unreadableFileMessage(f.name))
      ready.push(copy)
    }
    setFiles(s => ({ ...s, [label]: multi ? [...(s[label] ?? []), ...ready].slice(0, MULTI_FILE_MAX) : ready }))
  }

  // בדיקה לפני מעבר שלב. השרת בודק שוב את הכול.
  function check(idx: number): string {
    const k = keys[idx]
    if (k === 'personal') {
      if (inSystem) return 'מספר הזהות הזה רשום באיגוד הצאצאים. יש להיכנס עם קוד בטלפון או במייל.'
      const bad = personalErrors(pin, own)
      const keys = Object.keys(bad) as PersonalField[]
      if (keys.length) {
        setTouched(t => ({ ...t, ...Object.fromEntries(keys.map(k => [k, true])) }))
        return 'יש לתקן את השדות המסומנים באדום.'
      }
      if (!own && !office && !phoneTok) return 'יש לאמת את מספר הטלפון בקוד שנשלח אליו.'
      if (!own && !office && !emailTok) return 'יש לאמת את כתובת המייל בקוד שנשלח אליו.'
      if (intOf(kidsHome) + intOf(kidsMarried) > intOf(kidsTotal)) return 'מספר הילדים בבית ושל הנשואים יחד גדול ממספר הילדים.'
      const abad = answerErrors(answers, { isOther, text: otherText }, qKind)
      const ak = Object.keys(abad) as AnswerField[]
      if (ak.length) {
        setAnswerTouched(t => ({ ...t, ...Object.fromEntries(ak.map(a => [a, true])) }))
        return 'יש להשלים את סוג הבקשה ואת השאלות המסומנות באדום.'
      }
      if (widows) return extrasError(false) ?? ''
    }
    if (k === 'request') {
      if (!story.trim()) return 'יש לספר בקצרה על הבקשה.'
      const cbad = contactErrors(contacts, ownPhones)
      const ck = Object.keys(cbad) as ContactField[]
      if (ck.length) {
        setContactTouched(t => ({ ...t, ...Object.fromEntries(ck.map(c => [c, true])) }))
        return firstContactError(contacts, ownPhones)
      }
      // בקישור האלמנות חסר מסמך לא חוסם: הבקשה נשלחת ומסומנת "חסרים מסמכים". ההזמנה לחתונה חובה תמיד.
      const missing = docs.filter(d => !isOptionalDoc(d) && !files[d]?.length && (!widows || d === WEDDING_DOC))
      if (missing.length) return `חסר מסמך: ${missing.join(', ')}.`
    }
    if (k === 'send') {
      if (widows) { const e = extrasError(true); if (e) return e }
      const bbad = bankErrors(bank)
      const bk = Object.keys(bbad) as BankField[]
      if (bk.length) {
        setBankTouched(t => ({ ...t, ...Object.fromEntries(bk.map(b => [b, true])) }))
        return BANK_REQUIRED_MSG
      }
      if (p?.lineage?.length && !lineageOk) return 'יש לאשר שעברתם על סדר הדורות ושהוא מעודכן.'
      if (office) return ''
      if (!decl) return 'יש לסמן את ההצהרה ולאשר את מדיניות הפרטיות.'
      if (!signed) return 'יש לחתום במסגרת החתימה.'
    }
    return ''
  }

  function go(to: number) {
    if (to > step) {
      for (let s = step; s < to; s++) {
        const e = check(s)
        if (e) { setStep(s); setError(e); return }
      }
    }
    setError('')
    setStep(to)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function submit() {
    for (let s = 0; s < keys.length; s++) {
      const e = check(s)
      if (e) { if (s !== step) setStep(s); setError(e); return }
    }
    const sig = await new Promise<Blob | null>(r => (sigRef.current ? sigRef.current.toBlob(r, 'image/png') : r(null)))
    if (!sig && !office) { setError('יש לחתום במסגרת החתימה.'); return }
    setBusy(true)
    setError('')
    const fd = new FormData()
    const put = (k: string, v: string) => fd.append(k, v)
    put('website', '')
    put('id_number', idType === 'passport' ? me.id.trim() : digits(me.id))
    put('id_doc_type', idType)
    if (phoneTok) put('phone_verify_token', phoneTok)
    if (emailTok) put('email_verify_token', emailTok)
    put('full_name', `${me.first.trim()} ${me.last.trim()}`.trim())
    put('phone', me.phone.trim())
    put('phone2', me.phone2.trim())
    put('email', me.email.trim())
    put('address', me.address.trim())
    put('city', me.city.trim())
    put('birth_date', me.birth)
    put('marital_status', me.marital)
    put('children_count', String(kidCount))
    put('spouse_name', married ? wife.name.trim() : '')
    put('spouse_id_number', married ? digits(wife.id) : '')
    put('relation', me.relation.trim())
    // התשובה ל"האם אתם נכדי החתם סופר?" (נכנס לאזור האישי = כן). קובעת אם צריך אישור משפחה באיגוד
    put('claimed', claimed ? '1' : '0')
    if (widows) {
      put('for_who', 'me')
      put('deceased_date', isDeceased ? deceased : '')
      put('no_commitment', noCommit || office ? '1' : '0')
      put('declaration', decl || office ? '1' : '0')
    }
    put('referrer', referrerName(contacts))
    put('contacts', JSON.stringify(contacts))
    put('aid_type', reasonKey)
    put('answers', JSON.stringify(answers))
    put('bank', JSON.stringify(bank))
    if (isOther) put('other_text', otherText.trim())
    put('reason', story.trim())
    put('family', JSON.stringify({
      wife: married && wife.name.trim() ? wife : null,
      kids: kids.filter(k => k.name.trim()),
      counts: kidCount > 0 ? { total: kidCount, home: intOf(kidsHome), married: intOf(kidsMarried) } : null,
    }))
    put('privacy_consent', '1')
    if (sig && signed) fd.append('signature', sig, 'signature.png')
    let i = 0
    for (const label of [...docs, EXTRA_DOC]) {
      for (const f of files[label] ?? []) {
        fd.append(`doc_${i}`, f)
        put(`doc_label_${i}`, label)
        i++
      }
    }
    try {
      const qs = new URLSearchParams(widows ? { variant: 'widows' } : {})
      const pv = new URLSearchParams(window.location.search).get('preview')
      if (pv) qs.set('preview', pv)
      if (office) qs.set('office', '1')
      const r = await fetch(`/api/medical/submit${qs.size ? `?${qs}` : ''}`, { method: 'POST', body: fd })
      const j = await r.json().catch(() => ({}))
      if (j?.yearBlock) { setYearBlock(j.yearBlock as AidYearBlock); return }
      if (!r.ok || !j.ok) { setError(j.error || 'השליחה נכשלה. נסו שוב.'); return }
      setDone({ no: j.requestNo ?? null })
      setThanksOpen(true)
      window.scrollTo({ top: 0 })
    } catch (e) {
      setError(await explainSendFailure('aid', e, Object.values(files).flat()))
    } finally {
      setBusy(false)
    }
  }

  const lock = own ? { readOnly: true } : {}
  const reasonLabel = widows ? 'אלמנות ויתומים' : (REASONS.find(r => r[0] === reason)?.[1] ?? '')
  const RECEIVED = 'הבקשה שלך התקבלה בהצלחה ועברה למזכירות לטיפול. עדכון יישלח אליך במייל כשהבקשה תטופל.'

  return (
    // טופס מינימלי: בלי סרגל עליון, בלי סרגל צד ובלי קישוטים (העיצוב ב-.plainform ב-aidui.css)
    <div className="aidui plainform" dir="rtl" style={{ minHeight: '100vh' }}>
      <main className="pub">
        <p className="pf-org">
          איגוד צאצאי החתם סופר · מחלקת הסיוע{registered ? ` · מחובר: ${who ?? ''}` : ''}{office ? ' · הזנה במשרד בשם המבקש' : ''}
        </p>
        {done ? (
          <div className="formcard thanks">
            <h2>{office ? `הבקשה נקלטה${done.no ? ` (מס׳ ${done.no})` : ''}.` : 'הבקשה התקבלה.'}</h2>
            <p className="sub" style={{ margin: 0 }}>{office ? 'הבקשה מופיעה ברשימת הבקשות במסך הסיוע, מסומנת "הוזנה במשרד".' : RECEIVED}</p>
            {office && <p style={{ marginTop: 12 }}><Link className="btn pri" href="/admin/financial-aid">חזרה למסך הסיוע</Link> <a className="btn" href="/medical/new?office=1">הזנת בקשה נוספת</a></p>}
          </div>
        ) : (
          <>
            <h1>{widows ? 'בקשת סיוע לאלמנות ויתומים' : 'בקשת סיוע'}</h1>
            <section className="pf-warn" role="note" aria-labelledby="pf-warn-t">
              <strong id="pf-warn-t">שימו לב</strong>
              <p className="pf-self"><b>{SELF_ONLY_NOTICE}</b></p>
              <p>טופס זה מיועד <b>לנכדי החתם סופר בלבד</b>, ונועד לעת עתה <b>אך ורק לבקשות עבור אלמנות ויתומים או עבור הוצאות רפואה חריגות</b>. נא לא להגיש בקשות בנושאים אחרים.</p>
              <p>מחלקת הסיוע מטפלת במקרים קשים וחריגים בלבד.</p>
              <p>{NO_COMMITMENT}</p>
            </section>

            {gate === 'intro' && (
              <button type="button" className="pf-go" onClick={() => setGate('ask')}>להגשת בקשה בנושאים הנ&quot;ל לחצו כאן</button>
            )}

            {gate !== 'intro' && (
              <div>
                {gate === 'form' && (
                  <p className="pf-step" aria-live="polite">
                    שלב {step + 1} מתוך {keys.length}: {STEP_LABEL[keys[step]]}
                    {registered ? ' · הפרטים האישיים מולאו מהכרטיס שלך באיגוד, אפשר לתקן.' : ''}
                  </p>
                )}

                <div className="formcard">
                  {gate === 'ask' && (
                    <>
                      <h2>האם אתם נכדי החתם סופר?</h2>
                      <p className="sub">צאצא רשום באיגוד נכנס, והפרטים שלו ימולאו מהכרטיס.</p>
                      <div className="reasons gate">
                        <button type="button" className="reason" onClick={() => (office ? (setClaimed(true), setGate('form')) : window.location.assign(portalLoginHref(widows ? '/aid/widows' : '/medical')))}>
                          <b>כן</b><span>{office ? 'המבקש נכד החתם סופר' : 'כניסה עם תעודת זהות או דרכון, בסיסמה או בקוד'}</span>
                        </button>
                        <button type="button" className="reason" onClick={() => { setClaimed(false); setGate('form') }}>
                          <b>לא</b>
                        </button>
                      </div>
                    </>
                  )}

                  {gate === 'form' && (
                    <>
                      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', clipPath: 'inset(50%)', pointerEvents: 'none' }} />

                      {keys[step] === 'personal' && (
                        <>
                          <div className="sect">סוג הבקשה</div>
                          <div className="reasons" role="group" aria-label="סוג הבקשה" style={{ marginBottom: 'var(--s5)' }}>
                            {PUBLIC_REASONS.map(([k, l, d]) => (
                              <button key={k} type="button" className="reason" aria-pressed={k === 'widow' ? widows : !widows && reason === k}
                                onClick={() => {
                                  const w = k === 'widow'
                                  setKind(w ? 'widows' : 'medical')
                                  if (!w) setReason(k)
                                  setMe(s => ({ ...s, marital: toMarital(s.marital, w) }))
                                }}>
                                <b>{l}</b>{d && <span>{d}</span>}
                              </button>
                            ))}
                          </div>
                          {isOther && (
                            <div className="g2" style={{ marginBottom: 'var(--s5)' }}>
                              <F label="פרט את סוג הבקשה" req wide err={aerr('otherText')}>
                                <input className="inp" maxLength={300} value={otherText} onChange={e => setOtherText(e.target.value)} {...ainv('otherText')} />
                              </F>
                            </div>
                          )}
                          <div className="sect">שתי שאלות לפני שממשיכים</div>
                          <div className="field" style={{ marginBottom: 'var(--s4)' }}>
                            <label className="req">האם נעזרתם בעבר בבקשות ל&quot;היכל החתם סופר&quot;?</label>
                            <div className="seg" role="group" aria-label="נעזרתם בעבר בהיכל החתם סופר">
                              {YES_NO.map(([v, l]) => (
                                <button key={v} type="button" aria-pressed={answers.hechal === v} onClick={() => setA('hechal', v)}>{l}</button>
                              ))}
                            </div>
                            {aerr('hechal') && <small className="ferr" role="alert">{aerr('hechal')}</small>}
                          </div>
                          {answers.hechal === 'yes' && (
                            <>
                              <p className="sub">נא לפרט:</p>
                              <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                                <F label="סכום" req err={aerr('hechalAmount')}><input className="inp ltr" inputMode="numeric" maxLength={12} value={answers.hechalAmount} onChange={e => setA('hechalAmount', e.target.value)} {...ainv('hechalAmount')} /></F>
                                <F label="תאריך" req err={aerr('hechalDate')}><input className="inp" maxLength={40} value={answers.hechalDate} onChange={e => setA('hechalDate', e.target.value)} {...ainv('hechalDate')} /></F>
                                <F label="סיבת התמיכה" req wide err={aerr('hechalReason')}><input className="inp" maxLength={500} value={answers.hechalReason} onChange={e => setA('hechalReason', e.target.value)} {...ainv('hechalReason')} /></F>
                              </div>
                            </>
                          )}
                          <div className="field" style={{ marginBottom: 'var(--s5)' }}>
                            <label className="req">האם קיבלתם סיוע נוסף דרכינו?</label>
                            <div className="seg" role="group" aria-label="קיבלתם סיוע נוסף דרכינו">
                              {YES_NO.map(([v, l]) => (
                                <button key={v} type="button" aria-pressed={answers.extra === v} onClick={() => setA('extra', v)}>{l}</button>
                              ))}
                            </div>
                            {aerr('extra') && <small className="ferr" role="alert">{aerr('extra')}</small>}
                          </div>
                          {answers.extra === 'yes' && (
                            <div className="g2" style={{ marginBottom: 'var(--s5)' }}>
                              <F label="נא לפרט" req wide err={aerr('extraDetails')}><textarea className="inp" maxLength={1000} value={answers.extraDetails} onChange={e => setA('extraDetails', e.target.value)} {...ainv('extraDetails')} /></F>
                            </div>
                          )}
                          {qKind === 'medical' && (
                            <>
                              <div className="sect">פרטי הסיוע הרפואי</div>
                              <Pick label="האם הבקשה היא עבור:" value={answers.medKind} err={aerr('medKind')} onPick={v => setA('medKind', v)}
                                options={[['ongoing', 'צריכה שוטפת בתקופת המחלה'], ['treatment', 'תשלום טיפול רפואי']] as const} />
                              {answers.medKind === 'ongoing' && (
                                <div className="g2" style={{ marginBottom: 'var(--s5)' }}>
                                  <F label="נא לפרט ביתר הרחבה את המצוקה והעזרה הנדרשת" req wide err={aerr('medDetails')}
                                    hint="למשל עקב מחלה נדרשתי להפסיק את עבודתי וכדו', ולפרט אם אין החזר ביטוח לאומי וכדו'.">
                                    <textarea className="inp" maxLength={1500} value={answers.medDetails} onChange={e => setA('medDetails', e.target.value)} {...ainv('medDetails')} />
                                  </F>
                                </div>
                              )}
                              {answers.medKind === 'treatment' && (
                                <div className="g2" style={{ marginBottom: 'var(--s5)' }}>
                                  <F label="עלות הטיפול" req err={aerr('treatCost')}>
                                    <input className="inp ltr" inputMode="numeric" maxLength={12} value={answers.treatCost} onChange={e => setA('treatCost', e.target.value)} {...ainv('treatCost')} />
                                  </F>
                                  <F label="כמה מתוכו משולם על ידי קופת חולים, ביטוח, קרנות צדקה או אחר" req wide err={aerr('treatCovered')} hint="נא לפרט.">
                                    <textarea className="inp" maxLength={1000} value={answers.treatCovered} onChange={e => setA('treatCovered', e.target.value)} {...ainv('treatCovered')} />
                                  </F>
                                </div>
                              )}
                            </>
                          )}
                          {qKind === 'widows' && (
                            <>
                              <div className="sect">פרטי הבקשה לאלמנות ויתומים</div>
                              <Pick label="הבקשה היא עבור:" value={answers.widKind} err={aerr('widKind')} onPick={v => setA('widKind', v)}
                                options={[['ongoing', 'צריכה שוטפת'], ['special', 'עזרה במקרה מיוחד']] as const} />
                              {answers.widKind === 'special' && (
                                <>
                                  <Pick label="המקרה המיוחד:" value={answers.widSpecial} err={aerr('widSpecial')} onPick={v => setA('widSpecial', v)}
                                    options={[['wedding', 'חתונת יתומים'], ['other', 'מקרה מיוחד אחר']] as const} />
                                  {answers.widSpecial === 'other' && (
                                    <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                                      <F label="נא לפרט את המקרה המיוחד" req wide err={aerr('widSpecialText')}>
                                        <textarea className="inp" maxLength={500} value={answers.widSpecialText} onChange={e => setA('widSpecialText', e.target.value)} {...ainv('widSpecialText')} />
                                      </F>
                                    </div>
                                  )}
                                  {answers.widSpecial === 'wedding' && (
                                    <>
                                      <Pick label="האם הוקמה קרן או תוכנית ערבים לחתונה?" value={answers.wedFund} err={aerr('wedFund')} onPick={v => setA('wedFund', v)} options={YES_NO} />
                                      {answers.wedFund === 'yes' && (
                                        <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                                          <F label="נא לפרט" req wide err={aerr('wedFundDetails')}>
                                            <textarea className="inp" maxLength={1000} value={answers.wedFundDetails} onChange={e => setA('wedFundDetails', e.target.value)} {...ainv('wedFundDetails')} />
                                          </F>
                                        </div>
                                      )}
                                      <p className="sub">בבקשה לחתונת יתומים חובה לצרף הזמנה לחתונה, בשלב הבא.</p>
                                    </>
                                  )}
                                </>
                              )}
                              <Pick label="האם הוקמה קרן עבור המשפחה?" value={answers.fund} err={aerr('fund')} onPick={v => setA('fund', v)} options={YES_NO} />
                              <Pick label={'האם המשפחה נתמכת בקביעות על ידי תוכנית "למחייתם" או תוכנית צדקה אחרת?'} value={answers.support} err={aerr('support')} onPick={v => setA('support', v)} options={YES_NO} />
                              {answers.support === 'yes' && (
                                <div className="g2" style={{ marginBottom: 'var(--s5)' }}>
                                  <F label="נא לפרט" req wide err={aerr('supportDetails')}>
                                    <textarea className="inp" maxLength={1000} value={answers.supportDetails} onChange={e => setA('supportDetails', e.target.value)} {...ainv('supportDetails')} />
                                  </F>
                                </div>
                              )}
                            </>
                          )}
                          <h2>פרטים אישיים</h2>
                          <p className="sub">{own ? 'בדקו שהפרטים נכונים, והשלימו מה שחסר.' : 'הפרטים שלך ושל המשפחה.'}</p>
                          {own && <div className="lockhint"><AidIcon name="lock" />נמשך מכרטיס הצאצא שלך</div>}
                          <div className={`g2${own ? ' locked' : ''}`} style={{ marginBottom: 'var(--s4)' }}>
                            {!own && (
                              <div className="field">
                                <label>סוג מזהה</label>
                                <div className="seg" role="group" aria-label="סוג מזהה">
                                  {([['id', 'תעודת זהות'], ['passport', 'דרכון']] as const).map(([v, l]) => (
                                    <button key={v} type="button" aria-pressed={idType === v}
                                      onClick={() => { setIdType(v); setMe(s => ({ ...s, id: '' })); setTouched(t => ({ ...t, id: false })) }}>{l}</button>
                                  ))}
                                </div>
                              </div>
                            )}
                            <F label={idType === 'passport' ? 'מספר דרכון' : 'תעודת זהות'} req={!own} err={err('id')}>
                              <input className="inp ltr" inputMode={idType === 'passport' ? 'text' : 'numeric'} maxLength={idType === 'passport' ? 20 : 12} value={me.id} onChange={setM('id')} {...lock} {...(own ? {} : inv('id'))} />
                            </F>
                          </div>
                          {inSystem && (
                            <div role="alert" className="note" style={{ marginBottom: 'var(--s4)' }}>
                              <b>שימו לב: מספר זהות זה מופיע במערכת.</b> אתם רשומים באיגוד הצאצאים, ולכן עוברים לכניסה עם קוד בטלפון או במייל, ומשם חוזרים לטופס עם הפרטים שלכם.
                              <div style={{ marginTop: 'var(--s2)' }}>
                                <button type="button" className="btn pri" onClick={() => window.location.assign(portalLoginHref(widows ? '/aid/widows' : '/medical'))}>מעבר לכניסה עכשיו</button>
                              </div>
                            </div>
                          )}
                          <div className="field" style={{ marginBottom: 'var(--s4)' }}>
                            <label className="req">מצב משפחתי</label>
                            <div className="seg" role="group" aria-label="מצב משפחתי">
                              {(widows ? WIDOW_MARITAL.filter(m => m !== ORPHAN) : MARITAL_STATUSES).map(m => (
                                <button key={m} type="button" aria-pressed={me.marital === m}
                                  onClick={() => { setMe(s => ({ ...s, marital: m })); setTouched(t => ({ ...t, marital: true })) }}>{m}</button>
                              ))}
                            </div>
                            {err('marital') && <small className="ferr" role="alert">{err('marital')}</small>}
                          </div>
                          <div className={`g2${own ? ' locked' : ''}`} style={{ marginBottom: 'var(--s4)' }}>
                            <F label="שם פרטי" req={!own} err={err('first')}><input className="inp" value={me.first} onChange={setM('first')} {...lock} {...(own ? {} : inv('first'))} /></F>
                            <F label="שם משפחה" req={!own} err={err('last')}><input className="inp" value={me.last} onChange={setM('last')} {...lock} {...(own ? {} : inv('last'))} /></F>
                            <F label="תאריך לידה" req={!own} err={err('birth')}><input className="inp" type="date" value={me.birth} onChange={setM('birth')} {...lock} {...(own ? {} : inv('birth'))} /></F>
                          </div>
                          {widows && isDeceased && (
                            <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                              <F label="תאריך פטירת בן/בת הזוג" req><input className="inp" type="date" value={deceased} onChange={e => setDeceased(e.target.value)} /></F>
                            </div>
                          )}

                          {married && (
                            <>
                              <div className="sect">פרטי האישה</div>
                              <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                                <F label="שם מלא" req err={err('wifeName')}><input className="inp" value={wife.name} onChange={setW('name')} {...inv('wifeName')} /></F>
                                <F label="תעודת זהות" req err={err('wifeId')}><input className="inp ltr" inputMode="numeric" maxLength={12} value={wife.id} onChange={setW('id')} {...inv('wifeId')} /></F>
                                <F label="תאריך לידה"><input className="inp" type="date" value={wife.birth} onChange={setW('birth')} /></F>
                                <F label="טלפון (לא חובה)" err={err('wifePhone')}><input className="inp ltr" type="tel" value={wife.phone} onChange={setW('phone')} {...inv('wifePhone')} /></F>
                              </div>
                            </>
                          )}

                          <div className="sect">פרטי קשר</div>
                          <div className="g2">
                            <F label="טלפון נייד" req err={err('phone')}><input className="inp ltr" type="tel" value={me.phone} onChange={setM('phone')} {...inv('phone')} /></F>
                            {!own && !office && (
                              <div className="field" style={{ gridColumn: '1/-1' }}>
                                <VerifyControl channel="phone" value={me.phone} valid={!fieldError('phone', pin)} onToken={setPhoneTok} />
                              </div>
                            )}
                            <F label="טלפון נוסף (לא חובה)" err={err('phone2')}><input className="inp ltr" type="tel" value={me.phone2} onChange={setM('phone2')} {...inv('phone2')} /></F>
                            <F label="מייל" req hint="לכאן נשלח את התשובה לבקשה." err={err('email')}><EmailInput unstyled inputClassName="inp ltr" value={me.email} onChange={v => setMe(s => ({ ...s, email: v }))} {...inv('email')} /></F>
                            {!own && !office && (
                              <div className="field" style={{ gridColumn: '1/-1' }}>
                                <VerifyControl channel="email" value={me.email} valid={!fieldError('email', pin)} onToken={setEmailTok} />
                              </div>
                            )}
                            {own ? (
                              <>
                                <F label="כתובת"><input className="inp" value={me.address} onChange={setM('address')} /></F>
                                <F label="עיר"><input className="inp" value={me.city} onChange={setM('city')} /></F>
                              </>
                            ) : (
                              <F label="כתובת ועיר" req wide err={err('city') || err('address')}>
                                <div onBlur={() => setTouched(t => ({ ...t, city: true, address: true }))}>
                                  <CityStreetPicker city={me.city} address={me.address} cityRequired addressRequired
                                    onCityChange={v => setMe(s => ({ ...s, city: v }))} onAddressChange={v => setMe(s => ({ ...s, address: v }))} />
                                </div>
                              </F>
                            )}
                            {!own && (
                              <F label="הקשר למשפחת החתם סופר (לא חובה)" wide><input className="inp" value={me.relation} onChange={setM('relation')} /></F>
                            )}
                          </div>

                          <div className="sect">הילדים</div>
                          <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                            <F label="מספר ילדים" hint="אם אין, השאירו ריק או 0.">
                              <input className="inp ltr" inputMode="numeric" maxLength={2} value={kidsTotal} onChange={e => setKidsTotal(digits(e.target.value))} />
                            </F>
                            {intOf(kidsTotal) > 0 && (
                              <>
                                <F label="כמה מתוכם בבית"><input className="inp ltr" inputMode="numeric" maxLength={2} value={kidsHome} onChange={e => setKidsHome(digits(e.target.value))} /></F>
                                <F label="כמה מתוכם נשואים"><input className="inp ltr" inputMode="numeric" maxLength={2} value={kidsMarried} onChange={e => setKidsMarried(digits(e.target.value))} /></F>
                              </>
                            )}
                          </div>
                          {intOf(kidsTotal) > 0 && (<>
                          <p className="sub">פירוט הילדים (שם, תעודת זהות, תאריך לידה ומצב):</p>
                          <table className="kids">
                            <thead><tr><th>שם</th><th>תעודת זהות</th><th>תאריך לידה</th><th>מצב</th></tr></thead>
                            <tbody>
                              {kids.map((k, i) => (
                                <tr key={i}>
                                  <td><input className="inp" aria-label="שם" placeholder="שם" value={k.name} onChange={e => setKid(i, 'name', e.target.value)} /></td>
                                  <td><input className="inp ltr" aria-label="תעודת זהות" inputMode="numeric" value={k.id} onChange={e => setKid(i, 'id', e.target.value)} /></td>
                                  <td><input className="inp" aria-label="תאריך לידה" type="date" value={k.birth} onChange={e => setKid(i, 'birth', e.target.value)} /></td>
                                  <td>
                                    <select className="inp" aria-label="מצב" value={k.status} onChange={e => setKid(i, 'status', e.target.value as KidStatus)}>
                                      {KID_STATUSES.map(s => <option key={s}>{s}</option>)}
                                    </select>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {kids.length < 30 && <button type="button" className="addrow" onClick={() => setKids(ks => [...ks, { ...EMPTY_KID }])}>+ ילד נוסף</button>}
                          </>)}
                        </>
                      )}

                      {keys[step] === 'request' && (
                        <>
                          <h2>פרטי הבקשה</h2>
                          {!widows && <p className="notice" role="note">הגשת הבקשה אינה מהווה התחייבות לתמיכה ואינה מעידה על זכאות.</p>}
                          {widows && <p className="sub"><b>סוג הבקשה:</b> {reasonLabel} (נקבע לפי המצב המשפחתי)</p>}
                          {!widows && <p className="sub"><b>סוג הבקשה:</b> {reasonLabel}{isOther && otherText.trim() ? `: ${otherText.trim()}` : ''}</p>}
                          <div className="g2">
                            <F label="סיבת הבקשה" req wide hint="כאן יש לכתוב בקיצור את המקרה והבקשה, בהמשך תוכלו לצרף מכתב ארוך המפרט את המקרה שלכם."><textarea className="inp" maxLength={3000} value={story} onChange={e => setStory(e.target.value)} /></F>
                          </div>
                          <div className="sect">רב או עסקן שמכיר ומלווה את המקרה</div>
                          <p className="sub">חובה למלא את שם הרב הממליץ ואת מספר הטלפון שלו. פרטי עסקן אינם חובה.</p>
                          <div className="g2">
                            <F label="שם הרב" req err={cerr('rabbiName')}><input className="inp" maxLength={120} value={contacts.rabbiName} onChange={setC('rabbiName')} {...cinv('rabbiName')} /></F>
                            <F label="תפקידו (לא חובה)"><input className="inp" maxLength={120} value={contacts.rabbiRole} onChange={setC('rabbiRole')} /></F>
                            <F label="מספר טלפון ליצירת קשר לרב" req err={cerr('rabbiPhone')}><input className="inp ltr" type="tel" value={contacts.rabbiPhone} onChange={setC('rabbiPhone')} {...cinv('rabbiPhone')} /></F>
                          </div>
                          <p className="sub" style={{ margin: 0 }}>עסקן המלווה את המשפחה (לא חובה):</p>
                          <div className="g2">
                            <F label="שם עסקן המלווה את המשפחה או את המקרה" err={cerr('askanName')}><input className="inp" maxLength={120} value={contacts.askanName} onChange={setC('askanName')} {...cinv('askanName')} /></F>
                            <F label="מספר הטלפון שלו לבירורים" err={cerr('askanPhone')}><input className="inp ltr" type="tel" value={contacts.askanPhone} onChange={setC('askanPhone')} {...cinv('askanPhone')} /></F>
                          </div>
                          <div className="sect">מסמכים</div>
                          <p className="sub">תמונה או PDF, עד 10MB לקובץ.{widows ? ' אפשר לשלוח גם בלי מסמך שחסר, ונסמן למזכירות שחסר.' : ''}</p>
                          <button type="button" role="switch" aria-checked={idCombined} className={`idsw${idCombined ? ' on' : ''}`} onClick={() => setIdCombined(v => !v)}>
                            <span className="knob" aria-hidden="true" />
                            <span className="idsw-t">
                              <b>תעודת הזהות והספח בקובץ אחד</b>
                              <small>{idCombined
                                ? 'מסומן: מעלים קובץ אחד שבו גם תעודת הזהות וגם הספח.'
                                : 'לא מסומן: מעלים את תעודת הזהות ואת הספח בשני קבצים נפרדים.'}</small>
                            </span>
                          </button>
                          <div className="docs">
                            {[...docs, EXTRA_DOC].map(d => {
                              const fs = files[d] ?? []
                              const has = fs.length > 0
                              const extra = d === EXTRA_DOC
                              const multi = MULTI_FILE_DOCS.includes(d)
                              return (
                                <div key={d} className={`doc${has ? ' up' : ''}`} style={extra && !has ? { borderStyle: 'dashed' } : undefined}>
                                  <AidIcon name={has ? 'check' : 'file'} />
                                  <div className="dt">
                                    <b>{extra ? 'מסמך נוסף (לא חובה)' : d}</b>
                                    {has
                                      ? <span className="fn">{fs.map(f => f.name).join(' · ')} · {fs.length > 1 ? `${fs.length} קבצים הועלו` : 'הועלה'}</span>
                                      : !extra && <small>{[!isOptionalDoc(d) && 'חובה', multi && `אפשר עד ${MULTI_FILE_MAX} קבצים, קובץ לכל חודש`].filter(Boolean).join(' · ')}</small>}
                                  </div>
                                  {multi && has && (
                                    <button type="button" className="upbtn" onClick={() => setFiles(s => ({ ...s, [d]: [] }))}>ניקוי</button>
                                  )}
                                  {!(multi && fs.length >= MULTI_FILE_MAX) && (
                                    <label className="upbtn" style={{ cursor: 'pointer' }}>
                                      {multi ? (has ? 'הוספת קובץ' : 'העלאה') : has ? 'החלפה' : 'העלאה'}
                                      <input type="file" accept={ACCEPT} multiple={multi} hidden onChange={e => { void pickFile(d, e.target.files); e.target.value = '' }} />
                                    </label>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </>
                      )}

                      {keys[step] === 'send' && (
                        <>
                          <h2>בדיקה ושליחה</h2>
                          <p className="sub">עוד מבט אחד, מאשרים, חותמים ושולחים.</p>
                          <div className="sumlist">
                            <div><span>מגיש</span><b>{`${me.first} ${me.last}`.trim()}</b></div>
                            <div><span>סוג התמיכה</span><b>{reasonLabel}</b></div>
                            <div><span>ילדים</span><b>{kidCount}</b></div>
                            <div><span>מסמכים</span><b>{[...docs, EXTRA_DOC].reduce((n, k) => n + (files[k]?.length ?? 0), 0)}</b></div>
                            <div><span>תשובה תישלח אל</span><b className="ltr">{me.email}</b></div>
                          </div>
                          <div className="sect req">פרטי חשבון בנק</div>
                          <p className="sub">לחשבון הזה יועבר הסיוע אם יאושר. בוחרים בנק, אחריו סניף, ואז מספר החשבון.</p>
                          <div className="g2" style={{ marginBottom: 'var(--s4)' }}>
                            <BankAccountFields value={bank} onChange={setBank}
                              errors={Object.fromEntries(Object.entries(bankErrors(bank)).filter(([f]) => bankTouched[f as BankField]))}
                              onTouch={f => setBankTouched(t => ({ ...t, [f]: true }))} />
                          </div>
                          {!bankErrors(bank).bank && bank.branchCode && bank.account && (
                            <p className="sub" style={{ marginTop: 0 }}>
                              <b>החשבון:</b> {bankByCode(bank.bankCode)?.name} · סניף {bank.branchCode}{bank.branchName ? ` (${bank.branchName})` : ''} · חשבון <span className="ltr">{bank.account}</span>
                            </p>
                          )}
                          {!!p?.lineage?.length && (
                            <>
                              <div className="sect req">סדר הדורות</div>
                              <div className="note" style={{ marginBottom: 'var(--s3)' }}>
                                <b>שימו לב: חובה לעבור ולוודא שסדר הדורות שלכם מעודכן כמו שצריך במערכת.</b>
                              </div>
                              {/* 🔴 (02.12) אותו רכיב כמו באזור האישי ובטפסי לידה והלוואה: התיקון נפתח כאן,
                                  בבורר מהרשימה המאושרת. עד היום הכפתור שלח לאזור האישי בלשונית חדשה. */}
                              <LineageSection chain={lineage} manual={p.lineageManual} selfName={p.lineageSelf ?? who ?? ''}
                                onChainUpdated={c => { setLineage(c); setLineageOk(false) }} />
                              <label className="decl">
                                <input type="checkbox" checked={lineageOk} onChange={e => setLineageOk(e.target.checked)} />
                                <span>עברתי על סדר הדורות ואני מאשר שהוא מעודכן ונכון.</span>
                              </label>
                            </>
                          )}
                          {office ? (
                            <div className="note" style={{ marginTop: 'var(--s4)' }}>
                              <b>הזנה במשרד:</b> הבקשה נשמרת בשם המבקש, בלי הצהרה וחתימה בטופס, ומסומנת &quot;הוזנה במשרד&quot;.
                            </div>
                          ) : (<>
                          {widows && (
                            <label className="decl">
                              <input type="checkbox" checked={noCommit} onChange={e => setNoCommit(e.target.checked)} />
                              <span>{NO_COMMITMENT_CONSENT}</span>
                            </label>
                          )}
                          <div className="sect req">הצהרת המבקש</div>
                          <div className="note" style={{ marginBottom: 'var(--s3)' }}>
                            <p style={{ margin: 0 }}><b>בסימון ההצהרה ובחתימה על הבקשה אני מצהיר/ה כי:</b></p>
                            <ol style={{ margin: 'var(--s2) 0 0', paddingInlineStart: '1.3em', lineHeight: 1.75 }}>
                              <li>אני מבקש/ת הסיוע, והבקשה מוגשת עבורי ועבור בני ביתי בלבד.</li>
                              <li>כל הפרטים שמסרתי בטופס, כולל פרטי חשבון הבנק, נכונים ומלאים, והמסמכים שצירפתי אמיתיים.</li>
                              <li>ידוע לי שהגשת הבקשה אינה מהווה התחייבות לסיוע, וההחלטה נתונה לשיקול דעתה של מחלקת הסיוע.</li>
                              <li>ידוע לי שהבקשה תיבדק, וייתכן שתהיה פנייה לרב או לעסקן שציינתי לצורך בירור הפרטים.</li>
                              <li>אני מסכים/ה שהפרטים והמסמכים יישמרו במאגר האיגוד וישמשו לטיפול בבקשה בלבד.</li>
                              <li>אעדכן את האיגוד על כל שינוי מהותי במצבי או בפרטים שמסרתי.</li>
                            </ol>
                          </div>
                          <label className="decl">
                            <input type="checkbox" checked={decl} onChange={e => (e.target.checked ? setPrivacy(true) : setDecl(false))} />
                            <span>קראתי את ההצהרה ואני מאשר/ת את כל האמור בה.</span>
                          </label>
                          <div className="sect req">חתימה</div>
                          <p className="sub" style={{ marginBottom: 'var(--s3)' }}>חתמו באצבע או בעכבר בתוך המסגרת.</p>
                          <SignPad canvasRef={sigRef} onInk={setSigned} />
                          </>)}
                        </>
                      )}

                      {error && <p role="alert" className="ferr" style={{ marginTop: 'var(--s4)', fontSize: 'var(--t-sm)' }}>{error}</p>}

                      <div className="nav">
                        <button type="button" className="btn" onClick={() => (step === 0 ? (registered ? undefined : setGate('ask')) : go(step - 1))} disabled={step === 0 && registered}>חזרה</button>
                        {step < keys.length - 1
                          ? <button type="button" className="btn pri lg" onClick={() => go(step + 1)}>המשך</button>
                          : <button type="button" className="btn pri lg" disabled={busy} onClick={submit}>{busy ? 'שולח...' : 'שליחת הבקשה'}</button>}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {privacy && (
        <Modal title="שמירת הפרטים ופרטיות" onClose={() => setPrivacy(false)}>
          <p>הפרטים והמסמכים שמסרתם יישמרו במאגר המידע הפרטי של איגוד צאצאי החתם סופר, בהתאם לחוק הגנת הפרטיות, התשמ&quot;א-1981.</p>
          <p>הם ישמשו רק לבדיקת הבקשה ולטיפול בה, ולא יימסרו לאחרים בלי הסכמתכם, אלא אם הדין מחייב זאת. אפשר לפנות למשרד כדי לעיין בפרטים או לתקן אותם.</p>
          <div className="modal-a">
            <button type="button" className="btn pri lg" onClick={() => { setDecl(true); setPrivacy(false); setError('') }}>אישור</button>
            <button type="button" className="btn" onClick={() => setPrivacy(false)}>ביטול</button>
          </div>
        </Modal>
      )}

      {yearNotice && !yearBlock && !done && (
        <Modal title="שימו לב" onClose={() => setYearNotice(false)}>
          <p>אין אפשרות להגיש בקשה במערכת למי שכבר קיבל סיוע בשנה האחרונה.</p>
          <p>המערכת תזהה זאת אוטומטית, והמבקש ייחסם להגשת בקשות בעתיד.</p>
          <div className="modal-a">
            <button type="button" className="btn pri lg" autoFocus onClick={() => setYearNotice(false)}>הבנתי</button>
          </div>
        </Modal>
      )}

      {yearBlock && (
        // 🔴 21.12.2026 (שלמה): בקשה פעילה ⇒ "כבר קיימת בקשה פעילה"; בקשה שהוכרעה ⇒ "שימו לב, ... בתוך שנה"
        <Modal title={yearBlock.kind === 'active' ? AID_ACTIVE_TITLE : 'שימו לב'} onClose={() => setYearBlock(null)}>
          {yearBlock.kind === 'active' ? <>
            <p>
              הבקשה שלכם{yearBlock.requestNo ? <> (מס&apos; {yearBlock.requestNo})</> : null}, שהוגשה בתאריך <b>{formatAidDate(yearBlock.last)}</b>, ממתינה לטיפול.
            </p>
            <p>אין צורך להגיש בקשה נוספת. נעדכן אתכם במייל כשתתקבל החלטה.</p>
          </> : <>
            <p>{AID_YEAR_TEXT}</p>
            <p>ניתן יהיה להגיש בקשה חדשה החל מ-<b>{formatAidDate(yearBlock.next)}</b>.</p>
          </>}
          <div className="modal-a">
            <button type="button" className="btn pri lg" onClick={() => setYearBlock(null)}>הבנתי</button>
          </div>
        </Modal>
      )}

      {done && thanksOpen && (
        <Modal title="הבקשה נשלחה" onClose={() => setThanksOpen(false)}>
          <p>{RECEIVED}</p>
          <div className="modal-a">
            <button type="button" className="btn pri lg" onClick={() => setThanksOpen(false)}>סגירה</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
