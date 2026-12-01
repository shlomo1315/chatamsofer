-- דחייה מרוכזת בעץ הדורות, בטרנזקציה אחת, עם יומן וביטול.
-- תלוי ב-20261201_lineage_reject_cascade.sql (עמודות הדחייה והטריגרים).
-- כל הפונקציות חוזרות בבטחה (create or replace) ונקראות רק מהשרת (service role).

-- יומן: כל דחייה מרוכזת היא אצווה אחת, עם צילום של המצב הקודם. הצילום מאפשר
-- לבטל בדיוק מה שנדחה, בלי לנחש ובלי לגעת במה שנדחה בנפרד.
create table if not exists public.lineage_reject_batches (
  id uuid primary key default gen_random_uuid(),
  reason text not null,
  root_ids uuid[] not null,
  node_snapshot jsonb not null default '[]'::jsonb,
  reg_snapshot jsonb not null default '[]'::jsonb,
  node_count integer not null,
  reg_count integer not null,
  created_at timestamptz not null,
  created_by uuid,
  undone_at timestamptz,
  undone_by uuid
);

create index if not exists lineage_reject_batches_created_idx on public.lineage_reject_batches (created_at desc);

alter table public.lineage_reject_batches enable row level security;
drop policy if exists lineage_reject_batches_service_only on public.lineage_reject_batches;
create policy lineage_reject_batches_service_only on public.lineage_reject_batches
  for all using (false) with check (false);

-- הצמתים שיידחו: הצמתים שנבחרו וכל צאצאיהם, בלי מי שכבר נדחה.
create or replace function public.lineage_reject_targets(p_roots uuid[])
returns table(id uuid) language sql stable security definer set search_path = public as $$
  with recursive t as (
    select n.id from public.lineage_nodes n where n.id = any(p_roots)
    union
    select c.id from public.lineage_nodes c join t on c.parent_id = t.id
  )
  select t.id from t join public.lineage_nodes n on n.id = t.id
  where n.status is distinct from 'rejected'
$$;

-- הנרשמים שיידחו: המקושרים לצמתים שנדחו, וגם נרשם ללא קישור לצומת שמספר
-- הזהות שלו זהה למספר הזהות של צומת שנדחה (רק כשבצומת מולא מספר זהות).
create or replace function public.lineage_reject_reg_targets(p_node_ids uuid[])
returns table(id uuid) language sql stable security definer set search_path = public as $$
  select b.id from public.beneficiaries b
  where b.eligibility_status is distinct from 'rejected'
    and (
      b.lineage_node_id = any(p_node_ids)
      or (
        b.lineage_node_id is null
        and nullif(btrim(b.id_number), '') is not null
        and btrim(b.id_number) in (
          select btrim(n.id_number) from public.lineage_nodes n
          where n.id = any(p_node_ids) and nullif(btrim(n.id_number), '') is not null
        )
      )
    )
$$;

-- תצוגה מקדימה: כמה משפחות, צמתים, דורות ונרשמים יושפעו. לא משנה כלום.
create or replace function public.lineage_reject_preview(p_roots uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ids uuid[]; v_regs uuid[]; v_levels int; v_families int; v_by_id int;
begin
  select coalesce(array_agg(id), '{}') into v_ids from public.lineage_reject_targets(p_roots);
  select coalesce(array_agg(id), '{}') into v_regs from public.lineage_reject_reg_targets(v_ids);
  select count(distinct n.generation) into v_levels from public.lineage_nodes n where n.id = any(v_ids);
  select count(*) into v_families from public.lineage_nodes n
    where n.id = any(v_ids) and (n.parent_id is null or not (n.parent_id = any(v_ids)));
  select count(*) into v_by_id from public.beneficiaries b where b.id = any(v_regs) and b.lineage_node_id is null;
  return jsonb_build_object(
    'families', v_families, 'nodes', cardinality(v_ids), 'levels', v_levels,
    'registrants', cardinality(v_regs), 'registrantsByIdNumber', v_by_id
  );
end $$;

-- הדחייה עצמה: צמתים, צאצאים, נרשמים ויומן, הכול או כלום.
create or replace function public.lineage_reject_bulk(p_roots uuid[], p_reason text, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_at timestamptz := now();
  v_batch uuid := gen_random_uuid();
  v_ids uuid[]; v_regs uuid[]; v_nsnap jsonb; v_rsnap jsonb; v_families int;
begin
  if p_reason is null or btrim(p_reason) = '' then raise exception 'REASON_REQUIRED'; end if;
  select coalesce(array_agg(id), '{}') into v_ids from public.lineage_reject_targets(p_roots);
  if cardinality(v_ids) = 0 then
    return jsonb_build_object('batchId', null, 'nodes', 0, 'registrants', 0, 'families', 0);
  end if;
  select coalesce(array_agg(id), '{}') into v_regs from public.lineage_reject_reg_targets(v_ids);

  select count(*) into v_families from public.lineage_nodes n
    where n.id = any(v_ids) and (n.parent_id is null or not (n.parent_id = any(v_ids)));
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'status', n.status, 'reason', n.rejection_reason, 'at', n.rejected_at, 'by', n.rejected_by)), '[]'::jsonb)
    into v_nsnap from public.lineage_nodes n where n.id = any(v_ids);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'status', b.eligibility_status, 'reason', b.rejection_reason, 'at', b.rejected_at, 'by', b.rejected_by)), '[]'::jsonb)
    into v_rsnap from public.beneficiaries b where b.id = any(v_regs);

  update public.lineage_nodes
    set status = 'rejected', rejection_reason = btrim(p_reason), rejected_at = v_at, rejected_by = p_user, updated_at = v_at
    where id = any(v_ids);
  update public.beneficiaries
    set eligibility_status = 'rejected', rejection_reason = btrim(p_reason), rejected_at = v_at, rejected_by = p_user
    where id = any(v_regs);

  insert into public.lineage_reject_batches
    (id, reason, root_ids, node_snapshot, reg_snapshot, node_count, reg_count, created_at, created_by)
  values (v_batch, btrim(p_reason), p_roots, v_nsnap, v_rsnap, cardinality(v_ids), cardinality(v_regs), v_at, p_user);

  return jsonb_build_object('batchId', v_batch, 'families', v_families, 'nodes', cardinality(v_ids), 'registrants', cardinality(v_regs));
