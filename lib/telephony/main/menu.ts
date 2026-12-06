// התפריט הראשי של המערכת הראשית. חסר-מצב: הצעד נקבע לפי הפרמטרים שחזרו.
// בחירה 1 = חגים, 2 = יולדות: מטפלים פנימיים באותה כתובת, בלי שלוחות בטכנוליין.
// הטעינה החודשית למוקדים כבר לא בטלפון: היא רצה אוטומטית ב-cron (center-monthly-load).
// ההודעות נערכות במסך הניהול (app_settings, אותו מפתח של התפריט הקיים).
import { getMainMenuMessages } from '@/lib/mainMenuPhone'
import { say, menu, message } from '../modules'
import type { TlHandler } from '../types'
import { holidays } from './holidays'
import { maternity } from './maternity'
import { findMembersByPhone } from './holidaysData'
import { isAwaitingFix } from '@/lib/awaitingFix'

async function callerAwaitingFix(phone: string | null | undefined): Promise<boolean> {
  if (!phone) return false
  return (await findMembersByPhone(phone)).some(isAwaitingFix)
}

export const mainMenu: TlHandler = async (ctx) => {
  const choice = ctx.params.menuChoice
  const m = await getMainMenuMessages()
  const text = (k: string) => m[k]?.text ?? ''
  const keys = ['1', '2', '9']
  const menuFiles = () => say(text('menu'))
  if (!choice || choice === 'ERROR') {
    // 🔴 06.12 (שלמה): מי שנשלח אליו בירור ולא טיפל בו — שומע זאת מיד בפתיחה.
    const fix = await callerAwaitingFix(ctx.phone).catch(() => false)
    return menu('menuChoice', keys, say(...(fix ? [text('awaiting_fix_notice')] : []), text('temp_notice'), text('welcome'), text('menu')))
  }
  // 🔴 06.12 (שלמה): אחרי ההודעה — חזרה לתפריט הראשי, לא ניתוק.
  if (choice === '9') return [message(text('notice')), menu('menuChoice', keys, menuFiles())]
  if (choice === '1') return holidays(ctx)
  if (choice === '2') return maternity(ctx)
  return [message(text('invalid')), menu('menuChoice', keys, menuFiles())]
}
