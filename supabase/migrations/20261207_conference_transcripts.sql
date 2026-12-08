-- ── רישום לכנס השדכנים: תמלול ההקלטות ב-ElevenLabs + אישור ידני ──
-- 07.12: עד כה נשמר בשדה ההקלטה רק "17791" (שם ברירת המחדל שטכנוליין מחזירה), בלי מזהה הקובץ,
-- ולכן אי אפשר היה לשמוע או לתמלל אף נרשם. ההקלטות עצמן קיימות בטכנוליין ומסומנות במזהה השיחה.
--   *_file_id     מזהה הקובץ בטכנוליין (FILEID_ / ivrName) — להורדה
--   *_storage     עותק אצלנו בדלי documents — להשמעה במסך
--   *_transcript  מה ש-ElevenLabs שמע. null = עוד לא תומלל, '' = לא זוהה דיבור
--   city_suggested  היישוב הרשמי הקרוב לתמלול (gov_cities)
--   name_text / city_text (קיימים) = הערך הסופי, ממולא מהתמלול וניתן לתיקון
--   reviewed_at   אושר ידנית במשרד
alter table public.matchmaker_conference_registrations
  add column if not exists name_file_id     text not null default '',
  add column if not exists city_file_id     text not null default '',
  add column if not exists name_storage     text not null default '',
  add column if not exists city_storage     text not null default '',
  add column if not exists name_transcript  text,
  add column if not exists city_transcript  text,
  add column if not exists city_suggested   text not null default '',
  add column if not exists transcribed_at   timestamptz,
  add column if not exists transcribe_error text not null default '',
  add column if not exists reviewed_at      timestamptz,
  add column if not exists reviewed_by      text not null default '';
