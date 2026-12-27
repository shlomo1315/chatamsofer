'use client'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { parseTesters, timeAgo } from '@/lib/shas/admin'
import type { ShasSettings } from '@/lib/shas/data'
import { api, type AdminLearner, type ShasEvent } from './types'

const CLOSED_EXPLAIN = 'סגור = רק הבודקים ברשימה שומעים את חלוקת הש"ס בטלפון ויכולים להירשם בנדרים'

const BOX = 'rounded-xl border border-line bg-white px-5 py-4'
const H3 = 'mb-1 flex items-center gap-2 text-[15px] font-extrabold text-navy'
const P = 'mb-3 text-sm text-ink-soft'

// לשונית "ערוצים והגדרות": פתיחה לציבור ובודקים, ניקוי רישומי ניסיון, ומצב הקו הטלפוני ונדרים (מהיומן).
export default function ShasSettingsTab({ settings, canEdit, onChanged, events, learners }: {
  settings: ShasSettings
  canEdit: boolean
  onChanged: () => Promise<void>
  events: ShasEvent[]
  learners: AdminLearner[]
}) {
  const toast = useToast()
  const [testersText, setTestersText] = useState(settings.testers.join('\n'))
  const [savingTesters, setSavingTesters] = useState(false)
  const [testersError, setTestersError] = useState<string | null>(null)
  const [confirmToggle, setConfirmToggle] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [testCount, setTestCount] = useState<{ learners: number; commitments: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const loadCount = useCallback(async () => {
    try { setTestCount(await api('/api/admin/shas/test-data')) } catch { setTestCount(null) }
  }, [])
  // טעינת המונה מה-API (אסינכרונית)
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadCount() }, [loadCount])

  async function save(next: { open: boolean; testers: string }) {
    await api('/api/admin/shas/settings', { method: 'POST', body: JSON.stringify(next) })
    await onChanged()
  }

  async function toggle() {
    setToggling(true)
    try {
      await save({ open: !settings.open, testers: settings.testers.join('\n') })
      toast.success(settings.open ? 'חלוקת הש"ס נסגרה לציבור' : 'חלוקת הש"ס נפתחה לציבור')
      setConfirmToggle(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'השמירה נכשלה')
    } finally {
      setToggling(false)
    }
  }

  async function saveTesters() {
    setTestersError(null)
    const { testers, invalid } = parseTesters(testersText)
    if (invalid.length) { setTestersError(`לא ת"ז ולא טלפון: ${invalid.slice(0, 5).join(', ')}`); return }
    setSavingTesters(true)
    try {
      await save({ open: settings.open, testers: testers.join('\n') })
      setTestersText(testers.join('\n'))
      toast.success(`רשימת הבודקים נשמרה (${testers.length})`)
    } catch (e) {
      setTestersError(e instanceof Error ? e.message : 'השמירה נכשלה')
    } finally {
      setSavingTesters(false)
    }
  }

  async function deleteTestData() {
    setDeleting(true)
    try {
      const r = await api<{ deleted: number }>('/api/admin/shas/test-data', { method: 'DELETE' })
      toast.success(`נמחקו ${r.deleted} לומדי ניסיון`)
      setConfirmDelete(false)
      await Promise.all([onChanged(), loadCount()])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'המחיקה נכשלה')
    } finally {
      setDeleting(false)
    }
  }

  const savedText = settings.testers.join('\n')

  const today = new Date().toDateString()
  const isToday = (e: ShasEvent) => new Date(e.created_at).toDateString() === today
  const phoneEv = events.filter((e) => e.source === 'phone')
  const nedEv = events.filter((e) => e.source === 'nedarim')
  const lastCall = phoneEv.find((e) => e.kind === 'call')
  const callsToday = phoneEv.filter((e) => e.kind === 'call' && isToday(e)).length
  const phoneRegToday = phoneEv.filter((e) => e.kind === 'registered' && isToday(e)).length
  const phoneTookToday = phoneEv.filter((e) => e.kind === 'took' && isToday(e)).length
  const loginsToday = nedEv.filter((e) => e.kind === 'login' && isToday(e))
  const loginFails = loginsToday.filter((e) => e.details?.ok !== true).length
  const nedLearners = learners.filter((l) => l.complete && l.source === 'nedarim').length

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className={BOX}>
        <h2 className={H3}>פתיחה לציבור</h2>
        <p className={P}>כל עוד סגור, רק הבודקים ברשימה יכולים להירשם, בטלפון ובנדרים. הלוח והנתונים כאן גלויים תמיד.</p>
        <div className="flex items-center justify-between gap-4 border-t border-[#F3EEE2] py-3.5">
          <div>
            <b className="text-ink">פתוח לציבור</b>
            <p className="text-xs text-ink-faint">כרגע: {settings.open ? 'פתוח לכולם' : 'סגור, מצב ניסיון'}</p>
          </div>
          <button type="button" role="switch" aria-checked={settings.open} aria-label="פתוח לציבור" disabled={!canEdit}
            onClick={() => setConfirmToggle(true)}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${settings.open ? 'bg-[#2F6B4F]' : 'bg-line-strong'}`}>
            <span className={`absolute top-[3px] h-[18px] w-[18px] rounded-full bg-white transition-all ${settings.open ? 'right-[23px]' : 'right-[3px]'}`} />
          </button>
        </div>
        <label htmlFor="shas-testers" className="mb-1 block text-xs font-bold text-ink-soft">{'בודקים (ת"ז או טלפון, שורה לכל אחד)'}</label>
        <textarea id="shas-testers" rows={4} dir="ltr" value={testersText} onChange={(e) => setTestersText(e.target.value)} disabled={!canEdit}
          className="w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-right font-mono text-sm text-ink focus:border-navy focus:outline-none disabled:bg-sand" />
        {testersError && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{testersError}</p>}
        {canEdit && (
          <button type="button" onClick={saveTesters} disabled={savingTesters || testersText.trim() === savedText}
            className="mt-2.5 inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-soft disabled:opacity-50">
            {savingTesters && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} שמירה
          </button>
        )}
      </section>

      <section className={BOX}>
        <h2 className={H3}>ניקוי לפני פתיחה</h2>
        <p className={P}>{'רישומים שנעשו בזמן מצב הניסיון מסומנים "ניסיון". לפני הפתיחה מוחקים אותם, כדי שהדפים יחזרו להיות פנויים.'}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-soft">נרשמי ניסיון</dt><dd className="font-bold tabular-nums">{testCount ? testCount.learners : '…'}</dd>
          <dt className="text-ink-soft">לימודים שלהם</dt><dd className="font-bold tabular-nums">{testCount ? testCount.commitments : '…'}</dd>
        </dl>
        {canEdit && (
          <button type="button" onClick={() => setConfirmDelete(true)} disabled={!testCount || testCount.learners === 0}
            className="mt-3.5 inline-flex items-center gap-2 rounded-lg border border-[#EBC7C7] bg-white px-4 py-2 text-sm font-bold text-[#9B2C2C] hover:bg-[#FBEAEA] disabled:opacity-50">
            <Trash2 className="h-4 w-4" aria-hidden /> מחיקת רישומי הניסיון
          </button>
        )}
      </section>

      <section className={BOX}>
        <h2 className={H3}><span className="rounded-full border border-[#D3DEF0] bg-[#EAF0FA] px-2.5 py-0.5 text-xs font-bold text-[#25406E]">טלפון</span> הקו הטלפוני</h2>
        <p className={P}>מערכת טכנוליין נפרדת (קו הקוויטלאך) · מקש 2</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-soft">מי שומע את מקש 2</dt><dd className="font-bold">{settings.open ? 'כל המתקשרים' : 'הבודקים בלבד'}</dd>
          <dt className="text-ink-soft">שיחה אחרונה</dt><dd className="font-bold">{lastCall ? timeAgo(lastCall.created_at) : 'אין שיחות ב-30 הימים האחרונים'}</dd>
          <dt className="text-ink-soft">שיחות היום</dt><dd className="font-bold tabular-nums">{callsToday} · {phoneRegToday} מילאו פרטים · {phoneTookToday} קיבלו דפים</dd>
        </dl>
      </section>

      <section className={BOX}>
        <h2 className={H3}><span className="rounded-full border border-[#E9D9AE] bg-gold-soft px-2.5 py-0.5 text-xs font-bold text-[#6E4F10]">נדרים</span> טופס נדרים פלוס</h2>
        <p className={P}>נדרים בונים את הטופס, אנחנו מספקים את השרת · מפרט גרסה 2 (כניסה בת״ז וטלפון)</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-soft">מצב</dt>
          <dd>{nedEv.length || nedLearners
            ? <span className="rounded-full border border-[#CFE2D4] bg-[#E8F1EA] px-2.5 py-0.5 text-xs font-bold text-[#2F6B4F]">● פעיל</span>
            : <span className="rounded-full border border-[#EED9A8] bg-[#FBF0D6] px-2.5 py-0.5 text-xs font-bold text-[#8A5A00]">● ממתין לבניית הטופס</span>}</dd>
          <dt className="text-ink-soft">פעולה אחרונה</dt><dd className="font-bold">{nedEv[0] ? timeAgo(nedEv[0].created_at) : 'עדיין אין'}</dd>
          <dt className="text-ink-soft">כניסות היום</dt><dd className="font-bold tabular-nums">{loginsToday.length} · כושלות {loginFails}</dd>
          <dt className="text-ink-soft">נרשמו בנדרים</dt><dd className="font-bold tabular-nums">{nedLearners.toLocaleString('he-IL')}</dd>
        </dl>
      </section>

      <ConfirmDialog open={confirmToggle} title={settings.open ? 'סגירה לציבור' : 'פתיחה לציבור'}
        confirmLabel={toggling ? 'שומר…' : settings.open ? 'סגירה' : 'פתיחה'} cancelLabel="חזרה" danger={settings.open}
        message={settings.open
          ? <>{CLOSED_EXPLAIN}.<br />מתקשרים אחרים לא ישמעו את השלוחה, ונרשמים חדשים בנדרים ייחסמו.</>
          : <>{'מעכשיו כל מתקשר ישמע את חלוקת הש"ס בטלפון, וכל אחד יוכל להירשם בנדרים.'}<br />{CLOSED_EXPLAIN}.</>}
        onConfirm={() => { if (!toggling) void toggle() }} onCancel={() => setConfirmToggle(false)} />

      <ConfirmDialog open={confirmDelete} danger title="מחיקת נתוני ניסיון" confirmLabel={deleting ? 'מוחק…' : 'מחיקה'} cancelLabel="חזרה"
        message={testCount ? <>יימחקו <b>{testCount.learners}</b> לומדי ניסיון ו-<b>{testCount.commitments}</b> התחייבויות שלהם, כולל ההקלטות. אי אפשר לשחזר.</> : ''}
        onConfirm={() => { if (!deleting) void deleteTestData() }} onCancel={() => setConfirmDelete(false)} />
    </div>
  )
}
