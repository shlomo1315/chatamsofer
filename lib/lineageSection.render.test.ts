// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { LineageSection } from '../components/lineage/LineageSection'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (02.12) הרכיב המשותף לסדר הדורות — האזור האישי, טפסי לידה/הלוואה/סיוע רפואי.
// התצוגה בעיצוב הכרטסת, והתיקון בבורר מהרשימה המאושרת — לא שדות טקסט חופשיים.
// ─────────────────────────────────────────────────────────────────────────────

const settle = async (fn: () => void) => { flushSync(fn); for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)) }
const btn = (label: string) => [...document.body.querySelectorAll('button')].find(b => b.textContent?.includes(label))

let root: Root | null = null
let host: HTMLElement
afterEach(() => { root?.unmount(); root = null; host?.remove(); vi.unstubAllGlobals() })

const ROOT = { id: 'root', name: 'מרן החתם סופר זי"ע', generation: 1, parent_id: null, status: 'verified' }
const KSAV = { id: 'ksav', name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', generation: 2, parent_id: 'root', status: 'verified', relation: 'son' }
const MICHTAV = { id: 'michtav', name: 'רבי שמעון סופר "בעל מכתב סופר"', generation: 2, parent_id: 'root', status: 'verified', relation: 'son' }

const chain = [
  { generation: 1, name: 'מרן החתם סופר זי"ע', relation: null },
  { generation: 2, name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', relation: 'son' as const },
  { generation: 3, name: 'רבי יצחק צבי ורויזא פריי', relation: 'son_in_law' as const },
]

function stubLineageApi() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('parent_id=root')) return new Response(JSON.stringify({ nodes: [KSAV, MICHTAV] }))
    if (u.includes('parent_id=')) return new Response(JSON.stringify({ nodes: [] }))
    return new Response(JSON.stringify({ nodes: [ROOT] }))
  }))
}

async function mount(props: Partial<Parameters<typeof LineageSection>[0]> = {}) {
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  await settle(() => root!.render(createElement(LineageSection, { chain, selfName: 'משה ושרה כהן', title: 'אילן היוחסין', ...props })))
}

describe('LineageSection — תצוגה ותיקון אחידים', () => {
  it('מציג את השרשרת בעיצוב המדרגות, עם כותרת וכפתור תיקון', async () => {
    await mount()
    expect(host.querySelector('h2')?.textContent).toBe('אילן היוחסין')
    const names = [...host.querySelectorAll('ol:not([data-ruler]) li')].map(li => li.textContent)
    expect(names).toHaveLength(3)
    expect(names[1]).toContain('הכתב סופר')
    expect(names[2]).toContain('חתן')
    expect(btn('תיקון סדר הדורות')).toBeTruthy()
    // אין שדות טקסט חופשיים במצב תצוגה
    expect(host.querySelectorAll('input')).toHaveLength(0)
  })

  it('תיקון פותח את הבורר מהרשימה המאושרת, טעון בשרשרת הרשומה', async () => {
    stubLineageApi()
    await mount()
    await settle(() => btn('תיקון סדר הדורות')!.click())
    expect(host.textContent).toContain('תיקון')
    // הבורר נטען: דור 1 קבוע ומדרגות של הדורות שנטענו מראש
    expect(host.textContent).toContain('קבוע')
    expect(btn('שליחת התיקון')).toBeTruthy()
    expect(btn('ביטול')).toBeTruthy()
    // אין יותר "השם הנכון" חופשי לכל דור
    expect(host.textContent).not.toContain('השם הנכון')
  })

  it('הדור שנכשל בבדיקה מסומן באדום, והשאר ניטרלי', async () => {
    await mount({ failedGen: 3 })
    const items = [...host.querySelectorAll('ol:not([data-ruler]) li')]
    expect(items[2].className).not.toBe(items[1].className)
  })

  it('פתיחה מבחוץ (openSignal) פותחת את התיקון', async () => {
    stubLineageApi()
    await mount({ openSignal: 0 })
    expect(btn('שליחת התיקון')).toBeFalsy()
    await settle(() => root!.render(createElement(LineageSection, { chain, selfName: 'משה', openSignal: 1 })))
    expect(btn('שליחת התיקון')).toBeTruthy()
  })

  it('בלי שרשרת — "הוספת סדר הדורות" והודעה', async () => {
    await mount({ chain: [] })
    expect(btn('הוספת סדר הדורות')).toBeTruthy()
    expect(host.textContent).toContain('עדיין לא נרשם סדר דורות')
  })
})
