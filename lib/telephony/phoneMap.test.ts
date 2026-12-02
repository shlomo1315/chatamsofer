import { describe, expect, it } from 'vitest'
import { PHONE_MAP, mappedKeys } from './phoneMap'
import { MAIN_MENU_MESSAGE_META } from '@/lib/mainMenuPhone'
import { HOLIDAY_MESSAGE_META } from '@/lib/holidayPhoneMessages'
import { MATERNITY_MESSAGE_META } from '@/lib/maternityPhoneMessages'
import { BOOK_FAIR_MESSAGE_META } from '@/lib/bookFairPhoneMessages'
import { findExt } from './catalog'

const METAS = {
  menu: MAIN_MENU_MESSAGE_META,
  holiday: HOLIDAY_MESSAGE_META,
  maternity: MATERNITY_MESSAGE_META,
  bookfair: BOOK_FAIR_MESSAGE_META,
} as const

describe('מפת הטלפון', () => {
  for (const [source, meta] of Object.entries(METAS)) {
    it(`כל נוסח של ${source} נמצא במפה`, () => {
      const mapped = mappedKeys(source as keyof typeof METAS)
      expect(meta.map((m) => m.key).filter((k) => !mapped.has(k))).toEqual([])
    })
    it(`כל מפתח במפה של ${source} קיים במטא`, () => {
      const keys = new Set(meta.map((m) => m.key))
      expect([...mappedKeys(source as keyof typeof METAS)].filter((k) => !keys.has(k))).toEqual([])
    })
  }

  it('כל שלוחה במפה קיימת בקטלוג', () => {
    expect(PHONE_MAP.map((e) => e.id).filter((id) => !id.startsWith('main/notice') && !findExt(id))).toEqual([])
  })
})
