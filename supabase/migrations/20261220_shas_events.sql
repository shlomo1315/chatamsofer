-- 20.12.2026 — חלוקת הש"ס: יומן אירועים לכל נרשם (ההיסטוריה בכרטיס, לשונית "פעילות", מצב הערוצים).
-- נכתב במקום אחד — lib/shas/data.ts + lib/shas/events.ts — שדרכו עוברים כל הערוצים (טלפון, נדרים, מסך הניהול).
-- RLS פעיל ללא מדיניות: גישה רק דרך השרת (service role).

create table if not exists public.shas_events (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references public.shas_learners(id) on delete cascade,
  commitment_id uuid references public.shas_commitments(id) on delete set null,
  kind text not null check (kind in ('registered', 'took', 'cancelled', 'details_changed', 'call', 'login', 'taken_conflict')),
  source text not null check (source in ('phone', 'nedarim', 'admin', 'system')),
  -- מי ביצע: מייל איש הצוות, "טלפון", "נדרים פלוס"
  actor text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists shas_events_learner_idx on public.shas_events(learner_id, created_at desc);
create index if not exists shas_events_created_idx on public.shas_events(created_at desc);
-- נעילת כניסה בנדרים: ספירת כניסות כושלות אחרונות של לומד
create index if not exists shas_events_login_idx on public.shas_events(learner_id, created_at desc) where kind = 'login';

alter table public.shas_events enable row level security;

-- ── מילוי לאחור (פעם אחת; לא כפול אם המיגרציה רצה שוב) ──

insert into public.shas_events (learner_id, kind, source, actor, details, created_at)
select l.id, 'registered', l.source,
       case l.source when 'phone' then 'טלפון' when 'nedarim' then 'נדרים פלוס' else null end,
       jsonb_build_object('backfill', true), l.created_at
from public.shas_learners l
where not exists (select 1 from public.shas_events e where e.learner_id = l.id and e.kind = 'registered');

insert into public.shas_events (learner_id, commitment_id, kind, source, actor, details, created_at)
select c.learner_id, c.id, 'took', c.source,
       case c.source when 'phone' then 'טלפון' when 'nedarim' then 'נדרים פלוס' else null end,
       jsonb_build_object('tractate', c.tractate, 'from', c.from_daf, 'to', c.to_daf, 'backfill', true), c.created_at
from public.shas_commitments c
where not exists (select 1 from public.shas_events e where e.commitment_id = c.id and e.kind = 'took');

insert into public.shas_events (learner_id, commitment_id, kind, source, actor, details, created_at)
select c.learner_id, c.id, 'cancelled',
       case c.cancelled_by when 'טלפון' then 'phone' when 'נדרים פלוס' then 'nedarim' else 'admin' end,
       c.cancelled_by,
       jsonb_build_object('tractate', c.tractate, 'from', c.from_daf, 'to', c.to_daf, 'backfill', true), c.cancelled_at
from public.shas_commitments c
where c.cancelled_at is not null
  and not exists (select 1 from public.shas_events e where e.commitment_id = c.id and e.kind = 'cancelled');
