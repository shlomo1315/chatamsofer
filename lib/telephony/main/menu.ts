// התפריט הראשי של המערכת הראשית. חסר-מצב: הצעד נקבע לפי הפרמטרים שחזרו.
// בחירה 1 = חגים, 2 = יולדות: מטפלים פנימיים באותה כתובת, בלי שלוחות בטכנוליין.
// הטעינה החודשית למוקדים כבר לא בטלפון: היא רצה אוטומטית ב-cron (center-monthly-load).
// ההודעות נערכות במסך הניהול (app_settings, אותו מפתח של התפריט הקיים).
import { getMainMenuMessages } from '@/lib/mainMenuPhone'
import { say, menu, message, hangup } from '../modules'
import { nedarimPausedUntil } from '@/lib/nedarimGuard'
import type { TlHandler } from '../types'
import { holidays } from './holidays'
import { maternity } from './maternity'
import { centerNotice, findMembersByPhone, getRecipient, isCenterPostponed } from './holidaysData'
import { isAwaitingFix } from '@/lib/awaitingFix'
import { getLiveDistribution } from '@/lib/holidayDistributions'
import { getHolidayMessages } from '@/lib/holidayPhoneMessages'

async function callerAwaitingFix(phone: string | null | undefined): Promise<boolean> {
  if (!phone) return false
  return (await findMembersByPhone(phone)).some(isAwaitingFix)
}

// 🔴 07.12 (שלמה): משפחה במוקד שנדחה שומעת בפתיחה ובמקש 9 את הודעת הדחייה
// (center_postponed) במקום ההודעה הכללית.
async function callerPostponedNotice(phone: string | null | undefined): Promise<string | null> {
  if (!phone) return null
  const members = await findMembersByPhone(phone)
  if (!members.length) return null
  const live = await getLiveDistribution()
  if (!live) return null
  for (const m of members) {
    const rec = await getRecipient(live.id, m.id, 'center_id')
    if (rec?.center_id && await isCenterPostponed(live.id, rec.center_id)) {
      return (await getHolidayMessages()).center_postponed?.text || null
    }
  }
  // 🔴 09.12: הודעה דחופה למוקד (צפת — אין חלוקה ביום רביעי) — במקום ההודעה הכללית.
  for (const m of members) {
    const rec = await getRecipient(live.id, m.id, 'center_id')
    const notice = rec?.center_id ? await centerNotice(live.id, rec.center_id) : null
    if (notice) return notice
  }
  return null
}

export const mainMenu: TlHandler = async (ctx) => {
  const choice = ctx.params.menuChoice
  const m = await getMainMenuMessages()
  const text = (k: string) => m[k]?.text ?? ''
  const keys = ['1', '2', '9']
  const menuFiles = () => say(text('menu'))
  // 🔴 13.12 (שלמה): השומר על נדרים עצר את הפניות (עומס) — שיוך כרטיס ייכשל
  // בכל מקרה, ולכן לא נכנסים לתפריט: הודעה וניתוק. כשל בבדיקה = ממשיכים כרגיל.
  // ⚠️ בכל צעד ולא רק בפתיחה: מי שנמצא בתפריט ברגע העצירה ומקיש 1 או 2 שומע
  // את ההודעה מיד, ולא אחרי שהקיש ת"ז.
  if (text('overload_notice').trim() && await nedarimPausedUntil('cards').catch(() => null)) {
    return [message(text('overload_notice')), hangup()]
  }
  const postponed = !choice || choice === 'ERROR' || choice === '9' ? await callerPostponedNotice(ctx.phone).catch(() => null) : null
  if (!choice || choice === 'ERROR') {
    // 🔴 06.12 (שלמה): מי שנשלח אליו בירור ולא טיפל בו — שומע זאת מיד בפתיחה.
    const fix = await callerAwaitingFix(ctx.phone).catch(() => false)
    return menu('menuChoice', keys, say(...(fix ? [text('awaiting_fix_notice')] : []), postponed ?? text('temp_notice'), text('welcome'), text('menu')))
  }
  // 🔴 06.12 (שלמה): אחרי ההודעה — חזרה לתפריט הראשי, לא ניתוק.
  if (choice === '9') return [message(postponed ?? text('notice')), menu('menuChoice', keys, menuFiles())]
  if (choice === '1') return holidays(ctx)
  if (choice === '2') return maternity(ctx)
  return [message(text('invalid')), menu('menuChoice', keys, menuFiles())]
}
