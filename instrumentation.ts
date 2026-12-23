// מתזמן פנימי (in-process) — מתאים לסביבת שרת מתמשכת כמו ECS, שבה אין cron מובנה.
// Next.js קורא ל-register() פעם אחת בעליית השרת.
//  • פריקת כרטיסים שעברו 6 שבועות מהלידה — מדי יום בחצות (שעון ישראל).
//
// ⚠️ המענה האוטומטי אינו מתוזמן: הוא מופעל מה-webhook של הדואר הנכנס.

const INITIAL_DELAY_MS = 60 * 1000
const HOURLY_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

// התאריך/שעה הנוכחיים לפי שעון ישראל (עמיד לשעון קיץ/חורף)
function israelParts() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short',
  })
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday: p.weekday }
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  // קריאות Supabase מצד השרת לכתובת הפנימית (אם הוגדרה) — עוקף DNS ציבורי
  const { installInternalSupabaseFetch } = await import('@/lib/supabase/internalFetch')
  installInternalSupabaseFetch()

  // טקסטי המיילים הערוכים — נטענים למטמון בעליית התהליך, כדי שתבניות המייל
  // (שהן סינכרוניות) יוכלו לקרוא אותם. גם בפיתוח, כדי שההתנהגות זהה.
  try {
    const { loadEmailTexts } = await import('@/lib/emailTextsStore')
    await loadEmailTexts()
  } catch (e) {
    console.error('[instrumentation] טעינת טקסטי המיילים נכשלה:', e)
  }

  if (process.env.NODE_ENV !== 'production') return

  // ── כיבוי מסודר בפריסה ──
  // 🔴 Next יוצא מיד ב-SIGTERM, וזה הרג את שליחת הגיליונות באמצע והשאיר את
  // הנעילה תפוסה. ב-Dockerfile מוגדר NEXT_MANUAL_SIG_HANDLE=true, ולכן הטיפול
  // כאן: ה-sender מסיים את הזוג שבשליחה ומשחרר את הנעילה, ורק אז יציאה.
  // תקרה של 20 שניות, מתחת ל-30 השניות ש-ECS נותן לפני SIGKILL.
  const shutdown = async (signal: string) => {
    console.log(`[shutdown] ${signal} · מסיים את שליחת הגיליונות והניוזלטר`)
    const { stopGilyonotSender } = await import('@/lib/gilyonotSender')
    const { stopCampaignSender } = await import('@/lib/newsletter/sender')
    await Promise.race([Promise.all([stopGilyonotSender(), stopCampaignSender()]), new Promise(r => setTimeout(r, 20_000))])
    console.log('[shutdown] יציאה')
    process.exit(0)
  }
  process.once('SIGTERM', () => { void shutdown('SIGTERM') })
  process.once('SIGINT', () => { void shutdown('SIGINT') })

  // ── ריפוי הענף המאושר בעץ הדורות — דקה אחרי העלייה ואז כל שעה ──
  // 🔴 (02.12) הכתב סופר חזר ל"ממתין" ו-254 צמתים מאושרים נעלמו מהבורר.
  // השומר (lib/lineageStatusGuard) חוסם את הנתיבים המוכרים; זו רשת הביטחון.
  // ראו lib/lineageRefHeal. להשבתה: LINEAGE_REF_HEAL_DISABLED=1.
  if (process.env.LINEAGE_REF_HEAL_DISABLED !== '1') {
    const tickRefHeal = async () => {
      try {
        const { createClient } = await import('@supabase/supabase-js')
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL
        const key = process.env.SUPABASE_SERVICE_ROLE_KEY
        if (!url || !key) return
        const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
        const { runRefHeal } = await import('@/lib/lineageRefHeal')
        try { await runRefHeal(db) } catch (err) { console.error('[ref-heal] tick failed', err) }
        // 🔴 (03.12) סדר דורות קצר מ-7 שיושב ב"ממתין" → בדיקה מעמיקה. ראו lib/shortChainToDeepReview.
        const { runShortChainToDeepReview } = await import('@/lib/shortChainToDeepReview')
        await runShortChainToDeepReview(db, { source: 'hourly' })
        // 🔴 (23.12) נדחתה אוטומטית ואין יותר דור נדחה מעליה → יוצאת מ"נדחה". ראו lib/autoRejectRelease.
        const { releaseAutoRejected } = await import('@/lib/autoRejectRelease')
        const un = await releaseAutoRejected(db, { source: 'hourly' })
        if (un.nodes || un.families) console.log(`[auto-reject-release] ${un.nodes} דורות, ${un.families} משפחות`)
      } catch (err) { console.error('[ref-heal] tick failed', err) }
    }
    setTimeout(() => { void tickRefHeal(); setInterval(() => { void tickRefHeal() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[ref-heal] hourly lineage approved-branch heal started')
  }

  // ── כתובת ה-IP היוצאת של השרת — נרשמת בכל עלייה ──
  //
  // 🔴 מפתחות ה-API של נדרים (חגים 7014553, יולדות 7018265) מוגבלים
  // לכתובות מורשות. בלי Static IP הכתובת של השרת עשויה להשתנות בפריסה,
  // ואז כל שיוך/טעינת כרטיס נדחה ב"אינו מורשה לגשת מכתובת IP". השורה
  // הזו מראה מיד אחרי פריסה אם הכתובת השתנתה ומה להוסיף בנדרים (05.10).
  //
  // ⚠️ לא נוגע בנדרים: שירות ציבורי שמחזיר את הכתובת בלבד. כשל = שורת לוג.
  void (async () => {
    try {
      const r = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000), cache: 'no-store' })
      console.log(`[egress-ip] ${(await r.text()).trim()}`)
    } catch (e) {
      console.warn('[egress-ip] לא נקבעה:', e instanceof Error ? e.message : e)
    }
  })()

  // ── הקלטות חסרות בקול המשובט — פעם אחת בכל עלייה ──
  //
  // ⚠️ נוסח טלפוני שנכנס רק בקוד הוקרא בקול ממוחשב עד שמישהו לחץ "צור הקלטות
  // בקולי" במסך הניהול. כאן נוצרים רק קטעים חסרים, עם נעילה בין המופעים,
  // וכשל נרשם ללוג בלבד. כיבוי: PHONE_VOICE_STARTUP_SYNC_DISABLED=1.
  if (process.env.PHONE_VOICE_STARTUP_SYNC_DISABLED !== '1') {
    setTimeout(() => {
      void import('@/lib/telephony/voiceStartupSync')
        .then(({ syncVoiceOnStartup }) => syncVoiceOnStartup())
        .catch((e) => console.error('[voice-startup] טעינה נכשלה:', e instanceof Error ? e.message : e))
    }, 30 * 1000)
    // רישום לכנס השדכנים: הודעות בלי הקלטה נוצרות פעם אחת בקול המשובט, וכל ההקלטות מועלות
    // לשלוחה בטכנוליין (השלוחה האחרונה שפנתה). נעילה במסד בין המופעים.
    setTimeout(() => {
      void import('@/lib/matchmaker/conferenceVoiceSync')
        .then(({ syncConferenceVoices }) => syncConferenceVoices())
        .catch((e) => console.error('[matchmakers-voice] טעינה נכשלה:', e instanceof Error ? e.message : e))
    }, 90 * 1000)
  }

  // ⚠️ סורק ה-Gmail הישן (lib/autoReply) הוסר. הוא סרק את תיבת Gmail כל 15
  // דקות וענה בעצמו, לפי מכסה של 2 לשבוע — סותרת את המכסה שבמנגנון החי.
  // כל המענה האוטומטי נמצא היום ב-lib/autoReplySender, מונע מהגדרות שנערכות
  // במסך ההגדרות ומופעל מה-webhook הנכנס בלבד.

  // ── פריקה אוטומטית בתום 6 שבועות — מדי יום בחצות שעון ישראל ──
  if (process.env.UNLOAD_EXPIRED_DISABLED !== '1') {
    // 🔴 המצב נשמר במסד ולא בזיכרון, והחלון אינו שעה אחת.
    //
    // קודם: `if (hour !== 0 || date === lastUnloadDate) return` עם
    // lastUnloadDate במשתנה מקומי. שתי תקלות שהצטברו —
    //   · כל דפלוי אִפֵּס את המשתנה והפיל את התהליך;
    //   · החלון היה שעה אחת בלבד, כך שאם השרת עלה מחדש ב-01:00
    //     הפריקה נדלגה ליום שלם.
    // התוצאה בפועל: הפריקה לא רצה 12 יום, ו-11 יולדות נשארו עם ₪6,600.
    //
    // עכשיו: רץ בכל שעה אחרי חצות ישראל, ומדלג רק אם *כבר רץ היום* לפי
    // הרישום במסד — כך דפלוי אינו מוחק את הידיעה, ואיחור אינו מבטל.
    const checkUnload = async () => {
      const { date, hour } = israelParts()
      if (hour < 0) return
      try {
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return

        const KEY = 'unload_expired_last_run'
        const { data } = await db.from('app_settings').select('value').eq('key', KEY).maybeSingle()
        // ⚠️ app_settings.value היא עמודת text — נשמר כמחרוזת פשוטה.
        if ((data as { value?: string } | null)?.value === date) return

        const { runUnloadExpired } = await import('@/lib/unloadExpired')
        const res = await runUnloadExpired()

        // ⚠️ נרשם רק אחרי ריצה מוצלחת: כשל שנרשם כ"רץ היום" היה חוסם
        // ניסיון חוזר עד מחר, והכסף היה נשאר תקוע יום נוסף.
        if (res.ok) {
          await db.from('app_settings').upsert(
            { key: KEY, value: date, updated_at: new Date().toISOString() },
            { onConflict: 'key' },
          )
        }
        console.log(`[unload-expired] run ${date} ${hour}:00 · processed=${res.processed}` + (res.error ? ` error=${res.error}` : ''))
      } catch (err) { console.error('[unload-expired] daily run failed', err) }
    }

    // ── רשת ביטחון: טעינות של לידות שאינן מאושרות — כל שעה ──
    // ⚠️ הכלל הוא שביטול אישור מבטל את הטעינה, אבל סטטוס לידה משתנה ביותר
    // ממסלול אחד. מסלול שפוספס פירושו משפחה שאינה מאושרת ומחזיקה 600 ₪, וכרטיס
    // שחסר במלאי בלי הסבר. הסריקה השעתית מבטיחה שהפער לא ישרוד יותר משעה.
    const checkUnapproved = async () => {
      try {
        const { runUnloadUnapproved } = await import('@/lib/unloadExpired')
        const res = await runUnloadUnapproved()
        if (res.processed > 0) {
          console.log(`[unload-unapproved] processed=${res.processed} mailed=${res.mailed}`)
        }
      } catch (err) { console.error('[unload-unapproved] run failed', err) }
    }
    setTimeout(() => { void checkUnapproved(); setInterval(() => { void checkUnapproved() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[unload-unapproved] hourly safety-net scheduler started')
    // בדיקה כל שעה — מפעילה את הפריקה כשמגיעה שעה 00:xx בישראל (פעם ביום)
    setTimeout(() => { void checkUnload(); setInterval(() => { void checkUnload() }, HOURLY_MS) }, INITIAL_DELAY_MS)

    // ── יתרות מנדרים — כל שעה ──
    //
    // 🔴 card_balance נכתב פעם אחת בטעינה ואינו מתעדכן מקניות: כל
    // היולדות רשומות 600 גם אחרי שקנו. בלי הרענון הזה המזכירה רואה
    // מספר שנראה מדויק והוא שקר, וזה כבר גרם לרישום שגוי של 13 פריקות.
    //
    // ⚠️ ללא דגל תאריך, בשונה מהפריקה: זו פעולת קריאה בלבד שאינה
    // משנה כסף, וריצה כפולה רק מרעננת שוב.
    // ─────────────────────────────────────────────────────────────────────
    // 🔴 מפסק — ריצה שכשלה *כולה* אינה חוזרת מעצמה.
    //
    // ⚠️ ב-15-16.09 הרענון רץ כל שעה על ~223 משפחות והחזיר 0 הצלחות ו-223
    // כשלים, שעה אחר שעה. כל משפחה נקראת פעמיים (ניסיון חוזר ב-
    // refreshLiveBalances) ⇒ ~450 פניות לנדרים בכל שעה, כולן לחינם. נדרים
    // ספרו מעל 2,500 פניות בשעה ואיימו לחסום את ה-IP. הוויסות שנוסף קודם
    // האט את הקצב אבל לא נגע בסיבה: worker שממשיך לנסות בלי סוף.
    //
    // ⚠️ 0 הצלחות מתוך מאות אינו "תקלה רגעית" אלא תקלה מבנית (הרשאה שגויה,
    // מוסד לא נכון, ממשק שהשתנה) — ואין שום ערך בניסיון החוזר. נעצרים
    // ומשאירים שורת לוג מפורשת, במקום להציף צד שלישי עד לחסימה.
    // ─────────────────────────────────────────────────────────────────────
    let balancesStopped = false
    const refreshBalances = async () => {
      if (balancesStopped) return
      try {
        const { refreshLiveBalances } = await import('@/lib/refreshLiveBalances')
        const r = await refreshLiveBalances()
        if (r.ok) {
          console.log(`[live-balances] רועננו ${r.updated}/${r.checked}${r.failed ? ` · ${r.failed} נכשלו` : ''}`)
          // 🔴 כשל גורף — מפסיקים עד הפריסה הבאה.
          if (r.checked > 0 && r.updated === 0) {
            balancesStopped = true
            console.error(
              `[live-balances] 🔴 הופסק: ${r.checked} משפחות נבדקו ואף אחת לא הצליחה. ` +
              'זו תקלה מבנית ולא רעש רגעי — כל ניסיון נוסף רק מציף את נדרים. ' +
              'לבדוק הרשאות/מוסד ואז לפרוס מחדש.',
            )
          }
        } else {
          // ⚠️ כשל כולל (אין הרשאות, אין מסד) — גם הוא עוצר: אין טעם לחזור
          // כל שעה על קריאה שלא יכולה להצליח.
          balancesStopped = true
          console.error('[live-balances] 🔴 הופסק —', r.error)
        }
      } catch (e) {
        console.error('[live-balances] שגיאה:', e instanceof Error ? e.message : e)
      }
    }
    // 🔴 כבוי כברירת מחדל (05.10) — הפעלה רק ב-LIVE_BALANCES_ENABLED=1.
    //
    // ⚠️ המפסק למעלה נשמר בזיכרון בלבד ומתאפס בכל פריסה. ב-05.10 היו ~20
    // פריסות, והרענון — שמעולם לא הצליח (live_balance_at ריק אצל כל 190)
    // — ירה בכל אחת 190×2 = ~380 פניות לנדרים תוך דקה וחצי. ~7,600 פניות
    // ביום אחד, ונדרים חסמו את כתובת ה-IP — וכל תשלומי האשראי ביריד נפלו.
    // לא להחזיר לפני שהרענון מצליח בפועל *וגם* המפסק נשמר במסד.
    if (process.env.LIVE_BALANCES_ENABLED === '1' && process.env.LIVE_BALANCES_DISABLED !== '1') {
      setTimeout(() => { void refreshBalances(); setInterval(() => { void refreshBalances() }, HOURLY_MS) }, INITIAL_DELAY_MS)
      console.log('[live-balances] hourly Nedarim balance refresh started')
    }
    console.log('[unload-expired] daily 05:00 (Israel) scheduler started')
  }

  // ── שומר-סף על הפריקה — כל שעה, תמיד, גם כש-UNLOAD_EXPIRED_DISABLED דלוק ──
  //
  // 🔴 נוסף בעקבות תקלה: UNLOAD_EXPIRED_DISABLED הודלק (כנראה לניפוי תקלה
  // אחרת) ונשאר דלוק שבועיים — 9 יולדות נשארו עם ₪600 נעולים, בלי שאף
  // התראה יצאה, כי השומר-סף הקודם היה רק תצוגה במסך (UnloadsPanel) שאיש
  // לא הביט בה. חובה לבדוק *מחוץ* לתנאי UNLOAD_EXPIRED_DISABLED — אחרת
  // אותו דגל שמשתיק את הפריקה משתיק גם את ההתראה על השתקתה.
  {
    const tickUnloadFreshness = async () => {
      try {
        const { checkUnloadFreshness } = await import('@/lib/unloadExpired')
        await checkUnloadFreshness()
      } catch (err) { console.error('[unload-expired] freshness check failed', err) }
    }
    setTimeout(() => { void tickUnloadFreshness(); setInterval(() => { void tickUnloadFreshness() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[unload-expired] freshness watchdog started (every 1h, always on)')
  }

  // ── רענון מאגר הכתובות (ערים/רחובות) ממשרד הפנים — מדי יום בחצות שעון ישראל ──
  if (process.env.GOV_SYNC_DISABLED !== '1') {
    let lastGovDate = ''
    const checkGovSync = async () => {
      const { date, hour } = israelParts()
      if (hour !== 0 || date === lastGovDate) return
      lastGovDate = date
      try {
        const { runGovSync } = await import('@/lib/govData')
        const res = await runGovSync()
        console.log(`[gov-sync] daily run · cities=${res.cities} streetsCities=${res.streetsCities}` + (res.error ? ` error=${res.error}` : ''))
      } catch (err) { console.error('[gov-sync] daily run failed', err) }
    }
    setTimeout(() => { void checkGovSync(); setInterval(() => { void checkGovSync() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[gov-sync] daily midnight (Israel) scheduler started')
  }

  // ── דוח שבועי של הלוואות במייל — כל יום ראשון בשעה 08:00 שעון ישראל ──
  if (process.env.LOANS_REPORT_DISABLED !== '1') {
    let lastReportDate = ''
    const checkLoansReport = async () => {
      const { date, hour, weekday } = israelParts()
      if (weekday !== 'Sun' || hour !== 8 || date === lastReportDate) return
      lastReportDate = date
      try {
        const { runWeeklyLoansReport } = await import('@/lib/loansReport')
        const res = await runWeeklyLoansReport()
        console.log(`[loans-report] weekly run · sent=${res.sent}` + (res.to ? ` to=${res.to}` : '') + (res.error ? ` error=${res.error}` : ''))
      } catch (err) { console.error('[loans-report] weekly run failed', err) }
    }
    setTimeout(() => { void checkLoansReport(); setInterval(() => { void checkLoansReport() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[loans-report] weekly (Sun 08:00 Israel) scheduler started')
  }

  // ── תור מיילים מתוזמנים (מכתבי ברכה, משוב בית החלמה) — בדיקה שעתית ──
  // ה-worker עצמו לא שולח בשבת/חג, ולוקח advisory lock כדי שלא ירוץ פעמיים.
  if (process.env.SCHEDULED_MAIL_DISABLED !== '1') {
    const tickScheduled = async () => {
      try {
        const { runScheduledMail } = await import('@/lib/scheduledMail')
        const res = await runScheduledMail()
        if (res.sent || res.failed || res.skipped) {
          console.log(`[scheduled-mail] sent=${res.sent} failed=${res.failed} skipped=${res.skipped}`)
        }
      } catch (err) { console.error('[scheduled-mail] tick failed', err) }
    }
    setTimeout(() => { void tickScheduled(); setInterval(() => { void tickScheduled() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[scheduled-mail] hourly scheduler started')
  }

  // ── כרטיסי יולדות שלא נטענו — ניסיון חוזר שעתי ──
  // הטענת הכרטיס באישור הלידה רצה כמשימת רקע אחרי שהתגובה כבר נשלחה. אם היא
  // נכשלה (נדרים לא זמין) או לא הספיקה לרוץ (פריסה מחדש באמצע), הלידה נשארה
  // מאושרת בלי כרטיס — ואיש לא ידע, כי שום דבר לא ניסה שוב.
  // עד היום processAwaitingStock רץ רק כשמוסיפים מלאי או משנים מוקד; לידה
  // שנתקעה בלי קשר למלאי יכלה להישאר תקועה לנצח. כאן היא נסרקת כל שעה.
  if (process.env.MATERNITY_CARD_RETRY_DISABLED !== '1') {
    const tickCards = async () => {
      try {
        const { setNextCardRunAt } = await import('@/lib/cardRoundTimer')
        setNextCardRunAt(Date.now() + HOURLY_MS)
        const { getServiceClient } = await import('@/lib/apiAuth')
        const admin = getServiceClient()
        if (!admin) return
        const { alertStuckLoadGuards } = await import('@/lib/maternityLoadGuard')
        await alertStuckLoadGuards(admin)
        const { processAwaitingStock } = await import('@/lib/maternityCards')
        const res = await processAwaitingStock(admin)
        if (res.processed || res.failed || res.notConfigured) {
          console.log(`[maternity-cards] retry · processed=${res.processed} failed=${res.failed}` +
            (res.notConfigured ? ' · נדרים אינו מוגדר' : '') +
            (res.errors.length ? ` · ${res.errors.join(' | ')}` : ''))
        }
      } catch (err) { console.error('[maternity-cards] retry tick failed', err) }
    }
    void import('@/lib/cardRoundTimer').then(m => m.setNextCardRunAt(Date.now() + INITIAL_DELAY_MS))
    setTimeout(() => { void tickCards(); setInterval(() => { void tickCards() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[maternity-cards] hourly retry scheduler started')
  }

  // ── סנכרון תיבות Gmail הישנות — כל שעה ──
  // זמני: כל עוד התיבות הישנות עדיין מקבלות מיילים חדשים (עד סגירת המעבר).
  // מושך אוטומטית את המיילים החדשים לכל תיבה פעילה, כדי שלא יצטברו בלי סנכרון
  // ידני. להשבתה: LEGACY_SYNC_DISABLED=1 (למשל אחרי סגירת התיבות הישנות).
  if (process.env.LEGACY_SYNC_DISABLED !== '1') {
    const tickLegacySync = async () => {
      try {
        const { createClient } = await import('@supabase/supabase-js')
        const db = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
          { auth: { autoRefreshToken: false, persistSession: false } },
        )
        const { runLegacySyncAll } = await import('@/lib/legacyMailSync')
        const res = await runLegacySyncAll(db)
        if (res.imported || res.failed) {
          console.log(`[legacy-sync] hourly · boxes=${res.boxes} imported=${res.imported} failed=${res.failed}`)
        }
      } catch (err) { console.error('[legacy-sync] hourly tick failed', err) }
    }
    setTimeout(() => { void tickLegacySync(); setInterval(() => { void tickLegacySync() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[legacy-sync] hourly scheduler started')
  }

  // ── חידוש מנוי ה-push של Gmail — כל שעה ──
  //
  // 🔴 מנוי ה-watch פג אחרי 7 ימים בדיוק, וגוגל אינו מתריע ואינו מנסה שוב.
  // בלי החידוש הזה הסנכרון המיידי נדם בשקט מדי שבוע: המסך ממשיך להציג
  // "מופעל", הדחיפות מפסיקות, ואיש לא יודע עד שמייל לא מגיע. זה בדיוק
  // מה שקרה — המנוי הופעל ידנית ופג כעבור שבוע.
  //
  // ⚠️ רץ כל שעה אבל מחדש רק כשנותרו פחות מ-3 ימים, כך שיש מרווח
  // לנסיונות חוזרים אם החידוש נכשל. הקריאה אידמפוטנטית.
  if (process.env.GMAIL_WATCH_RENEW_DISABLED !== '1') {
    const tickWatchRenew = async () => {
      try {
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return
        const { renewExpiringWatches } = await import('@/lib/gmailWatchRenew')
        const res = await renewExpiringWatches(db)
        if (res.renewed || res.failed) {
          console.log(`[gmail-watch-renew] hourly · renewed=${res.renewed} failed=${res.failed}`)
        }
      } catch (err) { console.error('[gmail-watch-renew] hourly tick failed', err) }
    }
    setTimeout(() => { void tickWatchRenew(); setInterval(() => { void tickWatchRenew() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[gmail-watch-renew] hourly scheduler started')
  }

  // ── גיבוי יומי מלא ל-Google Drive — מדי יום ב-05:00 שעון ישראל ──
  // ⚠️ החליף את שירות ה-curl החיצוני שנשבר בשקט (curl parse error) ולא גיבה
  // 6 ימים בלי שאיש ידע. worker פנימי עמיד + התראת מייל אם עבר יום בלי גיבוי.
  // ה-worker אידמפוטנטי (גיבוי אחד ליום). להשבתה: DAILY_BACKUP_DISABLED=1.
  if (process.env.DAILY_BACKUP_DISABLED !== '1') {
    const BACKUP_HOUR = 5
    let lastBackupCheckDate = ''
    const checkBackup = async () => {
      const { date, hour } = israelParts()
      if (date === lastBackupCheckDate) return
      try {
        const { runDailyBackup, checkBackupFreshness, backupDoneToday } = await import('@/lib/dailyBackup')
        // לפני 05:00 לא מריצים. בשעה 5 — הרצה רגילה. אחריה — catch-up: רק אם
        // הגיבוי של היום עוד לא בוצע (למשל deploy שנפל בדיוק על חלון ההרצה).
        // runDailyBackup אידמפוטנטי ונעול (backup_lock), אז אין כפילות.
        if (hour < BACKUP_HOUR) return
        if (hour !== BACKUP_HOUR && (await backupDoneToday())) return
        const res = await runDailyBackup()
        // מעדכנים את סמן היום רק כשהצליח/דולג — כך אחרי כשל, ה-catch-up
        // (ההרצה בעוד שעה) ינסה שוב באותו יום במקום להיכנע עד מחר.
        if (res.ok) lastBackupCheckDate = date
        console.log(`[daily-backup] ${hour === BACKUP_HOUR ? 'daily' : 'catch-up'} run · ok=${res.ok}` + (res.skipped ? ' (skipped)' : '') + (res.filename ? ` file=${res.filename} ${res.sizeMB}MB` : '') + (res.error ? ` error=${res.error}` : ''))
        // שומר סף — מתריע אם משום מה הגיבוי לא התעדכן
        await checkBackupFreshness()
      } catch (err) { console.error('[daily-backup] daily run failed', err) }
    }
    setTimeout(() => { void checkBackup(); setInterval(() => { void checkBackup() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[daily-backup] daily midnight (Israel) scheduler started')
  }

  // ── מצב מסירה של פקסי שוברים (MyFax) — כל 5 דקות ──
  // 06.12: עד עכשיו "נשלח לפקס" הופיע רק אחרי לחיצה על "בדיקת מצב מסירה".
  // ⚠️ בדיקה בלבד מול הספק, לא שולח פקס. רק כש-MyFax מוגדר. שני מופעים במקביל
  // לכל היותר יסמנו אותו פקס פעמיים — לא מזיק. כיבוי: HOLIDAY_FAX_STATUS_DISABLED=1.
  if (process.env.HOLIDAY_FAX_STATUS_DISABLED !== '1') {
    const tickFaxStatus = async () => {
      try {
        const { myfaxConfigured } = await import('@/lib/fax/myfax')
        if (!myfaxConfigured()) return
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return
        const { checkAllFaxDeliveries } = await import('@/lib/holidayFaxDelivery')
        const res = await checkAllFaxDeliveries(db)
        if (res.delivered || res.failed) console.log(`[holiday-fax] delivered=${res.delivered} failed=${res.failed} waiting=${res.waiting}`)
      } catch (err) { console.error('[holiday-fax] status tick failed', err) }
    }
    setTimeout(() => { void tickFaxStatus(); setInterval(() => { void tickFaxStatus() }, 5 * MINUTE_MS) }, 2 * MINUTE_MS)
    console.log('[holiday-fax] delivery status check started (every 5m)')
  }

  // ── מנוע הדיוור (ניוזלטר) — כל דקה ──
  // שולח קמפיינים שבסטטוס 'sending' במנות של 100 (Resend Batch API),
  // עם throttle של 2 בקשות/שנייה. חסין לקריסות: ממשיך מהשורות שנשארו pending.
  if (process.env.NEWSLETTER_DISABLED !== '1') {
    const tickNewsletter = async () => {
      try {
        const { runCampaignSender } = await import('@/lib/newsletter/sender')
        const res = await runCampaignSender()
        if (res.sent || res.failed) {
          console.log(`[newsletter] sent=${res.sent} failed=${res.failed}`)
        }
      } catch (err) { console.error('[newsletter] tick failed', err) }
    }
    setTimeout(() => { void tickNewsletter(); setInterval(() => { void tickNewsletter() }, MINUTE_MS) }, INITIAL_DELAY_MS)
    console.log('[newsletter] sender started (every 1m)')
  }

  // ── גיליונות החתם סופר — שליחת הגיליון השבועי, כל דקה ──
  // אותה שיטה כמו הניוזלטר (lib/gilyonotSender.ts). לא שולח בשבת ובחג.
  if (process.env.GILYONOT_DISABLED !== '1') {
    const tickGilyonot = async () => {
      try {
        const { runGilyonotSender } = await import('@/lib/gilyonotSender')
        const res = await runGilyonotSender()
        if (res.sent || res.failed) console.log(`[gilyonot] sent=${res.sent} failed=${res.failed}`)
      } catch (err) { console.error('[gilyonot] tick failed', err) }
    }
    setTimeout(() => { void tickGilyonot(); setInterval(() => { void tickGilyonot() }, MINUTE_MS) }, INITIAL_DELAY_MS)
    console.log('[gilyonot] sender started (every 1m)')

    // שומר: גיליון שנתקע 5 דקות או נסגר עם ממתינים ⇒ ניסיון חוזר + מייל התראה (lib/gilyonotWatchdog.ts)
    let watchdogBusy = false
    const tickGilyonotWatchdog = async () => {
      if (watchdogBusy) return
      watchdogBusy = true
      try {
        const { runGilyonotWatchdog } = await import('@/lib/gilyonotWatchdog')
        await runGilyonotWatchdog()
      } catch (err) { console.error('[gilyonot-watchdog] tick failed', err) }
      finally { watchdogBusy = false }
    }
    setTimeout(() => { void tickGilyonotWatchdog(); setInterval(() => { void tickGilyonotWatchdog() }, MINUTE_MS) }, INITIAL_DELAY_MS + 30_000)

    // משיכת נרשמים מטופס הגיליונות בנדרים פלוס, כל לילה ב-02:00 שעון ישראל (lib/gilyonotNedarimPull.ts).
    // בודק כל 20 דקות מה השעה בישראל, ולכן לא תלוי באזור הזמן של השרת.
    // בלי הגדרות במסך הניהול — לא עושה כלום.
    let lastGilyonotPullDate = ''
    const tickGilyonotPull = async () => {
      try {
        const { isGilyonotPullDue } = await import('@/lib/gilyonotPullSchedule')
        const { due, date } = isGilyonotPullDue(new Date(), lastGilyonotPullDate)
        if (!due) return
        lastGilyonotPullDate = date
        const { pullNedarimSubscribers } = await import('@/lib/gilyonotNedarimPull')
        const res = await pullNedarimSubscribers()
        console.log(`[gilyonot] nedarim daily pull added=${res.added} lastId=${res.lastId}${res.error ? ` error=${res.error}` : ''}`)
      } catch (err) { console.error('[gilyonot] nedarim pull failed', err) }
    }
    setTimeout(() => { void tickGilyonotPull(); setInterval(() => { void tickGilyonotPull() }, 20 * MINUTE_MS) }, 5 * MINUTE_MS)

    // הרשמת מפיצים מטופס המפיצים בנדרים פלוס, כל שעה (lib/gilyonotDistributorNedarim.ts).
    const tickDistributorPull = async () => {
      try {
        const { pullNedarimDistributors } = await import('@/lib/gilyonotDistributorNedarim')
        const res = await pullNedarimDistributors()
        if (res.added || res.held || res.error) console.log(`[gilyonot] distributors pull added=${res.added} held=${res.held} lastId=${res.lastId}${res.error ? ` error=${res.error}` : ''}`)
      } catch (err) { console.error('[gilyonot] distributors pull failed', err) }
    }
    setTimeout(() => { void tickDistributorPull(); setInterval(() => { void tickDistributorPull() }, 60 * MINUTE_MS) }, 7 * MINUTE_MS)

    // הרשמה למערך המפיצים בטופס באתר ⇒ מייל עם כל הפרטים ל-h10@chasamsofer.info (lib/gilyonotJoinNotify.ts).
    // נשלח מיד בהגשה; כאן כל 5 דקות נשלח מה שנשאר (כשלים, ובקשות מלפני שהשליחה הופעלה).
    const tickJoinNotify = async () => {
      try {
        const { sendPendingJoinNotices } = await import('@/lib/gilyonotJoinNotify')
        await sendPendingJoinNotices()
      } catch (err) { console.error('[gilyonot-join-notify] tick failed', err) }
    }
    setTimeout(() => { void tickJoinNotify(); setInterval(() => { void tickJoinNotify() }, 5 * MINUTE_MS) }, 3 * MINUTE_MS)

    // סיכום שבועי לבעלים ולשמרלר: כמה נרשמו להיות מפיצים, איפה ומתי, והאם הכול נשלח ל-10@. ראשון 09:00 שעון ישראל.
    let lastJoinSummaryDate = ''
    const checkJoinSummary = async () => {
      const { date, hour, weekday } = israelParts()
      if (weekday !== 'Sun' || hour !== 9 || date === lastJoinSummaryDate) return
      lastJoinSummaryDate = date
      try {
        const { runWeeklyJoinSummary } = await import('@/lib/gilyonotJoinNotify')
        const res = await runWeeklyJoinSummary()
        console.log(`[gilyonot-join-summary] weekly sent=${res.sent} count=${res.count ?? 0}${res.error ? ` error=${res.error}` : ''}`)
      } catch (err) { console.error('[gilyonot-join-summary] weekly run failed', err) }
    }
    setTimeout(() => { void checkJoinSummary(); setInterval(() => { void checkJoinSummary() }, 20 * MINUTE_MS) }, INITIAL_DELAY_MS)

    // משיכת בקשות קוויטל מטופס הקוויטל בנדרים פלוס, כל שעה (lib/kvitelNedarimPull.ts).
    // בלי הגדרות במסך הקוויטלאך — לא עושה כלום.
    const tickKvitelPull = async () => {
      try {
        const { pullKvitelFromNedarim } = await import('@/lib/kvitelNedarimPull')
        const res = await pullKvitelFromNedarim()
        if (res.added || res.error) console.log(`[kvitel] nedarim pull added=${res.added} review=${res.review} lastId=${res.lastId}${res.error ? ` error=${res.error}` : ''}`)
        // בקשות פתוחות שהפענוח הישן (עד 10.12) שבר: מתוקנות לפי מבנה הטופס. בלי כאלה — לא נוגע בכלום.
        const { repairKvitelNedarimParses } = await import('@/lib/kvitelNedarimPull')
        const fix = await repairKvitelNedarimParses()
        if (fix.repaired || fix.error) console.log(`[kvitel] nedarim repair repaired=${fix.repaired}${fix.error ? ` error=${fix.error}` : ''}`)
      } catch (err) { console.error('[kvitel] nedarim pull failed', err) }
    }
    setTimeout(() => { void tickKvitelPull(); setInterval(() => { void tickKvitelPull() }, 60 * MINUTE_MS) }, 9 * MINUTE_MS)

    // שאלוני קוויטל טלפוניים (k@) שהתמלול שלהם ב-ElevenLabs נכשל בקליטה, או שנקלטו לפני 10.12:
    // מתומללים שוב כל 15 דקות (lib/kvitelTranscribe.ts). בלי כאלה — שאילתה אחת ריקה.
    const tickKvitelTranscribe = async () => {
      try {
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return
        const { transcribeOpenQuestionnaires } = await import('@/lib/kvitelTranscribe')
        const res = await transcribeOpenQuestionnaires(db, { limit: 20, deadline: Date.now() + 10 * MINUTE_MS })
        if (res.checked) console.log(`[kvitel] transcribe ${JSON.stringify(res)}`)
      } catch (err) { console.error('[kvitel] transcribe failed', err) }
    }
    setTimeout(() => { void tickKvitelTranscribe(); setInterval(() => { void tickKvitelTranscribe() }, 15 * MINUTE_MS) }, 11 * MINUTE_MS)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ── פתיחה אוטומטית של היריד — כל דקה ──
  //
  // 🔴 בלי זה מישהו צריך להיות ער בשעה היעודה וללחוץ. פתיחה ידנית
  // שנשכחת פירושה שכל מי שנרשם לתזכורת מקבל הבטחה שלא קוימה.
  //
  // ⚠️ כל דקה ולא כל שעה: המועד נקוב בשעה מדויקת (22:00), ובדיקה
  // שעתית הייתה פותחת עד 59 דקות מאוחר — אחרי שהקהל כבר ניסה ונטש.
  //
  // ⚠️ הבדיקה עצמה היא שאילתה אחת קלה שיוצאת מיד כשהיריד כבר פתוח,
  // ולכן היא זולה גם בתדירות הזו.
  if (process.env.BOOK_FAIR_AUTO_OPEN_DISABLED !== '1') {
    let opening = false
    const tickOpen = async () => {
      if (opening) return
      opening = true
      try {
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return
        const { checkAndOpenBookFair } = await import('@/lib/bookFairOpening')
        const r = await checkAndOpenBookFair(db)
        if (r.opened) {
          console.log(`[book-fair-open] 🟢 היריד נפתח · ${r.mailed} תזכורות נשלחו` +
            (r.failed ? ` · ${r.failed} נכשלו` : ''))
        }
      } catch (err) {
        console.error('[book-fair-open] tick failed', err)
      } finally {
        opening = false
      }
    }
    setTimeout(() => { void tickOpen(); setInterval(() => { void tickOpen() }, MINUTE_MS) }, INITIAL_DELAY_MS)
    console.log('[book-fair-open] auto-open watcher started (every 1m)')
  }

  // ─────────────────────────────────────────────────────────────────────────
  // ── ניקוי יריד הספרים — כל 15 דקות ──
  //
  // 🔴 המלאי נשחק בלי זה. השריון מנכה מהמלאי מיד (stock_web/stock_phone
  // פירושם "זמין למכירה"), ולכן כל עגלה נטושה וכל שיחה שהתנתקה מחזיקה
  // עותקים שלא יוחזרו לעולם — הקטלוג יציג "אזל" על ספרים שעל המדף.
  //
  // ⚠️ הפקיעה העצלה שבתוך book_fair_reserve מכסה רק את מי שמנסה לקנות
  // את *אותו* ספר. הקטלוג, המסכים והתראות המלאי אינם עוברים דרכה.
  //
  // ⚠️ 15 דקות ולא שעה: ה-TTL של שריון הוא 20 דקות, וריצה שעתית הייתה
  // מותירה מלאי מוקפא עד 40 דקות מיותרות בשיא היריד.
  //
  // ⚠️ הראוט /api/cron/book-fair-cleanup נשאר להרצה ידנית. כאן מייבאים
  // את הפונקציה ישירות, כמו בכל שאר המשימות.
  if (process.env.BOOK_FAIR_CLEANUP_DISABLED !== '1') {
    let cleaning = false
    const tickBookFair = async () => {
      // ריצה אורכת שניות ועושה קריאות רשת לספק הסליקה; טיק שנכנס
      // באמצע היה מאמת את אותן הזמנות פעמיים.
      if (cleaning) return
      cleaning = true
      try {
        const { getServiceClient } = await import('@/lib/apiAuth')
        const db = getServiceClient()
        if (!db) return
        const { runBookFairCleanup } = await import('@/lib/bookFairCleanup')
        const r = await runBookFairCleanup(db)
        if (r.expiredReservations || r.cancelledOrders || r.rescuedOrders || r.stockDrift) {
          console.log(
            `[book-fair-cleanup] expired=${r.expiredReservations} cancelled=${r.cancelledOrders}` +
            ` rescued=${r.rescuedOrders}` + (r.stockDrift ? ` ⚠️ drift=${r.stockDrift}` : ''),
          )
        }
      } catch (err) {
        console.error('[book-fair-cleanup] tick failed', err)
      } finally {
        cleaning = false
      }
    }
    setTimeout(() => { void tickBookFair(); setInterval(() => { void tickBookFair() }, 15 * MINUTE_MS) }, INITIAL_DELAY_MS)
    console.log('[book-fair-cleanup] scheduler started (every 15m)')
  }

  // ── שומר-סף על דגלי *_DISABLED — כל שעה, תמיד, בלי תנאי משלו ──
  //
  // 🔴 מדווח פעם בשבוע אם אחד מדגלי ההשבתה של המתזמן דלוק. חייב להיות
  // כאן, מחוץ לכל if(...DISABLED), כדי שהוא לא יושתק על ידי הדגל
  // שהוא אמור להתריע עליו.
  {
    const tickSchedulerFlags = async () => {
      try {
        const { checkSchedulerFlags } = await import('@/lib/schedulerFlagsWatch')
        await checkSchedulerFlags()
      } catch (err) { console.error('[scheduler-flags] watch failed', err) }
    }
    setTimeout(() => { void tickSchedulerFlags(); setInterval(() => { void tickSchedulerFlags() }, HOURLY_MS) }, INITIAL_DELAY_MS)
    console.log('[scheduler-flags] weekly watchdog started (checks hourly, alerts weekly)')
  }
}