end $$;

-- ביטול: מחזיר צמתים ונרשמים בדיוק למצב שנשמר באצווה.
-- 🔴 נחסם אם הורה של אחד הצמתים עדיין נדחה, כדי לא להשאיר צאצא פעיל תחת הורה נדחה.
-- הצמתים חוזרים לפני הנרשמים, כי הטריגר מחזיק נרשם נדחה כל עוד הצומת נדחה.
create or replace function public.lineage_reject_undo(p_batch uuid, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.lineage_reject_batches%rowtype;
  v_ids uuid[]; v_nodes int := 0; v_regs int := 0;
begin
  select * into b from public.lineage_reject_batches where id = p_batch for update;
  if not found then raise exception 'BATCH_NOT_FOUND'; end if;
  if b.undone_at is not null then raise exception 'ALREADY_UNDONE'; end if;

  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_ids from jsonb_array_elements(b.node_snapshot) e;

  if exists (
    select 1 from public.lineage_nodes n join public.lineage_nodes p on p.id = n.parent_id
    where n.id = any(v_ids) and p.status = 'rejected' and not (p.id = any(v_ids))
  ) then raise exception 'ANCESTOR_REJECTED'; end if;

  update public.lineage_nodes n
    set status = coalesce(s.status, 'pending'), rejection_reason = s.reason, rejected_at = s.at, rejected_by = s.by, updated_at = now()
    from (select (e->>'id')::uuid id, e->>'status' status, e->>'reason' reason,
                 (e->>'at')::timestamptz at, (e->>'by')::uuid by from jsonb_array_elements(b.node_snapshot) e) s
    where n.id = s.id and n.status = 'rejected' and n.rejected_at = b.created_at;
  get diagnostics v_nodes = row_count;

  -- נרשמים שנדחו כחלק מהאצווה ולא שונו אחריה
  update public.beneficiaries x
    set eligibility_status = s.status, rejection_reason = s.reason, rejected_at = s.at, rejected_by = s.by
    from (select (e->>'id')::uuid id, e->>'status' status, e->>'reason' reason,
                 (e->>'at')::timestamptz at, (e->>'by')::uuid by from jsonb_array_elements(b.reg_snapshot) e) s
    where x.id = s.id and x.eligibility_status = 'rejected' and x.rejected_at = b.created_at;
  get diagnostics v_regs = row_count;

  -- צמתים ונרשמים שנולדו נדחים תחת הצמתים האלה אחרי הדחייה (הטריגרים העבירו להם
  -- את אותו זמן דחייה): אין להם מצב קודם, ולכן חוזרים להמתנה.
  update public.lineage_nodes set status = 'pending', rejection_reason = null, rejected_at = null, rejected_by = null, updated_at = now()
    where status = 'rejected' and rejected_at = b.created_at and rejection_reason = b.reason and not (id = any(v_ids));
  update public.beneficiaries set eligibility_status = 'pending', rejection_reason = null, rejected_at = null, rejected_by = null
    where eligibility_status = 'rejected' and rejected_at = b.created_at and rejection_reason = b.reason
      and id not in (select (e->>'id')::uuid from jsonb_array_elements(b.reg_snapshot) e);

  update public.lineage_reject_batches set undone_at = now(), undone_by = p_user where id = p_batch;
  return jsonb_build_object('nodes', v_nodes, 'registrants', v_regs);
end $$;

-- רק השרת (service role) קורא לפונקציות האלה
do $$
declare f text;
begin
  foreach f in array array[
    'public.lineage_reject_targets(uuid[])', 'public.lineage_reject_reg_targets(uuid[])',
    'public.lineage_reject_preview(uuid[])', 'public.lineage_reject_bulk(uuid[], text, uuid)',
    'public.lineage_reject_undo(uuid, uuid)'
  ] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke execute on function %s from authenticated', f);
    end if;
  end loop;
end $$;
