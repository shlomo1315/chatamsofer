-- 13.12.2026 — שני שרשורי מייל בכל כרטסת סיוע: הגורם המאשר ומגיש הבקשה.
-- aid_messages כבר מחזיקה את ההתכתבות עם המבקש. נוסף ערוץ (channel) לשרשור
-- המנהל, כיוון 'manager' לתשובות שלו, ורשימת קבצים לכל הודעה.

alter table public.aid_messages add column if not exists channel text not null default 'applicant';
alter table public.aid_messages add column if not exists attachments jsonb;

alter table public.aid_messages drop constraint if exists aid_messages_direction_check;
alter table public.aid_messages add constraint aid_messages_direction_check
  check (direction in ('staff', 'applicant', 'manager'));

alter table public.aid_messages drop constraint if exists aid_messages_channel_check;
alter table public.aid_messages add constraint aid_messages_channel_check
  check (channel in ('applicant', 'manager'));

create index if not exists aid_messages_channel_idx
  on public.aid_messages(source_table, request_id, channel, created_at);

-- הודעות שלא נקראו בשני הערוצים (המבקש או המנהל)
drop index if exists public.aid_messages_unread_idx;
create index if not exists aid_messages_unread_idx
  on public.aid_messages(request_id) where direction <> 'staff' and is_read = false;
