-- 16.12.2026 — מחלקת "חלוקת הש"ס": לומדים מקבלים על עצמם דפי גמרא עד היארצייט של החתם סופר (כ"ה בתשרי).
-- מאגר אחד לכל הערוצים (טלפון, נדרים פלוס, מסך הניהול) — ולכן אין צורך בסנכרון.
-- 🔴 דף נלקח פעם אחת בכל סבב: אילוץ EXCLUDE חוסם חפיפה גם בשתי שיחות במקביל.
-- RLS פעיל ללא מדיניות: גישה רק דרך השרת (service role).

create extension if not exists btree_gist with schema extensions;

-- מחזור = שנה עד כ"ה בתשרי. current_round עולה כשכל הש"ס נלקח ("סיום שני").
create table if not exists public.shas_cycles (
  id uuid primary key default gen_random_uuid(),
  hebrew_year int not null unique,
  label text not null,
  yahrzeit_date date not null,
  current_round int not null default 1 check (current_round >= 1),
  created_at timestamptz not null default now()
);

create table if not exists public.shas_learners (
  id uuid primary key default gen_random_uuid(),
  id_number text not null unique check (id_number ~ '^\d{9}$'),
  full_name text,
  phone text,
  city text,
  -- הטלפון: ההקלטה (FILEID בטכנוליין + עותק בדלי documents) והתמלול שהמתקשר אישר
  name_audio text,
  city_audio text,
  name_transcript text,
  city_transcript text,
  source text not null check (source in ('phone', 'nedarim', 'admin')),
  -- נרשם בזמן שהמחלקה סגורה לציבור (בודק). מסומן כדי שאפשר יהיה לנקות.
  is_test boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shas_learners_phone_idx on public.shas_learners(phone);

create table if not exists public.shas_commitments (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references public.shas_cycles(id),
  round int not null default 1,
  learner_id uuid not null references public.shas_learners(id) on delete cascade,
  tractate text not null,
  from_daf int not null,
  to_daf int not null,
  source text not null check (source in ('phone', 'nedarim', 'admin')),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by text,
  constraint shas_commitments_range_check check (from_daf >= 2 and from_daf <= to_daf),
  constraint shas_commitments_no_overlap exclude using gist (
    cycle_id with =, round with =, tractate with =, int4range(from_daf, to_daf, '[]') with &&
  ) where (cancelled_at is null)
);
create index if not exists shas_commitments_learner_idx on public.shas_commitments(learner_id) where cancelled_at is null;
create index if not exists shas_commitments_cycle_idx on public.shas_commitments(cycle_id, round, tractate) where cancelled_at is null;

-- מצב שיחה בטלפון (המרכזיה שולחת פנייה לכל צעד). נמחק אחרי יום.
create table if not exists public.shas_call_sessions (
  call_id text primary key,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.shas_cycles enable row level security;
alter table public.shas_learners enable row level security;
alter table public.shas_commitments enable row level security;
alter table public.shas_call_sessions enable row level security;
