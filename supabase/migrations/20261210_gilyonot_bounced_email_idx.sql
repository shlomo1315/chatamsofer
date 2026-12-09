-- ─────────────────────────────────────────────────────────────────────────────
-- גיליונות: אינדקס קטן על כתובות שחזרו או סומנו כספאם.
-- משמש את ה-webhook של Resend ("האם הכתובת כבר חזרה בגיליון אחר?") ואת שליפת
-- הכתובות המתות בהקפאת הרשימה (lib/gilyonotBounces.ts).
-- ⚠️ ביצועים בלבד: הקוד עובד גם בלעדיו (סריקה מלאה של הטבלה).
-- ─────────────────────────────────────────────────────────────────────────────
create index if not exists gilyonot_deliveries_bounced_email_idx
  on public.gilyonot_deliveries (email)
  where bounced_at is not null or complained_at is not null;
