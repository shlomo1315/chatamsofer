-- 🔴 07.12.2026 — נעילה אטומית לטעינת כרטיסי החגים (מניעת טעינה כפולה).
--
-- claimHolidayLoad (lib/holidayCardLoad.ts) מסמנת load_claimed_at ב-UPDATE
-- מותנה לפני הפנייה ל-addTlush של נדרים: רק שורה שאינה 'loaded' ואינה נעולה
-- (או שנעילתה ישנה מ-15 דקות) נתפסת. הנעילה משתחררת (null) עם כתיבת התוצאה.
--
-- ⚠️ חובה להריץ לפני פריסת הקוד: בלי העמודה כל נעילה נכשלת והטעינה לא תרוץ.

alter table public.distribution_recipients
  add column if not exists load_claimed_at timestamptz;

comment on column public.distribution_recipients.load_claimed_at is
  'נעילת טעינת כרטיס החג — נקבע לפני addTlush, מתאפס עם כתיבת התוצאה. נעילה ישנה מ-15 דקות פגה.';
