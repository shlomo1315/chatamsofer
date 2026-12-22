import { describe, it, expect } from 'vitest'
import { buildGilyonCampaignHtml, gilyonContent, gilyonDesignOf, GILYON_LOGO_URL } from './gilyonStyle'
import { buildGilyonHtml } from '../gilyonotMail'
import { DEFAULT_DESIGN } from '../gilyonotDesign'
import { sanitizeMailHtml } from '../gilyonotRichHtml'

// ניוזלטר "בסגנון הגיליון": אותו מבנה מייל בדיוק כמו בגיליון השבועי.

describe('סימון קמפיין בסגנון הגיליון', () => {
  it('מזהה את הסימון רק במצב html', () => {
    const content = gilyonContent({ headerColor: '#ff0000' })
    expect(gilyonDesignOf({ content_mode: 'html', content })?.headerColor).toBe('#ff0000')
    expect(gilyonDesignOf({ content_mode: 'blocks', content })).toBeNull()
    expect(gilyonDesignOf({ content_mode: 'html', content: [] })).toBeNull()
    expect(gilyonDesignOf({ content_mode: 'html', content: null })).toBeNull()
  })

  it('עיצוב לא תקין מתנקה לברירת המחדל של הגיליון', () => {
    const [m] = gilyonContent({ headerColor: 'red', evil: 1 })
    expect(m.design).toEqual(DEFAULT_DESIGN)
  })
})

describe('בניית המייל', () => {
  const base = {
    bodyHtml: '<p>שלום רב לכל אוהבי תורת רבינו</p><p style="text-align:center"><a href="https://x.co" data-btn="1">לחצו כאן</a></p>',
    design: DEFAULT_DESIGN,
    unsubscribeUrl: 'https://site/u/1',
    fromEmail: 'h10@chasamsofer.info',
    fromName: 'היכל החתם סופר',
  }

  it('זהה למייל הגיליון — אותו ניקוי, אותו בנאי, אותו לוגו, בלי כפתור הורדה', () => {
    const html = buildGilyonCampaignHtml(base)
    const gilyon = buildGilyonHtml({
      title: 'היכל החתם סופר', parasha: '', bodyHtml: sanitizeMailHtml(base.bodyHtml), design: base.design,
      unsubscribeUrl: base.unsubscribeUrl, senderEmail: base.fromEmail, senderName: base.fromName,
      logoUrl: GILYON_LOGO_URL, downloadUrl: null,
    })
    expect(html).toBe(gilyon)
    expect(html).toContain('שלום רב לכל אוהבי תורת רבינו')
    expect(html).toContain('href="https://site/u/1"')
    expect(html).toContain(GILYON_LOGO_URL)
    expect(html).not.toContain('להורדת הגיליון')
  })

  it('טקסט מקדים נכנס נסתר מיד אחרי body, מנוטרל', () => {
    const html = buildGilyonCampaignHtml({ ...base, preheader: 'גיליון <b>ויחי</b>' })
    expect(html).toMatch(/<body[^>]*><div style="display:none;[^"]*">גיליון &lt;b&gt;ויחי&lt;\/b&gt;<\/div>/)
  })

  it('קוד שמריץ סקריפט בגוף מוסר', () => {
    const html = buildGilyonCampaignHtml({ ...base, bodyHtml: '<p onclick="x()">א</p><script>alert(1)</script>' })
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onclick')
  })
})
