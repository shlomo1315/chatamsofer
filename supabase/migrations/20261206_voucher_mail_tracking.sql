-- 06.12.2026 — מעקב מלא על מייל השובר לכל משפחה (חנוכה תשפ"ז ואילך):
-- מזהה ההודעה ב-Resend, סטטוס מסירה, פתיחה והורדת השובר מהקישור.
-- email_sent_at / email_error הקיימים נשארים כפי שהם (שליחה / כשל שליחה).
alter table distribution_recipients add column if not exists voucher_mail_id text;
alter table distribution_recipients add column if not exists voucher_mail_status text;
alter table distribution_recipients add column if not exists voucher_mail_status_at timestamptz;
alter table distribution_recipients add column if not exists voucher_opened_at timestamptz;
alter table distribution_recipients add column if not exists voucher_open_count integer not null default 0;
alter table distribution_recipients add column if not exists voucher_downloaded_at timestamptz;
alter table distribution_recipients add column if not exists voucher_download_count integer not null default 0;

-- רישום אטומי של פתיחה/הורדה (בלי מרוץ בין שתי בקשות במקביל).
create or replace function voucher_mail_track(p_recipient uuid, p_kind text)
returns void language sql security definer set search_path = public as $$
  update distribution_recipients set
    voucher_opened_at = case when p_kind = 'open' then coalesce(voucher_opened_at, now()) else coalesce(voucher_opened_at, now()) end,
    voucher_open_count = voucher_open_count + case when p_kind = 'open' then 1 else 0 end,
    voucher_downloaded_at = case when p_kind = 'download' then coalesce(voucher_downloaded_at, now()) else voucher_downloaded_at end,
    voucher_download_count = voucher_download_count + case when p_kind = 'download' then 1 else 0 end
  where id = p_recipient and email_sent_at is not null;
$$;
revoke all on function voucher_mail_track(uuid, text) from public, anon, authenticated;
grant execute on function voucher_mail_track(uuid, text) to service_role;
