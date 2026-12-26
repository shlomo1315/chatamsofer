-- 27.12.2026 — תשובת המשרד להערת פורטל הביצוע. מוצגת בפורטל מתחת להערה.
-- ⚠️ הפורטל משותף לגורם מבצע חיצוני: מה שנכתב כאן גלוי לו.
-- בטוח להרצה חוזרת.

alter table public.loans
  add column if not exists portal_reply text,
  add column if not exists portal_reply_at timestamptz,
  add column if not exists portal_reply_by uuid;
