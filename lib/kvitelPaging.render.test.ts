// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }))

import KvitelClient from '../app/admin/kvitel/KvitelClient'
import type { KvitelFilters, KvitelRequestRow } from './kvitelQuery'

// 🔴 10.12.2026: "בכל מחיקת שם מהרשימה הוא מחזיר אותי לעמוד הראשון".
// המחיקה (וגם הרענון כל 15 שניות) מביאה רשימה חדשה מהשרת — העמוד חייב להישאר במקומו.

const settle = async (fn: () => void) => { flushSync(fn); for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }
let root: Root | null = null
let host: HTMLElement
afterEach(() => { root?.unmount(); root = null; host?.remove() })

const row = (n: number): KvitelRequestRow => ({
  id: `r${n}`, channel: 'web', status: 'pending', contact_name: `מגיש ${n}`, contact_phone: null, contact_email: null,
  raw_text: null, recording_url: null, note: null, submitted_at: '2026-12-01T10:00:00Z', done_at: null,
  kvitel_request_lines: [{ id: `l${n}`, position: 0, name: `שם${n}`, relation: 'ben', parent_name: 'לאה', request_type: 'refua', request_note: null, flagged: false, flag_reason: null }],
})
const all = Array.from({ length: 120 }, (_, i) => row(i + 1))
const baseFilters: KvitelFilters = { from: null, to: null, status: 'all', channel: null, type: null, q: '' }

const render = (rows: KvitelRequestRow[], filters = baseFilters) => settle(() => root!.render(createElement(KvitelClient, {
  allRows: rows, canEdit: true, onReload: () => {}, filters,
})))
const currentPage = () => [...host.querySelectorAll('button')].find(b => /^\d+$/.test(b.textContent ?? '') && b.className.includes('bg-navy'))?.textContent
const next = () => [...host.querySelectorAll('button')].find(b => b.textContent?.includes('הבא')) as HTMLButtonElement

async function mountOnPage2() {
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  await render(all)
  expect(currentPage()).toBe('1')
  await settle(() => next().click())
  expect(currentPage()).toBe('2')
}

describe('דפדוף ברשימת הקוויטלאך', () => {
  it('מחיקת בקשה (הרשימה חוזרת מהשרת קצרה באחת) — נשארים בעמוד 2', async () => {
    await mountOnPage2()
    await render(all.filter(r => r.id !== 'r60'))
    expect(currentPage()).toBe('2')
  })

  it('מחיקת שם מתוך בקשה ורענון אוטומטי עם בקשה חדשה — נשארים בעמוד 2', async () => {
    await mountOnPage2()
    await render(all.map(r => (r.id === 'r55' ? { ...r, kvitel_request_lines: [] } : r)))
    expect(currentPage()).toBe('2')
    await render([...all, row(121)])
    expect(currentPage()).toBe('2')
  })

  it('שינוי סינון כן מחזיר לעמוד 1', async () => {
    await mountOnPage2()
    await render(all, { ...baseFilters, from: '2026-11-01' })
    expect(currentPage()).toBe('1')
  })

  it('העמוד נמחק כולו — נצמדים לעמוד האחרון שנשאר, לא לראשון', async () => {
    await mountOnPage2()
    await settle(() => next().click())
    expect(currentPage()).toBe('3')
    await render(all.slice(0, 90))
    expect(currentPage()).toBe('2')
  })
})
