import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from './sendMail'
import { mailFor } from './departments'
import { shell, greetByStatus } from './emailTemplates'
import { getOrCreateReplyToken } from './publicToken'
import { randomBytes } from 'node:crypto'
import { mentionsLineageOrder } from './lineageMention'

// ─────────────────────────────────────────────────────────────────────────────
// בירור מול היולדת — התכתבות דו-כיוונית, מקבילה לבירור ההלוואות.
//
//   מזכיר כותב → מייל ליולדת → ההודעה נרשמת בתיק
//   יולדת משיבה → נקלטת בשרשור → סימון "התקבלה תשובה"
//
// 🔴 עד כה לא הייתה דרך לברר מול יולדת שהתיק שלה ממתין לאישור מנהל.
// המזכיר שלח מייל מהתיבה הרגילה, והתשובה נעלמה מהתיק.
//
// זיהוי התשובה: reply-to ייחודי (office+m<token>@) — אותו מנגנון מוכח
// של ההלוואות ומכתבי הברכה.
// ─────────────────────────────────────────────────────────────────────────────

const INBOUND_DOMAIN = 'chasamsofer.info'

/** נושא הבסיס. ההודעה הראשונה נשלחת איתו; הבאות עם "Re:" כדי שיישבו יחד. */
export const INQUIRY_SUBJECT = 'הודעה מאגף עזר ליולדות — היכל החתם סופר'

/**
 * גוף ההודעה הראשונה בשרשור הבירור (ההמשך יוצא כטקסט פשוט עם "Re:").
 * מיוצא גם לדוגמה בלשונית "מיילים אוטומטיים" — זו אותה תבנית שנשלחת.
 */
export function inquiryFirstEmailHtml(greet: string, text: string, lineageBlock: string): string {
  return shell({
    preheader: 'נדרשת השלמת פרטים בבקשת הלידה',
    accent: '#ec4899',
    title: 'בנוגע לבקשת הלידה',
    subtitle: 'אגף עזר ליולדות · היכל החתם סופר',
    body: `
        <p style="margin:0 0 16px;color:#0f172a;font-size:16px;font-weight:700;">${greet}</p>
        <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">
          בנוגע לבקשה שהגשתם — להלן ההודעה מהמזכירות:
        </p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
          <tr><td style="background:#fdf2f8;border-right:4px solid #ec4899;border-radius:0 12px 12px 0;padding:16px 20px;color:#831843;font-size:15px;line-height:1.8;">
            ${esc(text).replace(/\n/g, '<br/>')}
          </td></tr>
        </table>
        ${lineageBlock}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
          <tr><td style="background:#fef3c7;border-right:4px solid #d97706;border-radius:0 10px 10px 0;padding:12px 16px;color:#78350f;font-size:14px;line-height:1.7;">
            <strong>חשוב:</strong> להשיב <strong>בתשובה למייל הזה</strong> (כפתור "השב") — ולא כמייל חדש,
            כדי שהמערכת תזהה את התשובה ותשייך אותה לבקשה שלכם.
          </td></tr>
        </table>`,
  })
}

/** הטקסט נכנס ל-HTML של המייל — חייב ניטרול. */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

interface AidRow {
  id: string
  beneficiary_id?: string | null
  beneficiary?: {
    family_name?: string | null
    full_name?: string | null
    spouse_name?: string | null
    marital_status?: string | null
    email?: string | null
    lineage_node_id?: string | null
  } | null
}

interface PriorMessage {
  direction: string
  message_id?: string | null
  references_chain?: string | null
  created_at?: string | null
}

async function loadPriorMessages(db: SupabaseClient, aidId: string): Promise<PriorMessage[]> {
  const { data } = await db
    .from('maternity_messages')
    .select('direction, message_id, references_chain, created_at')
    .eq('aid_id', aidId)
    .order('created_at', { ascending: true })
  return (data ?? []) as PriorMessage[]
}

/** מה מצורף לבירור מעבר לטקסט. */
export type InquiryExtra = 'none' | 'lineage'

/**
 * שולח הודעת בירור ליולדת.
 *
 * @param extra 'lineage' מוסיף קישור אישי לתיקון סדר הדורות — הסיבה
 *   הנפוצה ביותר לבירור בתיק שממתין לאישור מנהל.
 */
