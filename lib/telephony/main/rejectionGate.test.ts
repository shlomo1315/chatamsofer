import { describe, it, expect } from 'vitest'
import { rejectionGate, callerEntryGate, spokenRejectReason, manualRejectMessage } from './rejectionGate'
import { outOfRefReason } from '@/lib/outOfRefReason'
import { TOO_FEW_PREFIX } from '@/lib/minGenerations'

const auto = { eligibility_status: 'rejected', deep_review_reason: outOfRefReason(3, 'פלוני'), rejection_reason: 'סדר הדורות אינו תקין' }
const tooFew = { eligibility_status: 'rejected', deep_review_reason: `${TOO_FEW_PREFIX}: 5 דורות` }
const manual = { eligibility_status: 'rejected', deep_review_reason: null, rejection_reason: 'אינכם מצאצאי החתם סופר\nלפי הבדיקה' }
const ok = { eligibility_status: 'approved' }

describe('שער הדחייה בשלוחת החגים (16.12)', () => {
  it('נדחה אוטומטית עובר, נדחה ידנית נחסם עם הסיבה', () => {
    expect(rejectionGate(auto)).toEqual({ kind: 'auto' })
    expect(rejectionGate(tooFew)).toEqual({ kind: 'auto' })
    expect(rejectionGate(manual)).toEqual({ kind: 'manual', reason: 'אינכם מצאצאי החתם סופר. לפי הבדיקה' })
    expect(rejectionGate(ok)).toEqual({ kind: 'none' })
    expect(rejectionGate({ eligibility_status: 'deep_review' })).toEqual({ kind: 'none' })
  })
  it('הסיבה לטלפון: שורה אחת, בלי סימנים, בלי נקודה בסוף', () => {
    expect(spokenRejectReason('  "כפול" **בדיקה**.\n\n')).toBe('כפול בדיקה')
    expect(spokenRejectReason(null)).toBe('')
    expect(spokenRejectReason('א'.repeat(400)).length).toBe(300)
  })
  it('בכניסה לקו: חסימה רק כשכל המשפחות על המספר נדחו ידנית', () => {
    expect(callerEntryGate([manual])).toEqual({ block: { reason: 'אינכם מצאצאי החתם סופר. לפי הבדיקה' }, notice: false })
    expect(callerEntryGate([manual, ok])).toEqual({ block: null, notice: false })
    expect(callerEntryGate([auto, ok])).toEqual({ block: null, notice: true })
    expect(callerEntryGate([auto, manual])).toEqual({ block: null, notice: true })
    expect(callerEntryGate([])).toEqual({ block: null, notice: false })
  })
  it('נוסח: עם סיבה או בלי', () => {
    expect(manualRejectMessage('סיבה')).toEqual(['family_rejected_reason', { reason: 'סיבה' }])
    expect(manualRejectMessage('')).toEqual(['family_rejected_noreason'])
  })
})

describe('17.12 — נעולה מלפני התיקון נחשבת אוטומטית בקו', async () => {
  const { rejectionGate } = await import('./rejectionGate')
  const { OUT_OF_REF_FAMILY_TEXT } = await import('@/lib/outOfRefReason')
  it('סיבת בדיקה מעמיקה + נוסח מחוץ לקובץ → auto (הודעה ושיוך, לא חסימה)', () => {
    expect(rejectionGate({ eligibility_status: 'rejected', deep_review_reason: 'המשפחה שינתה בעצמה את חמשת הדורות הראשונים (דור 3), נדרשת בדיקת מנהל', rejection_reason: OUT_OF_REF_FAMILY_TEXT }))
      .toEqual({ kind: 'auto' })
  })
})
