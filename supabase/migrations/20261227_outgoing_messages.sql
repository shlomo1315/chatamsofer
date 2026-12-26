-- 27.12.2026 — רישום הודעות: כל שיחה יוצאת (שורה לכל מספר), וכל מייל ששליחתו נכשלה.
-- מיילים שנשלחו ממשיכים להירשם ב-sent_emails. נכתב רק מ-lib/outgoingLog.ts, ומוצג בכרטיס המשפחה.
-- קוד אימות נרשם בלי הקוד עצמו (kind = 'code', body ריק).
-- RLS פעיל ללא מדיניות: גישה רק דרך השרת (service role). בטוח להרצה חוזרת.

create table if not exists public.outgoing_messages (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('call', 'email')),
  -- מספר מקומי (05XXXXXXXX), או כתובת מייל באותיות קטנות
  address text not null,
  -- voice = הקראה · recording = הקלטה · ring = צינתוק · code = קוד אימות · email
  kind text not null,
  -- הטקסט שהוקרא, כותרת הקמפיין או נושא המייל
  body text,
  ok boolean not null,
  error text,
  -- הקו שממנו יצאה השיחה, או המחלקה ששלחה את המייל
  source text,
  created_at timestamptz not null default now()
);
create index if not exists outgoing_messages_address_idx on public.outgoing_messages(address, created_at desc);
alter table public.outgoing_messages enable row level security;
