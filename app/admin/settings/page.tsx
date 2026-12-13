import { guardAdminPage } from '@/lib/pageGuard'
import { redirect } from 'next/navigation'
import { Bell, Database, Users, UserPlus, GitBranch, Home, FileText, MapPin, Mail, CreditCard, Banknote, Phone, HardDriveDownload, MailWarning, Inbox, Sparkles, Package, Wrench, Gift, CalendarClock , ShieldCheck, HandCoins } from 'lucide-react'
import Collapsible from '@/components/ui/Collapsible'
import PageHeader from '@/components/ui/PageHeader'
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server'
import { Profile, ROLE_LABELS } from '@/types'
import LineageTreeManager from '@/components/admin/LineageTreeManager'
import AddUserButton from './AddUserButton'
import EditUserButton from './EditUserButton'
import RecoveryHomeLinks from '../maternity/RecoveryHomeLinks'
import DocTypesManager from './DocTypesManager'
import CommunityMerger from './CommunityMerger'
import EmailTextsManager from './EmailTextsManager'
import AssistantLearning from './AssistantLearning'
import MailCleanup from './MailCleanup'
import RebuildRoutingButton from './RebuildRoutingButton'
import VoucherTextsManager from './VoucherTextsManager'
import EmailTemplatesManager from './EmailTemplatesManager'
import NedarimSettings from './NedarimSettings'
import NedarimHolidaySettings from './NedarimHolidaySettings'
import LoansPortalSettings from './LoansPortalSettings'
import AidShareSettings from './AidShareSettings'
import ElevenLabsStudio from './ElevenLabsStudio'
import BackupSettings from './BackupSettings'
import DailyDigestSettings from './DailyDigestSettings'
import OtpRolloutSettings from './OtpRolloutSettings'
import LineageRejectionRepair from './LineageRejectionRepair'
import EmailVerificationManager from './EmailVerificationManager'
import EmailDomainFixPanel from './EmailDomainFixPanel'
import LineageNodeBackfill from './LineageNodeBackfill'
import RegistrationGate from './RegistrationGate'
import SendAccountSettings from './SendAccountSettings'
import DepartmentGatesSettings from './DepartmentGatesSettings'
import GovDataSettings from './GovDataSettings'
import LegacyMailSettings from './LegacyMailSettings'
import MailboxDisplaySettings from './MailboxDisplaySettings'
import HolidayCentersManager from './HolidayCentersManager'
import HolidayVoucherSettings from './HolidayVoucherSettings'
import AutoReplySettings from './AutoReplySettings'
import CardStockAlertSettings from './CardStockAlertSettings'
import CardReminderSettings from './CardReminderSettings'

async function getProfiles(): Promise<Profile[]> {
  if (!isSupabaseConfigured()) return []
  const supabase = await createClient()
  const { data, error } = await supabase.from('profiles').select('*').order('full_name')
  if (error) throw error
  return data ?? []
}

// רשימת בתי ההחלמה הקבועה — תמיד מוצגת, גם אם אין כרגע אף יולדת בבית מסוים
const RECOVERY_HOMES = ['אם וילד', 'טלזסטון', 'ביכורים']

