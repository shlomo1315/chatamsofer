-- ─────────────────────────────────────────────────────────────────────────────
-- גיליונות: פתיחות והקלקות אמיתיות בלבד.
--
-- נמצא ב-20.12: סורקי אבטחה של שרתי דואר בארגונים "פותחים" את המייל וטוענים
-- את הלוגו, ואחרי כ-65 שניות "לוחצים" על 3-5 קישורים באותה שנייה. כל אחד כזה
-- נספר כפתח וכהקליק (כשליש מההקלקות). בנוסף, לא נשמר מי טען את התמונה, ולכן
-- אי אפשר היה להבדיל בין ג'ימייל, אפל (טעינה אוטומטית), אאוטלוק ונטפרי.
--
-- מעכשיו: כל פתיחה, הקלקה והורדה נרשמת ב-gilyonot_events עם תוכנת המייל והמכשיר.
-- אירוע של מכונה נרשם ביומן ולא נספר. הקלקה של סורק מסמנת כמכונה גם את מה
-- שאותו "נמען" עשה ב-3 הדקות שלפניה (טעינת הלוגו), ומורידה אותו מהספירה.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.gilyonot_events (
  id              bigserial primary key,
  delivery_id     uuid not null references public.gilyonot_deliveries(id) on delete cascade,
  issue_id        uuid not null references public.gilyonot_issues(id) on delete cascade,
  kind            text not null check (kind in ('open', 'click', 'download')),
  link            text,
  at              timestamptz not null default now(),
  secs_after_sent integer,
  user_agent      text,
  client          text,
  device          text,
  os              text,
  is_machine      boolean not null default false,
  machine_reason  text
);
create index if not exists gilyonot_events_issue_idx on public.gilyonot_events (issue_id);
create index if not exists gilyonot_events_delivery_idx on public.gilyonot_events (delivery_id, at);
alter table public.gilyonot_events enable row level security;

-- ── ניקוי הנתונים ההיסטוריים: הקלקות של סורקים בגיליונות שכבר נשלחו ──
-- סורק = הקלקה בתוך פחות מ-2 דקות מהשליחה, או 3 קישורים שונים ויותר ב-3 הדקות הראשונות.
-- גיבוי של כל שורה שמשתנה, לפני השינוי.
create table if not exists public.gilyonot_bot_fix_20261220 as
select d.id, d.issue_id, d.sent_at, d.opened_at, d.open_count, d.clicked_at, d.click_count, d.downloaded_at, d.download_count, now() as backed_up_at
from public.gilyonot_deliveries d where false;
alter table public.gilyonot_bot_fix_20261220 enable row level security;

do $$
declare
  n_rows int;
