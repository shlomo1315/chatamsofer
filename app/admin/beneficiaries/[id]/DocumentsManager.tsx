'use client'
import { groupByDept, type UnifiedDoc } from '@/lib/beneficiaryAllDocuments'
import PdfCanvasView from '@/components/ui/PdfCanvasView'
import { babyNameLabel } from '@/lib/babyNames'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Paperclip, Upload, Trash2, Loader2, FileText, ExternalLink, Image as ImageIcon, Download, AlertTriangle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { docDownloadName } from '@/lib/docUrl'
import { downloadDocViaData, releaseDoc } from '@/lib/docBlob'
import SafeDocImage from '@/components/ui/SafeDocImage'
import { ViewDocButton } from '@/components/ui/DocViewer'
import { useDocTypes } from '@/lib/useDocTypes'
import { docNameMismatch } from '@/lib/docNameMismatch'
import { UPLOAD_ACCEPT, UPLOAD_HINT } from '@/lib/uploads'
import { useToast } from '@/components/ui/Toast'
import { useConfirm } from '@/components/ui/ConfirmDialog'

const BUCKET = 'documents'

/** מסמך מאוחד מהשרת, עם סוג המסמך המקורי כשהוא שורה בטבלת documents. */
type AllDoc = UnifiedDoc & { docType?: string }

const formatUploaded = (raw: string | null, approx?: boolean) => {
  if (!raw) return 'תאריך העלאה לא נשמר'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return 'תאריך העלאה לא נשמר'
  const date = d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' })
  // ⚠️ במקורות שאינם שומרים תאריך לקובץ עצמו מוצג תאריך ההגשה, ומסומן ככזה.
  if (approx) return `תאריך ההגשה · ${date}`
  return `${date} · ${d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`
}

/**
 * האם זה מסמך אישור לידה.
 *
 * ⚠️ בדיקה על שני המפתחים: המערכת השתמשה ב-birth_cert ובגרסאות
 * ותיקות גם ב-birth_certificate, ובדיקה על אחד בלבד הייתה מפספסת
 * בשקט את המסמכים הישנים.
 */
const isBirthDoc = (t?: string | null) => !!t && /^birth_cert/i.test(t)

/** תאריך הלידה בלבד — בלי שעה, שאינה מעניינת כאן. */
const formatBirth = (raw: string) => {
  try {
    return new Date(raw).toLocaleDateString('he-IL', {
      day: '2-digit', month: '2-digit', year: 'numeric',
    })
  } catch { return '' }
}

const isImage = (name?: string | null) => !!name && /\.(png|jpe?g|gif|webp|bmp|heic)$/i.test(name)
const isPdf = (name?: string | null) => !!name && /\.pdf$/i.test(name)

