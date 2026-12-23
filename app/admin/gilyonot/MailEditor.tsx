'use client'

// עורך מייל הגיליון: גוף עשיר (טקסט, קישורים, כפתורים, תמונות, מפריד),
// עיצוב החלקים הקבועים (כותרת, פתיחה, כפתור הורדה, פוטר), תבניות שמורות
// ותצוגה חיה. שומר אוטומטית לטיוטה. הניקוי הסופי נעשה בשרת (lib/gilyonotRichHtml.ts).

import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, Check, Code2, Eraser, FileText, Highlighter, ImagePlus, Italic, LayoutTemplate,
  Link2, List, ListOrdered, Loader2, Minus, Monitor, MousePointerClick, Palette, PilcrowRight, Redo2, RotateCcw, Save,
  Smartphone, Strikethrough, Trash2, Underline, Undo2, Unlink, X, Heading1, Heading2, Heading3, Quote, Type,
} from 'lucide-react'
import { HEADING_SNIPPETS, TEXT_SNIPPETS, copyName, imageHtml, isBlankHtml, isNewIssue, pickDefaultTemplate, templateBodyForIssue, type Snippet } from '@/lib/gilyonotDefaultTemplate'
import { BODY_FILE_ACCEPT, BODY_FILE_MAX_MB, bodyFileHtml, bodyFiles, nameFromLabel } from '@/lib/gilyonotBodyFiles'
import { refreshHeichalotMonth } from '@/lib/gilyonotHeichalot'
import { DEFAULT_DESIGN, normalizeDesign, SYSTEM_BLUE, type MailDesign } from '@/lib/gilyonotDesign'
import { alignBlocks, lineHeightBlocks, type Align } from '@/lib/gilyonotAlign'
import { FONTS, HILITES, Pop, SIZES, Sep, SWATCHES, Swatches, TEXT_BLOCKS, Tool, cleanPaste, escHtml, rgbToHex, withScheme } from '@/components/editor/richTextTools'
import { btnDanger, btnGhost, btnPrimary, input } from './ui'
import type { IssueView } from './GilyonotClient'

interface Template { id: string; name: string; subject: string | null; body_html: string | null; design: unknown; updated_at: string }
type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

const BLOCKS = TEXT_BLOCKS
// גובה שורה לשורות המסומנות. 1.8 = ברירת המחדל של המייל
const LINE_HEIGHTS: [string, string][] = [['1', 'צמוד'], ['1.2', 'צפוף'], ['1.5', 'קטן'], ['1.8', 'רגיל'], ['2.2', 'מרווח'], ['2.6', 'מרווח מאוד']]
const clean = cleanPaste
const esc = escHtml
const buttonHtml = (label: string, href: string, bg = SYSTEM_BLUE, fg = '#ffffff') =>
  `<p style="text-align:center"><a href="${esc(href)}" data-btn="1" style="display:inline-block;background-color:${bg};color:${fg};padding:12px 28px;border-radius:10px;font-weight:bold;text-decoration:none;">${esc(label)}</a></p><p><br></p>`

function initialHtml(issue: IssueView) {
  if (issue.body_html) return issue.body_html
  if (issue.intro?.trim()) return issue.intro.trim().split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  return '<p><br></p>'
}

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(d.error || 'הפעולה נכשלה')
  return d
}
const jsonInit = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// ─── רכיבים קטנים ────────────────────────────────────────────────────────────

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-slate-800">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" value={value} onChange={e => onChange(e.target.value)} aria-label={label} className="h-9 w-11 cursor-pointer rounded-lg border border-slate-200 bg-white p-1" />
        <input dir="ltr" value={value} onChange={e => onChange(e.target.value)} maxLength={7} aria-label={`${label}, קוד`} className={`${input.replace("w-full", "")} w-28 py-2 font-mono text-xs`} />
        <Swatches colors={SWATCHES.slice(0, 11)} onPick={onChange} />
      </div>
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="peer sr-only" />
      <span className="relative h-5 w-9 rounded-full bg-slate-300 transition-colors after:absolute after:right-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-[#2563eb] peer-checked:after:-translate-x-4 peer-focus-visible:ring-4 peer-focus-visible:ring-[#2563eb]/20" aria-hidden />
      {label}
    </label>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-800">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  )
}

// ─── העורך ───────────────────────────────────────────────────────────────────

/**
 * הגדרות לשימוש מחוץ למסך הגיליונות (ניוזלטר "בסגנון הגיליון").
 * בלי options העורך מתנהג בדיוק כמו במסך הגיליונות.
 */
export interface MailEditorOptions {
  /** כתובת העלאת תמונות לגוף המייל */
  uploadUrl?: string
  /** טעינה אוטומטית של תבנית ברירת המחדל לעורך ריק */
  autoTemplate?: boolean
  /** האפשרות "כפתור להורדת הגיליון" (רק לגיליון השבועי) */
  showDownloadOption?: boolean
  /** האלמנט "קובץ מצורף" (לניוזלטר יש כרטיס קבצים משלו) */
  showFileElement?: boolean
  titleHint?: string
  subHint?: string
}