begin
  if exists (select 1 from public.gilyonot_bot_fix_20261220) then
    raise notice 'הניקוי ההיסטורי כבר רץ, מדלג';
    return;
  end if;

  create temp table _early on commit drop as
  select d.id as delivery_id, d.resend_id, d.sent_at,
         count(*) as early_clicks,
         count(distinct e.link_url) as early_links,
         min(extract(epoch from e.created_at - d.sent_at)) as first_secs
  from public.gilyonot_deliveries d
  join public.email_events e on e.resend_id = d.resend_id
  where d.resend_id is not null and d.sent_at is not null
    and e.event_type = 'clicked' and e.raw->>'source' = 'gilyonot_link'
    and e.created_at < d.sent_at + interval '180 seconds'
  group by d.id, d.resend_id, d.sent_at;

  delete from _early where not (first_secs < 120 or early_links >= 3);

  insert into public.gilyonot_bot_fix_20261220
  select d.id, d.issue_id, d.sent_at, d.opened_at, d.open_count, d.clicked_at, d.click_count, d.downloaded_at, d.download_count, now()
  from public.gilyonot_deliveries d join _early x on x.delivery_id = d.id;
  get diagnostics n_rows = row_count;

  -- הקלקות הסורק לא נספרות גם בטבלת "הקלקות לפי קישור"
  update public.email_events e set raw = coalesce(e.raw, '{}'::jsonb) || '{"machine":"scanner"}'::jsonb
  from _early x
  where e.resend_id = x.resend_id and e.event_type = 'clicked' and e.raw->>'source' = 'gilyonot_link'
    and e.created_at < x.sent_at + interval '180 seconds';

  with later as (
    select x.delivery_id, count(e.id) as n, min(e.created_at) as first_at
    from _early x
    left join public.email_events e on e.resend_id = x.resend_id and e.event_type = 'clicked'
      and e.raw->>'source' = 'gilyonot_link' and e.created_at >= x.sent_at + interval '180 seconds'
    group by x.delivery_id
  ), fixed as (
    select d.id,
           l.n as click_n, l.first_at as click_at,
           case when d.opened_at < d.sent_at + interval '180 seconds' then greatest(d.open_count - 1, 0) else d.open_count end as open_n,
           case when d.downloaded_at < d.sent_at + interval '180 seconds' then greatest(d.download_count - 1, 0) else d.download_count end as dl_n,
           d.opened_at, d.downloaded_at, d.sent_at
    from public.gilyonot_deliveries d join later l on l.delivery_id = d.id
  )
  update public.gilyonot_deliveries d set
    click_count    = f.click_n,
    clicked_at     = f.click_at,
    open_count     = f.open_n,
    download_count = f.dl_n,
    downloaded_at  = case when f.dl_n > 0 then f.downloaded_at end,
    -- נשאר "פתח" רק מי שיש לו פתיחה, הקלקה או הורדה של אדם
    opened_at      = case
                       when f.opened_at >= f.sent_at + interval '180 seconds' then f.opened_at
                       when f.open_n > 0 or f.dl_n > 0 then f.opened_at
                       when f.click_n > 0 then f.click_at
                     end
  from fixed f where f.id = d.id;

  raise notice 'סורקים שנוקו מהנתונים ההיסטוריים: % משלוחים', n_rows;
end $$;