async function getRecoveryHomes(): Promise<{ name: string; availability: string }[]> {
  if (!isSupabaseConfigured()) return RECOVERY_HOMES.map(name => ({ name, availability: 'regular' }))
  const supabase = await createClient()
  const [homesTable, maternity] = await Promise.all([
    // select('*') — עמיד גם אם עמודת availability טרם נוספה
    supabase.from('recovery_homes').select('*').order('name'),
    // ⚠️ מוגבל ל-2,000 השורות האחרונות. מטרת השאילתה היא רק ללקט שמות בתי
    // החלמה שנעשה בהם שימוש ואינם רשומים בטבלה — כ-5 ערכים ייחודיים. סריקה
    // של כל טבלת הלידות בשביל זה הייתה מס כבד על מסך ההגדרות, ובלי הגבלה
    // ממילא נחתכה ב-1,000 שורות שרירותיות.
    supabase.from('maternity_aids').select('recovery_home')
      .not('recovery_home', 'is', null)
      .order('created_at', { ascending: false }).limit(2000),
  ])
  // טבלת recovery_homes עשויה שלא להתקיים בסביבת פיתוח — מתעלמים רק מ"טבלה לא קיימת"
  if (homesTable.error && homesTable.error.code !== '42P01') throw homesTable.error
  if (maternity.error) throw maternity.error
  const map = new Map<string, string>()
  for (const n of RECOVERY_HOMES) map.set(n, 'regular')
  for (const r of (homesTable.data ?? []) as { name?: string; availability?: string }[]) {
    if (r.name) map.set(r.name, r.availability ?? 'regular')
  }
  for (const r of (maternity.data ?? []) as { recovery_home: string }[]) {
    if (r.recovery_home && !map.has(r.recovery_home)) map.set(r.recovery_home, 'regular')
  }
  return [...map.entries()].map(([name, availability]) => ({ name, availability }))
}

// דף ההגדרות מיועד למנהל הראשי בלבד — מזכירות אינה רשאית לגשת (גם לא ב-URL ישיר).
async function assertAdmin() {
  if (!isSupabaseConfigured()) return
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (profile?.role !== 'admin') redirect('/admin')
}

