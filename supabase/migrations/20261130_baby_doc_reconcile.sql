-- יישור מספר המסמך (ת"ז/דרכון) והמין של התינוק בין כל המקומות שבהם הוא נשמר.
--
-- הרקע: אסתר (771002938) — בעריכה דרכון התינוק תוקן ל-000038640, אך במסך הראשי נשאר
-- 222222222: עותק ישן בתוך babies[0] ובכרטסת המשפחה (beneficiaries.children).
-- בנוסף, בכמה תיקים ותיקים babies[0] נשמר בלי ת"ז ומין והמסך הראשי לא הציג אותם.
--
-- לידה בודדת בלבד (לא תאומים): השדות baby_* הם מה שנערך בטופס, ולכן הם קובעים.
-- חוזר בבטחה: משנה רק שורות שאינן מיושרות.

-- 1. babies[0] בלידה בודדת
update public.maternity_aids a
   set babies = jsonb_build_array(
         a.babies -> 0
         || jsonb_build_object(
              'id_number', a.baby_id_number,
              'id_type',   coalesce(a.baby_id_type, a.babies -> 0 ->> 'id_type', 'id'),
              'gender',    coalesce(a.baby_gender, a.babies -> 0 ->> 'gender')))
 where jsonb_typeof(a.babies) = 'array'
   and jsonb_array_length(a.babies) = 1
   and a.baby_id_number is not null
   and (coalesce(a.babies -> 0 ->> 'id_number', '') <> a.baby_id_number
        or (a.baby_gender is not null and coalesce(a.babies -> 0 ->> 'gender', '') <> a.baby_gender));

-- 2. הילד המשויך לתיק בכרטסת המשפחה
do $$
declare r record;
begin
  for r in
    select a.id as aid, a.beneficiary_id, a.baby_id_number, coalesce(a.baby_id_type, 'id') as doc
      from public.maternity_aids a
      join public.beneficiaries b on b.id = a.beneficiary_id
     where coalesce(a.is_twins, false) = false
       and a.baby_id_number is not null
       and jsonb_typeof(b.children) = 'array'
       and exists (select 1 from jsonb_array_elements(b.children) k
                    where k ->> 'maternity_aid_id' = a.id::text
                      and (coalesce(k ->> 'id_number', '') <> a.baby_id_number
                           or coalesce(k ->> 'doc_type', '') <> coalesce(a.baby_id_type, 'id')))
  loop
    update public.beneficiaries b
       set children = (
         select jsonb_agg(
                  case when k ->> 'maternity_aid_id' = r.aid::text
                       then k || jsonb_build_object('id_number', r.baby_id_number, 'doc_type', r.doc)
                       else k end
                  order by ord)
           from jsonb_array_elements(b.children) with ordinality as t(k, ord))
     where b.id = r.beneficiary_id;
  end loop;
end $$;
