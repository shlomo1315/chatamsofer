import { describe, it, expect } from 'vitest'
import { LINE_TEXT_TO_ID, LINE_VOICE_MESSAGES, speakable } from './lineVoice'
import { applyLineVoice, topTurn } from './line'
import { T } from './texts'
import { lineKvitelTurn } from './kvitelLane'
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
      lineKvitelTurn({}, []).result, lineKvitelTurn({}, saved as never).result, lineKvitelTurn({ kv_confirm: '2' }, saved as never).result,
      lineKvitelTurn({ kv_confirm: '1' }, saved as never).result, lineKvitelTurn({ PATH_kv_rec: '/r.wav' }, []).result,
      lineKvitelTurn({ PATH_kv_rec: '/r.wav', kv_ok1: '1' }, []).result, lineKvitelTurn({ PATH_kv_rec: '/r.wav', kv_ok1: '2' }, []).result,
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

describe('מסלול הקוויטל בקו (21.12): בלי "שלום" שני, אישור הקלטה משלנו, הקלטה מחדש', () => {
  const all = (r: TlResult) => texts(r).join(' ')
  const saved = [{ name: 'משה', relation: 'ben', parentName: 'שרה', requestType: 'refua', requestNote: null }] as never

  it('אין "שלום, כאן קוויטלאך" — ישר להקלטה או לשמות הקודמים', () => {
    expect(all(lineKvitelTurn({}, []).result)).not.toContain('שלום')
    expect(all(lineKvitelTurn({}, []).result)).toContain('נא אמרו אחרי הצליל')
    const prev = all(lineKvitelTurn({}, saved).result)
    expect(prev).not.toContain('שלום')
    expect(prev).toContain('השמות ששלחתם בפעם הקודמת')
  })

  it('ההקלטה בלי אישור של טכנוליין, ואחריה "לשליחה 1, להקלטה מחדש 2" — וההקלטה נשמרת כבר עכשיו', () => {
    const first = lineKvitelTurn({}, []).result
    expect(first).toMatchObject({ type: 'record', name: 'kv_rec', confirm: 'no' })
    const t = lineKvitelTurn({ PATH_kv_rec: '/r1.wav', FILEID_kv_rec: 'F1' }, [])
    expect(t.action).toEqual({ kind: 'recording', take: 1, path: '/r1.wav', fileId: 'F1' })
    expect(t.result).toMatchObject({ type: 'simpleMenu', name: 'kv_ok1', enabledKeys: '1,2' })
    expect(all(t.result)).toContain('לשליחת השמות שהקלטתם הקישו 1')
  })

  it('1 או בלי הקשה = נשלח; 2 = הקלטה חדשה בשם חדש, עד 3 הקלטות', () => {
    expect(all(lineKvitelTurn({ PATH_kv_rec: '/r1', kv_ok1: '1' }, []).result)).toContain('השמות נקלטו')
    expect(all(lineKvitelTurn({ PATH_kv_rec: '/r1', kv_ok1: 'ERROR' }, []).result)).toContain('השמות נקלטו')
    const redo = lineKvitelTurn({ PATH_kv_rec: '/r1', kv_ok1: '2' }, [])
    expect(redo.result).toMatchObject({ type: 'record', name: 'kv_rec2' })
    // ה-REQUEST מצטבר: ההקלטה השנייה נקראת גם כשהראשונה והתשובה עליה עדיין בפרמטרים
    const second = lineKvitelTurn({ PATH_kv_rec: '/r1', kv_ok1: '2', PATH_kv_rec2: '/r2' }, [])
    expect(second.action).toMatchObject({ kind: 'recording', take: 2, path: '/r2' })
    expect(second.result).toMatchObject({ name: 'kv_ok2' })
    const third = lineKvitelTurn({ PATH_kv_rec: '/r1', kv_ok1: '2', PATH_kv_rec2: '/r2', kv_ok2: '2', PATH_kv_rec3: '/r3', kv_ok3: '2' }, [])
    expect(all(third.result)).toContain('השמות נקלטו')
  })

  it('שמות שמורים: 1 שולח אותם, 2 להקלטה', () => {
    expect(lineKvitelTurn({ kv_confirm: '1' }, saved).action).toEqual({ kind: 'saved' })
    expect(lineKvitelTurn({ kv_confirm: '2' }, saved).result).toMatchObject({ type: 'record', name: 'kv_rec' })
  })
})
