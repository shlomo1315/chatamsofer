-- 🔒 07.12.2026 — הרחבת is_secret_setting.
--
-- נוספו מפתחות שהיו קריאים לכל איש צוות דרך מדיניות app_settings_staff_select:
--   %nedarim_config         — הגדרות נדרים לפי מחלקה (כוללות סיסמת API)
--   department_preview_code — קוד הכניסה לתצוגה המקדימה של מחלקה
--
-- ההתנהגות הקיימת (20261007_security_hardening.sql) נשמרת במלואה.
-- המדיניות על app_settings קוראת לפונקציה, ולכן אין צורך ליצור אותן מחדש.
create or replace function public.is_secret_setting(k text)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(k, '') ~* '(token|secret|password|passwd|hash|api_?key|private|credential|bypass|perm_backup)'
      or coalesce(k, '') in ('nedarim_card', 'payments_provider', 'gmail_send_accounts',
                             'elevenlabs_tts', 'book_fair_seller', 'book_fair_dashboard',
                             'department_preview_code')
      or coalesce(k, '') like '%nedarim_config'
$$;
