# שירות היידיש — תרגום וקול ביידיש למרכזייה הראשית

שירות קטן ונפרד שמריץ את המנוע `yiddish.mjs` (מוכן, לא לשנות). רק השרת של האתר פונה אליו.

- `POST /translate` `{ text }` → `{ yiddish }`
- `POST /speak` `{ text }` → WAV ‏8kHz, ‏16bit, מונו
- `GET /health`

כל בקשה חייבת כותרת `x-yiddish-secret`. טקסט עד 1000 תווים.

## העלאה ל-Railway (פעם אחת)

1. בפרויקט של האתר: **New → GitHub Repo** → אותו ריפו, ובהגדרות השירות **Root Directory = `services/yiddish`** (נבנה מה-Dockerfile שבתיקייה). שם השירות: `yiddish`.
2. **Volume**: לחבר נפח קבוע לשירות ב-`/data` (בלי זה המודלים, כ-570MB, יורדו מחדש בכל פריסה).
3. משתנים לשירות:
   - `YIDDISH_SERVICE_SECRET` = ערך אקראי (`openssl rand -hex 32`)
   - `VOICE_MODEL_DIR=/data` (כבר מוגדר ב-Dockerfile)
   - `GEMINI_API_KEY` (אופציונלי)
4. **בלי דומיין ציבורי** — השירות זמין רק ברשת הפרטית של Railway.
5. זיכרון: לפחות 2GB לשירות.
6. משתנים לאתר: `YIDDISH_SERVICE_URL=http://yiddish.railway.internal:8080` ואותו `YIDDISH_SERVICE_SECRET`.
7. רשת: השירות צריך גישה ל-`huggingface.co` ול-`translate.googleapis.com` (ול-`generativelanguage.googleapis.com` אם יש מפתח Gemini).

## איך זה עובד באתר

- מסך **טכנוליין → נוסחים** (תפריט, חגים, יולדות): ליד כל נוסח — תרגום ליידיש, יצירת הקול, האזנה, חזרה לעברית.
- הקול נשמר ב-`documents/phone-voice/<hash>.wav` (ליד הקלטות הקו), והנוסח ביידיש וגם העברי שממנו נוצר ב-`app_settings.phone_yiddish`.
- טכנוליין מנגנת רק קבצים שהועלו לשלוחה, ולכן הקול מועלה לשלוחה (mainVoiceUpload). עד שהוא שם — הקו מקריא את העברית.
- היידיש מושמע תמיד, בלי קשר למתג "השמעה כקבצים" של ההקלטות בעברית.
- נוסח עברי ששונה אחרי יצירת הקול — הקו חוזר לעברית עד שיוצרים את הקול מחדש.
- משתנים (`{digits}`, שמות, סכומים) נשארים כמו היום; רק הקטעים הקבועים מוחלפים.

רישיונות וקרדיטים: `NOTICE.md`.
