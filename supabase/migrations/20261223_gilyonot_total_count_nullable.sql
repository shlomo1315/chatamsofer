-- total_count = null מסמן "ההכנה עוד רצה" (lib/gilyonotSender.ts, מ-18.12), אבל העמודה הוגדרה not null,
-- ולכן כל התחלת שליחה נדחתה עם "עדכון הגיליון נכשל". חוזרת בבטחה, ולא משנה נתונים.
alter table public.gilyonot_issues alter column total_count drop not null;
