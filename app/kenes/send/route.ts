// נתיב חלופי לאותו רישום. סינוני אינטרנט אצל חלק מהנרשמים חסמו את /api/conference/register
// (הטופס הציג "הבקשה נחסמה בדרך"), בלי שהבקשה הגיעה לשרת או לחומת ההגנה שלנו.
// כשהשליחה הראשונה נחסמת (403/418), הטופס מנסה שוב כאן, כטקסט פשוט ובנתיב שתחת דף הטופס עצמו.
// request.json() קורא את הגוף בלי קשר ל-Content-Type, כך שאותו מטפל משרת את שני הנתיבים.
export { POST } from '@/app/api/conference/register/route'
export const dynamic = 'force-dynamic'
