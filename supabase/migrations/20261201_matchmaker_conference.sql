-- ── רישום לכנס השדכנים בטלפון (טכנוליין, מערכת "שדכנים") ──
-- זרימה קבועה: נייד, שם (הקלטה), עיר (הקלטה), אישור תקנון. שורה נשמרת רק אחרי אישור התקנון.
-- הנייד הוא המפתח: אילוץ הייחודיות חוסם הרשמה כפולה גם בשיחות במקביל.
-- הגישה רק דרך service role מהשרת. RLS פעיל בלי מדיניות = אין גישה מהדפדפן.

create table if not exists public.matchmaker_conference_registrations (
  id                uuid primary key default gen_random_uuid(),
  call_id           text unique,
  -- הנייד שנרשם (05XXXXXXXX), וגם הנייד שממנו התקשרו (לבירור, יכול להיות ריק)
  phone             text not null unique check (phone ~ '^05[0-9]{8}$'),
  caller_phone      text not null default '',
  -- הקלטות כפי שהטכנוליין החזירה (נתיב או כתובת), ושדות טקסט שמזינים ידנית מהלשונית
  name_audio        text not null default '',
  city_audio        text not null default '',
  name_text         text not null default '',
  city_text         text not null default '',
  terms_accepted_at timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists matchmaker_conference_reg_created_idx
  on public.matchmaker_conference_registrations (created_at desc);

alter table public.matchmaker_conference_registrations enable row level security;

-- הקלטת התקנון: ההגדרה matchmakers_terms_audio ב-app_settings (נערכת מהלשונית). ריק = טקסט זמני.
