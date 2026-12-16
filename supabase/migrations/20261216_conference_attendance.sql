-- ── אישור השתתפות בכינוס (16.12) ──
-- הודעה קולית לכל הנרשמים: 1 = מגיע, 2 = לא מגיע. נקלט גם בהתקשרות חזרה לקו.
--   attend           ''  = לא ענה / טרם נשלח · 'yes' = אישר · 'no' = ביטל
--   attend_via       'call' = הקשה בשיחה היוצאת · 'callback' = התקשר בחזרה · 'admin' = עודכן במשרד
--   attend_called_at מתי נכלל לאחרונה בשליחה (בלי תשובה = "לא ענה")
alter table public.matchmaker_conference_registrations
  add column if not exists attend text not null default '' check (attend in ('', 'yes', 'no')),
  add column if not exists attend_at timestamptz,
  add column if not exists attend_via text not null default '',
  add column if not exists attend_called_at timestamptz;

create index if not exists matchmaker_conference_reg_caller_idx
  on public.matchmaker_conference_registrations (caller_phone);
