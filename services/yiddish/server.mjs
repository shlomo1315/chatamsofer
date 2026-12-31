// שירות היידיש: תרגום מעברית ליידיש ויצירת קול ביידיש למשפטי המרכזייה.
//
// רץ כשירות נפרד מהאתר (המודלים כ-570MB וצורכים זיכרון), ורק השרת של האתר פונה אליו:
// כל בקשה חייבת את הכותרת x-yiddish-secret = YIDDISH_SERVICE_SECRET.
// המנוע עצמו (yiddish.mjs) מגיע מוכן, ואין לשנות אותו. רישיונות: NOTICE.md.
//
//   POST /translate  { text }  →  { yiddish }
//   POST /speak      { text }  →  audio/wav (8kHz, 16bit, מונו)
//   GET  /health               →  { ok: true }
import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { translate, speak, YiddishError } from './yiddish.mjs'

const PORT = Number(process.env.PORT || 8080)
const SECRET = process.env.YIDDISH_SERVICE_SECRET || ''
const GEMINI = { apiKey: process.env.GEMINI_API_KEY || '', model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' }
const MAX_TEXT = 1000
const MAX_BODY = 16 * 1024

if (SECRET.length < 24) {
  console.error('[yiddish] חסר YIDDISH_SERVICE_SECRET (לפחות 24 תווים). השירות לא עולה בלי סוד.')
  process.exit(1)
}

const secretOk = (got) => {
  const a = Buffer.from(String(got ?? ''))
  const b = Buffer.from(SECRET)
  return a.length === b.length && timingSafeEqual(a, b)
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readText(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new YiddishError('הבקשה ארוכה מדי', 413)
    chunks.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new YiddishError('בקשה לא תקינה') }
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text) throw new YiddishError('חסר טקסט')
  if (text.length > MAX_TEXT) throw new YiddishError(`הטקסט ארוך מ-${MAX_TEXT} תווים`)
  return text
}

const server = createServer(async (req, res) => {
  const path = (req.url || '/').split('?')[0]
  if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true })
  if (req.method !== 'POST' || (path !== '/translate' && path !== '/speak')) return json(res, 404, { error: 'לא נמצא' })
  if (!secretOk(req.headers['x-yiddish-secret'])) return json(res, 403, { error: 'אין הרשאה' })
  const started = Date.now()
  try {
    const text = await readText(req)
    if (path === '/translate') {
      const yiddish = await translate(text, GEMINI)
      console.log(`[yiddish] translate chars=${text.length} ms=${Date.now() - started}`)
      return json(res, 200, { yiddish })
    }
    const wav = await speak(text)
    console.log(`[yiddish] speak chars=${text.length} bytes=${wav.length} ms=${Date.now() - started}`)
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length, 'cache-control': 'no-store' })
    return res.end(wav)
  } catch (e) {
    if (e instanceof YiddishError) return json(res, e.status || 400, { error: e.message })
    console.error('[yiddish] שגיאה:', e instanceof Error ? e.message : e)
    return json(res, 500, { error: 'שגיאה בשירות היידיש — נא לנסות שוב' })
  }
})

// יצירת קול ראשונה מורידה את המודלים — זמן תשובה ארוך מברירת המחדל.
server.requestTimeout = 10 * 60_000
// בדיקה עצמית בעלייה (YIDDISH_SELF_TEST=1): תרגום + קול אמיתיים, ותוצאה בלוג. גם מוריד את המודלים מראש.
async function selfTest() {
  const started = Date.now()
  try {
    const yiddish = await translate('ברוכים הבאים להיכל החתם סופר. לשמיעת עדכונים הקישו 1', GEMINI)
    console.log(`[yiddish:self-test] translate ok ms=${Date.now() - started} text=${yiddish}`)
    const t = Date.now()
    const wav = await speak(yiddish)
    const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    const head = wav.subarray(0, 4).toString('ascii') + '/' + wav.subarray(8, 12).toString('ascii')
    console.log(`[yiddish:self-test] speak ok ms=${Date.now() - t} bytes=${wav.length} ${head} format=${v.getUint16(20, true)} channels=${v.getUint16(22, true)} rate=${v.getUint32(24, true)} bits=${v.getUint16(34, true)} seconds=${((wav.length - 44) / 16000).toFixed(1)}`)
  } catch (e) {
    console.error(`[yiddish:self-test] FAILED ms=${Date.now() - started}: ${e instanceof Error ? e.message : e}`)
  }
}
if (process.env.YIDDISH_SELF_TEST === '1') setTimeout(selfTest, 1000)

// '::' — הרשת הפרטית של Railway היא IPv6 בלבד. בסביבה בלי IPv6 נופלים ל-IPv4.
const listen = (host) => server.listen(PORT, host, () => console.log(`[yiddish] מאזין ב-${host} פורט ${PORT}`))
server.once('error', (e) => {
  if (e?.code !== 'EAFNOSUPPORT') throw e
  listen('0.0.0.0')
})
listen(process.env.HOST || '::')
