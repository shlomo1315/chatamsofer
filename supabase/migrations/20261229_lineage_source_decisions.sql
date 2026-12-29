-- ─────────────────────────────────────────────────────────────────────────────
-- הכרעות "אימות מול הספרים" (app/admin/lineage → לשונית אימות).
--
-- שורה אחת לכל שם שנרשם תחת אדם מתועד ואינו בין ילדיו שבספר. ההכרעה היא על
-- השם, לא על משפחה: כל המשפחות שתלויות בו מסתדרות יחד.
--
-- ⚠️ הטבלה שומרת את ההכרעה בלבד. היא אינה משנה סטטוס של צומת או של משפחה;
-- ביטול הכרעה = מחיקת השורה (הפעולה נרשמת ב-activity_log).
--
-- ⚠️ אינו הרסני ואפשר להריץ יותר מפעם אחת. RLS כמו lineage_approved_ref:
-- service_role בלבד (20260914_lineage_approved_ref_rls).
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.lineage_source_decisions (
  key text primary key,                       -- decisionKey(): מזהה ההורה בעץ המקור + השם המנורמל
  parent_person_id text not null,             -- מזהה ההורה ב-lib/lineageSourceTree.json
  label text not null,                        -- השם כפי שנרשם בעץ
  decision text not null check (decision in ('yes', 'no', 'later')),
  note text,
  families_at_decision integer not null default 0,
  decided_by uuid,
  decided_at timestamptz not null default now()
);

alter table public.lineage_source_decisions enable row level security;

drop policy if exists "service role full access" on public.lineage_source_decisions;
create policy "service role full access"
  on public.lineage_source_decisions
  for all
  to service_role
  using (true)
  with check (true);
