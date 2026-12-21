import { describe, it, expect } from 'vitest'
import { LINE_TEXT_TO_ID, LINE_VOICE_MESSAGES, speakable } from './lineVoice'
import { applyLineVoice, topTurn } from './line'
import { T } from './texts'
import { kvitelTurn } from '../main/kvitel'
import { VOICE_FILE_RE, VOICE_MESSAGES, tlNameOf, voiceFiles } from '@/lib/matchmaker/conferenceVoices'
import { VOICE_TEXTS } from '../matchmakers/conferenceTurn'
import type { TlFile, TlResult } from '../types'

const texts = (r: TlResult) => [r].flat().flatMap((x) => ('files' in x && x.files ? x.files : []))
  .map((f) => ('text' in f ? f.text : '')).filter(Boolean)

describe('ההודעות הקבועות של קו היכל החתם סופר בקול Herzl (21.12)', () => {
  it('מזהים ייחודיים, תקינים לשם קובץ, וכל טקסט שייך להודעה אחת בלבד', () => {
    const ids = LINE_VOICE_MESSAGES.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(LINE_TEXT_TO_ID.size).toBe(ids.length)
    for (const id of ids) {
      expect(VOICE_FILE_RE.exec(`${id}-aaaaaaaaaaaa.wav`)?.[1]).toBe(id)
      expect(tlNameOf(`${id}-aaaaaaaaaaaa.wav`)).toBe(`mm_${id}_aaaaaaaaaaaa`)
    }
    // הרשימה של מנגנון הקול כוללת את כולן, ולכל אחת נוסח לקריין
    const all = new Set<string>(VOICE_MESSAGES.map((m) => m.id))
    for (const id of ids) { expect(all.has(id)).toBe(true); expect(VOICE_TEXTS[id]).toBeTruthy() }
  })

  it('הנוסח לקריין בלי ראשי תיבות שנקראים כאותיות', () => {
    for (const m of LINE_VOICE_MESSAGES) expect(speakable(m.text)).not.toMatch(/[א-ת]"[א-ת]/)
    expect(speakable(T.shasIntro)).toContain('עשרים וחמישה בתשרי')
  })

  it('כל ההודעות במסלול הקוויטל מוכרות (חוץ מהשמות עצמם)', () => {
    const saved = [{ name: 'משה', relation: 'בן', parentName: 'שרה', requestType: 'רפואה', requestNote: null }]
    const results = [
      kvitelTurn({}, []).result, kvitelTurn({}, saved as never).result, kvitelTurn({ kv_confirm: '2' }, saved as never).result,
      kvitelTurn({ kv_confirm: '1' }, saved as never).result, kvitelTurn({ PATH_kv_rec: '/r.wav' }, []).result,
    ]
    const unknown = results.flatMap(texts).filter((t) => !LINE_TEXT_TO_ID.has(t) && !t.includes('משה'))
    expect(unknown).toEqual([])
  })

  it('פריט קבוע מוחלף בקובץ, מה שמשתנה לפי המתקשר נשאר בהקראה', () => {
    const r: TlResult = [{ type: 'simpleMenu', name: 'x', enabledKeys: '1,2', files: [{ text: T.heard }, { text: 'משה כהן' }, { text: T.confirmOrRedo }, { digits: '0501234567' }] }]
    const out = applyLineVoice(r, (id) => [{ fileName: `mm_${id}` }])
    expect(texts(out)).toEqual(['משה כהן'])
    const files = [out].flat().flatMap((x) => ('files' in x ? x.files ?? [] : [])) as TlFile[]
    expect(files).toEqual([{ fileName: 'mm_line_heard' }, { text: 'משה כהן' }, { fileName: 'mm_line_confirm_redo' }, { digits: '0501234567' }])
  })

  it('לפני שהקובץ הועלה לשלוחה — הטקסט נשאר (voiceFiles)', () => {
    const t = topTurn({}, {}, false)
    const map = { line_welcome_sys: 'line_welcome_sys-aaaaaaaaaaaa.wav' }
    const before = applyLineVoice(t.result!, (id, text) => voiceFiles(map, id, text, { state: { ext: '17791', uploaded: [], generated: [] }, ext: '17791' }))
    expect(texts(before)).toContain(T.welcome)
    const after = applyLineVoice(t.result!, (id, text) => voiceFiles(map, id, text, { state: { ext: '17791', uploaded: ['mm_line_welcome_sys_aaaaaaaaaaaa'], generated: [] }, ext: '17791' }))
    expect(texts(after)).not.toContain(T.welcome)
    expect(JSON.stringify(after)).toContain('mm_line_welcome_sys_aaaaaaaaaaaa')
  })
})
