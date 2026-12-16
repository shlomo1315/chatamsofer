// רישום כל המטפלים לפי מערכת ושלוחה. מערכת חדשה/שלוחה חדשה נרשמות כאן בלבד.
import { register, dispatch } from './dispatcher'
import { mainMenu } from './main/menu'
import { otp } from './main/otp'
import { maternity } from './main/maternity'
import { holidays } from './main/holidays'
import { distributors } from './distributors'
import { attendKey, conference } from './matchmakers/conference'
import { ATTEND_EXT } from '@/lib/matchmaker/conferenceAttend'
import { yeridSale } from './yerid/sale'
import { credits } from './yerid/credits'
import { kvitel } from './main/kvitel'
import { centerLoad } from './main/centerLoad'
import { kvitelLine } from './kvitel/line'
import { campaignHanukkah, CAMPAIGN_EXT } from './campaigns/hanukkah'

register('main', 'menu', mainMenu)
register('main', 'otp', otp)
register('main', 'maternity', maternity)
register('main', 'holidays', holidays)
register('main', 'kvitel', kvitel)
register('main', 'center-load', centerLoad)
register('main', CAMPAIGN_EXT, campaignHanukkah)
register('yerid', 'menu', yeridSale)
register('yerid', 'credits', credits)
register('distributors', 'menu', distributors)
register('matchmakers', 'menu', conference)
register('matchmakers', ATTEND_EXT, attendKey)
register('kvitel', 'menu', kvitelLine)

export { dispatch }
