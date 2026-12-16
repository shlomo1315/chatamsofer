'use client'
import { useState, useEffect, useRef, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, Loader2, Check, AlertTriangle, Upload, X, Baby } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { validateIsraeliId } from '@/lib/validation'
import { UPLOAD_ACCEPT, UPLOAD_HINT } from '@/lib/uploads'
import HebrewDatePicker from '@/components/ui/HebrewDatePicker'
import SendVouchersDialog from '@/components/admin/SendVouchersDialog'
import { planVoucherPrompt, type VoucherPromptPlan } from '@/lib/maternityVoucherPrompt'
import DownloadDocButton from '@/components/ui/DownloadDocButton'
import { openDocInNewTab } from '@/lib/docBlob'
import { format, addWeeks } from 'date-fns'
import { babyNamesPatch, babyDocPatch, childMatchesSingleBaby, babiesOf, babyLabel, type AidNameFields, type BabyEntry } from '@/lib/babyNames'
import { he } from 'date-fns/locale'
import { MOTHER_FIELDS, type MotherField } from '@/lib/maternityMotherEdit'

// 🔴 17.12.2026 (שלמה): פרטי הקשר של היולדת — נערכים כאן בהרשאת עריכה ביולדות.
const MOTHER_LABELS: Record<MotherField, string> = {
  phone: 'טלפון נייד', phone2: 'טלפון נוסף', email: 'מייל', address: 'כתובת', city: 'עיר', spouse_name: 'שם הבעל',
}
const LTR_FIELDS: MotherField[] = ['phone', 'phone2', 'email']
type MotherForm = Record<MotherField, string>
const emptyMother = (): MotherForm => ({ phone: '', phone2: '', email: '', address: '', city: '', spouse_name: '' })

const RECOVERY_HOMES = ['אם וילד', 'טלזסטון', 'ביכורים']

function sixWeeksEnd(birthDate: string): string {
  if (!birthDate) return ''
  return format(addWeeks(new Date(birthDate), 6), 'dd/MM/yyyy', { locale: he })
}

type Child = Record<string, unknown>

