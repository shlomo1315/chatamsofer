import { describe, it, expect } from 'vitest'
import { exportLabel, isExportFiltered, EXPORT_LABEL, EXPORT_LABEL_FILTERED } from './holidayExportLabel'

describe('כיתוב ייצוא לאקסל', () => {
  it('בלי סינון: הכיתוב הרגיל', () => {
    expect(exportLabel(isExportFiltered(false, 100, 100))).toBe(EXPORT_LABEL)
  })
  it('מסנן עליון פעיל: כיתוב מסונן', () => {
    expect(exportLabel(isExportFiltered(true, 100, 100))).toBe(EXPORT_LABEL_FILTERED)
  })
  it('מסנן כותרת (עיר) שהקטין את הרשימה: כיתוב מסונן', () => {
    expect(exportLabel(isExportFiltered(false, 40, 100))).toBe(EXPORT_LABEL_FILTERED)
  })
})
