import { beforeEach, describe, expect, it, vi } from 'vitest'

const ingested: Record<string, unknown>[] = []
let audio: ArrayBuffer | null = new ArrayBuffer(1000)
vi.mock('@/lib/kvitelIngest', () => ({
  ingestKvitel: async (_db: unknown, s: Record<string, unknown>) => { ingested.push(s); return { ok: true, requestId: 'R1', status: 'review' } },
}))
vi.mock('./recordings', () => ({
  downloadKvitelLineFile: async () => audio,
  storeAudio: async (_db: unknown, key: string) => key,
}))
vi.mock('@/lib/elevenStt', () => ({ transcribeHebrewDetailed: async () => ({ ok: true, text: 'משה בן שרה לרפואה' }) }))
vi.mock('@/lib/kvitelEmail', () => ({
  namesFromTranscriptText: async () => ({ lines: [{ name: 'משה', relation: 'בן', parentName: 'שרה', requestType: 'refua' }], flags: [null] }),
}))

import { processKvitelRecording, saveKvitelRecording } from './kvitelLane'

function fakeDb() {
  const calls: { table: string; op: string; row: unknown }[] = []
  const db = {
    from: (table: string) => ({
      insert: async (row: unknown) => { calls.push({ table, op: 'insert', row }); return { error: null } },
      update: (row: unknown) => ({ eq: async () => { calls.push({ table, op: 'update', row }); return { error: null } } }),
    }),
  }
  return { db: db as never, calls }
}

beforeEach(() => { ingested.length = 0; audio = new ArrayBuffer(1000) })

describe('קוויטל מהקו החדש', () => {
  it('הבקשה נשמרת מיד, עוד לפני ההורדה והתמלול', async () => {
    const { db } = fakeDb()
    const id = await saveKvitelRecording(db, { callId: 'C1', phone: '0501234567', fileId: 'F1' })
    expect(id).toBe('R1')
    expect(ingested[0]).toMatchObject({ channel: 'phone', status: 'review', lines: [], recordingUrl: 'technoline:F1', sourceRef: 'C1' })
  })

  it('ברקע: עותק בדלי, תמלול והשמות נכנסים לבקשה', async () => {
    const { db, calls } = fakeDb()
    await processKvitelRecording(db, 'R1', { callId: 'C1', fileId: 'F1' })
    const lines = calls.find((c) => c.table === 'kvitel_request_lines')
    expect(lines?.row).toEqual([expect.objectContaining({ request_id: 'R1', name: 'משה', parent_name: 'שרה', flagged: true })])
    const upd = calls.find((c) => c.table === 'kvitel_requests')
    expect(upd?.row).toMatchObject({ recording_url: 'kvitel/phone/C1.mp3', raw_text: 'משה בן שרה לרפואה' })
    expect(String((upd?.row as { note: string }).note)).toContain('השמות מתמלול ElevenLabs')
  })

  it('ההקלטה לא הורדה — הבקשה נשארת עם הערה, בלי שמות', async () => {
    audio = null
    const { db, calls } = fakeDb()
    await processKvitelRecording(db, 'R1', { callId: 'C1', fileId: 'F1' })
    expect(calls.some((c) => c.table === 'kvitel_request_lines')).toBe(false)
    expect(String((calls.find((c) => c.table === 'kvitel_requests')?.row as { note: string }).note)).toContain('לא הורדה מטכנוליין')
  })
})
