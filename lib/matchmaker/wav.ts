// אימות וקידוד של קובצי WAV להקלטות המערכת. טכנוליין מקבלת את אותו פורמט של הקול הקיים:
// PCM מונו 8000Hz, 16 ביט. ההמרה מכל פורמט נעשית בדפדפן (encodeWav), והשרת מאמת (checkWav).
export const WAV_RATE = 8000
export const MAX_WAV_BYTES = 5 * 1024 * 1024
const MIN_DATA_BYTES = 1600 // חצי שנייה

export type WavCheck = { ok: true; seconds: number } | { ok: false; error: string }

export function checkWav(buf: Uint8Array): WavCheck {
  if (buf.length > MAX_WAV_BYTES) return { ok: false, error: 'הקובץ גדול מדי (עד 5MB, כארבע דקות)' }
  if (buf.length < 44) return { ok: false, error: 'הקובץ אינו WAV תקין' }
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const tag = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return { ok: false, error: 'הקובץ אינו WAV תקין' }
  let fmtOk = false
  for (let o = 12; o + 8 <= buf.length;) {
    const size = v.getUint32(o + 4, true)
    if (tag(o) === 'fmt ' && size >= 16 && o + 24 <= buf.length) {
      const format = v.getUint16(o + 8, true), channels = v.getUint16(o + 10, true)
      const rate = v.getUint32(o + 12, true), bits = v.getUint16(o + 22, true)
      if (format !== 1 || channels !== 1 || rate !== WAV_RATE || bits !== 16) {
        return { ok: false, error: 'הקובץ חייב להיות WAV מונו, 8000Hz, 16 ביט. ההעלאה מהמסך ממירה אוטומטית.' }
      }
      fmtOk = true
    } else if (tag(o) === 'data') {
      if (!fmtOk) return { ok: false, error: 'הקובץ אינו WAV תקין' }
      const len = Math.min(size, buf.length - o - 8)
      if (len < MIN_DATA_BYTES) return { ok: false, error: 'ההקלטה קצרה מדי' }
      return { ok: true, seconds: len / (WAV_RATE * 2) }
    }
    o += 8 + size + (size % 2)
  }
  return { ok: false, error: 'הקובץ אינו WAV תקין' }
}

/** דגימות מונו (‎-1..1) בקצב נתון → קובץ WAV של 16 ביט. */
export function encodeWav(samples: Float32Array, rate = WAV_RATE): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2)
  const v = new DataView(out.buffer)
  const put = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i) }
  put(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); put(8, 'WAVE'); put(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  put(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return out
}

/** קובץ שמע בכל פורמט שהדפדפן מפענח → WAV מונו 8000Hz. רץ בדפדפן בלבד. */
export async function fileToWav8k(file: Blob): Promise<Uint8Array> {
  const ctx = new AudioContext()
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer())
    const frames = Math.max(1, Math.ceil(decoded.duration * WAV_RATE))
    const off = new OfflineAudioContext(1, frames, WAV_RATE)
    const src = off.createBufferSource()
    src.buffer = decoded
    src.connect(off.destination)
    src.start()
    return encodeWav((await off.startRendering()).getChannelData(0))
  } finally { void ctx.close() }
}
