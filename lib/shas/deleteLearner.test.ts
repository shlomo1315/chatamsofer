import { describe, expect, it, vi } from 'vitest'
import { callFolders, deleteLearner } from './deleteLearner'

function fakeDb(learner: Record<string, unknown> | null, deleteError: { message: string } | null = null) {
  const deleted: string[] = []
  const list = vi.fn(async () => ({ data: [{ name: 'first-1.mp3' }, { name: 'name.mp3' }], error: null }))
  const remove = vi.fn(async () => ({ error: null }))
  const db = {
    from: (table: string) => ({
      select: () => table === 'shas_learners'
        ? { eq: () => ({ maybeSingle: async () => ({ data: learner, error: null }) }) }
        : { eq: () => ({ is: async () => ({ count: 2 }) }) },
      delete: () => ({ eq: async (_c: string, id: string) => { if (!deleteError) deleted.push(id); return { error: deleteError } } }),
    }),
    storage: { from: () => ({ list, remove }) },
  }
  return { db: db as never, deleted, list, remove }
}

const LEARNER = { id: 'L1', full_name: 'משה כהן', is_test: true, name_audio: 'shas/calls/abc/name.mp3', city_audio: 'shas/calls/abc/city-1.mp3' }

describe('מחיקת נרשם', () => {
  it('מוחק את הנרשם ואת כל הקלטות השיחה שלו', async () => {
    const f = fakeDb(LEARNER)
    expect(await deleteLearner(f.db, 'L1')).toEqual({ ok: true, name: 'משה כהן', isTest: true, commitments: 2, recordings: 2 })
    expect(f.deleted).toEqual(['L1'])
    expect(f.list).toHaveBeenCalledTimes(1)
    expect(f.remove).toHaveBeenCalledWith(['shas/calls/abc/first-1.mp3', 'shas/calls/abc/name.mp3'])
  })
  it('נרשם שלא קיים → not_found, בלי מחיקה', async () => {
    const f = fakeDb(null)
    expect(await deleteLearner(f.db, 'L1')).toEqual({ ok: false, reason: 'not_found' })
    expect(f.deleted).toEqual([])
  })
  it('המחיקה נכשלה → ההקלטות נשארות', async () => {
    const f = fakeDb(LEARNER, { message: 'x' })
    expect(await deleteLearner(f.db, 'L1')).toEqual({ ok: false, reason: 'error' })
    expect(f.remove).not.toHaveBeenCalled()
  })
  it('רק תיקיית שיחה מלאה — לא נתיב אחר בדלי', () => {
    expect(callFolders(['shas/calls/a-1/name.mp3', 'shas/calls/a-1/city-2.mp3', null, 'shas/name.mp3', 'other/calls/a/x.mp3', 'shas/calls/../x.mp3', 'FILE123']))
      .toEqual(['shas/calls/a-1'])
  })
})
