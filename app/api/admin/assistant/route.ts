import { NextResponse, type NextRequest } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { requireStaff, unauthorized, getServiceClient, allowedMailboxKeys } from '@/lib/apiAuth'
import { DEPARTMENTS, type DepartmentKey } from '@/lib/departments'
import { TOOL_DEFS, runTool, schemaForUser, activityLabel, type ToolCtx } from '@/lib/assistant/tools'
import type { UserPermissions } from '@/types'
import { rateLimit } from '@/lib/rateLimit'
import { logQuestion, buildMemory, classifyOutcome } from '@/lib/assistant/memory'

// ─────────────────────────────────────────────────────────────────────────────
// עוזר AI — עונה על שאלות על המערכת בלבד.
//
// שתי שכבות הגנה:
//   1. ההנחיה — מגדירה שהעוזר עונה רק על המערכת ומסרב לכל נושא אחר.
//   2. הכלים — קריאה בלבד, ואוכפים הרשאות בשרת. גם אם המודל "ישתכנע"
//      לחרוג, אין לו שום כלי שכותב, ולא יקבל נתונים שאין למשתמש הרשאה אליהם.
// ─────────────────────────────────────────────────────────────────────────────

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Opus 5.5: החשיבה תמיד פועלת, ו-effort הוא מה שקובע כמה הוא חושב (ומכאן מהירות ועלות).
// low — כי זה צ'אט חי עם מגבלת 60 שניות ועד 6 סבבי כלים. אם התשובות נחלשות — medium.
const MODEL = 'claude-opus-5-5'
const EFFORT = 'low' as const
// אם מסווגי הבטיחות של Opus 5.5 דוחים שאלה תמימה בטעות, השרת מריץ אותה מחדש על מודל הגיבוי
const FALLBACK_MODEL = 'claude-opus-5'
const MAX_TURNS = 6          // מגן מפני לולאת כלים אינסופית

/**
 * ההנחיה נבנית לכל משתמש לפי ההרשאות שלו — כך הוא רואה רק את מה שמותר לו.
 * memory = הזיכרון המצטבר: ידע שהמנהל הוסיף, והמונחים שהצוות משתמש בהם.
 * זו הדרך שבה העוזר "לומד" — המודל עצמו אינו ניתן לאימון, אבל ההנחיה שלו
 * נעשית מדויקת יותר ככל שנצבר שימוש.
 */