export default function EditMaternityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const supabase = createClient()
  const fileRef = useRef<HTMLInputElement>(null)

  const [recoveryHomes, setRecoveryHomes] = useState<string[]>(RECOVERY_HOMES)
  useEffect(() => {
    supabase.from('recovery_homes').select('*').order('name').then(({ data }) => {
      if (data && data.length) {
        const allowed = (data as { name?: string; availability?: string }[])
          .filter(r => r.name && (r.availability ?? 'regular') !== 'silent')
          .map(r => r.name as string)
        setRecoveryHomes([...new Set([...RECOVERY_HOMES, ...allowed])])
      }
    })
  }, [supabase])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [motherId, setMotherId] = useState<string | null>(null)
  const [children, setChildren] = useState<Child[]>([])
  const [mother, setMother] = useState<MotherForm>(emptyMother)
  const [origMother, setOrigMother] = useState<MotherForm>(emptyMother)

  // editable fields
  // "עדיין אין שם" — כשמסומן, השם נשמר NULL והדגל baby_name_pending=true (לא טקסט בשדה)
  const [babyNamePending, setBabyNamePending] = useState(false)
  // מערך התינוקות של התיק — נשמר כדי שהשמירה תעדכן גם אותו ולא רק את השדה הסקלרי
  const [aidBabies, setAidBabies] = useState<unknown>(null)
  // ⚠️ שם לכל תינוק בנפרד. קודם הוצג שדה אחד בלבד וכל שמירה כתבה ל-babies[0],
  // ולכן בתיק תאומים התאום השני נשאר בלי שם לצמיתות.
  const [babyNames, setBabyNames] = useState<string[]>([])
  const [babyIdType, setBabyIdType] = useState<'id' | 'passport'>('id')
  const [babyIdNumber, setBabyIdNumber] = useState('')
  // המספר כפי שנטען — כדי למצוא את הילד בכרטסת גם כשהמספר תוקן (למשל "עדיין אין" → ריק)
  const [origBabyIdNumber, setOrigBabyIdNumber] = useState('')
  const [babyGender, setBabyGender] = useState<'male' | 'female' | ''>('')
  const [babyBirthDate, setBabyBirthDate] = useState('')
  const [recoveryHome, setRecoveryHome] = useState('')
  const [initialRecoveryHome, setInitialRecoveryHome] = useState('')
  // תוכנית שליחת השוברים — נקבעת בשמירה ופותחת את הדיאלוג. ראו
  // lib/maternityVoucherPrompt: המזכיר מחליט, לא המערכת.
  const [voucherPlan, setVoucherPlan] = useState<VoucherPromptPlan | null>(null)
  const [certUrl, setCertUrl] = useState<string | null>(null)
  const [certFile, setCertFile] = useState<File | null>(null)
  // האם הזכאות הוארכה ידנית — אם כן, לא נדרוס את six_weeks_end בעת שמירת העריכה
  const [eligibilityExtended, setEligibilityExtended] = useState(false)

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await supabase
          .from('maternity_aids')
          .select('*, beneficiary:beneficiaries(id, children, phone, phone2, email, address, city, spouse_name)')
          .eq('id', id)
          .single()
        if (error || !data) throw error ?? new Error('not found')
        setBabyNamePending(!!data.baby_name_pending)
        setAidBabies((data as { babies?: unknown }).babies ?? null)
        setBabyNames(babiesOf(data as AidNameFields).map(b => b.name ?? ''))
        setBabyIdType(data.baby_id_type ?? 'id')
        setBabyIdNumber(data.baby_id_number ?? '')
        setOrigBabyIdNumber(data.baby_id_number ?? '')
        setBabyGender(data.baby_gender ?? '')
        setBabyBirthDate(data.birth_date ?? '')
        setRecoveryHome(data.recovery_home ?? '')
        // ⚠️ נשמר כדי לזהות שינוי בשמירה — שינוי בית החלמה חייב לעבור
        // בנתיב הייעודי ששולח שובר מעודכן. ראו handleSave.
        setInitialRecoveryHome(data.recovery_home ?? '')
        setCertUrl(data.birth_certificate_url ?? null)
        setEligibilityExtended(!!data.eligibility_extended)
        const ben = data.beneficiary as { id?: string; children?: Child[] } | undefined
        setMotherId(ben?.id ?? null)
        const m = emptyMother()
        for (const k of MOTHER_FIELDS) m[k] = String((ben as Record<string, unknown> | undefined)?.[k] ?? '')
        setMother(m); setOrigMother(m)
        setChildren(Array.isArray(ben?.children) ? ben!.children! : [])
      } catch {
        setLoadError('שגיאה בטעינת התיק')
      } finally {
        setLoading(false)
      }
    })()
  }, [id, supabase])

  // רשימת התינוקות להצגה — מהמערך השמור בתיק. בתאומים כל שדה מסומן בת"ז.
  const babySlots: BabyEntry[] = babiesOf({ babies: aidBabies } as AidNameFields)

  const clearErr = (key: string) => setFieldErrors(p => {
    if (!p[key]) return p
    const next = { ...p }; delete next[key]; return next
  })

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {}
    if (!babyNames.some(n => n.trim()) && !babyNamePending) e.babyName = 'שם תינוק חובה (או סמנו "עדיין אין שם")'
    // ⚠️ דרכון — מותר ריק: לנולד של משפחה זרה עדיין אין דרכון בזמן הלידה.
    // כשהשדה היה חובה, נכתב בו "עדיין אין" — טקסט בשדה מספר, שנשמר גם
    // בכרטסת המשפחה כ"ת"ז" של הילד ושבר חיפוש והתאמות.
    if (!babyIdNumber.trim()) { if (babyIdType === 'id') e.babyIdNumber = 'מספר תעודת זהות תינוק חובה' }
    else if (/[֐-׿]/.test(babyIdNumber)) e.babyIdNumber = 'מספר מסמך לא יכול להכיל אותיות עבריות. אם אין עדיין דרכון — השאירו ריק'
    else if (babyIdType === 'id' && !validateIsraeliId(babyIdNumber)) e.babyIdNumber = 'תעודת זהות ישראלית לא תקינה'
    if (!babyGender) e.babyGender = 'יש לבחור מין תינוק'
    if (!babyBirthDate) e.babyBirthDate = 'תאריך לידת תינוק חובה'
    if (!recoveryHome) e.recoveryHome = 'יש לבחור בית החלמה'
    return e
  }

  const handleSave = async () => {
    const errs = validate()
    setFieldErrors(errs)
    if (Object.keys(errs).length > 0) { setSaveError('יש למלא את כל השדות המסומנים'); return }
    setSaving(true); setSaveError('')
    try {
      // פרטי היולדת — קודם, דרך השרת (כרטסת המשפחה). כשל עוצר את השמירה.
      const motherPatch: Partial<MotherForm> = {}
      for (const k of MOTHER_FIELDS) if (mother[k].trim() !== origMother[k].trim()) motherPatch[k] = mother[k]
      if (Object.keys(motherPatch).length) {
        const res = await fetch('/api/admin/maternity/mother', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aidId: id, patch: motherPatch }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(`פרטי היולדת: ${json.error || 'השמירה נכשלה'}`)
        setOrigMother(mother)
      }

      let newCertUrl = certUrl ?? undefined
      if (certFile && motherId) {
        // 🔴 D1: דרך השרת. העלאה ישירה נחסמה ב-RLS (ושם עברי בנתיב נדחה), והשגיאה
        // נבלעה — התיק נשמר בלי האישור והמשתמש לא ידע. עכשיו כשל עוצר את השמירה.
        const fd = new FormData()
        fd.append('file', certFile); fd.append('beneficiaryId', motherId)
        const res = await fetch('/api/admin/maternity/birth-certificate', { method: 'POST', body: fd })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json.url) throw new Error(`העלאת אישור הלידה נכשלה: ${json.error || res.status}`)
        newCertUrl = json.url
      }

      const sixEnd = addWeeks(new Date(babyBirthDate), 6).toISOString().split('T')[0]

      const updatePayload: Record<string, unknown> = {
        birth_date: babyBirthDate,
        // ⚠️ דרך babyNamesPatch: השמות נכתבים גם ל-babies[] וגם ל-baby_name. קודם
        // נכתב רק השדה הסקלרי, ולכן סימון "עדיין אין שם" השאיר במערך שם ישן
        // (או להיפך) — וכל מסך הציג משהו אחר.
        //
        // ⚠️ שם לכל תינוק בנפרד: הגרסה הקודמת כתבה תמיד ל-babies[0], ולכן
        // בתיק תאומים התאום השני נשאר בלי שם.
        ...babyNamesPatch({ babies: aidBabies },
          babyNamePending ? babyNames.map(() => null) : babyNames.map(n => n.trim() || null)),
        birth_certificate_url: newCertUrl ?? null,
        // 🔴 recovery_home *אינו* נכתב כאן. כתיבה ישירה עקפה את
        // /api/admin/maternity/recovery-home — הנתיב היחיד ששולח את שובר
        // ההבראה המעודכן וגם רושם ביומן הפעילות. יולדת שקיבלה בית החלמה
        // מהטופס הזה לא קיבלה מייל עם שובר. ראו הקריאה אחרי ה-update.
      }
      // אם הזכאות הוארכה ידנית — שומרים על תאריך הסיום הידני ולא דורסים אותו.
      // אחרת מחשבים מחדש לפי תאריך הלידה (ברירת מחדל: 6 שבועות).
      if (!eligibilityExtended) updatePayload.six_weeks_end = sixEnd
      // ⚠️ מספר המסמך והמין נכתבים גם ל-babies[0] בלידה בודדת. המערך כבר כולל את
      // השמות מ-babyNamesPatch, ולכן ה-patch מחושב עליו ולא על המערך הישן.
      Object.assign(updatePayload, babyDocPatch(
        { babies: updatePayload.babies ?? aidBabies },
        { idType: babyIdType, idNumber: babyIdNumber, gender: babyGender },
      ))

      const { error } = await supabase
        .from('maternity_aids')
        .update(updatePayload)
        .eq('id', id)
      if (error) throw error

      // 🔴 בית ההחלמה נשמר כאן, אך השובר *אינו* נשלח מאליו: המזכיר נשאל
      // בדיאלוג אחרי השמירה. שליחה שקטה לא נתנה לו לדעת אם המשפחה כבר
      // קיבלה, אם זה תיקון טכני, או אם עדיף להתקשר.
      let voucherWarning = ''
      const homeChanged = (recoveryHome || '') !== (initialRecoveryHome || '')
      if (homeChanged) {
        const { error: rhErr } = await supabase
          .from('maternity_aids')
          .update({ recovery_home: recoveryHome || null })
          .eq('id', id)
        if (rhErr) voucherWarning = 'שמירת בית ההחלמה נכשלה'
      }

      // סנכרון פרטי התינוק בכרטסת המשפחה (שומר על סטטוס הלידה הקיים)
      if (motherId) {
        // ⚠️ מסונכרן כל תינוק לפי הת"ז שלו ולא רק הראשון: בתיק תאומים
        // התאום השני לא הגיע לכרטסת המשפחה לעולם.
        const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
        let touched = false
        const updated = children.map(c => {
          // לידה בודדת — קודם כל: הילד מזוהה לפי השיוך לתיק או לפי המספר הישן/החדש,
          // והמספר החדש נכתב לכרטסת. קודם ההתאמה לפי המספר הישן עדכנה רק שם ומין,
          // והמספר הישן נשאר בכרטסת המשפחה.
          const single = babySlots.length === 1 &&
            childMatchesSingleBaby(c, id, [babyIdNumber, origBabyIdNumber])
          if (!single) {
            const hit = babySlots.findIndex((b, i) =>
              babyNames[i]?.trim() && digits(b.id_number) && digits(b.id_number) === digits(c.id_number))
            if (hit !== -1) {
              touched = true
              return { ...c, name: babyNames[hit].trim(), gender: babySlots[hit].gender ?? null }
            }
          }
          if (single) {
            touched = true
            return {
              ...c,
              // ⚠️ "עדיין אין שם" מסומן — לא מעתיקים לכרטסת טקסט ישן מהשדה (נכתב "עדיין אין" כשם הילד)
              name: babyNamePending ? '' : (babyNames[0] ?? '').trim(),
              id_number: babyIdNumber.trim() || null,
              doc_type: babyIdType,
              gender: babyGender || null,
              birth_date: babyBirthDate || null,
            }
          }
          return c
        })
        if (touched) {
          await supabase.from('beneficiaries').update({ children: updated }).eq('id', motherId)
        }
      }

      if (voucherWarning) {
        setSaveError(voucherWarning)
        setSaving(false)
        return
      }

      // 🔴 שינוי שמשפיע על השובר → נשאלת שאלה לפני שעוזבים את המסך.
      // ⚠️ wantsFoodCard זהה בשני הצדדים: הטופס הזה אינו נוגע בבחירת
      // ההטבות, ולכן אסור שייראה כאילו כרטיס המזון התווסף או בוטל.
      if (homeChanged) {
        const plan = planVoucherPrompt(
          { wantsFoodCard: false, wantsRecovery: !!initialRecoveryHome, recoveryHome: initialRecoveryHome || null },
          { wantsFoodCard: false, wantsRecovery: !!recoveryHome, recoveryHome: recoveryHome || null },
        )
        if (plan.shouldAsk) { setVoucherPlan(plan); setSaving(false); return }
      }

      router.push(`/admin/maternity/${id}`)
      router.refresh()
    } catch (e) {
      setSaveError(e instanceof Error && (e.message.startsWith('העלאת') || e.message.startsWith('פרטי היולדת')) ? e.message : 'שגיאה בשמירה — נסה שוב')
      setSaving(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center py-20 text-slate-400"><Loader2 size={20} className="animate-spin" /></div>
  }
  if (loadError) {
    return <div className="max-w-2xl bg-white rounded-xl border p-8 text-center text-red-500">{loadError}</div>
  }

  // ⚠️ הניווט קורה רק אחרי סגירת הדיאלוג — בין אם נשלח ובין אם לא.
  const finishAfterVouchers = () => {
    setVoucherPlan(null)
    router.push(`/admin/maternity/${id}`)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-5 max-w-2xl">
      {voucherPlan && (
        <SendVouchersDialog open aidId={id} plan={voucherPlan} onDone={finishAfterVouchers} />
      )}
      <div className="flex items-center gap-3">
        <Link href={`/admin/maternity/${id}`} className="text-slate-400 hover:text-slate-600"><ArrowRight size={20} /></Link>
        <div>
          <h1 className="text-xl font-bold text-slate-900">עריכת תיק יולדת</h1>
          <p className="text-sm text-slate-500">עדכון פרטי היולדת, התינוק והלידה</p>
        </div>
      </div>

      {motherId && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col gap-3">
          <h2 className="text-sm font-bold text-slate-800">פרטי היולדת</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {MOTHER_FIELDS.map(k => (
              <label key={k} className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-600">{MOTHER_LABELS[k]}</span>
                <input type={k === 'email' ? 'email' : k.startsWith('phone') ? 'tel' : 'text'} value={mother[k]}
                  dir={LTR_FIELDS.includes(k) ? 'ltr' : undefined}
                  onChange={e => setMother(m => ({ ...m, [k]: e.target.value }))}
                  className={`rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-navy-soft ${LTR_FIELDS.includes(k) ? 'text-left' : ''}`} />
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-400">נשמר בכרטסת המשפחה. השם נערך בכרטיס היולדת; ת&quot;ז וסדר הדורות — בכרטסת הצאצא.</p>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col gap-4">
        <h2 className="text-sm font-bold text-slate-800">פרטי הלידה</h2>
        {/* Baby name */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">
            {babySlots.length > 1 ? 'שמות התינוקות' : 'שם התינוק'} <span className="text-red-500">*</span>
          </label>
          {/* שדה לכל תינוק. בתאומים כל שדה נושא את ת"ז התינוק — בלעדיה
              אי אפשר לדעת איזה שם שייך למי. */}
          {babySlots.map((slot, i) => (
            <div key={i} className="flex flex-col gap-1">
              {babySlots.length > 1 && (
                <span className="text-[11px] font-semibold text-slate-400">{babyLabel(slot, i)}</span>
              )}
              <input type="text" value={babyNamePending ? '' : (babyNames[i] ?? '')}
                disabled={babyNamePending}
                placeholder={babyNamePending ? 'עדיין אין שם' : ''}
                onChange={e => {
                  setBabyNames(prev => prev.map((n, j) => (j === i ? e.target.value : n)))
                  clearErr('babyName')
                }}
                className={`rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-400 ${fieldErrors.babyName ? 'border-red-400 focus:ring-red-400' : 'border-slate-300 focus:ring-navy-soft'}`} />
            </div>
          ))}
          {/* כפתור "עדיין אין שם" — שומר את הדגל ולא טקסט בשדה */}
          <button type="button"
            onClick={() => { setBabyNamePending(v => !v); clearErr('babyName') }}
            className={`self-start inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
              babyNamePending ? 'bg-amber-500 border-amber-500 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}>
            {babyNamePending ? '✓ סומן: עדיין אין שם' : '⏳ עדיין אין שם'}
          </button>
          {fieldErrors.babyName && <p className="text-xs text-red-600">{fieldErrors.babyName}</p>}
        </div>

        {/* ID type + number */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">סוג מסמך תינוק <span className="text-red-500">*</span></label>
          <div className="flex gap-2">
            {(['id', 'passport'] as const).map(t => (
              <button key={t} onClick={() => { setBabyIdType(t); clearErr('babyIdNumber') }}
                className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${babyIdType === t ? 'bg-navy border-navy text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}>
                {t === 'id' ? 'תעודת זהות' : 'דרכון'}
              </button>
            ))}
          </div>
          <input type="text" value={babyIdNumber}
            onChange={e => { setBabyIdNumber(e.target.value); clearErr('babyIdNumber') }}
            className={`rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ltr-num text-left ${fieldErrors.babyIdNumber ? 'border-red-400 focus:ring-red-400' : 'border-slate-300 focus:ring-navy-soft'}`}
            dir="ltr" />
          {babyIdType === 'passport' && !fieldErrors.babyIdNumber && <p className="text-xs text-ink-soft">אם עדיין אין דרכון לתינוק — השאירו ריק.</p>}
          {fieldErrors.babyIdNumber && <p className="text-xs text-red-600">{fieldErrors.babyIdNumber}</p>}
        </div>

        {/* Gender */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">מין התינוק <span className="text-red-500">*</span></label>
          <div className="flex gap-2">
            {([['male', 'בן'], ['female', 'בת']] as const).map(([val, label]) => (
              <button key={val} onClick={() => { setBabyGender(val); clearErr('babyGender') }}
                className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${babyGender === val ? (val === 'male' ? 'bg-blue-600 border-blue-600 text-white' : 'bg-pink-500 border-pink-500 text-white') : `${fieldErrors.babyGender ? 'border-red-400' : 'border-slate-300'} text-slate-600 hover:bg-slate-50`}`}>
                {label}
              </button>
            ))}
          </div>
          {fieldErrors.babyGender && <p className="text-xs text-red-600">{fieldErrors.babyGender}</p>}
        </div>

        {/* Birth date */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">תאריך לידת התינוק <span className="text-red-500">*</span></label>
          <HebrewDatePicker value={babyBirthDate} onChange={iso => { setBabyBirthDate(iso); clearErr('babyBirthDate') }} maxToday />
          {fieldErrors.babyBirthDate && <p className="text-xs text-red-600">{fieldErrors.babyBirthDate}</p>}
          {babyBirthDate && (
            <div className="flex items-center gap-2 text-xs bg-sand text-navy-dark rounded-lg px-3 py-2 border border-gold-soft">
              <Baby size={13} /> 6 שבועות לאחר הלידה: <span className="font-bold mr-1">{sixWeeksEnd(babyBirthDate)}</span>
              {eligibilityExtended && <span className="mr-1 text-navy-soft">— הזכאות הוארכה ידנית (תאריך הסיום נשמר בנפרד)</span>}
            </div>
          )}
        </div>

        {/* Recovery home */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">בית החלמה <span className="text-red-500">*</span></label>
          <div className="flex flex-wrap gap-2">
            {recoveryHomes.map(h => (
              <button key={h} onClick={() => { setRecoveryHome(recoveryHome === h ? '' : h); clearErr('recoveryHome') }}
                className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${recoveryHome === h ? 'bg-navy border-navy text-white' : `${fieldErrors.recoveryHome ? 'border-red-400' : 'border-slate-300'} text-slate-600 hover:bg-slate-50`}`}>
                {h}
              </button>
            ))}
          </div>
          {fieldErrors.recoveryHome && <p className="text-xs text-red-600">{fieldErrors.recoveryHome}</p>}
        </div>

        {/* Birth certificate */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">אישור לידה (קובץ מצורף)</label>
          <input type="file" ref={fileRef} className="hidden" accept={UPLOAD_ACCEPT}
            onChange={e => setCertFile(e.target.files?.[0] ?? null)} />
          {certFile ? (
            <div className="flex items-center gap-2 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2 text-green-700">
              <Check size={14} />
              <span className="truncate flex-1">{certFile.name}</span>
              <button onClick={() => { setCertFile(null); if (fileRef.current) fileRef.current.value = '' }}
                className="text-slate-400 hover:text-red-500 flex-shrink-0"><X size={14} /></button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              {certUrl && (
                <button type="button" onClick={() => { openDocInNewTab(certUrl).catch(() => {}) }}
                  className="text-xs text-navy hover:underline">צפייה בקובץ הנוכחי</button>
              )}
              {certUrl && <DownloadDocButton url={certUrl} docType="אישור לידה" name={certUrl} variant="button" />}
              <button onClick={() => fileRef.current?.click()}
                className="flex items-center justify-center gap-2 border-2 border-dashed rounded-lg px-4 py-2.5 text-sm border-slate-300 text-slate-500 hover:border-gold hover:bg-sand hover:text-navy transition-colors">
                <Upload size={16} /> {certUrl ? 'החלפת הקובץ' : 'העלאת קובץ'}
              </button>
            </div>
          )}
          <p className="text-xs text-slate-400">{UPLOAD_HINT}</p>
        </div>
      </div>

      {saveError && (
        <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
          <AlertTriangle size={14} /> {saveError}
        </div>
      )}
      <div className="flex gap-3 justify-end">
        <Link href={`/admin/maternity/${id}`}
          className="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-600 hover:bg-slate-50 transition-colors">ביטול</Link>
        <button onClick={handleSave} disabled={saving}
          className="flex items-center gap-2 bg-navy hover:bg-navy-dark disabled:bg-line-strong text-white px-5 py-2 rounded-lg text-sm font-medium transition-colors">
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} שמירה
        </button>
      </div>
    </div>
  )
}
