'use client'
import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, ExternalLink, AlertCircle, Loader2, Lock } from 'lucide-react'

// קישור צפייה בבקשות הסיוע (/shared/aid): סיסמה אחת, קריאה בלבד.
export default function AidShareSettings() {
  const [hasPw, setHasPw] = useState<boolean | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const url = typeof window !== 'undefined' ? `${window.location.origin}/shared/aid` : '/shared/aid'

  useEffect(() => {
    fetch('/api/admin/aid-share/password').then(r => r.ok ? r.json() : null).then(d => setHasPw(!!d?.hasPassword)).catch(() => setHasPw(null))
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setResult(null)
    if (password !== confirm) { setResult({ ok: false, msg: 'הסיסמאות אינן תואמות' }); return }
    if (password.length < 8) { setResult({ ok: false, msg: 'הסיסמה חייבת להכיל לפחות 8 תווים' }); return }
    setSaving(true)
    try {
      const r = await fetch('/api/admin/aid-share/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
      const d = await r.json().catch(() => ({}))
      if (r.ok) {
        setResult({ ok: true, msg: d.revoked ? `הסיסמה נשמרה ✓ ${d.revoked} כניסות קודמות נותקו` : 'הסיסמה נשמרה ✓' })
        setPassword(''); setConfirm(''); setHasPw(true)
      } else setResult({ ok: false, msg: d.error ?? 'שגיאה' })
    } catch { setResult({ ok: false, msg: 'שגיאת תקשורת' }) }
    setSaving(false)
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-line bg-paper p-4">
      <p className="text-[13px] leading-relaxed text-navy">
        דף לקריאה בלבד עם כל בקשות הסיוע: שלב, סכום מבוקש, סכום מאושר, מועד שליחת התשובה ופרטי הבנק. נכנסים בסיסמה אחת. החלפת הסיסמה מנתקת את כל מי שנכנס קודם.
      </p>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-sm">
        <span className="font-mono text-navy" dir="ltr">{url}</span>
        <button type="button" title="העתק" onClick={() => navigator.clipboard.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800) })}
          className="text-slate-400 hover:text-navy">{copied ? <CheckCircle2 size={14} className="text-emerald-500" /> : <Copy size={14} />}</button>
        <a href="/shared/aid" target="_blank" rel="noopener" title="פתיחה" className="text-slate-400 hover:text-navy"><ExternalLink size={14} /></a>
      </div>
      <p className={`flex items-center gap-1.5 text-xs font-semibold ${hasPw ? 'text-emerald-700' : 'text-amber-700'}`}>
        {hasPw ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
        {hasPw === null ? 'בודק…' : hasPw ? 'הוגדרה סיסמה. הקישור פעיל.' : 'עוד לא הוגדרה סיסמה. בלי סיסמה אי אפשר להיכנס.'}
      </p>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs font-semibold text-navy">{hasPw ? 'סיסמה חדשה' : 'סיסמה'}
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} className="w-48 rounded-xl border border-line bg-white px-3 py-2 text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-navy">אימות סיסמה
          <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} className="w-48 rounded-xl border border-line bg-white px-3 py-2 text-sm" />
        </label>
        <button disabled={saving || !password} className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50">
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />}שמירת סיסמה
        </button>
      </form>
      {result && <p className={`text-xs font-semibold ${result.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{result.msg}</p>}
    </div>
  )
}