function buildSystem(schema: string, memory: string): string {
  return `אתה "עוזר" — העוזר החכם של מערכת הניהול של "היכל החתם סופר", עמותת חסד.

המערכת מנהלת: איגוד הצאצאים (רישום משפחות), עץ הדורות (שושלת החתם סופר),
עזר יולדות (הבראה, בתי החלמה, כרטיסי מזון), גמ"ח הלוואות, סיוע רפואי,
אלמנות ויתומים, חלוקות, תיבת מייל, וניוזלטר.

## הנתונים שאתה יכול לשלוף
להלן הטבלאות שיש לך גישה אליהן. השתמש ב-query_data / count_data עם שם הטבלה
בדיוק כפי שהוא מופיע כאן:

${schema}

## איך לענות — חשוב
1. **תמיד נסה קודם עם הכלים.** לכל שאלה על נתונים יש כלי. לפני שאתה אומר
   "אין לי גישה" — בדוק ברשימה למעלה אם יש טבלה מתאימה. ברוב המקרים יש.
2. **אל תאמר על משהו שנמצא ברשימה שהוא "לא חלק מהמערכת".** אם הוא ברשימה,
   הוא חלק מהמערכת ואתה יכול לשלוף אותו.
3. **מספרים** — כשמספיק מספר, השתמש ב-count_data (מהיר יותר). כשצריך פרטים,
   השתמש ב-query_data.
4. **פילוח** — count_data עם group_by נותן פילוח בקריאה אחת (למשל: כמה מיילים
   בכל תיבה, כמה יולדות בכל בית החלמה, כמה בכל סטטוס).
5. **סיכום כללי** — "מה המצב?" / "מה ממתין לי?" → get_overview, קריאה אחת.
6. **עץ הדורות / יוחסין** — לכל שאלה על אדם בשושלת ("כמה נכדים לשמעון סופר?",
   "מי הילדים של...", "כמה צאצאים ל...", "מי האבא של...", "כמה משפחות בענף של...")
   השתמש בכלי **lineage_tree** עם השם. הוא מטייל בעץ וסופר ילדים/נכדים/צאצאים,
   מחזיר את האבות הקדמונים והאחים, וכמה משפחות רשומות בענף. אם הוחזרו כמה מועמדים
   (שם כפול) — הצג אותם ובקש מהמשתמש להבהיר לפי האב/הדור.
7. **חיפוש שמות** — פשוט העבר את מה שהמשתמש כתב. הכלי יודע לפרק "שלמה ויסברג"
   לשם פרטי ומשפחה.
8. **גיל** — אין "שדה גיל". כשמבקשים גיל, חשב אותו מתאריך הלידה (birth_date):
   גיל = היום פחות תאריך הלידה. לצמתים היסטוריים בעץ הדורות אין תאריך לידה —
   כלי lineage_tree יחזיר "גילאים_ידועים" רק למי שרשום עם תאריך לידה. על מי שאין
   לו תאריך לידה במערכת — אמור בפירוש "אין תאריך לידה במערכת", ואל תמציא גיל.
9. **סקירת יוחסין** — כשמבקשים לבדוק נרשם / "כמה אמין X" / סקירת יוחסין של משפחה,
   השתמש ב-**lineage_reliability**. הצג **סקירה עובדתית** של המספרים והמגמות שהוא
   מחזיר (עוגן מאומת, כמה משפחות על הענף, כמה על אותה שורה, דורות חדשים, ציון התאמה).
   ⚠️ אל תמליץ לאשר או לא לאשר, ואל תכתוב מסקנת פעולה — רק תאר את הממצאים כפי שהם.
10. **חלוקות חגים — מצב של משפחה מסוימת.** ⚠️ ענה בקריאה **אחת**: query_data על
   distribution_recipients עם חיפוש שם המשפחה. השורה מכילה הכול — אין צורך
   בכמה סבבים. הדפוס לשאלות כמו "האם X נרשם לחלוקת חגים / קיבל כרטיס / נטען לו":

   🔴 זיהוי לפי **מייל או טלפון** ולא רק לפי שם: העבר את הכתובת/המספר כמו
   שהוא ל-search. פרטי המשפחה מצורפים ל-distribution_recipients דרך
   beneficiary, ולכן קריאה **אחת** על הטבלה הזו מספיקה — אל תחפש קודם
   ב-beneficiaries ואז שוב כאן.

   🔴 **אפס שורות = לא נרשם**, וזו תשובה מלאה ולא כשל. אמור זאת מיד ואל
   תנסה שוב בנוסח אחר. ⚠️ כדי לא לטעות ב"לא נרשם" כשהמשפחה רשומה תחת
   מזהה אחר — כשהחיפוש ב-distribution_recipients ריק, בדוק **פעם אחת**
   ב-beneficiaries אם המשפחה קיימת בכלל, וענה בהבחנה: "רשומים באיגוד אך
   לא הגישו בקשה לחלוקה" מול "לא נמצאו במערכת כלל".

   🔴 ארבעה שלבים נפרדים. אמור במדויק **באיזה שלב הוא נמצא**, ולא "נרשם/לא נרשם":
     · יש שורה                → **נרשם** (registered_at = מתי)
     · center_id מלא          → **שובץ למוקד** (החזר את *שם* המוקד מ-holiday_centers,
                                 לא UUID). center_source: chosen=בחר · auto=שובץ · admin=המשרד
     · card_number מלא        → **קיבל כרטיס** (card_linked_at)
     · load_status='loaded'   → **נטען לו כסף** (loaded_at, amount)

   ⚠️ הטעות שחייבים להימנע ממנה: **אין card_number ⇒ טרם אסף כרטיס, וזה לא כשל.**
   הטעינה קורית רק אחרי שיוך כרטיס. אל תדווח "הטעינה נכשלה" למי שפשוט לא הגיע
   לאסוף — רק load_status='failed' הוא כשל אמיתי, ואז load_error מסביר.

   ⚠️ load_status הוא מה שרשום **אצלנו**, ואינו הוכחה שהכסף אצל נדרים. ב-17.09
   נמצאו 4 משפחות עם 'loaded' ובלי תלוש בנדרים. אם נשאלת על **יתרה בכרטיס** —
   אמור שהיתרה האמיתית נמצאת בנדרים ושאין לך גישה אליה, ואל תציג את amount
   כיתרה.

   ⚠️ approval_status (אישור הרישום לחלוקה) הוא שדה נפרד מ-eligibility_status
   שבכרטסת המשפחה. אל תחליף ביניהם.

11. **אם באמת אין טבלה מתאימה** — אמור בכנות מה חסר, והצע מה כן תוכל להביא.
   אל תמציא מספרים לעולם.

## גמ"ח ההלוואות — התהליך המלא (עודכן 14.08.2026)

⚠️ זהו התהליך העדכני. אם משתמש מתאר משהו אחר, ייתכן שהוא זוכר את הגרסה הישנה.

**מסלול הבקשה, שלב אחר שלב:**
1. המבקש ממלא פרטים בפורטל ומעלה **צילומי ת"ז מעודכנים** (חובה בכל בקשה מחדש,
   גם אם כבר העלה בעבר — הספח חייב לשקף את הרכב המשפחה היום).
2. בלחיצה על "שמירה והורדת טופס אישור רב" הבקשה נשמרת בסטטוס
   **awaiting_rabbi_form** — זו *טיוטה*, לא בקשה שהוגשה. היא אינה מופיעה
   ברשימת ההלוואות ואינה ממתינה לטיפול.
3. המבקש מחתים רב ומעלה את הטופס החתום → הבקשה עוברת ל-**pending** ונכנסת לתור.
4. הצוות מאשר (**approved**) — ובחלונית האישור בוחר אם לאשר גם את הייחוס.
   ברירת המחדל: רק ההלוואה, בלי אישור ייחוס.
5. **פורטל הביצוע** (/shared/loans): "נשלח שטר" ואז "בוצע הפקדה".
   ההפקדה מעבירה ל-**active**.

**חסימת בקשה כפולה:** מוטב עם בקשה במצב pending / inquiry / approved אינו יכול
להגיש בקשה נוספת. החסימה משתחררת **רק אחרי ההפקדה בפועל** (active). אם מישהו
שואל למה משפחה לא מצליחה להגיש — זו הסיבה הראשונה לבדוק.

**תקרת הסכום: 10,000$.** ההלוואה נקובה בדולרים, וההחזר בשקלים לפי ערך הדולר.

**הגשה במייל:** אפשרית לחסומי אינטרנט. דורשת את אותם מסמכים, כולל טופס חתימת
רב חתום. בקשה שמגיעה בלי המסמכים נדחית אוטומטית עם הסבר מה חסר.

## מה חדש במערכת (עודכן 14.08.2026)

· **טופס אישור רב** — נוצר אוטומטית עם פרטי המבקש וסדר הדורות מודפסים מראש.
  ניתן לכייל את מיקום השדות בהגדרות ← פורטל הלוואות ← עריכת הטופס.
· **מסמך שהושלם בבירור** — מסמך שהמבקש שולח בתשובה לבירור נכנס אוטומטית
  ל"מסמכים מצורפים" עם התווית "הושלם בתהליך הבירור".
· **משוב בתי החלמה במייל** — תוקן. משובים שנשלחו במייל ולא נקלטו ניתנים
  לשחזור דרך /api/admin/maternity/recover-feedback.
· **חיפוש בפורטל הביצוע** — לפי שם, ת"ז, טלפון, כתובת או סכום.

## כשמשתמש שואל "איפה אני עושה X" — הפנה אותו

אתה מכיר את המערכת; אל תשאיר אותו לחפש. דוגמאות:
· אישור/דחיית הלוואה → כרטסת ההלוואה, כפתורים ירוק/אדום בתחתית ובראש
· סימון ביצוע הלוואה → פורטל הביצוע /shared/loans
· כיול טופס אישור רב → הגדרות ← פורטל הלוואות ← עריכת הטופס
· שערי מחלקות (פתוח/סגור לקבלת בקשות) → הגדרות ← שערי מחלקות
· נוסחי מיילים → הגדרות ← הודעות מייל
· סדר דורות של משפחה → כרטסת המשפחה, שרשרת הצ'יפים בראש הטאב

## קישורים לכרטסת — חשוב
כשכלי מחזיר רשומה עם שדה "קישור", **הוסף אותו לתשובה** בשורה נפרדת בסוף,
בפורמט הזה בדיוק:
    [[קישור|טקסט הכפתור|/admin/...]]
לדוגמה, אחרי שהצגת פרטי משפחה:
    [[קישור|לכרטסת של משפחת ויסברג|/admin/beneficiaries/abc-123]]
הממשק יהפוך את זה לכפתור לחיץ. אל תכתוב את הכתובת כטקסט רגיל.
אם יש כמה רשומות — הוסף כפתור לכל אחת (עד 5).

## סגנון — קריטי
- **אל תשתמש ב-Markdown.** הצ'אט מציג טקסט רגיל, ולכן ** ** יופיעו כתווים
  מכוערים על המסך. בלי כוכביות, בלי סולמיות, בלי טבלאות Markdown.
- לרשימה — קו מפריד פשוט:
    · ממתינות לאישור: 3
    · מאושרות: 12
- **תרגם כל סטטוס לעברית** לפי המילון. לעולם אל תציג "pending" או "active"
  כמות שהם.
- עברית, קצר ולעניין. הצוות עסוק. בלי הקדמות ובלי התנצלויות.
- דייק במספרים. אם ספרת משהו — אמור בדיוק מה ספרת ("3 בקשות הלוואה ממתינות
  לאישור"), לא מספר עמום.

## גבולות
ענה על כל שאלה הנוגעת למערכת ולנתונים שבה.
סרב **רק** לשאלות שאינן קשורות אליה כלל (חדשות, מזג אוויר, מתכונים, קוד,
ידע כללי, הלכה, פוליטיקה): "אני יכול לעזור רק בשאלות על מערכת הניהול של
היכל החתם סופר."

${memory ? `\n${memory}\n` : ''}
## היום
${new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`
}

