-- דחייה מדורגת בעץ הדורות: סיבת דחייה בצומת, ונרשמים תחת צומת נדחה נשארים נדחים.

alter table public.lineage_nodes
  add column if not exists rejection_reason text,
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references public.profiles(id) on delete set null;

-- צומת חדש תחת הורה נדחה נולד נדחה, עם אותה סיבה.
create or replace function public.lineage_node_inherit_rejection()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if new.parent_id is not null and new.status is distinct from 'rejected' then
    select status, rejection_reason, rejected_at, rejected_by into p
      from public.lineage_nodes where id = new.parent_id;
    if p.status = 'rejected' then
      new.status := 'rejected';
      new.rejection_reason := p.rejection_reason;
      new.rejected_at := coalesce(p.rejected_at, now());
      new.rejected_by := p.rejected_by;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_lineage_node_inherit_rejection on public.lineage_nodes;
create trigger trg_lineage_node_inherit_rejection
before insert or update of parent_id on public.lineage_nodes
for each row execute function public.lineage_node_inherit_rejection();

-- נרשם (חדש או קיים) המקושר לצומת נדחה נשאר 'rejected' ומקבל את הסיבה.
create or replace function public.beneficiary_keep_rejected()
returns trigger language plpgsql security definer set search_path = public as $$
declare n record;
begin
  if new.lineage_node_id is not null then
    select status, rejection_reason, rejected_at, rejected_by into n
      from public.lineage_nodes where id = new.lineage_node_id;
    if n.status = 'rejected' then
      new.eligibility_status := 'rejected';
      new.rejection_reason := coalesce(n.rejection_reason, new.rejection_reason);
      new.rejected_at := coalesce(new.rejected_at, n.rejected_at, now());
      new.rejected_by := coalesce(new.rejected_by, n.rejected_by);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_beneficiary_keep_rejected on public.beneficiaries;
create trigger trg_beneficiary_keep_rejected
before insert or update of eligibility_status, lineage_node_id on public.beneficiaries
for each row execute function public.beneficiary_keep_rejected();
