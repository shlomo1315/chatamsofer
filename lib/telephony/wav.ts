// בדיקה וחיבור של קובצי WAV פשוטים (PCM) — הפורמט שהמרכזייה מקבלת: 8kHz, 16bit, מונו.

export type WavInfo = { format: number; channels: number; sampleRate: number; bits: number; data: Uint8Array }

/** קורא כותרת RIFF/WAVE ואת מקטע ה-data. null ⇒ לא WAV תקין. */
export function parseWav(buf: Uint8Array): WavInfo | null {
  if (buf.length < 44) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const tag = (at: number) => String.fromCharCode(buf[at], buf[at + 1], buf[at + 2], buf[at + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let at = 12
  let fmt: Omit<WavInfo, 'data'> | null = null
  while (at + 8 <= buf.length) {
    const id = tag(at)
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (id === 'fmt ' && size >= 16 && body + 16 <= buf.length) {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      }
    } else if (id === 'data') {
      if (!fmt) return null
      return { ...fmt, data: buf.subarray(body, Math.min(buf.length, body + size)) }
    }
    at = body + size + (size % 2)
  }
  return null
}

/** WAV שהמרכזייה יכולה להשמיע: PCM, מונו, 8000Hz, 16bit, ולא ריק. */
export function phoneWavError(buf: Uint8Array): string | null {
  const w = parseWav(buf)
  if (!w) return 'הקובץ שנוצר אינו WAV תקין'
  if (w.format !== 1 || w.channels !== 1 || w.sampleRate !== 8000 || w.bits !== 16) {
    return `פורמט הקול לא מתאים למרכזייה (${w.sampleRate}Hz, ${w.bits}bit, ${w.channels} ערוצים)`
  }
  if (w.data.length < 1600) return 'הקול שנוצר ריק'
  return null
}

/** בונה WAV מ-PCM (מונו, 16bit). */
export function buildWav(pcm: Uint8Array, sampleRate = 8000): Uint8Array {
  const out = new Uint8Array(44 + pcm.length)
  const view = new DataView(out.buffer)
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  ascii(0, 'RIFF'); view.setUint32(4, 36 + pcm.length, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  ascii(36, 'data'); view.setUint32(40, pcm.length, true)
  out.set(pcm, 44)
  return out
}

/** מחבר כמה WAV של טלפון לקובץ אחד, עם שקט קצר ביניהם (במקום המשתנים). */
export function joinPhoneWavs(files: Uint8Array[], gapSec = 0.4): Uint8Array {
  const gap = new Uint8Array(Math.round(8000 * gapSec) * 2)
  const chunks: Uint8Array[] = []
  for (const f of files) {
    const w = parseWav(f)
    if (!w) continue
    if (chunks.length) chunks.push(gap)
    chunks.push(w.data)
  }
  const pcm = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0))
  let at = 0
  for (const c of chunks) { pcm.set(c, at); at += c.length }
  return buildWav(pcm)
}
