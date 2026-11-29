-- איחוד אלמנות וסיוע: קישור /aid/widows נכנס לתור הסיוע (financial_aid_requests).
-- תוספתי וחוזר בבטחה. הטבלה widow_requests נשארת ללא שינוי (רק נעצרת הכתיבה אליה).

alter table public.financial_aid_requests drop constraint if exists financial_aid_requests_status_check;
alter table public.financial_aid_requests add constraint financial_aid_requests_status_check
  check (status in ('pending','deep_review','inquiry','awaiting_decision','approved','rejected'));

-- שלושה נתוני זיהוי נפרדים: מה ענה המגיש, האם נמצאה התאמה, ובאיזו דרך
alter table public.financial_aid_requests add column if not exists claimed_descendant boolean;
alter table public.financial_aid_requests add column if not exists match_found boolean;
alter table public.financial_aid_requests add column if not exists match_method text;

-- פרטי הקישור
alter table public.financial_aid_requests add column if not exists deceased_date date;
alter table public.financial_aid_requests add column if not exists submitter jsonb;
alter table public.financial_aid_requests add column if not exists submitter_id_number text;
alter table public.financial_aid_requests add column if not exists missing_docs text[];
alter table public.financial_aid_requests add column if not exists duplicate_of uuid[];

create index if not exists financial_aid_requests_applicant_id_idx on public.financial_aid_requests (applicant_id_number);
create index if not exists financial_aid_requests_submitter_id_idx on public.financial_aid_requests (submitter_id_number);
