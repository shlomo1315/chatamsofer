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
import { babiesOf, type AidNameFields } from '@/lib/babyNames'
import { babiesEditPatch, syncChildrenWithBabies, type EditBaby } from '@/lib/maternityBabiesEdit'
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

const emptyBaby = (): EditBaby => ({ name: '', idType: 'id', idNumber: '', gender: '' })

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
  // 🔴 17.12 (שלמה): לכל תינוק שם, מין, סוג מסמך ות"ז משלו; שני תינוקות = תאומים
  // (lib/maternityBabiesEdit). קודם מין ות"ז נערכו לתינוק הראשון בלבד.
  const [babies, setBabies] = useState<EditBaby[]>([emptyBaby()])
  // המספרים כפי שנטענו — כדי למצוא את הילד בכרטסת גם כשהמספר תוקן
  const [origIds, setOrigIds] = useState<string[]>([])
  const twins = babies.length > 1
  const setBaby = (i: number, patch: Partial<EditBaby>) => setBabies(list => list.map((b, k) => (k === i ? { ...b, ...patch } : b)))
  const [babyBirthDate, setBabyBirthDate] = useState('')
  const [recoveryHome, setRecoveryHome] = useState('')
  const [initialRecoveryHome, setInitialRecoveryHome] = useState('')
  // תוכנית שליחת השוברים — נקבעת בשמירה ופותחת את הדיאלוג. ראו
  // lib/maternityVoucherPrompt: המזכיר מחליט, לא המערכת.
  const [voucherPlan, setVoucherPlan] = useState<VoucherPromptPlan | null>(null)
  const [certUrl, setCertUrl] = useState<string | null>(null)
  const [certFile, setCertFile] = useState<File | null>(null)
  const [cert2Url, setCert2Url] = useState<string | null>(null)
  const [cert2File, setCert2File] = useState<File | null>(null)
  const file2Ref = useRef<HTMLInputElement>(null)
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
        const loaded: EditBaby[] = babiesOf(data as AidNameFields).map(b => ({
          name: b.name ?? '',
          idType: b.id_type === 'passport' ? 'passport' : 'id',
          idNumber: b.id_number ?? '',
          gender: b.gender === 'male' || b.gender === 'female' ? b.gender : '',
        }))
        if (data.is_twins && loaded.length < 2) loaded.push(emptyBaby())
        setBabies(loaded.length ? loaded : [emptyBaby()])
        setOrigIds(loaded.map(b => b.idNumber))
        setBabyBirthDate(data.birth_date ?? '')
        setRecoveryHome(data.recovery_home ?? '')
        // ⚠️ נשמר כדי לזהות שינוי בשמירה — שינוי בית החלמה חייב לעבור
        // בנתיב הייעודי ששולח שובר מעודכן. ראו handleSave.
        setInitialRecoveryHome(data.recovery_home ?? '')
        setCertUrl(data.birth_certificate_url ?? null)
        setCert2Url((data as { birth_certificate_url_2?: string | null }).birth_certificate_url_2 ?? null)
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

  const clearErr = (key: string) => setFieldErrors(p => {
    if (!p[key]) return p
    const next = { ...p }; delete next[key]; return next
  })

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {}
    babies.forEach((b, i) => {
      if (!b.name.trim() && !babyNamePending) e[`babyName${i}`] = 'שם תינוק חובה (או סמנו "עדיין אין שם")'
      // ⚠️ דרכון — מותר ריק: לנולד של משפחה זרה עדיין אין דרכון בזמן הלידה.
      if (!b.idNumber.trim()) { if (b.idType === 'id') e[`babyId${i}`] = 'מספר תעודת זהות תינוק חובה' }
      else if (/[֐-׿]/.test(b.idNumber)) e[`babyId${i}`] = 'מספר מסמך לא יכול להכיל אותיות עבריות. אם אין עדיין דרכון — השאירו ריק'
      else if (b.idType === 'id' && !validateIsraeliId(b.idNumber)) e[`babyId${i}`] = 'תעודת זהות ישראלית לא תקינה'
      if (!b.gender) e[`babyGender${i}`] = 'יש לבחור מין תינוק'
    })
    if (twins && babies[0].idNumber.trim() && babies[0].idNumber.replace(/\D/g, '') === babies[1].idNumber.replace(/\D/g, '')) {
      e.babyId1 = 'לשני התאומים אותו מספר מסמך'
    }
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

      // אישור לידה שני — רק בתאומים (כמו בטופס היולדת)
      let newCert2Url = cert2Url ?? undefined
      if (twins && cert2File && motherId) {
        const fd = new FormData()
        fd.append('file', cert2File); fd.append('beneficiaryId', motherId)
        const res = await fetch('/api/admin/maternity/birth-certificate', { method: 'POST', body: fd })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json.url) throw new Error(`העלאת אישור הלידה השני נכשלה: ${json.error || res.status}`)
        newCert2Url = json.url
      }

      const sixEnd = addWeeks(new Date(babyBirthDate), 6).toISOString().split('T')[0]

      const updatePayload: Record<string, unknown> = {
        birth_date: babyBirthDate,
        // 🔴 17.12: שמות, מין, ת"ז וסוג מסמך לכל תינוק + is_twins, במערך ובשדות הסקלריים
        // (= התינוק הראשון) יחד — כך כל המסכים קוראים אותו דבר. lib/maternityBabiesEdit.
        ...babiesEditPatch(babies, babyNamePending),
        birth_certificate_url: newCertUrl ?? null,
        birth_certificate_url_2: twins ? (newCert2Url ?? null) : null,
        // 🔴 recovery_home *אינו* נכתב כאן. כתיבה ישירה עקפה את
        // /api/admin/maternity/recovery-home — הנתיב היחיד ששולח את שובר
        // ההבראה המעודכן וגם רושם ביומן הפעילות. ראו הקריאה אחרי ה-update.
      }
      // אם הזכאות הוארכה ידנית — שומרים על תאריך הסיום הידני ולא דורסים אותו.
      if (!eligibilityExtended) updatePayload.six_weeks_end = sixEnd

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

      // סנכרון התינוקות לרשימת הילדים בכרטסת המשפחה (שומר על סטטוס הלידה הקיים).
      // תאום שני שנוסף עכשיו — נוסף לכרטסת, כמו בפתיחת לידה.
      if (motherId) {
        const synced = syncChildrenWithBabies(children, id, babies, origIds, babyBirthDate, babyNamePending)
        if (synced.touched) {
          await supabase.from('beneficiaries')
            .update({ children: synced.children, children_count: synced.children.length }).eq('id', motherId)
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
        {/* 🔴 17.12: סוג הלידה — רגילה / תאומים */}
        <div className="flex flex-col gap-2">
          <label className="text-xs font-medium text-slate-600">סוג הלידה</label>
          <div className="flex gap-2">
            {([[false, 'לידה רגילה'], [true, 'תאומים']] as const).map(([v, l]) => (
              <button key={l} type="button"
                onClick={() => setBabies(list => (v ? (list.length > 1 ? list : [...list, emptyBaby()]) : list.slice(0, 1)))}
                className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${twins === v ? 'bg-navy border-navy text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}>
                {l}
              </button>
            ))}
          </div>
          {!twins && origIds.length > 1 && (
            <p className="text-xs text-amber-700">התינוק השני נשאר ברשימת הילדים בכרטסת המשפחה. אם נרשם בטעות — מוחקים אותו שם.</p>
          )}
        </div>

        {/* "עדיין אין שם" — שומר את הדגל ולא טקסט בשדה */}
        <button type="button"
          onClick={() => { setBabyNamePending(v => !v); setFieldErrors({}) }}
          className={`self-start inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
            babyNamePending ? 'bg-amber-500 border-amber-500 text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'
          }`}>
          {babyNamePending ? '✓ סומן: עדיין אין שם' : '⏳ עדיין אין שם'}
        </button>

        {babies.map((b, i) => (
          <div key={i} className={`flex flex-col gap-3 ${twins ? 'rounded-xl border border-slate-200 p-4' : ''}`}>
            {twins && <h3 className="text-sm font-bold text-slate-800">{i === 0 ? 'תינוק ראשון' : i === 1 ? 'תינוק שני' : `תינוק ${i + 1}`}</h3>}

            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-slate-600">שם התינוק <span className="text-red-500">*</span></label>
              <input type="text" value={babyNamePending ? '' : b.name} disabled={babyNamePending}
                placeholder={babyNamePending ? 'עדיין אין שם' : ''}
                onChange={e => { setBaby(i, { name: e.target.value }); clearErr(`babyName${i}`) }}
                className={`rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-400 ${fieldErrors[`babyName${i}`] ? 'border-red-400 focus:ring-red-400' : 'border-slate-300 focus:ring-navy-soft'}`} />
              {fieldErrors[`babyName${i}`] && <p className="text-xs text-red-600">{fieldErrors[`babyName${i}`]}</p>}
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-slate-600">סוג מסמך ומספר <span className="text-red-500">*</span></label>
              <div className="flex gap-2">
                {(['id', 'passport'] as const).map(t => (
                  <button key={t} type="button" onClick={() => { setBaby(i, { idType: t }); clearErr(`babyId${i}`) }}
                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${b.idType === t ? 'bg-navy border-navy text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50'}`}>
                    {t === 'id' ? 'תעודת זהות' : 'דרכון'}
                  </button>
                ))}
              </div>
              <input type="text" value={b.idNumber} dir="ltr"
                onChange={e => { setBaby(i, { idNumber: e.target.value }); clearErr(`babyId${i}`) }}
                className={`rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ltr-num text-left ${fieldErrors[`babyId${i}`] ? 'border-red-400 focus:ring-red-400' : 'border-slate-300 focus:ring-navy-soft'}`} />
              {b.idType === 'passport' && !fieldErrors[`babyId${i}`] && <p className="text-xs text-ink-soft">אם עדיין אין דרכון לתינוק — השאירו ריק.</p>}
              {fieldErrors[`babyId${i}`] && <p className="text-xs text-red-600">{fieldErrors[`babyId${i}`]}</p>}
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-slate-600">מין התינוק <span className="text-red-500">*</span></label>
              <div className="flex gap-2">
                {([['male', 'בן'], ['female', 'בת']] as const).map(([val, label]) => (
                  <button key={val} type="button" onClick={() => { setBaby(i, { gender: val }); clearErr(`babyGender${i}`) }}
                    className={`flex-1 py-2 rounded-lg border text-sm font-medium transition-colors ${b.gender === val ? (val === 'male' ? 'bg-blue-600 border-blue-600 text-white' : 'bg-pink-500 border-pink-500 text-white') : `${fieldErrors[`babyGender${i}`] ? 'border-red-400' : 'border-slate-300'} text-slate-600 hover:bg-slate-50`}`}>
                    {label}
                  </button>
                ))}
              </div>
              {fieldErrors[`babyGender${i}`] && <p className="text-xs text-red-600">{fieldErrors[`babyGender${i}`]}</p>}
            </div>
          </div>
        ))}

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

        {/* אישור לידה שני — רק בתאומים */}
        {twins && (
          <div className="flex flex-col gap-2">
            <label className="text-xs font-medium text-slate-600">אישור לידה — תינוק שני</label>
            <input type="file" ref={file2Ref} className="hidden" accept={UPLOAD_ACCEPT}
              onChange={e => setCert2File(e.target.files?.[0] ?? null)} />
            {cert2File ? (
              <div className="flex items-center gap-2 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2 text-green-700">
                <Check size={14} />
                <span className="truncate flex-1">{cert2File.name}</span>
                <button type="button" onClick={() => { setCert2File(null); if (file2Ref.current) file2Ref.current.value = '' }}
                  className="text-slate-400 hover:text-red-500 flex-shrink-0"><X size={14} /></button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                {cert2Url && (
                  <button type="button" onClick={() => { openDocInNewTab(cert2Url).catch(() => {}) }}
                    className="text-xs text-navy hover:underline">צפייה בקובץ הנוכחי</button>
                )}
                <button type="button" onClick={() => file2Ref.current?.click()}
                  className="flex items-center justify-center gap-2 border-2 border-dashed rounded-lg px-4 py-2.5 text-sm border-slate-300 text-slate-500 hover:border-gold hover:bg-sand hover:text-navy transition-colors">
                  <Upload size={16} /> {cert2Url ? 'החלפת הקובץ' : 'העלאת קובץ'}
                </button>
              </div>
            )}
          </div>
        )}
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
