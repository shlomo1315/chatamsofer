'use client'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { parseTesters } from '@/lib/shas/admin'
import type { ShasSettings } from '@/lib/shas/data'
import { api } from './types'

const CLOSED_EXPLAIN = 'סגור = רק הבודקים ברשימה שומעים את חלוקת הש"ס בטלפון ויכולים להירשם בנדרים'

// לשונית "הגדרות": פתוח/סגור לציבור, רשימת בודקים, ומחיקת נתוני ניסיון.
export default function ShasSettingsTab({ settings, canEdit, onChanged }: {
  settings: ShasSettings
  canEdit: boolean
  onChanged: () => Promise<void>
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

  return (
    <div className="max-w-2xl space-y-5">
      <section className="space-y-3 rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-navy">מצב</h2>
            <p className="text-sm text-ink-soft">
              {settings.open ? 'פתוח לציבור: כל מתקשר שומע את חלוקת הש"ס, וכל אחד יכול להירשם בנדרים.' : CLOSED_EXPLAIN + '.'}
            </p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setConfirmToggle(true)}
              className={`rounded-lg px-4 py-2 text-sm font-bold ${settings.open ? 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-50' : 'bg-navy text-white hover:bg-navy/90'}`}>
              {settings.open ? 'סגירה לציבור' : 'פתיחה לציבור'}
            </button>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-white p-5">
        <div>
          <h2 className="text-base font-extrabold text-navy">בודקים</h2>
          <p className="text-sm text-ink-soft">{'ת"ז או מספר טלפון, אחד בכל שורה. כשהמערכת סגורה, רק הם יכולים להירשם. מי שנרשם כבודק מסומן "ניסיון".'}</p>
        </div>
        <textarea aria-label="רשימת הבודקים" rows={6} dir="ltr" value={testersText} onChange={(e) => setTestersText(e.target.value)} disabled={!canEdit}
          className="w-full rounded-lg border border-line bg-white px-3 py-2 text-right font-mono text-sm text-ink focus:border-navy focus:outline-none disabled:bg-paper" />
        {testersError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{testersError}</p>}
        {canEdit && (
          <button type="button" onClick={saveTesters} disabled={savingTesters || testersText.trim() === savedText}
            className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy/90 disabled:opacity-50">
            {savingTesters && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} שמירת הרשימה
          </button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-white p-5">
        <div>
          <h2 className="text-base font-extrabold text-navy">נתוני ניסיון</h2>
          <p className="text-sm text-ink-soft">
            {testCount ? `${testCount.learners} לומדי ניסיון, ${testCount.commitments} התחייבויות.` : 'טוען…'}
          </p>
        </div>
        {canEdit && (
          <button type="button" onClick={() => setConfirmDelete(true)} disabled={!testCount || testCount.learners === 0}
            className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
            <Trash2 className="h-4 w-4" aria-hidden /> מחיקת נתוני ניסיון
          </button>
        )}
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
