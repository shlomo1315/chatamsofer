# משתני סביבה — היכל החתם סופר (AWS Secrets Manager)

מסמך מלא של **כל** משתני הסביבה. יש להגדיר את כל המסומנים "חובה" לפני עלייה לאוויר.
ליצירת ערך סודי אקראי חזק, הריצו במחשב:  `openssl rand -hex 32`

---

## 🔒 1. קריטי לאבטחה — חובה (ערך אקראי חזק לכל אחד)

| משתנה | תיאור | הערות |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | מפתח-על של Supabase (גישה מלאה) | מ-Supabase → Project Settings → API. **סודי ביותר.** |
| `OTP_NONCE_SECRET` | חתימת קודי אימות (OTP) וסשן הפורטל הציבורי | `openssl rand -hex 32` |
| `LOANS_PORTAL_SECRET` | סשן פורטל ההלוואות המשותף | `openssl rand -hex 32` |
| `CRON_SECRET` | הגנת המשימות המתוזמנות (גיבוי, סנכרון) | `openssl rand -hex 32` — **נכשל-סגור**: בלעדיו ה-cron חסום |
| `RESEND_WEBHOOK_SECRET` | הגנת webhook של מייל נכנס (Resend) | להגדיר גם בצד Resend |

---

## 🗄️ 2. Supabase (חובה)

| משתנה | תיאור |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | כתובת פרויקט Supabase (פומבי) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | מפתח אנונימי (פומבי, מוגן ב-RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | ראה סעיף 1 |

## 🌐 3. כתובות האתר (חובה)

| משתנה | תיאור |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://chasamsofer.co.il` |
| `NEXT_PUBLIC_APP_URL` | `https://chasamsofer.co.il` |

## ☎️ 4. טכנוליין (טלפוניה)

| משתנה | תיאור |
|---|---|
| `TECHNOLINE_MAIN_SECRET` | סוד ה-webhook של המרכזיה הראשית |
| `TECHNOLINE_MAIN_API_KEY` | מפתח API לשיחות יוצאות מהמרכזיה הראשית |
| `TECHNOLINE_MAIN_NUMBER` | מספר המרכזיה הראשית |
| `TECHNOLINE_OUTBOUND_ENABLED` | הפעלת שיחות יוצאות (קוד אימות, שיחת רישום) |
| `TECHNOLINE_YERID_SECRET` · `TECHNOLINE_YERID_API_KEY` · `TECHNOLINE_YERID_NUMBER` | מערכת היריד (נפרדת לגמרי) |
| `TECHNOLINE_KVITEL_SECRET` · `TECHNOLINE_KVITEL_API_KEY` · `TECHNOLINE_KVITEL_NUMBER` | קו הקוויטלאך וחלוקת הש"ס (נפרד לגמרי). המפתח נדרש להורדת ההקלטות (שם, עיר, קוויטל) לתמלול |
| `SHAS_NEDARIM_TOKEN` | אופציונלי: סוד משותף לטופס חלוקת הש"ס בנדרים (`?token=`) |
| `HOLIDAY_PHONE_EXT` | (רשות) שלוחת החגים שמוקראת בהודעות |

## 💳 5. נדרים קארד

| משתנה | תיאור |
|---|---|
| `NEDARIM_MOSAD_ID` | קוד מוסד בנדרים (7 ספרות) = `7018265` |
| `NEDARIM_API_PASSWORD` | סיסמת API של נדרים |

> ניתן להגדיר גם דרך המסך: הגדרות → נדרים קארד (נשמר ב-DB, גובר על ה-ENV).

## ✉️ 6. מייל

| משתנה | תיאור |
|---|---|
| `GMAIL_CLIENT_ID` | OAuth של Google (שליחה/גיבוי לדרייב) |
| `GMAIL_CLIENT_SECRET` | OAuth של Google |
| `GMAIL_REDIRECT_URI` | `https://chasamsofer.co.il/api/auth/gmail/callback` |
| `GMAIL_EMAIL` | כתובת השולח |
| `RESEND_API_KEY` | (אופציונלי) שליחת מייל דרך Resend |
| `RESEND_WEBHOOK_SECRET` | ראה סעיף 1 |
| `MAIL_DOMAIN` | דומיין המייל (למשל `chasamsofer.info`) |

## 💾 7. גיבוי ל-Google Drive

| משתנה | תיאור |
|---|---|
| `GOOGLE_DRIVE_BACKUP_FOLDER_ID` | `1wiyyL3kS2FRmrol5NzXS2XIOHEeaeJxi` (משתמש בחיבור ה-OAuth של Gmail) |

## 🔊 8. ElevenLabs (קול טבעי — אופציונלי)

| משתנה | תיאור |
|---|---|
| `ELEVENLABS_API_KEY` | מפתח API |
| `ELEVENLABS_VOICE_ID` | מזהה הקול |
| `ELEVENLABS_MODEL_ID` | מזהה המודל |

## 🗣️ 8א. יידיש במרכזייה (אופציונלי) — ראו services/yiddish/README.md

| משתנה | איפה | תיאור |
|---|---|---|
| `YIDDISH_SERVICE_URL` | האתר | כתובת שירות היידיש (https). לא חובה: אפשר לחבר במסך טכנוליין → נוסחים |
| `YIDDISH_SERVICE_SECRET` | השירות (ובאתר אם לא חוברו במסך) | סוד משותף, לפחות 24 תווים. `openssl rand -hex 32` |
| `VOICE_MODEL_DIR` | השירות | תיקיית המודלים (כ-570MB) על נפח קבוע. ב-Dockerfile: `/data` |
| `GEMINI_API_KEY` | השירות | אופציונלי: תרגום דרך Gemini. בלעדיו — התרגום החינמי של גוגל |

## ⚙️ 9. אוטומטי

`NODE_ENV`

---

## ✅ צ'קליסט לפני go-live
1. כל המשתנים בסעיפים 1–6 מוגדרים.
2. הסודות בסעיף 1 הם ערכים אקראיים חזקים (32 בייט), לא ברירת מחדל.
3. Cron יומי לגיבוי מוגדר עם `?secret=<CRON_SECRET>`.
4. גיבוי ידני נבדק ("גבה עכשיו ל-Drive") ועובד.