export async function sendMaternityInquiry(
  db: SupabaseClient,
  aidId: string,
  body: string,
  sender: { id: string; name: string },
  extra: InquiryExtra = 'none',
): Promise<{ ok: true; linkAttached: boolean; warning?: string } | { ok: false; error: string }> {
  const text = body.trim()
  if (!text) return { ok: false, error: 'ההודעה ריקה' }

  const { data: aid } = await db
    .from('maternity_aids')
    .select('id, beneficiary_id, beneficiary:beneficiaries(family_name, full_name, spouse_name, marital_status, email, lineage_node_id)')
    .eq('id', aidId)
    .maybeSingle()

  if (!aid) return { ok: false, error: 'התיק לא נמצא' }

  const a = aid as unknown as AidRow
  const ben = Array.isArray(a.beneficiary) ? a.beneficiary[0] : a.beneficiary
  const email = (ben?.email ?? '').trim()
  if (!email) return { ok: false, error: 'למשפחה אין כתובת מייל רשומה' }

  // 🔴 23.11: הודעה שמזכירה "דורות" שודרגה תמיד לקישור, ומשפחה בלי שיוך
  // לעץ (למשל עם אב ידני) נחסמה — כל בירור על דורות לא יצא מעולם, והמזכירה
  // ראתה רק הודעה קופצת שנעלמה (וייס חיה). מאז העורך המלא הקישור בונה את
  // הסדר מחדש גם בלי שיוך (רבינוביץ חיה רחל), ולכן השדרוג תמיד כשיש כרטסת.
  if (extra === 'none' && a.beneficiary_id && mentionsLineageOrder(text)) extra = 'lineage'

  // reply-to ייחודי — כך שהתשובה תזוהה בוודאות לתיק הזה
  const token = await getOrCreateReplyToken(db, 'm', aidId, 'maternity_aids')
  if (!token) return { ok: false, error: 'הנפקת מזהה המענה נכשלה' }

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 קישור תיקון הדורות — הזמנה אמיתית ב-lineage_share_invites.
  //
  // ⚠️ עד כה נשלח כאן טוקן *חתום* (signPublicToken) שלא נרשם בשום מקום,
  // בעוד ש-/api/public/lineage-review מחפש את הטוקן בטבלת ההזמנות. שום
  // קישור שנשלח מהבירור לא נפתח מעולם — המשפחה לחצה וקיבלה "קישור לא
  // תקין", והמזכירות המתינה לתיקון שלא יכול היה להגיע (15.09).
  //
  // ⚠️ אותם פרמטרים בדיוק כמו במסלול שעובד (send-lineage-link): mode='order'
  // מגביל להצעות בלבד, 30 יום תוקף, ומוגבל לענף של המשפחה.
  //
  // ⚠️ משפחה בלי שיוך לצומת (23.11): הקישור נפתח בעורך המלא ובונה את הסדר
  // מחדש. root_node_id הוא NOT NULL, ולכן מקבל את שורש העץ. ההרשאה בעורך
  // נקבעת לפי beneficiary_id בלבד, ולא לפי הענף.
  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 22.11: כשהקישור נדרש ואי אפשר לצרף אותו — עוצרים ומודיעים למזכירה,
  // ולא שולחים בשקט מייל "נא לתקן" בלי קישור (מה שקרה בפועל).
  let inviteRoot = ben?.lineage_node_id ?? null
  if (extra === 'lineage' && a.beneficiary_id && !inviteRoot) {
    const { data: root } = await db.from('lineage_nodes').select('id').is('parent_id', null).limit(1).maybeSingle()
    inviteRoot = (root as { id?: string } | null)?.id ?? null
  }
  if (extra === 'lineage' && (!a.beneficiary_id || !inviteRoot)) {
    return { ok: false, error: 'לא ניתן ליצור קישור לתיקון הדורות לתיק הזה. נסו שוב או פנו למנהל.' }
  }

  let lineageBlock = ''
  if (extra === 'lineage' && a.beneficiary_id && ben && inviteRoot) {
    const lineageToken = randomBytes(16).toString('base64url')
    const recipientName = [ben.family_name, ben.spouse_name || ben.full_name]
      .filter(Boolean).join(' ') || 'משפחה יקרה'
    const { error: invErr } = await db.from('lineage_share_invites').insert({
      token: lineageToken,
      root_node_id: inviteRoot,
      beneficiary_id: a.beneficiary_id,
      mode: 'order',
      expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
      recipient_name: recipientName,
      recipient_email: email,
      created_by: sender.id,
    })
    // 🔴 כשל ביצירת ההזמנה עוצר את השליחה (היה: נשלח בשקט בלי קישור).
    // בקשה לתקן דורות בלי קישור משאירה את המשפחה בלי דרך לתקן.
    const base = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
    const url = `${base}/lineage-review/${lineageToken}`
    if (invErr) {
      console.error('[maternityInquiry] יצירת הזמנת תיקון הדורות נכשלה:', invErr.message)
      return { ok: false, error: 'יצירת הקישור לתיקון הדורות נכשלה — ההודעה לא נשלחה. נסו שוב.' }
    }
    lineageBlock = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
        <tr><td style="background:#eef2ff;border-right:4px solid #4f46e5;border-radius:0 12px 12px 0;padding:16px 20px;">
          <p style="margin:0 0 10px;color:#3730a3;font-size:15px;font-weight:700;">תיקון סדר הדורות</p>
          <p style="margin:0 0 12px;color:#4338ca;font-size:14px;line-height:1.7;">
            ניתן לעדכן את סדר הדורות בקישור האישי הבא:
          </p>
          <a href="${url}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-size:14px;font-weight:700;">
            לעדכון סדר הדורות
          </a>
          <p style="margin:12px 0 0;color:#6366f1;font-size:12px;line-height:1.6;direction:ltr;text-align:right;word-break:break-all;">
            ${url}
          </p>
        </td></tr>
      </table>`
  }

  const prior = await loadPriorMessages(db, aidId)
  const isFirst = prior.length === 0

  let subject: string
  let html: string
  const thread: { inReplyTo?: string; references?: string } = {}

  if (isFirst) {
    subject = INQUIRY_SUBJECT
    // ⚠️ עוגן השרשור נשלח כבר בהודעה הראשונה, וגם In-Reply-To ולא
    // References בלבד: לקוחות דואר רבים מקבצים לפי In-Reply-To, ובלעדיו
    // ההודעה השנייה נפתחת כשרשור נפרד.
    thread.references = `<maternity-${aidId}@${INBOUND_DOMAIN}>`
    thread.inReplyTo = thread.references
    const greet = greetByStatus(ben?.family_name, ben?.spouse_name || ben?.full_name, ben?.marital_status)
    html = inquiryFirstEmailHtml(greet, text, lineageBlock)
  } else {
    subject = `Re: ${INQUIRY_SUBJECT}`
    const lastWithId = [...prior].reverse().find(m => m.message_id)
    if (lastWithId?.message_id) {
      thread.inReplyTo = lastWithId.message_id
      thread.references = [lastWithId.references_chain, lastWithId.message_id]
        .filter(Boolean).join(' ').trim()
    } else {
      // 🔴 נפילה-לאחור כשאין Message-ID של היולדת.
      //
      // ⚠️ קורה בפועל: Google Workspace עושה dual-delivery והכותרות
      // נאכלות בדרך ל-Resend. בלי inReplyTo לקוח הדואר פותח שרשור *חדש*,
      // והמשפחה רואה שתי שיחות נפרדות על אותה בקשה.
      //
      // ⚠️ המזהה חייב להיות זהה בכל הודעה באותו תיק, אחרת כל תשובה תפתח
      // שרשור משלה — ולכן נגזר מ-aidId בלבד ולא מזמן או מאקראי.
      thread.references = `<maternity-${aidId}@${INBOUND_DOMAIN}>`
      thread.inReplyTo = thread.references
    }
    const extraText = lineageBlock
      ? `<div style="margin-top:16px;">${lineageBlock}</div>`
      : ''
    html = `<div dir="rtl" style="font-family:'Heebo',Arial,sans-serif;font-size:15px;line-height:1.9;color:#0f172a;white-space:pre-wrap;">${esc(text).replace(/\n/g, '<br/>')}</div>${extraText}`
  }

  const sent = await deliverMail(email, subject, html, undefined, {
    ...mailFor('maternity'),
    replyTo: `office+m${token}@${INBOUND_DOMAIN}`,
    // 🔴 נרשם ביומן המיילים — היה skipLog:true.
    //
    // ⚠️ בלי הרישום אין שום עקבה: לא ב-sent_emails, לא ב-email_events (שני
    // היומנים נשענים על resend_id שלא נשמר), ולכן לשאלה "האם הבירור הגיע
    // בכלל?" לא הייתה תשובה. תיק שממתין לתשובה יורד מ"ממתין לאישור", כך
    // שמייל שלא הגיע משאיר אותו תקוע בלי שאיש יבחין (15.09).
    //
    // ⚠️ ההודעה נרשמת ממילא ב-maternity_messages לצורך השרשור; הרישום כאן
    // הוא על *המסירה* — נפתח, נדחה, חזר. זה מה שחסר.
    // 🔴 לא דרך מאגר Gmail — Gmail מחליף כתובת "מאת" שאינה אליאס מאומת
    // בכתובת החשבון עצמו, והמשפחה מקבלת את הבירור מכתובת טכנית. במייל
    // שכל תכליתו לגרום לה להשיב, זה גם נראה חשוד וגם מפצל את השרשור.
    gmailPriority: 'never',
    ...thread,
  })

  if (!sent.ok) {
    console.error(`[maternityInquiry] שליחת הבירור נכשלה (aid=${aidId}):`, sent.error)
    return { ok: false, error: `שליחת המייל נכשלה${sent.error ? ` (${sent.error})` : ''} — הבירור לא נשלח. נסו שוב.` }
  }

  // ⚠️ המייל כבר יצא — כשל ברישום לא הופך את השליחה לכישלון, אבל בלי
  // הרישום השרשור נראה ריק ("טרם נשלחה"), ולכן מדווחים ולא בולעים.
  const { error: insErr } = await db.from('maternity_messages').insert({
    aid_id: aidId,
    direction: 'staff',
    body: text,
    sender_id: sender.id,
    sender_name: sender.name,
    is_read: true,   // הודעה שלנו — אין מה לסמן כנקראה
  })
  if (insErr) {
    console.error(`[maternityInquiry] המייל נשלח אך הרישום בשרשור נכשל (aid=${aidId}):`, insErr.message)
    return {
      ok: true,
      linkAttached: lineageBlock !== '',
      warning: 'המייל נשלח ליולדת, אבל שמירת ההודעה בשרשור נכשלה ולכן היא לא תופיע כאן.',
    }
  }

  return { ok: true, linkAttached: lineageBlock !== '' }
}

/**
 * קליטת תשובת היולדת לשרשור.
 *
 * ⚠️ נקרא מ-webhook המייל הנכנס. מחזיר false כשהתשובה אינה שייכת לתיק
 * יולדת — כדי שהקורא ימשיך לנתיבי הקליטה האחרים.
 */
export async function handleMaternityInquiryReply(
  db: SupabaseClient,
  aidId: string,
  body: string,
  meta?: { messageId?: string | null; references?: string | null; senderName?: string | null },
): Promise<boolean> {
  const text = (body ?? '').trim()
  if (!text) return false

  const { error } = await db.from('maternity_messages').insert({
    aid_id: aidId,
    direction: 'applicant',
    body: text,
    sender_name: meta?.senderName ?? null,
    message_id: meta?.messageId ?? null,
    references_chain: meta?.references ?? null,
    is_read: false,   // ⚠️ false — זה מה שמדליק את חיווי "התקבלה תשובה"
  })

  return !error
}

/**
 * 🔴 22.11.2026: המשפחה פעלה מחוץ לצ'אט — התיק יוצא מ"ממתין לתשובת היולדת".
 *
 * עד היום תיק יצא מההמתנה רק כשהיולדת השיבה *למייל*. משפחה שתיקנה את סדר
 * הדורות דרך הקישור שקיבלה (הבקשה הנפוצה ביותר) או העלתה מסמך — נשארה
 * "ממתינה לתשובה" לנצח, והמזכירות לא ראו שהכדור חזר אליהן (20 תיקים).
 *
 * רושם הודעת 'applicant' אוטומטית בכל תיק לידה פתוח של המשפחה שההודעה
 * האחרונה בו היא של הצוות. is_read=false ⇒ חיווי "התקבלה תשובה" נדלק.
 * לא זורק — כשל כאן לא יפיל את הפעולה של המשפחה.
 */
export async function markMaternityInquiryAnswered(
  db: SupabaseClient,
  beneficiaryId: string,
  what: string,
): Promise<number> {
  try {
    const { data: aids } = await db.from('maternity_aids')
      .select('id').eq('beneficiary_id', beneficiaryId).in('status', ['pending', 'deep_review'])
    let n = 0
    for (const a of aids ?? []) {
      const { data: last } = await db.from('maternity_messages')
        .select('direction').eq('aid_id', a.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (last?.direction !== 'staff') continue
      const { error } = await db.from('maternity_messages').insert({
        aid_id: a.id,
        direction: 'applicant',
        body: `✅ ${what} (נרשם אוטומטית — המשפחה פעלה דרך האתר ולא השיבה למייל)`,
        sender_name: 'המערכת',
        is_read: false,
      })
      if (!error) n++
    }
    return n
  } catch (e) {
    console.error('[maternityInquiry] markMaternityInquiryAnswered failed:', e)
    return 0
  }
}
