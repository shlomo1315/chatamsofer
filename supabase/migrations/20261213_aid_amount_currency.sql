-- 13.12.2026: מטבע הסכום המאושר בסיוע — הגורם המאשר עונה לפעמים בדולרים ("מאושר 1000$")
alter table public.financial_aid_requests add column if not exists amount_currency text not null default 'ILS';
alter table public.financial_aid_requests drop constraint if exists financial_aid_requests_amount_currency_check;
alter table public.financial_aid_requests add constraint financial_aid_requests_amount_currency_check check (amount_currency in ('ILS','USD'));
