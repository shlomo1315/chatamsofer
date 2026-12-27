-- שליחה חוזרת של גיליון למי שלא קיבל (ויחי, 23.12.2026).
-- 🔴 COMMIT כאן מתחיל שליחה אמיתית: ה-worker רץ כל דקה ושולח כל שורה שהיא pending.
-- לכן הקובץ מסתיים ב-ROLLBACK. מחליפים ל-COMMIT רק אחרי שסיבת הכישלון תוקנה ושלמה אישר.
-- קודם קבוצה קטנה (LIMIT 20), בודקים delivered_at, ורק אז מגדילים את ה-LIMIT.
-- attempts לא מתאפס: הוא חלק ממפתח ה-idempotency, וכך Resend לא מתייחס לזה כשליחה הקודמת.
begin;

with target as (
  select id from public.gilyonot_deliveries
  where issue_id = '815fec06-6314-478b-bac4-9ca750eed292'
    and status in ('sent', 'failed') and resend_id is not null
    and delivered_at is null and bounced_at is null and complained_at is null
    and opened_at is null and clicked_at is null and downloaded_at is null and unsubscribed_at is null
  order by id
  limit 20
  for update
)
update public.gilyonot_deliveries d
set status = 'pending', resend_id = null, sent_at = null, error = null
from target where d.id = target.id;

update public.gilyonot_issues
set status = 'sending', completed_at = null, started_at = now(), updated_at = now()
where id = '815fec06-6314-478b-bac4-9ca750eed292' and status = 'sent';

select status, count(*) from public.gilyonot_deliveries
where issue_id = '815fec06-6314-478b-bac4-9ca750eed292' group by status;

rollback;