export default function MailEditor({ base, issue, saveRef, options = {} }: { base: string; issue: IssueView; saveRef: MutableRefObject<(() => Promise<void>) | null>; options?: MailEditorOptions }) {
  const { uploadUrl = '/api/admin/gilyonot/upload', autoTemplate = true, showDownloadOption = true, showFileElement = true, titleHint = 'ריק = שם הגיליון', subHint = 'ריק = הפרשה' } = options
  const router = useRouter()
  const ed = useRef<HTMLDivElement>(null)
  const range = useRef<Range | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [html, setHtml] = useState(() => initialHtml(issue))
  const [design, setDesign] = useState<MailDesign>(() => normalizeDesign(issue.design))
  const [subject, setSubject] = useState(issue.subject)
  const htmlRef = useRef(html)
  const designRef = useRef(design)
  const subjectRef = useRef(subject)
  useEffect(() => { htmlRef.current = html; designRef.current = design; subjectRef.current = subject }, [html, design, subject])

  const [mode, setMode] = useState<'visual' | 'code'>('visual')
  const [code, setCode] = useState('')
  const [pop, setPop] = useState<'' | 'block' | 'font' | 'size' | 'lh' | 'color' | 'hilite' | 'link' | 'button' | 'image'>('')
  const [linkText, setLinkText] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [imgUrl, setImgUrl] = useState('')
  const [uploading, setUploading] = useState(false)
  const docRef = useRef<HTMLInputElement>(null)
  const [doc, setDoc] = useState<File | null>(null)
  const [docName, setDocName] = useState('')
  const [docLabel, setDocLabel] = useState('')
  const [docBusy, setDocBusy] = useState(false)
  const [gallery, setGallery] = useState<string[]>([])
  const [picked, setPicked] = useState<HTMLElement | null>(null)
  const [, bump] = useState(0)
  const [tab, setTab] = useState<'header' | 'footer' | 'bg'>('header')
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [preview, setPreview] = useState('')
  const [state, setState] = useState<SaveState>('saved')
  const [err, setErr] = useState('')
  const [templates, setTemplates] = useState<Template[]>([])
  const [tplId, setTplId] = useState('')
  const [tplBusy, setTplBusy] = useState(false)
  const [tplMsg, setTplMsg] = useState('')
  const [confirmUpdate, setConfirmUpdate] = useState(false)

  // תוכן התחלתי פעם אחת: מכאן העורך מנהל את ה-DOM בעצמו.
  const initialDom = useRef('')
  useEffect(() => {
    if (ed.current) { ed.current.innerHTML = htmlRef.current; initialDom.current = ed.current.innerHTML }
    document.execCommand('defaultParagraphSeparator', false, 'p')
  }, [])

  useEffect(() => {
    const onSel = () => {
      const s = document.getSelection()
      if (s?.rangeCount && ed.current?.contains(s.anchorNode)) range.current = s.getRangeAt(0).cloneRange()
    }
    document.addEventListener('selectionchange', onSel)
    return () => document.removeEventListener('selectionchange', onSel)
  }, [])

  const sync = useCallback(() => { if (ed.current) setHtml(ed.current.innerHTML) }, [])

  const restore = () => {
    const el = ed.current
    if (!el) return
    el.focus()
    const s = document.getSelection()
    if (range.current && s) { s.removeAllRanges(); s.addRange(range.current) }
    else if (s) { s.selectAllChildren(el); s.collapseToEnd() }
  }
  const exec = (cmd: string, val?: string) => {
    restore()
    document.execCommand('styleWithCSS', false, 'true')
    document.execCommand(cmd, false, val)
    setPop('')
    sync()
  }
  const insert = (h: string) => exec('insertHTML', h)
  // execCommand('justify*') מיישר רק חלק מהבלוקים, לכן מיישרים ידנית כל בלוק מסומן.
  const align = (a: Align) => {
    restore()
    const s = document.getSelection()
    const r = s?.rangeCount ? s.getRangeAt(0) : null
    if (!ed.current || !r || !alignBlocks(ed.current, r, a)) {
      exec(a === 'center' ? 'justifyCenter' : a === 'right' ? 'justifyRight' : 'justifyLeft')
      return
    }
    setPop('')
    sync()
  }
  const lineHeight = (v: string) => {
    restore()
    const s = document.getSelection()
    const r = s?.rangeCount ? s.getRangeAt(0) : null
    if (ed.current && r) lineHeightBlocks(ed.current, r, v)
    setPop('')
    sync()
  }
  const setDir = (dir: 'rtl' | 'ltr') => {
    restore()
    let n: Node | null = document.getSelection()?.anchorNode ?? null
    while (n && n.parentNode !== ed.current) n = n.parentNode
    if (n instanceof HTMLElement) { n.dir = dir; n.style.textAlign = dir === 'rtl' ? 'right' : 'left'; sync() }
  }

  // ── שמירה אוטומטית ──
  const ver = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const first = useRef(true)

  const save = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (!dirty.current) return
    const v = ++ver.current
    dirty.current = false
    setState('saving')
    try {
      await call(base, jsonInit('PATCH', { body_html: htmlRef.current, design: designRef.current, subject: subjectRef.current }))
      if (v === ver.current) { setState(dirty.current ? 'dirty' : 'saved'); setErr(''); router.refresh() }
    } catch (e) {
      dirty.current = true
      setState('error'); setErr(e instanceof Error ? e.message : 'השמירה נכשלה')
      throw e
    }
  }, [base, router])

  useEffect(() => { saveRef.current = save; return () => { saveRef.current = null } }, [save, saveRef])

  useEffect(() => {
    if (first.current) { first.current = false; return }
    dirty.current = true
    setState('dirty')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { save().catch(() => {}) }, 1500)
  }, [html, design, subject, save])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  // ── תצוגה חיה ──
  useEffect(() => {
    const ctl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${base}/preview`, { ...jsonInit('POST', { body_html: html, design }), signal: ctl.signal })
        if (res.ok) setPreview(await res.text())
      } catch { /* בוטל או נכשל: התצוגה הקודמת נשארת */ }
    }, 400)
    return () => { clearTimeout(t); ctl.abort() }
  }, [base, html, design])

  // ── תבניות ──
  // גיליון חדש נפתח עם תבנית "גיליון החתם סופר" טעונה. נדרס רק עורך ריק שלא נגעו בו,
  // והנושא נשאר כמו שהוא (נוצר אוטומטית מהפרשה). השמירה האוטומטית מקבעת את התבנית בגיליון.
  const autoLoad = useRef(autoTemplate && isNewIssue(issue))
  const introAtOpen = useRef(issue.intro)
  useEffect(() => {
    call('/api/admin/gilyonot/templates').then(d => {
      const list = (d.templates ?? []) as Template[]
      setTemplates(list)
      if (!autoLoad.current) {
        // גיליון שכבר נטענה בו תבנית: מסמנים אותה ברשימה לפי התוכן השמור
        const cur = (ed.current?.innerHTML ?? htmlRef.current).trim()
        const match = pickDefaultTemplate(list)
        if (match && cur && cur === (match.body_html || '').trim()) setTplId(match.id)
        return
      }
      autoLoad.current = false
      const t = pickDefaultTemplate(list)
      // נטען רק כשלא נגעו עדיין בעורך (ריק, או רק הפתיח שנוצר בטופס)
      const cur = ed.current?.innerHTML ?? htmlRef.current
      if (!t || (!isBlankHtml(cur) && cur !== initialDom.current)) return
      const body = templateBodyForIssue(t.body_html || '<p><br></p>', introAtOpen.current)
      if (ed.current) ed.current.innerHTML = body
      setHtml(body); setDesign(normalizeDesign(t.design)); setTplId(t.id)
    }).catch(() => {})
  }, [])

  async function loadTemplate() {
    const t = templates.find(x => x.id === tplId)
    if (!t || !confirm(`לטעון את התבנית "${t.name}"? התוכן והעיצוב הנוכחיים יוחלפו.`)) return
    const body = t.body_html || '<p><br></p>'
    if (ed.current) ed.current.innerHTML = body
    setHtml(body); setDesign(normalizeDesign(t.design)); setPicked(null)
    // החודש שבנושא השמור מתעדכן לחודש הנוכחי (תבנית שנשמרה בכסלו לא תשלח "חודש כסלו" בטבת)
    const tplSubject = t.subject ? refreshHeichalotMonth(t.subject) : ''
    if (tplSubject && tplSubject !== issue.subject) {
      try { await call(base, jsonInit('PATCH', { subject: tplSubject })); setSubject(tplSubject); router.refresh() } catch { /* הנושא יישאר כמו שהוא */ }
    }
  }
  async function postTemplate(id: string | undefined, name: string, okText: string) {
    setTplBusy(true)
    try {
      const d = await call('/api/admin/gilyonot/templates', jsonInit('POST', { id, name, subject: subjectRef.current, body_html: ed.current?.innerHTML ?? htmlRef.current, design: designRef.current }))
      const t = d.template as Template
      setTemplates(list => [t, ...list.filter(x => x.id !== t.id)]); setTplId(t.id); setErr('')
      setTplMsg(bodyFiles(ed.current?.innerHTML ?? htmlRef.current).length ? `${okText}. הקבצים המצורפים נשארו רק בגיליון הזה ולא נשמרו בתבנית.` : okText)
    } catch (e) { setErr(e instanceof Error ? e.message : 'שמירת התבנית נכשלה') }
    finally { setTplBusy(false) }
  }
  async function saveNewTemplate() {
    const name = prompt('שם לתבנית:', `תבנית ${issue.title}`)?.trim()
    if (name) await postTemplate(undefined, name, `נשמרה תבנית חדשה: "${name}"`)
  }
  // עדכון תבנית קיימת עובר תמיד דרך חלונית: "כן, אני בטוח" או שכפול (המקור לא משתנה).
  function askUpdateTemplate() {
    setTplMsg('')
    if (isBlankHtml(ed.current?.innerHTML ?? htmlRef.current)) {
      setErr('המייל ריק, ולכן אי אפשר לעדכן לפיו את התבנית. התבנית לא שונתה.')
      return
    }
    if (templates.some(x => x.id === tplId)) setConfirmUpdate(true)
  }
  async function confirmOverwrite() {
    const cur = templates.find(x => x.id === tplId)
    setConfirmUpdate(false)
    if (cur) await postTemplate(cur.id, cur.name, `התבנית "${cur.name}" עודכנה`)
  }
  async function duplicateInstead() {
    const cur = templates.find(x => x.id === tplId)
    setConfirmUpdate(false)
    if (!cur) return
    const name = copyName(cur.name, templates.map(t => t.name))
    await postTemplate(undefined, name, `נשמר עותק חדש: "${name}". התבנית "${cur.name}" נשארה כמו שהייתה.`)
  }
  async function deleteTemplate() {
    const cur = templates.find(x => x.id === tplId)
    if (!cur || !confirm(`למחוק את התבנית "${cur.name}"?`)) return
    setTplBusy(true)
    try {
      await call(`/api/admin/gilyonot/templates?id=${cur.id}`, { method: 'DELETE' })
      setTemplates(list => list.filter(x => x.id !== cur.id)); setTplId('')
    } catch (e) { setErr(e instanceof Error ? e.message : 'מחיקת התבנית נכשלה') }
    finally { setTplBusy(false) }
  }

  // ── קישור, כפתור ותמונה ──
  const openPop = (p: typeof pop) => {
    if (p === 'link' || p === 'button') {
      setLinkText(range.current?.toString() ?? '')
      setLinkUrl('')
    }
    setPop(cur => (cur === p ? '' : p))
  }
  const insertLink = () => {
    if (!linkUrl.trim()) return
    const href = withScheme(linkUrl.trim())
    insert(`<a href="${esc(href)}">${esc(linkText.trim() || range.current?.toString() || linkUrl.trim())}</a>&nbsp;`)
  }
  const insertButton = () => {
    if (!linkUrl.trim()) return
    insert(buttonHtml(linkText.trim() || 'לחצו כאן', withScheme(linkUrl.trim())))
  }
  const insertImage = (src: string) => {
    insert(imageHtml(src))
    setImgUrl('')
  }
  async function upload(files: File[]) {
    setUploading(true); setErr('')
    try {
      for (const file of files) {
        const fd = new FormData()
        fd.set('file', file)
        const d = await call(uploadUrl, { method: 'POST', body: fd })
        const url = String(d.url)
        setGallery(g => [url, ...g.filter(u => u !== url)])
        insertImage(url)
      }
    } catch (e) { setErr(e instanceof Error ? e.message : 'העלאת התמונה נכשלה') }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = '' }
  }
  // קובץ PDF או Word: נבחר, מקבל שם, ורק אז עולה ונכנס לגוף המייל. כל קובץ שבגוף גם מצורף למייל.
  function pickDoc(f: File) {
    setErr('')
    if (!/\.(pdf|docx?)$/i.test(f.name)) { setErr('אפשר לצרף רק קובץ PDF או Word'); return }
    if (f.size > BODY_FILE_MAX_MB * 1024 * 1024) { setErr(`הקובץ גדול מדי (עד ${BODY_FILE_MAX_MB}MB)`); return }
    setDoc(f); setDocLabel(''); setDocName(f.name.replace(/\.[^.]+$/, ''))
  }
  async function addDoc() {
    if (!doc || !docName.trim() || docBusy) return
    setDocBusy(true); setErr('')
    try {
      const fd = new FormData()
      fd.set('file', doc)
      const d = await call(`${base}/attach`, { method: 'POST', body: fd })
      insert(bodyFileHtml(String(d.id), docName, docLabel))
      setDoc(null); setDocName('')
    } catch (e) { setErr(e instanceof Error ? e.message : 'העלאת הקובץ נכשלה') }
    finally { setDocBusy(false) }
  }
  const imageFiles = (list: FileList | null | undefined) => Array.from(list ?? []).filter(f => f.type.startsWith('image/'))

  // גרירה לעורך: אלמנט מהפאנל או קובץ תמונה מהמחשב, נכנסים במקום שבו שחררו.
  function onDrop(e: React.DragEvent) {
    const snippet = e.dataTransfer.getData('application/x-gilyon-snippet')
    const files = imageFiles(e.dataTransfer.files)
    const dropped = showFileElement ? Array.from(e.dataTransfer.files).find(f => /\.(pdf|docx?)$/i.test(f.name)) : undefined
    if (!snippet && !files.length && !dropped) return
    e.preventDefault()
    const pos = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(e.clientX, e.clientY)
    if (pos && ed.current?.contains(pos.startContainer)) range.current = pos
    if (snippet) insert(snippet)
    else if (files.length) upload(files)
    else if (dropped) pickDoc(dropped)
  }

  // ── אלמנט שנבחר בלחיצה (קישור, כפתור או תמונה) ──
  const edit = (fn: (el: HTMLElement) => void) => { if (picked) { fn(picked); bump(n => n + 1); sync() } }
  const removePicked = () => edit(el => {
    if (el.tagName === 'A' && !el.dataset.btn && !el.dataset.file) el.replaceWith(document.createTextNode(el.textContent ?? ''))
    else {
      const parent = el.parentElement
      el.remove()
      if (parent && parent !== ed.current && !parent.textContent?.trim() && !parent.querySelector('img')) parent.remove()
    }
    setPicked(null)
  })

  function onPaste(e: React.ClipboardEvent) {
    e.preventDefault()
    const h = e.clipboardData.getData('text/html')
    const t = e.clipboardData.getData('text/plain')
    insert(h ? clean(h) : esc(t).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join(''))
  }

  function toggleCode() {
    if (mode === 'visual') { setCode(ed.current?.innerHTML ?? html); setMode('code'); setPicked(null) }
    else {
      const h = clean(code) || '<p><br></p>'
      if (ed.current) ed.current.innerHTML = h
      setHtml(h); setMode('visual')
    }
  }

  const set = <K extends keyof MailDesign>(k: K, v: MailDesign[K]) => setDesign(d => ({ ...d, [k]: v }))
  const isBtn = picked?.tagName === 'A' && !!picked.dataset.btn
  const isFile = picked?.tagName === 'A' && !!picked.dataset.file
  const status = { saved: 'נשמר', dirty: 'יש שינויים', saving: 'שומר...', error: 'השמירה נכשלה' }[state]

  return (
    <div className="space-y-4 border-b border-slate-100 p-5">
      {/* שורת עליונה: תבניות ושמירה */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><PilcrowRight className="h-4 w-4 text-[#2563eb]" aria-hidden />עריכת המייל</h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1 text-xs ${state === 'error' ? 'text-rose-700' : 'text-slate-500'}`} aria-live="polite">
            {state === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : state === 'saved' ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden /> : null}{status}
          </span>
          <button type="button" className={`${btnGhost} min-h-9 px-3`} disabled={state === 'saving' || state === 'saved'} onClick={() => { dirty.current = true; save().catch(() => {}) }}>
            <Save className="h-4 w-4" aria-hidden />שמירה
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50/80 p-3 ring-1 ring-inset ring-slate-900/[0.04]">
        <LayoutTemplate className="h-4 w-4 text-slate-500" aria-hidden />
        <select value={tplId} onChange={e => setTplId(e.target.value)} className={`${input.replace("w-full", "")} min-w-44 flex-1 py-1.5 sm:max-w-xs`} aria-label="תבנית">
          <option value="">{templates.length ? 'בחירת תבנית...' : 'אין עדיין תבניות שמורות'}</option>
          {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button type="button" className={`${btnGhost} min-h-9 px-3`} disabled={!tplId || tplBusy} onClick={loadTemplate}>טעינה</button>
        <button type="button" className={`${btnGhost} min-h-9 px-3`} disabled={tplBusy} onClick={saveNewTemplate}><Save className="h-4 w-4" aria-hidden />שמירה כתבנית</button>
        {tplId && <button type="button" className={`${btnGhost} min-h-9 px-3`} disabled={tplBusy} onClick={askUpdateTemplate}>עדכון התבנית</button>}
        {tplId && <button type="button" className={`${btnDanger} min-h-9 px-3`} disabled={tplBusy} onClick={deleteTemplate} aria-label="מחיקת התבנית"><Trash2 className="h-4 w-4" aria-hidden /></button>}
      </div>

      {err && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{err}</p>}
      {tplMsg && !err && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{tplMsg}</p>}

      {confirmUpdate && (
        <ConfirmUpdateDialog
          name={templates.find(x => x.id === tplId)?.name ?? ''}
          busy={tplBusy}
          onOverwrite={confirmOverwrite}
          onDuplicate={duplicateInstead}
          onCancel={() => setConfirmUpdate(false)}
        />
      )}

      <div className="grid gap-5 xl:grid-cols-[13.5rem_minmax(0,1fr)_minmax(0,1fr)]">
        {/* ── פאנל אלמנטים (בצד ימין) ── */}
        <aside className="min-w-0" aria-label="אלמנטים להוספה">
          <div className="space-y-4 rounded-xl bg-slate-50/80 p-3 ring-1 ring-inset ring-slate-900/[0.04] xl:sticky xl:top-4">
            <p className="text-sm font-semibold text-slate-800">אלמנטים להוספה</p>
            <p className="-mt-2 text-xs text-slate-500">לחיצה מוסיפה במקום הסמן, וגרירה לעורך מוסיפה במקום השחרור.</p>

            <PanelGroup title="תמונות">
              <button type="button" className={`${btnPrimary} w-full py-2`} disabled={uploading} onClick={() => fileRef.current?.click()}>
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}העלאה מהמחשב
              </button>
              <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only" tabIndex={-1} aria-hidden
                onChange={e => { const f = imageFiles(e.target.files); setPop(''); if (f.length) upload(f) }} />
              {gallery.length > 0 && (
                <div className="grid grid-cols-3 gap-1.5">
                  {gallery.map(u => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={u} src={u} alt="תמונה שהועלתה, לחיצה להוספה" draggable title="הוספה לגוף המייל"
                      onDragStart={e => { e.dataTransfer.setData('application/x-gilyon-snippet', imageHtml(u)); e.dataTransfer.effectAllowed = 'copy' }}
                      onClick={() => insertImage(u)}
                      className="aspect-square w-full cursor-grab rounded-md object-cover ring-1 ring-slate-900/10 hover:ring-2 hover:ring-[#2563eb]/50" />
                  ))}
                </div>
              )}
            </PanelGroup>

            {showFileElement && <PanelGroup title="קובץ מצורף">
              <button type="button" disabled={docBusy} onClick={() => docRef.current?.click()} className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-white px-2.5 text-sm text-slate-700 ring-1 ring-slate-200 hover:ring-[#2563eb]/40 disabled:opacity-50"><FileText className="h-4 w-4 text-slate-500" aria-hidden />קובץ PDF או Word</button>
              <input ref={docRef} type="file" accept={BODY_FILE_ACCEPT} className="sr-only" tabIndex={-1} aria-hidden
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pickDoc(f) }} />
              {doc ? (
                <div className="space-y-2 rounded-lg bg-white p-2.5 ring-1 ring-[#2563eb]/30">
                  <p className="break-all text-xs text-slate-500"><bdi>{doc.name}</bdi></p>
                  <Field label="שם הקובץ" hint="בשם הזה הקובץ יורד ומצורף למייל.">
                    <input autoFocus className={`${input} py-1.5`} value={docName} maxLength={100} disabled={docBusy} onChange={e => setDocName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addDoc() } }} />
                  </Field>
                  <Field label="הטקסט על הכפתור" hint="לא חובה. בלעדיו כתוב שם הקובץ.">
                    <input className={`${input} py-1.5`} value={docLabel} maxLength={200} disabled={docBusy} placeholder={docName || 'להורדת הכתבה לחצו כאן'} onChange={e => setDocLabel(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addDoc() } }} />
                  </Field>
                  <button type="button" className={`${btnPrimary} w-full py-1.5`} disabled={docBusy || !docName.trim()} onClick={addDoc}>
                    {docBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{docBusy ? 'מעלה...' : 'הוספה למייל'}
                  </button>
                  <button type="button" className={`${btnGhost} w-full py-1.5`} disabled={docBusy} onClick={() => setDoc(null)}>ביטול</button>
                </div>
              ) : <p className="text-xs text-slate-500">הקובץ מופיע ככפתור בגוף המייל, וגם מצורף אליו.</p>}
            </PanelGroup>}

            <PanelGroup title="כותרות">
              {HEADING_SNIPPETS.map(s => <PanelItem key={s.key} snippet={s} icon={{ h1: Heading1, h2: Heading2, h3: Heading3 }[s.key] ?? Type} onAdd={insert} />)}
            </PanelGroup>

            <PanelGroup title="טקסט">
              {TEXT_SNIPPETS.map(s => <PanelItem key={s.key} snippet={s} icon={{ p: Type, quote: Quote, ul: List, ol: ListOrdered, hr: Minus }[s.key] ?? Type} onAdd={insert} />)}
            </PanelGroup>

            <PanelGroup title="כפתור וקישור">
              <button type="button" onClick={() => openPop('button')} className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-white px-2.5 text-sm text-slate-700 ring-1 ring-slate-200 hover:ring-[#2563eb]/40"><MousePointerClick className="h-4 w-4 text-slate-500" aria-hidden />כפתור</button>
              <button type="button" onClick={() => openPop('link')} className="flex min-h-9 w-full items-center gap-2 rounded-lg bg-white px-2.5 text-sm text-slate-700 ring-1 ring-slate-200 hover:ring-[#2563eb]/40"><Link2 className="h-4 w-4 text-slate-500" aria-hidden />קישור</button>
              <p className="text-xs text-slate-500">החלון נפתח בסרגל הכלים.</p>
            </PanelGroup>
          </div>
        </aside>

        {/* ── עמודת העריכה ── */}
        <div className="min-w-0 space-y-4">
          <div className="overflow-visible rounded-xl ring-1 ring-slate-200 focus-within:ring-[#2563eb]/40">
            {/* סרגל כלים */}
            <div className="flex flex-wrap items-center gap-0.5 rounded-t-xl border-b border-slate-200 bg-slate-50 p-1.5" role="toolbar" aria-label="עיצוב טקסט">
              {mode === 'visual' && <>
                <Tool label="ביטול" onClick={() => exec('undo')}><Undo2 className="h-4 w-4" /></Tool>
                <Tool label="חזרה" onClick={() => exec('redo')}><Redo2 className="h-4 w-4" /></Tool>
                <Sep />
                <div className="relative">
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => openPop('block')} className="h-9 rounded-lg px-2 text-sm text-slate-700 hover:bg-white hover:shadow-sm">סוג טקסט ▾</button>
                  <Pop open={pop === 'block'}>
                    <div className="flex w-40 flex-col">{BLOCKS.map(([t, l]) => <button key={t} type="button" onClick={() => exec('formatBlock', `<${t}>`)} className={`rounded-lg px-2 py-1.5 text-right hover:bg-slate-100 ${t === 'p' ? 'text-sm' : t === 'blockquote' ? 'border-r-2 border-slate-300 text-sm text-slate-600' : 'font-bold'}`}>{l}</button>)}</div>
                  </Pop>
                </div>
                <div className="relative">
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => openPop('font')} className="h-9 rounded-lg px-2 text-sm text-slate-700 hover:bg-white hover:shadow-sm">גופן ▾</button>
                  <Pop open={pop === 'font'}>
                    <div className="flex w-40 flex-col">{FONTS.map(([f, l]) => <button key={f} type="button" onClick={() => exec('fontName', f)} style={{ fontFamily: f }} className="rounded-lg px-2 py-1.5 text-right hover:bg-slate-100">{l}</button>)}</div>
                  </Pop>
                </div>
                <div className="relative">
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => openPop('size')} className="h-9 rounded-lg px-2 text-sm text-slate-700 hover:bg-white hover:shadow-sm">גודל ▾</button>
                  <Pop open={pop === 'size'}>
                    <div className="flex w-36 flex-col">{SIZES.map(([s, l]) => <button key={s} type="button" onClick={() => exec('fontSize', s)} className="rounded-lg px-2 py-1 text-right hover:bg-slate-100" style={{ fontSize: `${10 + Number(s) * 2}px` }}>{l}</button>)}</div>
                  </Pop>
                </div>
                <Sep />
                <Tool label="מודגש" onClick={() => exec('bold')}><Bold className="h-4 w-4" /></Tool>
                <Tool label="נטוי" onClick={() => exec('italic')}><Italic className="h-4 w-4" /></Tool>
                <Tool label="קו תחתון" onClick={() => exec('underline')}><Underline className="h-4 w-4" /></Tool>
                <Tool label="קו חוצה" onClick={() => exec('strikeThrough')}><Strikethrough className="h-4 w-4" /></Tool>
                <div className="relative">
                  <Tool label="צבע טקסט" onClick={() => openPop('color')} active={pop === 'color'}><Baseline className="h-4 w-4" /></Tool>
                  <Pop open={pop === 'color'}><Swatches colors={SWATCHES} onPick={c => exec('foreColor', c)} /></Pop>
                </div>
                <div className="relative">
                  <Tool label="צבע רקע לטקסט" onClick={() => openPop('hilite')} active={pop === 'hilite'}><Highlighter className="h-4 w-4" /></Tool>
                  <Pop open={pop === 'hilite'}><Swatches colors={[...HILITES, 'transparent']} onPick={c => exec('hiliteColor', c)} /></Pop>
                </div>
                <Sep />
                <Tool label="יישור לימין" onClick={() => align('right')}><AlignRight className="h-4 w-4" /></Tool>
                <Tool label="מרכוז" onClick={() => align('center')}><AlignCenter className="h-4 w-4" /></Tool>
                <Tool label="יישור לשמאל" onClick={() => align('left')}><AlignLeft className="h-4 w-4" /></Tool>
                <div className="relative">
                  <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => openPop('lh')} title="גובה השורות המסומנות" className="h-9 rounded-lg px-2 text-sm text-slate-700 hover:bg-white hover:shadow-sm">גובה שורה ▾</button>
                  <Pop open={pop === 'lh'}>
                    <div className="flex w-40 flex-col">{LINE_HEIGHTS.map(([v, l]) => <button key={v} type="button" onMouseDown={e => e.preventDefault()} onClick={() => lineHeight(v)} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-right text-sm hover:bg-slate-100"><span>{l}</span><span className="text-xs tabular-nums text-slate-400">{v}</span></button>)}</div>
                  </Pop>
                </div>
                <Tool label="פסקה משמאל לימין (אנגלית)" onClick={() => setDir('ltr')}><span className="text-[11px] font-bold">LTR</span></Tool>
                <Tool label="פסקה מימין לשמאל" onClick={() => setDir('rtl')}><span className="text-[11px] font-bold">RTL</span></Tool>
                <Tool label="רשימה" onClick={() => exec('insertUnorderedList')}><List className="h-4 w-4" /></Tool>
                <Tool label="רשימה ממוספרת" onClick={() => exec('insertOrderedList')}><ListOrdered className="h-4 w-4" /></Tool>
                <Sep />
                <div className="relative">
                  <Tool label="קישור" onClick={() => openPop('link')} active={pop === 'link'}><Link2 className="h-4 w-4" /></Tool>
                  <Pop open={pop === 'link' || pop === 'button'}>
                    <div className="w-64 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">{pop === 'button' ? 'הוספת כפתור' : 'הוספת קישור'}</p>
                      <input className={`${input} py-1.5`} placeholder={pop === 'button' ? 'טקסט הכפתור' : 'הטקסט שיוצג'} value={linkText} onChange={e => setLinkText(e.target.value)} />
                      <input className={`${input} py-1.5`} dir="ltr" placeholder="https://..." value={linkUrl} onChange={e => setLinkUrl(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (pop === 'button') insertButton(); else insertLink() } }} />
                      <button type="button" className={`${btnPrimary} w-full py-1.5`} disabled={!linkUrl.trim()} onClick={pop === 'button' ? insertButton : insertLink}>הוספה</button>
                    </div>
                  </Pop>
                </div>
                <Tool label="הסרת קישור" onClick={() => exec('unlink')}><Unlink className="h-4 w-4" /></Tool>
                <button type="button" onClick={() => openPop("button")} className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold ${pop === "button" ? "bg-blue-600 text-white" : "bg-blue-50 text-blue-700 hover:bg-blue-100"}`}><MousePointerClick className="h-4 w-4" aria-hidden />הוסף כפתור</button>
                <div className="relative">
                  <Tool label="תמונה" onClick={() => openPop('image')} active={pop === 'image'}>{uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}</Tool>
                  <Pop open={pop === 'image'}>
                    <div className="w-64 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">הוספת תמונה</p>
                      <button type="button" className={`${btnGhost} w-full py-1.5`} disabled={uploading} onClick={() => fileRef.current?.click()}><ImagePlus className="h-4 w-4" aria-hidden />העלאה מהמחשב</button>
                      <div className="flex gap-1.5">
                        <input className={`${input} py-1.5`} dir="ltr" placeholder="או כתובת תמונה https://..." value={imgUrl} onChange={e => setImgUrl(e.target.value)} />
                        <button type="button" className={`${btnPrimary} px-3 py-1.5`} disabled={!/^https?:\/\//.test(imgUrl.trim())} onClick={() => insertImage(imgUrl.trim())}>הוספה</button>
                      </div>
                    </div>
                  </Pop>
                </div>
                <Tool label="קו מפריד" onClick={() => exec('insertHorizontalRule')}><Minus className="h-4 w-4" /></Tool>
                <Tool label="ניקוי עיצוב" onClick={() => exec('removeFormat')}><Eraser className="h-4 w-4" /></Tool>
                <Sep />
              </>}
              <Tool label={mode === 'code' ? 'חזרה לעורך' : 'עריכת HTML'} onClick={toggleCode} active={mode === 'code'}><Code2 className="h-4 w-4" /></Tool>
              {mode === 'code' && <span className="px-1 text-xs text-slate-500">עריכת HTML. לחצו שוב כדי לחזור לעורך.</span>}
            </div>

            <div
              ref={ed}
              contentEditable={mode === 'visual'}
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="גוף המייל"
              dir="rtl"
              onInput={sync}
              onBlur={sync}
              onPaste={onPaste}
              onDragOver={e => { if (e.dataTransfer.types.includes('application/x-gilyon-snippet') || e.dataTransfer.types.includes('Files')) e.preventDefault() }}
              onDrop={onDrop}
              onFocus={() => setPop('')}
              onClick={e => {
                const el = (e.target as HTMLElement).closest('a, img') as HTMLElement | null
                setPicked(el && ed.current?.contains(el) ? el : null)
                if (el?.tagName === 'A') e.preventDefault()
              }}
              className={`min-h-[320px] rounded-b-xl bg-white px-6 py-5 text-[16px] leading-[1.8] text-slate-700 outline-none ${mode === 'code' ? 'hidden' : ''}
                [&_a]:text-[#2563eb] [&_a]:underline [&_a[data-btn]]:no-underline [&_blockquote]:my-3 [&_blockquote]:border-r-[3px] [&_blockquote]:border-slate-300 [&_blockquote]:pr-3.5 [&_blockquote]:text-slate-600
                [&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-slate-900 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-slate-900 [&_h3]:mb-2.5 [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-slate-900
                [&_hr]:my-5 [&_hr]:border-slate-200 [&_img]:cursor-pointer [&_img]:rounded [&_ol]:list-decimal [&_ol]:pr-6 [&_p]:mb-3.5 [&_ul]:list-disc [&_ul]:pr-6`}
            />
            {mode === 'code' && (
              <textarea value={code} onChange={e => setCode(e.target.value)} dir="ltr" spellCheck={false} aria-label="קוד HTML"
                className="block min-h-[320px] w-full rounded-b-xl bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100 outline-none" />
            )}
          </div>

          {/* פאנל לאלמנט שנבחר */}
          {picked && mode === 'visual' && (
            <div className="space-y-3 rounded-xl bg-[#2563eb]/[0.04] p-4 ring-1 ring-inset ring-[#2563eb]/15">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-900">{picked.tagName === 'IMG' ? 'תמונה שנבחרה' : isFile ? 'קובץ מצורף שנבחר' : isBtn ? 'כפתור שנבחר' : 'קישור שנבחר'}</p>
                <button type="button" onClick={() => setPicked(null)} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white" aria-label="סגירה"><X className="h-4 w-4" /></button>
              </div>
              {picked.tagName === 'A' ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {isFile && <Field label="שם הקובץ" hint="בשם הזה הקובץ יורד ומצורף למייל."><input className={input} maxLength={100} value={picked.dataset.name ?? nameFromLabel(picked.textContent ?? '')} onChange={e => edit(el => { el.dataset.name = e.target.value })} /></Field>}
                    <Field label={isFile ? 'הטקסט על הכפתור' : 'טקסט'}><input className={input} value={picked.textContent ?? ''} onChange={e => edit(el => { el.textContent = e.target.value })} /></Field>
                    {!isFile && <Field label="כתובת"><input className={input} dir="ltr" value={picked.getAttribute('href') ?? ''} onChange={e => edit(el => el.setAttribute('href', e.target.value))} onBlur={e => edit(el => { if (e.target.value.trim()) el.setAttribute('href', withScheme(e.target.value.trim())) })} /></Field>}
                  </div>
                  {isBtn && <>
                    <ColorField label="צבע הכפתור" value={rgbToHex(picked.style.backgroundColor) || SYSTEM_BLUE} onChange={v => edit(el => { el.style.backgroundColor = v })} />
                    <ColorField label="צבע הטקסט" value={rgbToHex(picked.style.color) || '#ffffff'} onChange={v => edit(el => { el.style.color = v })} />
                  </>}
                  <button type="button" className={`${btnDanger} min-h-9 px-3`} onClick={removePicked}><Trash2 className="h-4 w-4" aria-hidden />{isFile ? 'הסרת הקובץ מהמייל' : isBtn ? 'מחיקת הכפתור' : 'הסרת הקישור'}</button>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">רוחב:</span>
                    {['100%', '75%', '50%', '33%'].map(w => (
                      <button key={w} type="button" onClick={() => edit(el => { el.style.width = w })} className={`${btnGhost} min-h-9 px-3 ${picked.style.width === w ? 'ring-2 ring-[#2563eb]/40' : ''}`}>{w}</button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">מיקום:</span>
                    {([['ימין', '0 0 14px auto'], ['מרכז', '0 auto 14px'], ['שמאל', '0 auto 14px 0']] as const).map(([l, m]) => (
                      <button key={l} type="button" onClick={() => edit(el => { el.style.margin = m })} className={`${btnGhost} min-h-9 px-3`}>{l}</button>
                    ))}
                  </div>
                  <Field label="תיאור התמונה" hint="מוצג כשהתמונה לא נטענת.">
                    <input className={input} value={picked.getAttribute('alt') ?? ''} onChange={e => edit(el => el.setAttribute('alt', e.target.value))} />
                  </Field>
                  <button type="button" className={`${btnDanger} min-h-9 px-3`} onClick={removePicked}><Trash2 className="h-4 w-4" aria-hidden />מחיקת התמונה</button>
                </>
              )}
            </div>
          )}

          {/* נושא המייל: תמיד גלוי ופתוח לעריכה, בכל מצב של הגיליון */}
          <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
            <Field label="נושא המייל" hint="זה הנושא שיישלח בניסיון ובשליחה. אפשר לשנות בכל שלב, והשמירה אוטומטית.">
              <input className={input} value={subject} maxLength={200} aria-label="נושא המייל" onChange={e => setSubject(e.target.value)} />
            </Field>
          </div>

          {/* עיצוב החלקים הקבועים */}
          <div className="rounded-xl ring-1 ring-slate-200">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 pt-2">
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="חלקי המייל">
                <Palette className="mx-1 mt-2 h-4 w-4 text-slate-500" aria-hidden />
                {([['header', 'כותרת'], ['footer', 'פוטר'], ['bg', 'רקע']] as const).map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${tab === k ? 'border-[#2563eb] text-[#2563eb]' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{l}</button>
                ))}
              </div>
              <button type="button" onClick={() => { if (confirm('להחזיר את הכותרת, הכפתור והפוטר לברירת המחדל?')) setDesign(DEFAULT_DESIGN) }} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800">
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />איפוס
              </button>
            </div>
            <div className="space-y-4 p-4" role="tabpanel">
              {tab === 'header' && <>
                <Toggle label="להציג כותרת עליונה" checked={design.showHeader} onChange={v => set('showHeader', v)} />
                <div>
                  <Toggle label="לוגו היכל החתם סופר בראש המייל" checked={design.showLogo} onChange={v => set('showLogo', v)} />
                  <p className="mt-1 text-xs text-slate-500">הלוגו הוא גם מה שסופר פתיחות. בלעדיו נשאר רק פיקסל נסתר, שנחסם אצל יותר נמענים.</p>
                </div>
                {design.showHeader && <>
                  <ColorField label="צבע הכותרת" value={design.headerColor} onChange={v => set('headerColor', v)} />
                  <Field label="שורה קטנה מעל"><input className={input} value={design.kicker} maxLength={80} onChange={e => set('kicker', e.target.value)} /></Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="כותרת" hint={titleHint}><input className={input} value={design.headerTitle} placeholder={issue.title} maxLength={160} onChange={e => set('headerTitle', e.target.value)} /></Field>
                    <Field label="כותרת משנה" hint={subHint}><input className={input} value={design.headerSub} placeholder={issue.parasha} maxLength={120} onChange={e => set('headerSub', e.target.value)} /></Field>
                  </div>
                </>}
              </>}
              {tab === 'footer' && <>
                {showDownloadOption && <div>
                  <Toggle label="כפתור להורדת הגיליון (בנוסף לקובץ המצורף)" checked={design.showButton} onChange={v => set('showButton', v)} />
                  <p className="mt-1 text-xs text-slate-500">כל לחיצה נספרת כהורדה וכפתיחה.</p>
                </div>}
                {showDownloadOption && design.showButton && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="טקסט הכפתור"><input className={input} value={design.buttonLabel} maxLength={60} onChange={e => set('buttonLabel', e.target.value)} /></Field>
                    <ColorField label="צבע הכפתור" value={design.buttonColor} onChange={v => set('buttonColor', v)} />
                  </div>
                )}
                <Field label="טקסט הפוטר" hint="קישור הסרה מהרשימה מתווסף תמיד בסוף.">
                  <textarea className={`${input} h-20`} value={design.footerText} maxLength={600} onChange={e => set('footerText', e.target.value)} />
                </Field>
              </>}
              {tab === 'bg' && <ColorField label="צבע הרקע מסביב למייל" value={design.bgColor} onChange={v => set('bgColor', v)} />}
            </div>
          </div>
        </div>

        {/* ── תצוגה חיה ── */}
        <div className="min-w-0">
          <div className="sticky top-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">תצוגה חיה</h3>
              <div className="flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="גודל מסך">
                {([['desktop', 'מחשב', Monitor], ['mobile', 'נייד', Smartphone]] as const).map(([k, l, Icon]) => (
                  <button key={k} type="button" aria-pressed={device === k} onClick={() => setDevice(k)}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium ${device === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
                    <Icon className="h-3.5 w-3.5" aria-hidden />{l}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-hidden rounded-xl bg-slate-100 p-2 ring-1 ring-inset ring-slate-900/[0.05]">
              {preview
                ? <iframe srcDoc={preview} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" title="תצוגה חיה של המייל"
                    className={`mx-auto block h-[720px] rounded-lg bg-white transition-[width] ${device === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'}`} />
                : <div className="flex h-[720px] items-center justify-center text-sm text-slate-500"><Loader2 className="ml-2 h-4 w-4 animate-spin" aria-hidden />טוען תצוגה...</div>}
            </div>
            <p className="mt-2 text-xs text-slate-500">כך ייראה המייל אצל הנמען. השינויים נשמרים אוטומטית.</p>
          </div>
        </div>
      </div>
    </div>
  )
}

/** אישור לפני עדכון תבנית קיימת: דריסה, או שמירת המייל כעותק חדש כך שהמקור נשאר. */
function ConfirmUpdateDialog({ name, busy, onOverwrite, onDuplicate, onCancel }: {
  name: string; busy: boolean; onOverwrite: () => void; onDuplicate: () => void; onCancel: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onClick={onCancel}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="tpl-upd-title" aria-describedby="tpl-upd-desc" dir="rtl"
        onClick={e => e.stopPropagation()} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-900/10">
        <h2 id="tpl-upd-title" className="text-lg font-bold text-slate-900">לעדכן את התבנית &quot;{name}&quot;?</h2>
        <p id="tpl-upd-desc" className="text-sm leading-relaxed text-slate-600">
          האם אתם בטוחים שברצונכם לעדכן את התבנית הנוכחית? העדכון עלול לדרוס את מה שכבר מוגדר בה.
        </p>
        <div className="flex flex-col gap-2">
          <button type="button" autoFocus className={`${btnPrimary} w-full`} disabled={busy} onClick={onDuplicate}>
            שכפול התבנית
            <span className="text-xs font-normal opacity-90">(המייל יישמר כעותק חדש, והתבנית הקיימת לא תשתנה)</span>
          </button>
          <button type="button" className={`${btnDanger} w-full`} disabled={busy} onClick={onOverwrite}>כן, אני בטוח</button>
          <button type="button" className={`${btnGhost} w-full`} onClick={onCancel}>ביטול</button>
        </div>
      </div>
    </div>
  )
}

function PanelGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-semibold text-slate-500">{title}</h4>
      {children}
    </section>
  )
}

function PanelItem({ snippet, icon: Icon, onAdd }: { snippet: Snippet; icon: React.ElementType; onAdd: (html: string) => void }) {
  return (
    <button type="button" draggable onClick={() => onAdd(snippet.html)}
      onDragStart={e => { e.dataTransfer.setData('application/x-gilyon-snippet', snippet.html); e.dataTransfer.effectAllowed = 'copy' }}
      className="flex min-h-9 w-full cursor-grab items-center gap-2 rounded-lg bg-white px-2.5 text-sm text-slate-700 ring-1 ring-slate-200 hover:ring-[#2563eb]/40">
      <Icon className="h-4 w-4 text-slate-500" aria-hidden />{snippet.label}
    </button>
  )
}
