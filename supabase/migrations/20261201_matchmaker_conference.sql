-- ── רישום לכנס השדכנים בטלפון (טכנוליין, מערכת "שדכנים") ──
-- השאלות מוגדרות בטבלה (לא בקוד), והתשובות נשמרות כל שיחה בשורה אחת.
-- הגישה רק דרך service role מהשרת. RLS פעיל בלי מדיניות = אין גישה מהדפדפן.

create table if not exists public.matchmaker_conference_questions (
  id         uuid primary key default gen_random_uuid(),
  -- מספר יציב: שם המשתנה בטכנוליין הוא q<seq>, ולא משתנה כשמסדרים מחדש
  seq        bigint generated always as identity unique,
  position   integer not null default 0,
  text       text not null,
  kind       text not null check (kind in ('record', 'digits')),
  max_digits integer not null default 10 check (max_digits between 1 and 30),
  min_digits integer not null default 1 check (min_digits between 1 and 30),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.matchmaker_conference_registrations (
  id         uuid primary key default gen_random_uuid(),
  call_id    text unique,
  phone      text not null default '',
  -- { "<id השאלה>": "<ספרות או נתיב ההקלטה>" }
  answers    jsonb not null default '{}'::jsonb,
  completed  boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists matchmaker_conference_reg_created_idx
  on public.matchmaker_conference_registrations (created_at desc);

alter table public.matchmaker_conference_questions enable row level security;
alter table public.matchmaker_conference_registrations enable row level security;