export default async function SettingsPage() {
  await guardAdminPage()
  await assertAdmin()
  const [profiles, recoveryHomes] = await Promise.all([getProfiles(), getRecoveryHomes()])

  // max-w-5xl — טאב "הודעות מייל" מציג עריכה ותצוגת מייל זו לצד זו
  return (
    <div className="flex flex-col gap-6 max-w-5xl">
      <PageHeader title="הגדרות" subtitle="ניהול המערכת והמשתמשים" />

      <div className="flex flex-col gap-3">
        {/* Supabase connection */}
        <Collapsible title="חיבור Supabase" icon={<Database size={16} className="text-navy-soft" />}>
          <div className={`rounded-xl p-4 text-sm ${isSupabaseConfigured() ? 'bg-green-50 text-green-800 border border-green-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
            {isSupabaseConfigured() ? (
              <div>
                <p className="font-semibold">מחובר ✓</p>
                <p className="mt-1 text-xs ltr-num">{process.env.NEXT_PUBLIC_SUPABASE_URL}</p>
              </div>
            ) : (
              <div>
                <p className="font-semibold">לא מחובר</p>
                <p className="mt-1">עדכן את NEXT_PUBLIC_SUPABASE_URL ו-NEXT_PUBLIC_SUPABASE_ANON_KEY בקובץ .env.local</p>
              </div>
            )}
          </div>
        </Collapsible>

        {/* Users table */}
        <Collapsible title={`משתמשי מערכת (${profiles.length})`} icon={<Users size={16} className="text-navy-soft" />} headerRight={<AddUserButton />}>
          {profiles.length === 0 ? (
            <div className="py-6 text-center text-slate-400 text-sm">
              {isSupabaseConfigured() ? 'לא נמצאו משתמשים' : 'חיבור Supabase נדרש לצפייה במשתמשים'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 -mx-1">
              {profiles.map((p) => (
                <div key={p.id} className="px-1 py-3 flex items-center justify-between hover:bg-slate-50 transition-colors">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-gold-soft rounded-full flex items-center justify-center text-navy-dark text-sm font-bold flex-shrink-0">
                      {p.full_name.charAt(0)}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-slate-800">{p.full_name}</p>
                      <p className="text-xs text-slate-500 ltr-num">{p.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs bg-sand text-navy-dark rounded-full px-2.5 py-0.5 font-medium">
                      {ROLE_LABELS[p.role]}
                    </span>
                    <div className={`w-2 h-2 rounded-full ${p.is_active ? 'bg-green-500' : 'bg-slate-300'}`} />
                    <EditUserButton profile={p} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Collapsible>

        {/* Lineage tree */}
        <Collapsible title="שיוך שושלת — עץ הדורות" icon={<GitBranch size={16} className="text-navy-soft" />}>
          <LineageTreeManager />
        </Collapsible>

        {/* Recovery homes */}
        <Collapsible title="בתי החלמה ליולדות" icon={<Home size={16} className="text-emerald-500" />}>
          <RecoveryHomeLinks homes={recoveryHomes} />
        </Collapsible>

        {/* Doc types */}
        <Collapsible title="סוגי מסמכים" icon={<FileText size={16} className="text-sky-500" />}>
          <DocTypesManager />
        </Collapsible>

        {/* איחוד שמות קהילה — 1,928 ערכים לטקסט חופשי, ראו CommunityMerger */}
        <Collapsible title="איחוד שמות קהילות" icon={<Users size={16} className="text-amber-500" />}>
          <CommunityMerger />
        </Collapsible>

        {/* Gov address data (cities/streets from Ministry of Interior) */}
        <Collapsible title="נתוני כתובות (משרד הפנים)" icon={<MapPin size={16} className="text-rose-500" />}>
          <GovDataSettings />
        </Collapsible>

        {/* ניקוי תיבת המייל */}
        <Collapsible title="ניקוי תיבת המייל" icon={<MailWarning size={16} className="text-rose-500" />}>
          <MailCleanup />
        </Collapsible>

        {/* תיקון ניתוב מיילים ישנים (שנתקעו במשרד ראשי) */}
        <Collapsible title="תיקון ניתוב מיילים ישנים" icon={<Wrench size={16} className="text-navy-soft" />}>
          <RebuildRoutingButton />
        </Collapsible>

        {/* עריכת טקסטי שוברי היולדות + תצוגת PDF חיה */}
        <Collapsible title="שוברי יולדות — טקסט ותצוגה" icon={<FileText size={16} className="text-pink-500" />}>
          <VoucherTextsManager />
        </Collapsible>

        {/* למידת העוזר החכם */}
        <Collapsible title="העוזר החכם — למידה" icon={<Sparkles size={16} className="text-amber-500" />}>
          <AssistantLearning />
        </Collapsible>

        {/* עריכת הטקסטים של כל המיילים היוצאים */}
        <Collapsible title="הודעות מייל" icon={<Mail size={16} className="text-navy-soft" />}>
          <EmailTextsManager />
        </Collapsible>

        {/* Email templates — קבצים מצורפים לתבניות (לא טקסטים) */}
        <Collapsible title="קבצים מצורפים לתבניות" icon={<Mail size={16} className="text-navy-soft" />}>
          <EmailTemplatesManager />
        </Collapsible>

        {/* מענה אוטומטי — נוסח, כפתורים וסעיפים לכל תיבת מייל */}
        <Collapsible title="מענה אוטומטי לתיבות המייל" icon={<MailWarning size={16} className="text-amber-500" />}>
          <AutoReplySettings />
        </Collapsible>

        {/* איזו תיבה מוצגת בלשונית מייל ואיזו רק נאספת לארכיון */}
        <Collapsible title="תצוגת תיבות המייל" icon={<Inbox size={16} className="text-navy-soft" />}>
          <MailboxDisplaySettings />
        </Collapsible>

        <Collapsible title="סנכרון מייל קודם" icon={<Mail size={16} className="text-orange-500" />}>
          <LegacyMailSettings />
        </Collapsible>

        {/* Nedarim Card connection */}
        <Collapsible title="נדרים קארד" icon={<CreditCard size={16} className="text-emerald-500" />}>
          <NedarimSettings />
        </Collapsible>

        {/* ⚠️ הרשאת נדרים של החגים — נפרדת מזו של היולדות: שני תקציבים ושתי
            קבוצות הגבלת חנויות, ולעיתים שני מוסדות. */}
        <Collapsible title="נדרים קארד — חלוקות חגים" icon={<Gift size={16} className="text-teal-500" />}>
          <NedarimHolidaySettings />
        </Collapsible>

        {/* ⚠️ מוקדי החגים נפרדים לחלוטין מבתי ההחלמה של היולדות — מאגר
            גלובלי משלהם, שנשמר מחג לחג. */}
        {/* מלל השובר — כללי לכל סוגי החלוקות */}
        <Collapsible title="שובר חלוקה — מלל ועיצוב" icon={<FileText size={16} className="text-teal-500" />}>
          <HolidayVoucherSettings />
        </Collapsible>

        <Collapsible title="מוקדי חלוקה — חגים" icon={<MapPin size={16} className="text-teal-500" />}>
          <HolidayCentersManager />
        </Collapsible>

        {/* Card stock low-balance alert (threshold + recipient emails) */}
        <Collapsible title="התראת מלאי כרטיסי מזון" icon={<Package size={16} className="text-emerald-500" />}>
          <CardStockAlertSettings />
        </Collapsible>

        {/* תזכורת שיוך/איסוף כרטיס — מתי לשלוח ליולדת שלא שייכה כרטיס */}
        <Collapsible title="תזכורת איסוף כרטיס מזון" icon={<Bell size={16} className="text-emerald-500" />}>
          <CardReminderSettings />
        </Collapsible>

        {/* Loans portal */}
        <Collapsible title="פורטל הלוואות" icon={<Banknote size={16} className="text-amber-500" />}>
          <LoansPortalSettings />
        </Collapsible>

        {/* שיתוף בקשות סיוע — דף תצוגה בלבד מוגן בסיסמה (/shared/aid) */}
        <Collapsible title="שיתוף בקשות סיוע (תצוגה בלבד)" icon={<HandCoins size={16} className="text-navy-soft" />}>
          <AidShareSettings />
        </Collapsible>

        {/* שיתוף חלוקות חגים — דף תצוגה בלבד מוגן בסיסמה */}
        <Collapsible title="שיתוף חלוקות חגים (תצוגה בלבד)" icon={<Gift size={16} className="text-navy-soft" />}>
          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-paper p-4">
            <p className="text-[13px] leading-relaxed text-navy">
              הסיסמה, הקישור, רשימת המחוברים, ההגנה מניחוש ומועד סגירת הרישום (שסוגר את הרישום בפועל) עברו למסך ייעודי.
            </p>
            <a href="/admin/settings/distributions-share"
              className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-xs font-extrabold text-white hover:opacity-90">
              <Gift size={13} /> מעבר למסך שיתוף החלוקות
            </a>
          </div>
        </Collapsible>

        {/* ── המערכת הטלפונית — עברה למסך משלה ────────────────────────────
            🔴 הפאנל שישב כאן הוסר, ולא הוקטן: הוא הציג בונה שלוחות שני,
            מקביל לזה שב-/admin/technoline. שני מסכים שנראים זהים ורק אחד מהם
            מתוחזק — המנהל ערך במסך המת ולא הבין למה שום דבר לא השתנה.
            ⚠️ נשארת הפניה ולא הסרה שקטה: מי שהתרגל להיכנס לכאן חייב
            לדעת לאן ללכת, אחרת הוא מחפש מסך שנעלם. */}
        <Collapsible title="מרכזיה טלפונית (טכנוליין)" icon={<Phone size={16} className="text-teal-500" />}>
          <div className="flex flex-col gap-3 rounded-2xl border border-teal-200 bg-teal-50/40 p-4">
            <p className="text-[13px] leading-relaxed text-teal-900">
              ניהול המרכזיה עבר למסך ייעודי: השלוחות, הנוסחים, ההקלטות,
              יומן השיחות והחיבור לטכנוליין — הכל במקום אחד.
            </p>
            <a href="/admin/technoline"
              className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-teal-700">
              <Phone size={13} /> מעבר למרכזיה הטלפונית
            </a>
          </div>
        </Collapsible>

        {/* אולפן ElevenLabs — יצירת קול מטקסט חופשי, בלי שיוך */}
        <Collapsible title="אולפן קול — טקסט חופשי (ElevenLabs)" icon={<Sparkles size={16} className="text-navy-soft" />}>
          <ElevenLabsStudio />
        </Collapsible>

        {/* השלמת צמתים בעץ לכל נרשם שאין לו */}
        <Collapsible title="השלמת נרשמים לעץ הדורות" icon={<GitBranch size={16} className="text-emerald-600" />}>
          <LineageNodeBackfill />
        </Collapsible>

        {/* אימות כתובות מייל — מי אימת, מי לא, ושליחת בקשה לאמת */}
        <Collapsible title="אימות כתובות מייל" icon={<MailWarning size={16} className="text-navy-soft" />}>
          <EmailVerificationManager />
          {/* תיקון שגיאות כתיב — לפני שליחת בקשות אימות: אין טעם לשלוח
              בקשה לכתובת שהדומיין בה שגוי. */}
          <EmailDomainFixPanel />
        </Collapsible>

        {/* תיקון חד-פעמי: משפחות שנדחו אוטומטית מעץ הדורות (04/08-10/08) */}
        <Collapsible title="תיקון דחיות אוטומטיות מעץ הדורות" icon={<Wrench size={16} className="text-amber-600" />}>
          <LineageRejectionRepair />
        </Collapsible>

        {/* סיכום יומי למנהל — פעילות היום + מה שממתין לאישור */}
        {/* העברה הדרגתית של קודי האימות ל-Resend */}
        <Collapsible title="קודי אימות — מעבר ל-Resend" icon={<ShieldCheck size={16} className="text-amber-600" />}>
          <OtpRolloutSettings />
        </Collapsible>

        <Collapsible title="סיכום יומי למנהל (מייל)" icon={<CalendarClock size={16} className="text-navy" />}>
          <DailyDigestSettings />
        </Collapsible>

        {/* Full system backup (DB + files) to Google Drive */}
        <Collapsible title="גיבוי מערכת (Google Drive)" icon={<HardDriveDownload size={16} className="text-green-600" />}>
          <BackupSettings />
        </Collapsible>

        {/* ⚠️ הקלטת הודעת הרישום ויומן השיחות הוסרו מכאן — שניהם מוצגים
            ב-/admin/technoline (לשונית "יומן שיחות").
            אלה היו *אותם רכיבים* בשני נתיבים, ולכן לא היה לזה מקור אמת. */}

        {/* Public registration gate */}
        <Collapsible title="הרשמה ציבורית" icon={<UserPlus size={16} className="text-navy-soft" />}>
          <RegistrationGate />
        </Collapsible>

        {/* חשבון השליחה של קודי האימות */}
        <Collapsible title="חשבון שליחה — קודי אימות" icon={<Mail size={16} className="text-emerald-500" />}>
          <SendAccountSettings />
        </Collapsible>

        {/* Department gates — פתיחה/סגירה לפי מחלקה (עליית אוויר הדרגתית) */}
        <Collapsible title="הגדרות בקשות — פתיחה/סגירה לפי מחלקה" icon={<UserPlus size={16} className="text-emerald-500" />}>
          <DepartmentGatesSettings />
        </Collapsible>

        {/* Notifications */}
        <Collapsible title="הגדרות התראות" icon={<Bell size={16} className="text-navy-soft" />}>
          <div className="space-y-1">
            {[
              { label: 'תזכורת תפוגת כרטיס יולדת', desc: '7 ימים לפני תפוגה' },
              { label: 'פיגורים בהלוואות', desc: 'כשתשלום עובר 30 יום' },
              { label: 'בקשות ממתינות לאישור', desc: 'סיכום יומי' },
              { label: 'אישורי חלוקה', desc: 'שבוע לפני מועד החלוקה' },
            ].map(({ label, desc }) => (
              <div key={label} className="flex items-center justify-between py-2.5 px-2 rounded-lg hover:bg-slate-50 transition-colors border-b border-slate-100 last:border-0">
                <div>
                  <p className="text-sm font-medium text-slate-800">{label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{desc}</p>
                </div>
                <button className="relative w-10 h-5 bg-navy-soft rounded-full transition-colors flex-shrink-0">
                  <span className="absolute left-0.5 top-0.5 w-4 h-4 bg-white rounded-full shadow-sm translate-x-5 transition-transform" />
                </button>
              </div>
            ))}
          </div>
        </Collapsible>
      </div>
    </div>
  )
}