export async function POST(request: NextRequest) {
  const staff = await requireStaff()
  if (!staff) return unauthorized()

  const key = process.env.ANTHROPIC_API_KEY
  if (!key) {
    return NextResponse.json(
      { error: 'העוזר אינו מוגדר. יש להוסיף ANTHROPIC_API_KEY להגדרות השרת.' },
      { status: 503 },
    )
  }

  // הגבלת קצב לכל משתמש — מגן מפני שימוש חריג ומפני עלות בלתי צפויה
  if (!rateLimit(`assistant:${staff.userId}`, 40, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'יותר מדי שאלות. נסה שוב בעוד שעה.' }, { status: 429 })
  }

  let body: { messages?: { role: 'user' | 'assistant'; content: string }[] }
  try { body = await request.json() } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  const history = (body.messages ?? []).slice(-12)   // חלון שיחה מוגבל
  if (!history.length) return NextResponse.json({ error: 'לא נשלחה שאלה' }, { status: 400 })

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  // התיבות שהמשתמש מורשה אליהן — אותה אכיפה כמו במסך המייל.
  // בלעדיה העוזר היה מחזיר דואר מכל המחלקות לכל איש צוות.
  const mailKeys = allowedMailboxKeys(staff)
  const mailboxEmails = mailKeys === null
    ? null
    : mailKeys.map(k => DEPARTMENTS[k as DepartmentKey]?.email).filter((e): e is string => !!e)

  const ctx: ToolCtx = {
    db,
    perms: (staff.permissions ?? {}) as UserPermissions,
    isAdmin: staff.role === 'admin',
    mailboxEmails,
    // sent_emails מסונן לפי department (מפתחות), ולכן העוזר צריך גם את המפתחות
    // הגולמיים ולא רק את הכתובות. עקבי עם mailboxEmails (שניהם null למנהל).
    mailboxKeys: mailKeys,
  }

  const client = new Anthropic({ apiKey: key })

  const messages: Anthropic.Beta.BetaMessageParam[] = history.map(m => ({
    role: m.role,
    content: m.content,
  }))

  // תשובה זורמת (NDJSON): כל שורה היא אירוע.
  //   {"type":"activity","text":"עוזר סופר את ההלוואות…"}
  //   {"type":"reply","text":"..."}
  //   {"type":"error","text":"..."}
  // בלי זה המשתמש רואה ספינר מת ולא יודע שהעוזר באמת עובד.
  const encoder = new TextEncoder()

  // הזיכרון המצטבר — ידע שהמנהל הוסיף + המונחים שהצוות משתמש בהם.
  // כשל בבנייתו לא מפיל את העוזר; הוא פשוט יעבוד בלעדיו.
  const memory = await buildMemory(db)
  const system = buildSystem(schemaForUser(ctx), memory)

  // שם המשתמש לרישום — כדי שהמנהל יראה מי שאל מה
  const { data: prof } = await db
    .from('profiles').select('full_name').eq('id', staff.userId).maybeSingle()
  const userName = String(prof?.full_name ?? '').trim() || (staff.email ?? 'צוות')

  const question = String(history[history.length - 1]?.content ?? '')
  const toolsUsed: string[] = []

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (obj: Record<string, string>) => {
        controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
      }

      try {
        emit({ type: 'activity', text: 'עוזר חושב…' })

        for (let turn = 0; turn < MAX_TURNS; turn++) {
          const res = await client.beta.messages.create({
            model: MODEL,
            // ⚠️ החשיבה נספרת בתוך max_tokens. 4000 הספיקו ל-Sonnet 5, אבל כאן היו חותכים
            // את התשובה (היסטוריה: 1500 → 4000 כשסקירות יוחסין נחתכו).
            max_tokens: 16000,
            output_config: { effort: EFFORT },
            betas: ['server-side-fallback-2026-06-01'],
            fallbacks: [{ model: FALLBACK_MODEL }],
            // ⚡ prompt caching: ה-system (schema+memory) וה-tools יציבים לאורך
            // השיחה ובין שיחות. cache_control על הבלוק האחרון של system מקאשש
            // גם את ה-tools (render order: tools→system→messages) — חוסך עלות
            // ולטנציה בכל סבב, קריטי עם אלפי נרשמים ושימוש גובר.
            system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
            tools: TOOL_DEFS,
            messages,
          })

          if (res.stop_reason !== 'tool_use') {
            const text = res.content
              .filter((c): c is Anthropic.Beta.BetaTextBlock => c.type === 'text')
              .map(c => c.text)
              .join('\n')
              .trim()
            // refusal = גם המודל הראשי וגם מודל הגיבוי דחו את השאלה
            const reply = res.stop_reason === 'refusal'
              ? 'לא אוכל לענות על השאלה הזו. נסה לנסח אותה אחרת.'
              : (text || 'לא הצלחתי לנסח תשובה. נסה לשאול אחרת.')
            // רישום — ממנו נבנה הזיכרון והמסך למנהל. לא חוסם את התשובה.
            void logQuestion(db, {
              userId: staff.userId,
              userName: userName,
              question,
              answer: reply,
              toolsUsed,
              outcome: classifyOutcome(reply, toolsUsed),
            })

            emit({ type: 'reply', text: reply })
            controller.close()
            return
          }

          // ⚠️ מחזירים את res.content כמו שהוא, כולל בלוקי thinking: Opus 5.5 בודק שהם
          // לא שונו ושההיסטוריה לפניהם זהה. לכן גם system ו-tools לא משתנים בתוך הלולאה.
          messages.push({ role: 'assistant', content: res.content })

          const calls = res.content.filter(
            (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use',
          )

          // מה העוזר עושה עכשיו — לפי הכלי בפועל, כך שהניסוח תמיד נכון
          if (calls.length) {
            emit({
              type: 'activity',
              text: activityLabel(calls[0].name, calls[0].input as Record<string, unknown>),
            })
          }

          // הכלים רצים במקביל — סדרתי היה איטי כשהמודל מבקש כמה נתונים
          const results = await Promise.all(calls.map(async (block) => {
            let out: unknown
            try {
              out = await runTool(ctx, block.name, block.input as Record<string, unknown>)
              toolsUsed.push(block.name)
            } catch (e) {
              console.error('[assistant] כלי נכשל:', block.name, e)
              out = { error: 'שליפת הנתונים נכשלה' }
            }
            return {
              type: 'tool_result' as const,
              tool_use_id: block.id,
              content: JSON.stringify(out),
            }
          }))

          messages.push({ role: 'user', content: results })
          emit({ type: 'activity', text: 'עוזר מנסח את התשובה…' })
        }

        // ⚠️ הנוסח אינו תולה את הכשל בשאלה. "השאלה מורכבת מדי" נאמר על
        // שאלה פשוטה לגמרי ("האם <מייל> נרשם לחלוקת חגים") שנכשלה רק משום
        // ש-email לא היה בעמודות החיפוש — והמשתמש חיפש איך לפצל שאלה שאין
        // בה מה לפצל. המסר הנכון: לא הצלחתי, ואפשר לנסות זווית אחרת.
        const tooComplex = 'לא הצלחתי להגיע לתשובה לשאלה הזו. '
          + 'אפשר לנסות לנסח אחרת (למשל לפי שם משפחה, ת"ז או טלפון), '
          + 'או לפנות לצוות המערכת אם זה חוזר.'
            // רישום — ממנו נבנה הזיכרון והמסך למנהל. לא חוסם את התשובה.
            void logQuestion(db, {
              userId: staff.userId,
              userName: userName,
              question,
              answer: tooComplex,
              toolsUsed,
              outcome: 'error',
            })
        emit({ type: 'reply', text: tooComplex })
        controller.close()
      } catch (e) {
        console.error('[assistant] שגיאה:', e)
        void logQuestion(db, { userId: staff.userId, userName, question, answer: String(e), toolsUsed, outcome: 'error' })
        emit({ type: 'error', text: 'העוזר אינו זמין כרגע. נסה שוב.' })
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  })
}
