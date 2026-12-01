-- חנוכה תשפ״ז: פתיחת כל המוקדים של חלוקת תשרי לבחירה בטלפון.
-- המוקדים עצמם (holiday_centers) גלובליים; מה שמשתנה בין חלוקות הוא השורות ב-holiday_center_openings.
-- ⚠️ pickup_open_at/pickup_ended_at נשארים ריקים: זו בחירה בלבד, לא חלוקת כרטיסים.
-- ⚠️ הימים והשעות שבמוקדים הם של תשרי: בחלוקה מסומן "ימים ושעות לא פורסמו" (hoursPublished=false),
-- ובטלפון נאמר שהעדכון יימסר בהמשך. בית שמש ישתנה בנפרד.
insert into holiday_center_openings (distribution_id, center_id)
select 'a2ffa12a-cf95-4d85-bf1b-9fac46afd6f2', o.center_id
from holiday_center_openings o
where o.distribution_id = 'c7608562-e600-49ee-aa01-5bee88e7565d'
on conflict (distribution_id, center_id) do nothing;