export default function DocumentsManager({ beneficiaryId, beneficiaryName }: { beneficiaryId: string; beneficiaryName?: string }) {
  const supabase = createClient()
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const { docTypes: DOC_TYPES, label: typeLabel } = useDocTypes()

  // התווית של מסמך מטבלת documents נקבעת לפי סוגי המסמכים המותאמים של המערכת.
  const labelOf = useCallback(
    (doc: AllDoc): string => (doc.docType ? typeLabel(doc.docType) : doc.label),
    [typeLabel],
  )
  // שם ההורדה: "סוג המסמך + שם ומשפחת המוטב" עם הסיומת המקורית של הקובץ.
  // למשל: "תעודת זהות משה כהן.pdf". כך הקובץ יורד עם שם משמעותי ובפורמט הנכון.
  const downloadName = useCallback(
    (doc: AllDoc): string => docDownloadName(labelOf(doc), beneficiaryName, doc.name),
    [labelOf, beneficiaryName],
  )
  const fileRef = useRef<HTMLInputElement>(null)
  const [docs, setDocs] = useState<AllDoc[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [docType, setDocType] = useState('id_husband')
  const [error, setError] = useState('')
  // אזהרת סתירה בין שם הקובץ לסוג שנבחר — מוצגת אחרי ההעלאה, לא חוסמת.
  const [mismatch, setMismatch] = useState('')

  // 🔴 שם התינוק ותאריך הלידה, לתצוגה על כרטיס אישור הלידה.
  //
  // ⚠️ המסמכים אינם מקושרים לילד (אין child_id בטבלת documents), ולכן
  // אי אפשר לדעת *לאיזה* ילד שייך אישור מסוים כשיש כמה. לכן מוצגים
  // כל תיקי הלידה של המשפחה — "אישור לידה" בלי שם הוא בדיוק המצב
  // שבו המזכירה נאלצת לפתוח את הקובץ כדי לדעת על מי מדובר.
  const [births, setBirths] = useState<{ name: string; date: string | null }[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    // 🔴 כל המסמכים מכל המחלקות (יולדות, סיוע, הלוואות, תיק), לא רק טבלת documents.
    try {
      const res = await fetch(`/api/admin/beneficiaries/${beneficiaryId}/all-documents`, { cache: 'no-store' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setDocs(j.docs ?? [])
      setWarnings(j.warnings ?? [])
      setError('')
    } catch (err: unknown) {
      setError(`שגיאה בטעינת המסמכים: ${err instanceof Error ? err.message : String(err)}`)
    }
    setLoading(false)
  }, [beneficiaryId])

  // ⚠️ שליפה נפרדת ולא join: documents אינה מקושרת ל-maternity_aids
  // בשום מפתח, והחיבור היחיד הוא המוטב עצמו.
  useEffect(() => {
    let alive = true
    void (async () => {
      const { data } = await supabase
        .from('maternity_aids')
        .select('baby_name, baby_name_pending, babies, birth_date')
        .eq('beneficiary_id', beneficiaryId)
        .order('birth_date', { ascending: false })
      if (!alive || !data) return
      setBirths(data.map(a => {
        const label = babyNameLabel(a as Parameters<typeof babyNameLabel>[0])
        return {
          // ⚠️ "—" מוחלף בטקסט מפורש: מקף על כרטיס מסמך נראה כתקלה.
          name: label.missing ? 'ללא שם' : label.text,
          date: (a as { birth_date?: string | null }).birth_date ?? null,
        }
      }))
    })()
    return () => { alive = false }
  }, [supabase, beneficiaryId])

  useEffect(() => { load() }, [load])

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    setError('')
    // ⚠️ אזהרה ולא חסימה: שם קובץ אינו ראיה על תוכנו, וקובץ מאוחד
    // ("תעודות זהות משפחה.pdf") לגיטימי תחת כל תווית. חסימה הייתה עוצרת
    // העלאות תקינות. ראו lib/docNameMismatch.
    const warns = Array.from(files)
      .map(f => docNameMismatch(f.name, docType))
      .filter((w): w is string => !!w)
    setMismatch(warns[0] ?? '')
    try {
      for (const file of Array.from(files)) {
        // ⚠️ העלאה דרך השרת: העלאה ישירה מהדפדפן נחסמה ב-RLS.
        const fd = new FormData()
        fd.append('file', file)
        fd.append('beneficiaryId', String(beneficiaryId))
        fd.append('docType', docType)
        const res = await fetch('/api/admin/beneficiaries/upload-document', { method: 'POST', body: fd })
        if (!res.ok) {
          const j = await res.json().catch(() => ({}))
          throw new Error(j.error || `HTTP ${res.status}`)
        }
      }
      await load()
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg.includes('Bucket not found')
        ? 'דלי האחסון "documents" לא קיים. צור אותו ב-Supabase (ראה הוראות).'
        : `שגיאה בהעלאה: ${msg}`)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  // מחיקה אפשרית רק למסמך שהוא שורה בטבלת documents (documentId). מסמכי הגשות
  // (בית החלמה, סיוע, הלוואות) נשארים בכרטיס תמיד, גם אחרי שההגשה נסגרה.
  const handleDelete = async (doc: AllDoc) => {
    if (!doc.documentId) return
    if (!(await confirm({ title: 'מחיקת קובץ', message: `למחוק את הקובץ "${doc.name || ''}"?`, confirmLabel: 'מחיקה', danger: true }))) return
    try {
      // Try to remove the underlying storage object (path = everything after the bucket segment)
      if (doc.url) {
        const marker = `/${BUCKET}/`
        const idx = doc.url.indexOf(marker)
        if (idx !== -1) {
          const path = decodeURIComponent(doc.url.slice(idx + marker.length))
          // 🔴 קובץ שתיק לידה מצביע עליו (אישור לידה) — מוחקים רק את השורה ברשימה,
          // לא את הקובץ. אחרת אישור הלידה בתיק נשבר לצמיתות (28 תיקים, 22.11.2026).
          // ⚠️ שתי שאילתות eq ולא .or() עם הכתובת בתוך המחרוזת — הזרקה ל-.or() כבר נמצאה בעבר.
          const [r1, r2] = await Promise.all([
            // לפי נתיב הקובץ ולא הכתובת המלאה: בתיקים ישנים הכתובת היא של השרת הקודם.
            // ⚠️ "_" ב-like הוא תו כללי — במקרה הגרוע הקובץ לא יימחק, וזה הכיוון הבטוח.
            supabase.from('maternity_aids').select('id').like('birth_certificate_url', `%${path}`).limit(1),
            supabase.from('maternity_aids').select('id').like('birth_certificate_url_2', `%${path}`).limit(1),
          ])
          if (!r1.data?.length && !r2.data?.length) await supabase.storage.from(BUCKET).remove([path])
        }
      }
      await supabase.from('documents').delete().eq('id', doc.documentId)
      // שחרור העותק המקומי מהמטמון — אחרת קובץ שהועלה מחדש לאותו נתיב
      // ימשיך להציג את התמונה הישנה עד רענון הדף.
      if (doc.url) releaseDoc(doc.url)
      await load()
    } catch (err: unknown) {
      toast.error(`שגיאה במחיקה: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 🔴 קיבוץ לפי מחלקה ובתוכה לפי הגשה (lib/beneficiaryAllDocuments).
  // גלריה לכל הגשה: אפשר לעבור בחלונית בין המסמכים של אותה הגשה.
  const deptGroups = groupByDept(docs)
  const galleryOf = (list: AllDoc[]) => list.map(d => ({ url: d.url, name: d.name }))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Paperclip size={16} className="text-navy-soft" />
        <h2 className="text-xs font-semibold text-slate-500 uppercase">קבצים מצורפים</h2>
        <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{docs.length}</span>
      </div>

      {/* Upload bar */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
        <select
          value={docType}
          onChange={(e) => setDocType(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold"
        >
          {DOC_TYPES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        <input
          ref={fileRef}
          type="file"
          accept={UPLOAD_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="inline-flex items-center gap-1.5 text-sm bg-navy hover:bg-navy-dark disabled:bg-gold text-white px-3 py-1.5 rounded-lg transition-colors"
        >
          {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          העלה צילום
        </button>
        <span className="text-xs text-slate-400 w-full">{UPLOAD_HINT}</span>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}
      {warnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
          <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 leading-relaxed flex-1">
            חלק מהמקורות לא נטענו, ולכן ייתכן שחסרים מסמכים: {warnings.join(' · ')}
          </p>
        </div>
      )}
      {mismatch && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
          <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 leading-relaxed flex-1">{mismatch}</p>
          <button onClick={() => setMismatch('')} className="text-xs font-bold text-amber-700 hover:text-amber-900">סגירה</button>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="flex items-center gap-2 text-slate-400 text-sm py-4 justify-center">
          <Loader2 size={16} className="animate-spin" /> טוען קבצים...
        </div>
      ) : docs.length === 0 ? (
        <p className="text-sm text-slate-400 text-center py-4">אין קבצים מצורפים עדיין.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {deptGroups.map(g => (
            <section key={g.dept} className="flex flex-col gap-3">
              <div className="flex items-center gap-2 border-b border-slate-200 pb-1.5">
                <h3 className="text-sm font-bold text-navy-dark">{g.label}</h3>
                <span className="text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">{g.count}</span>
              </div>
              {g.submissions.map(s => (
                <div key={s.submission} className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-slate-600">{s.submission}</p>
                  {/* 🔴 כרטיס לכל קובץ, עם תווית המסמך, מחלקה והגשה ומועד העלאה.
                      ⚠️ הקבצים אינם ממוזגים פיזית: זו תצוגה בלבד. */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {s.docs.map((doc, i) => {
                      const d = doc as AllDoc
                      const gallery = galleryOf(s.docs as AllDoc[])
                      return (
                        <div key={d.key} className="group relative border border-slate-200 rounded-xl overflow-hidden bg-white">
                          {/* PDF מוצג על canvas (PdfCanvasView) ולכן נטפרי אינה חוסמת אותו. */}
                          {isImage(d.name) ? (
                            <ViewDocButton url={d.url} className="block" gallery={gallery} index={i}>
                              <SafeDocImage path={d.url} name={d.name} className="w-full h-28 object-cover" />
                            </ViewDocButton>
                          ) : isPdf(d.name) ? (
                            <ViewDocButton url={d.url} className="block" gallery={gallery} index={i}>
                              <div className="w-full h-28 overflow-hidden bg-slate-50">
                                <PdfCanvasView url={d.url} name={d.name} maxPages={1} cover className="w-full h-full" />
                              </div>
                            </ViewDocButton>
                          ) : (
                            <ViewDocButton url={d.url} className="block" gallery={gallery} index={i}>
                              <div className="w-full h-28 flex items-center justify-center bg-slate-50 text-slate-300">
                                {isImage(d.name) ? <ImageIcon size={28} /> : <FileText size={28} />}
                              </div>
                            </ViewDocButton>
                          )}
                          <div className="p-2">
                            <p className="text-[11px] font-medium text-navy-dark bg-sand inline-block px-1.5 py-0.5 rounded">
                              {labelOf(d)}
                            </p>
                            {d.addedInInquiry && (
                              <p className="text-[10px] font-semibold text-amber-700 mt-0.5">הושלם בבירור</p>
                            )}
                            {/* 🔴 שם התינוק ותאריך הלידה על אישור הלידה מטבלת documents.
                                ⚠️ בלעדיהם "אישור לידה" אינו אומר על *מי* מדובר. */}
                            {isBirthDoc(d.docType) && births.length > 0 && (
                              <p className="mt-1 flex flex-wrap gap-x-1.5 gap-y-0.5 text-[10.5px] font-semibold text-emerald-700">
                                {births.map((b, bi) => (
                                  <span key={bi} className="rounded bg-emerald-50 px-1.5 py-0.5">
                                    {b.name}{b.date ? ` · ${formatBirth(b.date)}` : ''}
                                  </span>
                                ))}
                              </p>
                            )}
                            <p className="text-[10px] text-slate-400 mt-0.5">{formatUploaded(d.uploadedAt, d.dateApprox)}</p>
                          </div>
                          <div className="absolute top-1.5 left-1.5 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                            <ViewDocButton
                              url={d.url}
                              className="p-1.5 rounded-lg bg-white/90 text-slate-600 hover:text-navy shadow-sm"
                            >
                              <ExternalLink size={13} />
                            </ViewDocButton>
                            <button
                              type="button"
                              onClick={() => { downloadDocViaData(d.url, downloadName(d)).catch(e => toast.error(e?.message || 'שגיאה בהורדה')) }}
                              className="p-1.5 rounded-lg bg-white/90 text-slate-600 hover:text-emerald-600 shadow-sm"
                              title="הורדה למחשב"
                            >
                              <Download size={13} />
                            </button>
                            {d.documentId && (
                              <button
                                onClick={() => handleDelete(d)}
                                className="p-1.5 rounded-lg bg-white/90 text-red-500 hover:bg-red-50 shadow-sm"
                                title="מחק"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
      {confirmDialog}
    </div>
  )
}
