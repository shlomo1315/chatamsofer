-- ── גיליונות: עצירת שליחה מיידית ──
-- סטטוס חדש 'paused': הכפתור "עצור שליחה" במסך השליחה החיה. ה-worker בודק את הסטטוס כל 3 שניות
-- ומפסיק לקחת נמענים; "המשך שליחה" מחזיר ל-'sending' וממשיך מהנמען הבא, בלי כפילות.
-- השומר (lib/gilyonotWatchdog.ts) לא מתריע על גיליון מושהה.
alter table public.gilyonot_issues drop constraint if exists gilyonot_issues_status_check;
alter table public.gilyonot_issues
  add constraint gilyonot_issues_status_check check (status in ('draft','scheduled','sending','paused','sent'));
