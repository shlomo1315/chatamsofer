-- העברת בקשות מהטבלה הישנה widow_requests לתור הסיוע (financial_aid_requests).
-- ב-29.11.2026 הטבלה הישנה ריקה (0 שורות), והסקריפט שמיש לכל שורה שתיווסף עד המעבר.
-- הטבלה הישנה לא נמחקת. הריצה חוזרת בבטחה: שורה שהועברה לא תועבר שוב.
-- להריץ רק אחרי 20261129_aid_widows_unify.sql

insert into public.financial_aid_requests
  (beneficiary_id, aid_type, reason, amount, status, claimed_descendant, match_found, match_method, created_at, updated_at)
select
  w.beneficiary_id,
  'widow',
  coalesce(
    case w.request_type when 'food' then 'סיוע במזון' when 'general' then 'בקשה כללית' else 'סיוע כספי' end
      || case when coalesce(w.description, '') <> '' then ': ' || w.description else '' end,
    'בקשת סיוע'),
  w.amount,
  case w.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'in_progress' then 'inquiry' else 'deep_review' end,
  true, true, 'session',
  w.created_at, coalesce(w.updated_at, w.created_at)
from public.widow_requests w
where not exists (
  select 1 from public.financial_aid_requests f
  where f.beneficiary_id = w.beneficiary_id and f.aid_type = 'widow' and f.created_at = w.created_at
);