-- ── רישום אירוע: פתיחה, הקלקה או הורדה ──
-- p_machine/p_reason מגיעים מהשרת (User-Agent: אפל, סורקים, HEAD).
-- כאן נוספים שני כללים שתלויים בהיסטוריה של המשלוח:
--   fast:  הקלקה בתוך פחות מ-2 דקות מהשליחה (סורק של שרת הדואר; נמדד: ממוצע 65 שניות)
--   multi: קישור שלישי שונה בתוך 10 שניות
-- מחזיר את מזהה הגיליון (גם לאירוע של מכונה), או null כשהטוקן לא קיים.
create or replace function public.gilyonot_track_event(
  p_token uuid, p_kind text, p_link text, p_ua text,
  p_client text, p_device text, p_os text,
  p_machine boolean, p_reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  d public.gilyonot_deliveries%rowtype;
  v_secs integer;
  v_machine boolean := coalesce(p_machine, false);
  v_reason text := p_reason;
  f_open int; f_click int; f_dl int;
  h_any timestamptz; h_click timestamptz; h_dl timestamptz;
begin
  select * into d from public.gilyonot_deliveries where token = p_token for update;
  if not found then return null; end if;
  v_secs := case when d.sent_at is null then null else floor(extract(epoch from now() - d.sent_at))::int end;

  if not v_machine and p_kind = 'click' and v_secs is not null and v_secs < 120 then
    v_machine := true; v_reason := 'fast';
  end if;
  if not v_machine and p_kind = 'click' and p_link is not null and (
    select count(distinct link) from public.gilyonot_events
    where delivery_id = d.id and kind = 'click' and link is distinct from p_link and at > now() - interval '10 seconds'
  ) >= 2 then
    v_machine := true; v_reason := 'multi';
  end if;

  insert into public.gilyonot_events (delivery_id, issue_id, kind, link, secs_after_sent, user_agent, client, device, os, is_machine, machine_reason)
  values (d.id, d.issue_id, p_kind, left(p_link, 2000), v_secs, nullif(left(p_ua, 500), ''), p_client, p_device, p_os, v_machine, v_reason);

  if v_machine then
    if p_kind = 'click' then
      -- הסורק טען קודם את הלוגו ואולי הקליק על קישורים אחרים: כל מה שנספר ב-3 הדקות האחרונות יורד
      with flipped as (
        update public.gilyonot_events set is_machine = true, machine_reason = 'scanner_pair'
        where delivery_id = d.id and not is_machine and at > now() - interval '180 seconds'
        returning kind
      )
      select count(*) filter (where kind = 'open'), count(*) filter (where kind = 'click'), count(*) filter (where kind = 'download')
        into f_open, f_click, f_dl from flipped;

      if f_open + f_click + f_dl > 0 then
        delete from public.email_events
        where resend_id = d.resend_id and event_type = 'clicked' and raw->>'source' = 'gilyonot_link' and created_at > now() - interval '180 seconds';

        select min(at), min(at) filter (where kind = 'click'), min(at) filter (where kind = 'download')
          into h_any, h_click, h_dl
        from public.gilyonot_events where delivery_id = d.id and not is_machine;

        update public.gilyonot_deliveries set
          open_count     = greatest(open_count - f_open, 0),
          click_count    = greatest(click_count - f_click, 0),
          download_count = greatest(download_count - f_dl, 0)
        where id = d.id;
        update public.gilyonot_deliveries set
          clicked_at    = case when h_click is not null then h_click when click_count > 0 then clicked_at end,
          downloaded_at = case when h_dl is not null then h_dl when download_count > 0 then downloaded_at end,
          opened_at     = case when h_any is not null then h_any when open_count + click_count + download_count > 0 then opened_at end
        where id = d.id;
      end if;
    end if;
    return d.issue_id;
  end if;

  -- אדם: כמו קודם. הקלקה או הורדה מסמנות גם פתיחה (למקרה שהתמונות חסומות)
  update public.gilyonot_deliveries set
    open_count     = open_count + case when p_kind = 'open' then 1 else 0 end,
    opened_at      = coalesce(opened_at, now()),
    download_count = download_count + case when p_kind = 'download' then 1 else 0 end,
    downloaded_at  = case when p_kind = 'download' then coalesce(downloaded_at, now()) else downloaded_at end,
    click_count    = click_count + case when p_kind = 'click' then 1 else 0 end,
    clicked_at     = case when p_kind = 'click' then coalesce(clicked_at, now()) else clicked_at end
  where id = d.id;

  if p_kind = 'click' and d.resend_id is not null and p_link is not null then
    insert into public.email_events (resend_id, event_type, link_url, user_agent, raw)
    values (d.resend_id, 'clicked', left(p_link, 2000), nullif(left(p_ua, 500), ''), jsonb_build_object('source', 'gilyonot_link'));
  end if;
  return d.issue_id;
end $$;

revoke all on function public.gilyonot_track_event(uuid, text, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.gilyonot_track_event(uuid, text, text, text, text, text, text, boolean, text) to service_role;

-- ── הקלקות לפי קישור: בלי הקלקות של סורקים ──
create or replace function public.gilyonot_link_clicks(p_issue uuid)
returns table (link text, clicks bigint, unique_clickers bigint)
language sql stable security definer set search_path = public as $$
  select regexp_replace(e.link_url, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', ':token', 'gi') as link,
         count(*) as clicks,
         count(distinct e.resend_id) as unique_clickers
  from public.email_events e
  join public.gilyonot_deliveries d on d.resend_id = e.resend_id
  where d.issue_id = p_issue and e.event_type = 'clicked' and e.link_url is not null
    and e.link_url not like '%/api/gilyonot/c/%'
    and e.raw->>'machine' is null
  group by 1
  order by 2 desc;
$$;

-- ── פילוח לפי תוכנת מייל ומכונות, למסך הגיליון ──
create or replace function public.gilyonot_event_breakdown(p_issue uuid)
returns table (kind text, client text, is_machine boolean, machine_reason text, events bigint, people bigint)
language sql stable security definer set search_path = public as $$
  select kind, coalesce(client, 'לא ידוע'), is_machine, machine_reason,
         count(*), count(distinct delivery_id)
  from public.gilyonot_events where issue_id = p_issue
  group by 1, 2, 3, 4
  union all
  -- כמה נמענים שונים "ביקר" אצלם סורק (בלי כפילות בין פתיחה להקלקה)
  select 'any', '*', true, 'scanner_any', count(*), count(distinct delivery_id)
  from public.gilyonot_events where issue_id = p_issue and is_machine and machine_reason is distinct from 'apple'
  order by 6 desc;
$$;

revoke all on function public.gilyonot_event_breakdown(uuid) from public, anon, authenticated;
grant execute on function public.gilyonot_event_breakdown(uuid) to service_role;

notify pgrst, 'reload schema';
