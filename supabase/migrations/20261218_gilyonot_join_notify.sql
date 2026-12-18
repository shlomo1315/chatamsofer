-- ── גיליונות: כל הרשמה בטופס המפיצים באתר נשלחת במייל ל-10@chasamsofer.info ──
-- הלוגיקה: lib/gilyonotJoinNotify.ts. ה-worker (כל 5 דקות, וגם מיד אחרי הגשה) שולח
-- מייל אחד לכל בקשה עם reason='web' שעוד לא נשלחה, כולל הבקשות שהגיעו לפני השינוי.
-- notify_claimed_at = תפיסה לשליחה (מונע שליחה כפולה משני תהליכים במקביל).
alter table public.gilyonot_distributor_applications add column if not exists notify_sent_at timestamptz;
alter table public.gilyonot_distributor_applications add column if not exists notify_claimed_at timestamptz;
alter table public.gilyonot_distributor_applications add column if not exists notify_attempts integer not null default 0;
alter table public.gilyonot_distributor_applications add column if not exists notify_error text;
alter table public.gilyonot_distributor_applications add column if not exists notify_message_id text;

create index if not exists gilyonot_distributor_applications_notify_idx
  on public.gilyonot_distributor_applications (created_at) where reason = 'web' and notify_sent_at is null;
