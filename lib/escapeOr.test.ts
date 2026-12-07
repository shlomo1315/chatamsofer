import { describe, it, expect } from 'vitest'
import { escapeOr } from './escapeOr'

describe('escapeOr — נטרול תוחמים ב-.or()', () => {
  it('פסיק וסוגריים הופכים לרווח — לא ניתן להוסיף תנאי', () => {
    expect(escapeOr('כהן,id.neq.0')).toBe('כהן id.neq.0')
    expect(escapeOr('a(b)c')).toBe('a b c')
  })
  it('טקסט רגיל נשאר כמו שהוא', () => {
    expect(escapeOr('נוימן שלמה')).toBe('נוימן שלמה')
  })
})
