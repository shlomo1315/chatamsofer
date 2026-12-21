import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { EMAIL_CATALOG, specById, textOf } from './emailCatalog'
import {
  MATERNITY_JOURNEY, MATERNITY_GROUPS, STAGES, MODE_LABELS,
  unmappedMaternityEmails, subjectPatterns, journeySubject, journeyEntry, buildJourneyRows,
} from './maternityEmailJourney'

// ─────────────────────────────────────────────────────────────────────────────
// לשונית "מיילים אוטומטיים" ביולדות: כל מייל של היולדות חייב להופיע בה,
// בשלב אחד, עם דוגמה — אחרת מייל חדש ייעלם מהלשונית בלי שאיש יבחין.
// ─────────────────────────────────────────────────────────────────────────────

const noEdits = (id: string, key: string) => textOf({}, id, key)
const samplesSrc = readFileSync(join(__dirname, 'emailSamples.ts'), 'utf8')

describe('מסלול היולדת', () => {
  it('🔴 כל מייל בקבוצות היולדות בקטלוג שייך לשלב', () => {
    expect(unmappedMaternityEmails()).toEqual([])
    const mapped = new Set(MATERNITY_JOURNEY.map(e => e.catalogId))
    for (const spec of EMAIL_CATALOG.filter(s => MATERNITY_GROUPS.includes(s.group))) {
      expect(mapped.has(spec.id), `${spec.id}: אין לו שלב במסלול היולדת`).toBe(true)
    }
  })

  it('כל שורה מפנה למייל קיים, בשלב ובאופן שליחה תקינים, עם מפתח ייחודי', () => {
    const stages = new Set(STAGES.map(s => s.k))
    const keys = MATERNITY_JOURNEY.map(e => e.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const e of MATERNITY_JOURNEY) {
      expect(specById(e.catalogId), `${e.key}: ${e.catalogId} לא בקטלוג`).toBeDefined()
      expect(stages.has(e.stage), `${e.key}: שלב לא קיים`).toBe(true)
      expect(Object.keys(MODE_LABELS)).toContain(e.mode)
      expect(e.src.trim(), `${e.key}: חסר מקור בקוד`).not.toBe('')
    }
  })

  it('לכל שורה יש דוגמה מהתבנית האמיתית (חוץ מהמענה האוטומטי, שנבנה מההגדרה החיה)', () => {
    for (const e of MATERNITY_JOURNEY) {
      if (e.key === 'auto_reply_maternity') continue
      expect(samplesSrc.includes(`id: '${e.key}'`), `${e.key}: אין דוגמה ב-lib/emailSamples.ts`).toBe(true)
    }
  })

  it('"נוסח ניתן לעריכה" רק במייל שמחובר לעריכה, ו"קבוע בקוד" רק במייל שאינו', () => {
    for (const e of MATERNITY_JOURNEY) {
      const spec = specById(e.catalogId)!
      if (e.edit === 'yes') expect(spec.wired, `${e.key}: מסומן לעריכה אך אינו wired`).toBe(true)
      else expect(spec.wired, `${e.key}: מסומן קבוע אך wired`).not.toBe(true)
    }
  })

  it('מיילים לתצוגה בלבד לא יופיעו במסך "הודעות מייל"', () => {
    const displayOnly = EMAIL_CATALOG.filter(s => s.displayOnly)
    expect(displayOnly.length).toBeGreaterThanOrEqual(13)
    for (const s of displayOnly) {
      expect(s.wired, `${s.id}: לתצוגה בלבד חייב wired: false`).toBe(false)
      expect(s.fields.map(f => f.key)).toEqual(['subject'])
    }
  })
})

describe('התאמה ליומן המיילים', () => {
  it('אישור קבלת בקשה: רק בקשות לידה, לפי הנושא האפקטיבי', () => {
    const e = journeyEntry('request_received')!
    expect(subjectPatterns(e, noEdits)).toEqual(['התקבלה בקשת הבראה ליולדת — היכל החתם סופר'])
    // נושא שנערך במסך "הודעות מייל" — ההתאמה עוקבת אחריו
    const edited = (id: string, key: string) => textOf({ request_received: { subject: 'קיבלנו את {סוג}' } }, id, key)
    expect(subjectPatterns(e, edited)).toEqual(['קיבלנו את בקשת הבראה ליולדת'])
  })

  it('בירור: כולל את המשך השרשור עם "Re:"', () => {
    expect(subjectPatterns(journeyEntry('maternity_inquiry')!, noEdits))
      .toEqual(['%הודעה מאגף עזר ליולדות — היכל החתם סופר'])
  })

  it('חלק משתנה בנושא הופך ל-% וסימני ilike מוברחים', () => {
    expect(subjectPatterns(journeyEntry('card_low_stock_alert')!, noEdits))
      .toEqual(['⚠️ מלאי כרטיסי מזון נמוך — נותרו % כרטיסים'])
    expect(subjectPatterns(journeyEntry('portal_credentials')!, noEdits))
      .toEqual(['פרטי כניסה — פורטל בית ההחלמה — % · היכל החתם סופר'])
    const edited = (id: string, key: string) => textOf({ birth_rejected: { subject: '100%_לידה' } }, id, key)
    expect(subjectPatterns(journeyEntry('birth_rejected')!, edited)).toEqual(['100\\%\\_לידה'])
  })

  it('התזכורת לדברי ברכה נבדלת מהבקשה עצמה', () => {
    const main = subjectPatterns(journeyEntry('gratitude_request')!, noEdits)[0]
    const rem = subjectPatterns(journeyEntry('gratitude_request__reminder')!, noEdits)[0]
    expect(rem.startsWith('תזכורת')).toBe(true)
    expect(main.startsWith('%')).toBe(false) // ilike מעוגן להתחלה — לא תופס את התזכורת
  })

  it('השורות לתצוגה: כותרת, טריגר ונושא מהקטלוג, ועקיפה לנושא המענה האוטומטי', () => {
    const rows = buildJourneyRows(noEdits, { auto_reply_maternity: 'נושא מההגדרות' })
    expect(rows).toHaveLength(MATERNITY_JOURNEY.length)
    expect(rows.find(r => r.key === 'auto_reply_maternity')!.displaySubject).toBe('נושא מההגדרות')
    expect(rows.find(r => r.key === 'gratitude_request__reminder')!.displayTitle).toBe('תזכורת: דברי ברכה')
    expect(journeySubject(journeyEntry('birth_approved')!, noEdits)).toBe('בקשת ההבראה ליולדת אושרה — היכל החתם סופר')
  })
})
