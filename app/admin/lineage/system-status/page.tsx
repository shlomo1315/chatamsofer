'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { SYSTEM_STATUS_CSS } from './system-status.css'
import { FAULT_LABEL, STATUS_LABEL, type FaultRow, type LineageSystemStatus } from '@/lib/lineageSystemStatus'

// מסך "מצב סדר הדורות" — מסמך ההסבר שאושר (29.11), עם המספרים מהמסד בכל טעינה.
// ⚠️ קריאה בלבד: אין כאן אף כפתור שמשנה סטטוס או שולח מייל.

type TreeIntegrity = {
  cutOff: number
  breaks: { id: string; name: string; generation: number | null; status: string | null; count: number }[]
  toHeal: { id: string; name: string; generation: number; status: string | null }[]
}
type Data = LineageSystemStatus & { movedAt: Record<string, string>; generatedAt: string; treeIntegrity?: TreeIntegrity }

const API = '/api/admin/lineage/system-status'
const n = (v: number) => v.toLocaleString('en-US')
const statusLabel = (s: string | null) => STATUS_LABEL[s ?? ''] ?? s ?? '-'
const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.') : '-'
const stamp = (iso: string) =>
  `${day(iso)}, ${new Date(iso).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' })}`

const SUMMARY_STATUSES = ['pending', 'deep_review', 'approved', 'docs_returned', 'docs_pending', 'rejected']
const RED_STATUSES = new Set(['pending', 'approved'])

export default function LineageSystemStatusPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    fetch(API, { cache: 'no-store' })
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'שגיאה בטעינה')
        setData(d)
      })
      .catch(e => setError(String(e.message || e)))
  }, [])

  const rows = useMemo(() => {
    const v = q.trim()
    if (!data || !v) return data?.rows ?? []
    return data.rows.filter(r =>
      [r.family, r.id_number, statusLabel(r.status), r.generation, r.detail, FAULT_LABEL[r.type]].join(' ').includes(v))
  }, [data, q])

  if (error) {
    return <div className="lss"><style>{SYSTEM_STATUS_CSS}</style><main><div className="box bad">{error}</div></main></div>
  }
  if (!data) {
    return <div className="lss"><style>{SYSTEM_STATUS_CSS}</style><main><p className="sub">טוען…</p></main></div>
  }

  const { faults, links } = data
  const count = (list: { status: string; count: number }[], s: string) => list.find(x => x.status === s)?.count ?? 0
  const pending = data.pendingFaults
  const statusCards = [
    ...SUMMARY_STATUSES.map(s => ({ status: s, count: count(data.statusCounts, s) })),
    ...data.statusCounts.filter(x => !SUMMARY_STATUSES.includes(x.status)),
  ]
  const faultCards = faults.byStatus
  const ullmann = data.rows.filter(r => r.status === 'pending' && r.generation === 5 && r.detail.includes('ישראל אולמן')).length

  return (
    <div className="lss" dir="rtl">
      <style>{SYSTEM_STATUS_CSS}</style>
      <main>
        <h1>סדר הדורות: איך המערכת עובדת, ומה לא תקין</h1>
        <p className="sub">מצב ל-{stamp(data.generatedAt)}. כל מספר כאן נשלף מהמסד בכל טעינה של המסך (קריאה בלבד), וליד כל טענה כתוב איזה קובץ בקוד מגבה אותה. שום סטטוס לא משתנה ושום מייל לא נשלח מהמסך הזה.</p>

        {data.treeIntegrity && (data.treeIntegrity.cutOff > 0 || data.treeIntegrity.toHeal.length > 0) ? (
          <div className="box bad">
            <b>🔴 הענף המאושר שבור:</b> {n(data.treeIntegrity.cutOff)} צמתים מאושרים לא מופיעים בבורר הדורות, כי אחד מהאבות שלהם אינו מאושר.
            <ul>
              {data.treeIntegrity.breaks.map(b => (
                <li key={b.id}>{b.name} (דור {b.generation ?? '?'}, {b.status === 'rejected' ? 'נדחה' : 'ממתין'}) · {n(b.count)} מאושרים מתחתיו</li>
              ))}
            </ul>
            {data.treeIntegrity.toHeal.length > 0
              ? <>הריפוי האוטומטי (כל שעה, lib/lineageRefHeal) יחזיר לאישור: {data.treeIntegrity.toHeal.map(h => h.name).join(' · ')}.</>
              : <>אלה אינם בקובץ המאושר, ולכן לא מתוקנים אוטומטית. יש לאשר אותם בעץ הדורות.</>}
          </div>
        ) : data.treeIntegrity ? (
          <div className="box"><b>✅ הענף המאושר שלם:</b> כל הצמתים המאושרים נגישים בבורר.</div>
        ) : null}

        <div className="box bad">
          <b>השורה התחתונה:</b> הבדיקה של חמשת הדורות הראשונים נכנסה לתוקף רק ב-24.11. רוב המשפחות נרשמו לפני כן (באוגוסט), ולכן <b>{n(pending)} תיקים שמסומנים &quot;ממתין לאישור&quot; לא עוברים את הבדיקה של חמשת הדורות</b>, ובנוסף {n(faults.total - pending)} תיקים בסטטוסים אחרים, כולל {n(count(faultCards, 'approved'))} תיקים מאושרים. אף אחד מהם לא נבדק מחדש אוטומטית, והמערכת לא החזירה אותם לבדיקה מעמיקה.
        </div>

        <nav className="box">
          <b>תוכן:</b>{' '}
          <a href="#s1">1. תמונת מצב</a> ·{' '}
          <a href="#s2">2. איך זה עובד</a> ·{' '}
          <a href="#s3">3. הכפתורים</a> ·{' '}
          <a href="#s4">4. מה לא תקין</a> ·{' '}
          <a href="#s5">5. מה לא נבנה</a> ·{' '}
          <a href="#list">רשימת {n(faults.total)} התיקים</a>
        </nav>

        <h2 id="s1">1. תמונת מצב במספרים</h2>
        <h3>כמה תיקים יש בכל סטטוס</h3>
        <div className="nums">
          {statusCards.map(c => (
            <div className="num" key={c.status}><b>{n(c.count)}</b><span>{statusLabel(c.status)} ({c.status})</span></div>
          ))}
        </div>
        <p className="src">מקור: ספירה לפי eligibility_status בטבלת המשפחות (<code>beneficiaries</code>).</p>

        <h3>קישור התיקון שנשלח במייל: מה קרה איתו</h3>
        <div className="nums">
          <div className="num"><b>{n(links.families)}</b><span>משפחות קיבלו קישור ({n(links.links)} קישורים)</span></div>
          <div className="num"><b>{n(links.out)}</b><span>תיקנו ויצאו מבדיקה מעמיקה</span></div>
          <div className="num red"><b>{n(links.stuck)}</b><span>תיקנו, ונשארו תקועות</span></div>
          <div className="num"><b>{n(links.openedNoSave)}</b><span>פתחו את הקישור ולא שמרו</span></div>
          <div className="num"><b>{n(links.notOpened)}</b><span>לא פתחו בכלל</span></div>
        </div>
        <p className="src">מקור: <code>lineage_share_invites</code> (הקישורים) ו-<code>lineage_review_suggestions</code> (תיקונים שנשמרו מהקישור). כל משפחה נספרת בקבוצה אחת בלבד.</p>

        <h3>תיקים פעילים שלא עוברים את חמשת הדורות הראשונים</h3>
        <div className="nums">
          <div className="num red"><b>{n(faults.total)}</b><span>סה&quot;כ</span></div>
          {faultCards.map(c => (
            <div className={`num${RED_STATUSES.has(c.status) ? ' red' : ''}`} key={c.status}><b>{n(c.count)}</b><span>מתוכם {statusLabel(c.status)}</span></div>
          ))}
        </div>
        <p className="src">מקור: אותה בדיקה שהמערכת מריצה ברישום ובדוח הפערים (<code>classifyLineage</code> ב-<code>lib/deepReviewGaps.ts</code>), על כל {n(data.activeTotal)} התיקים הפעילים, מול הקובץ המאושר.</p>

        <h2 id="s2">2. איך זה עובד, צעד אחרי צעד</h2>
        <ol className="flow">
          <li><b>המשפחה נרשמת</b> ובוחרת את סדר הדורות שלה בבורר, מהסופר ומטה.<br /><span className="src"><code>app/api/register/route.ts</code></span></li>
          <li><b>בדיקת חמשת הדורות הראשונים</b> (מאז 24.11 בלבד). כל אחד מדורות 2 עד 5 חייב להופיע בקובץ המאושר, ותחת האב הנכון. אם לא, התיק נכנס ל&quot;בדיקה מעמיקה&quot;. אם הקובץ המאושר לא נטען, התיק נכנס לבדיקה מעמיקה, ליתר ביטחון.<br /><span className="src"><code>lib/earlyLineageGate.ts</code>, ‏<code>lib/lineageFixApply.ts</code></span><br /><span className="tag r">מי שנרשם לפני 24.11 לא עבר את הבדיקה הזו, וזה מקור רוב הבעיה (סעיף 4)</span></li>
          <li><b>בדיקה מעמיקה (deep_review).</b> התיק עומד ולא מתקדם עד שסדר הדורות מתוקן.</li>
          <li><b>&quot;הודעה למשפחות&quot; (מייל עם קישור אישי לתיקון).</b> נשלח לכל מי שבבדיקה מעמיקה. הקישור בתוקף 30 יום. ברירת המחדל היא תצוגה מקדימה, ושליחה רק כשאתה לוחץ. משפחה שכבר קיבלה לא מקבלת שוב.<br /><span className="src"><code>app/api/admin/beneficiaries/lineage-fault-notice/route.ts</code></span></li>
          <li><b>המשפחה פותחת את הקישור ובונה מחדש את סדר הדורות</b> באותו בורר של הרישום, ושומרת.<br /><span className="src"><code>app/api/public/lineage-review/apply/route.ts</code>, ‏<code>lib/lineageChainSave.ts</code></span></li>
          <li><b>אם חמשת הדורות הראשונים תואמים לקובץ המאושר:</b> התיק עובר אוטומטית ל&quot;ממתין לאישור&quot;. <span className="tag g">זה המצב התקין</span></li>
          <li className="stop"><b>אם לא תואמים:</b> התיקון נשמר, אבל התיק נשאר בבדיקה מעמיקה, ובסיבה נכתב &quot;תיקון מהקישור לא תואם לקובץ המאושר&quot;. כאן נמצאות {n(links.stuck)} המשפחות התקועות.<br /><span className="src"><code>lib/lineageChainSave.ts</code> (התיקון מ-PR ‏#838)</span></li>
          <li><b>אחרי שמוסיפים שם חסר לקובץ המאושר:</b> לוחצים &quot;בדיקה מחדש&quot; (לכולם) או &quot;בדוק מצב תיקון&quot; (לתיק אחד), וכל תיק שעכשיו תואם יוצא מהבדיקה המעמיקה.</li>
        </ol>

        <h2 id="s3">3. הכפתורים: מה כל אחד עושה</h2>
        <div className="scroll"><table><tbody>
          <tr><th>כפתור</th><th>איפה</th><th>מה הוא קורא</th><th>מה הוא משנה או שולח</th></tr>
          <tr><td><b>מה התקלה</b></td><td>בשורה של כל תיק בבדיקה מעמיקה, ובכרטיס התיק</td><td>את סדר הדורות של התיק מול הקובץ המאושר, ומראה איזה דור נכשל ולמה</td><td>כלום. קריאה בלבד<br /><span className="src"><code>LineageFaultButton.tsx</code></span></td></tr>
          <tr><td><b>בדוק מצב תיקון</b></td><td>רשימת המשפחות, חיפוש לפי ת.ז.</td><td>תיק אחד: מתי נשלח לו קישור, אם פתח, אם שמר, ולמה לא עבר</td><td>רק אם לוחצים &quot;בדוק שוב והחל&quot;: מעביר לממתין אם עכשיו תואם. אפשר גם לשלוח לו מייל מחדש, רק בלחיצה<br /><span className="src"><code>LineageFixStatusButton.tsx</code>, ‏<code>lib/lineageFixRecheck.ts</code></span></td></tr>
          <tr><td><b>בדיקת שבעת הדורות (לכולם)</b></td><td>מסך הצאצאים</td><td>כל התיקים הפתוחים: ממתין, בבדיקה, בדיקה מעמיקה, השלמת מסמכים</td><td>קודם תצוגה מקדימה. רק כשמאשרים: דור 5 ומטה עובר לנדחה עם הסיבה של הכלל ומקבל קישור לתיקון. דור 6 מוצג לבדיקה ידנית ולא משתנה<br /><span className="src"><code>MinGenerationsSweepButton.tsx</code>, ‏<code>lib/minGenerationsSweep.ts</code></span><br /><span className="tag r">לא נוגע במאושרים</span></td></tr>
          <tr><td><b>בדיקה מחדש (לכולם)</b></td><td>מסך הבדיקה המעמיקה</td><td>כל התיקים בבדיקה מעמיקה, מול הקובץ המאושר הנוכחי</td><td>קודם תצוגה מקדימה. רק כשמאשרים: מוציא מבדיקה מעמיקה את מי שעכשיו תואם<br /><span className="src"><code>DeepReviewRecheckButton.tsx</code>, ‏<code>lib/deepReviewRecheck.ts</code></span><br /><span className="tag r">לא נוגע בתיקים שכבר בממתין או מאושרים</span></td></tr>
          <tr><td><b>הודעה למשפחות</b></td><td>מסך הבדיקה המעמיקה</td><td>כל מי שבבדיקה מעמיקה ועוד לא קיבל</td><td>שולח מייל עם קישור תיקון ל-30 יום, ורושם ביומן<br /><span className="src"><code>BulkLineageFaultButton.tsx</code></span></td></tr>
          <tr><td><b>תזכורות חוזרות</b></td><td>מסך הבדיקה המעמיקה</td><td>כל מי שעדיין בבדיקה מעמיקה, כולל מי שכבר ענה</td><td>שולח שוב מייל. חסום רק מי שכבר קיבל היום (ההחלטה שלך מ-26.11, PR ‏#835)</td></tr>
          <tr><td><b>הקובץ המאושר</b></td><td>מסך <Link href="/admin/lineage/approved">&quot;המאושרים בעץ&quot;</Link> (בהגדרות העץ)</td><td>רשימת השמות המאושרים לכל דור, ומי האב של כל אחד</td><td>הוספת שמות בלחיצה, עם אפשרות ביטול<br /><span className="src"><code>app/admin/lineage/approved/page.tsx</code>, ‏<code>buildApprovedRefTree</code></span></td></tr>
          <tr><td><b>דוח פערים</b></td><td>הרשימה בתחתית המסך הזה, וגם ככתובת בשרת</td><td>משפחות שחמשת הדורות שלהן לא תקינים ואינן בבדיקה מעמיקה</td><td>כלום, קריאה בלבד. מוציא גם קובץ CSV<br /><span className="src"><code>app/api/admin/lineage/deep-review-gaps/route.ts</code></span></td></tr>
        </tbody></table></div>

        <h2 id="s4">4. מה לא תקין</h2>

        <h3>תקלה 1: {n(pending)} תיקים &quot;ממתין לאישור&quot; שלא עוברים את חמשת הדורות</h3>
        <div className="box bad">
          <p><b>למה זה קרה:</b> הבדיקה של חמשת הדורות הופעלה ב-24.11. מתוך {n(faults.total)} התיקים, {n(faults.august)} נרשמו באוגוסט, ורק {n(faults.november)} בנובמבר. הבדיקה לא הורצה אחורה על מי שכבר היה במערכת.</p>
          <p><b>במה הם נכשלים:</b></p>
          <ul>
            <li>{n(faults.byType.not_found)}: השם בדור הזה לא קיים בקובץ המאושר (אולי ניסוח אחר של שם שקיים, ואולי שם שבאמת חסר)</li>
            <li>{n(faults.byType.no_lineage)}: אין להם סדר דורות שמור, וגם לא שיוך בעץ. {faults.noLineagePending ? `${n(faults.noLineagePending)} מהם בממתין` : 'כולם לא בממתין'}</li>
            <li>{n(faults.byType.short)}: השרשרת קצרה או שחסר בה דור</li>
            <li>{n(faults.byType.wrong_parent)}: השם קיים בקובץ, אבל תחת אב אחר</li>
          </ul>
          <p><b>באיזה דור:</b> {faults.byGeneration.map(g => `דור ${g.generation}: ${n(g.count)}`).join(' · ')}</p>
        </div>

        <h3>השמות שגורמים להכי הרבה כשלים (בתיקים בממתין)</h3>
        <div className="scroll"><table><tbody>
          <tr><th>השם כמו שנרשם</th><th>דור</th><th>תיקים</th></tr>
          {data.topNames.map(t => (
            <tr key={`${t.generation}|${t.name}`}><td>{t.name}</td><td>{t.generation}</td><td>{n(t.count)}</td></tr>
          ))}
        </tbody></table></div>
        <p>אם השם הנכון ייכנס לקובץ המאושר, כל התיקים של אותו שם יעברו בבת אחת. <b>{data.topNames.length} השמות האלה לבד מכסים {n(data.topCovered)} מתוך {n(pending)}.</b> לפני שמוסיפים צריך לבדוק שזה באמת אותו אדם ולא ענף שגוי (כמו הענף הכפול של אולמן, תקלה 5).</p>

        <h3>תקלה 2: {n(data.fixPending.length)} תיקים עברו לממתין למרות שהתיקון לא תאם (הבאג שתוקן ב-#838)</h3>
        <div className="box bad">
          {data.fixPending.length ? <>
            <p>לפני #838 תיקון שלא תאם בכל זאת העביר את התיק לממתין. {n(data.fixPending.length)} תיקים עברו כך, והם עדיין בממתין:</p>
            <div className="scroll"><table><tbody>
              <tr><th>משפחה</th><th>ת.ז.</th><th>דור שנכשל</th><th>השם שנכשל</th></tr>
              {data.fixPending.map(r => (
                <tr key={r.id}><td>{r.family}</td><td>{r.id_number}</td><td>{r.generation ?? '-'}</td><td>{r.detail || '-'}</td></tr>
              ))}
            </tbody></table></div>
          </> : <p>לפני #838 תיקון שלא תאם בכל זאת העביר את התיק לממתין. כרגע אין בממתין תיקים כאלה שעדיין לא עוברים.</p>}
          <p className="src">מקור: הסיבה עם הקידומת של #837 (<code>FIX_PENDING_PREFIX</code>, ‏<code>lib/lineageChainSave.ts</code> שורה 52). מאז #838 זה לא קורה יותר לתיקונים חדשים.</p>
        </div>

        <h3>תקלה 3: {n(data.postGate.length)} תיקים מ-24.11 עברו לממתין למרות הבדיקה</h3>
        <div className="box warn">
          {data.postGate.length
            ? <p>{data.postGate.map(r => `${r.family} ${r.id_number ?? ''}`.trim()).join(', ')}. כולם נרשמו מ-24.11 ואילך, לא עוברים את חמשת הדורות, ובכל זאת בממתין. <b>לא נבדק</b> אם הם נרשמו שעות לפני שהבדיקה עלתה.</p>
            : <p>אין כרגע תיקים שנרשמו מ-24.11 ואילך, נמצאים בממתין ולא עוברים את חמשת הדורות.</p>}
        </div>

        <h3>תקלה 4: תזכורות חוזרות לא מגיעות למשפחות שהקישור שלהן עדיין בתוקף</h3>
        <div className="box ok">
          <p><b>תוקן ב-PR ‏#835.</b> בסבב תזכורות חוזר נחסם רק מי שכבר קיבל מייל היום (לפי יומן הפעולות), וקישור שעדיין בתוקף כבר לא חוסם. מסמך ההסבר מ-29.11 תיאר את הקוד שלפני התיקון.</p>
          <p className="src">מקור: <code>app/api/admin/beneficiaries/lineage-fault-notice/route.ts</code>.</p>
        </div>

        <h3>תקלה 5: ענף כפול של רבי ישראל אולמן</h3>
        <div className="box warn">
          <p>בעץ יש &quot;רבי ישראל אולמן&quot; כחתן של רבי אברהם חיים דוד וצארטעל סופר (דור 5). בקובץ המאושר הוא מופיע רק כבן של רבי שלמה זלמן וחיה גיטל אולמן (דור 4, תחת הסופר מהיר). כל מי שבחר את הענף הכפול נכשל. {n(ullmann)} תיקים בממתין נכשלים על &quot;ישראל אולמן&quot; בדור 5.</p>
        </div>

        <h3>תקלה 6: תשובות המשפחות למייל לא נקלטות</h3>
        <div className="box warn">
          <p>מי שעונה למייל התקלה, התשובה מגיעה ל-igud@chasamsofer.info, שמוגדרת &quot;לא לענות&quot; (<code>lib/departments.ts</code>). היא לא נספרת כלא נקראה ולא מקושרת לתיק. <b>מחכה להחלטה שלך.</b></p>
        </div>

        <h3>איך הבדיקה במסך הזה רצה</h3>
        <div className="box">
          <p>הבדיקה כאן רצה לפי המסלול בעץ (<code>lineage_node_id</code>), כמו ברישום. רק תיק שלא משויך לעץ נבדק לפי סדר הדורות השמור (<code>lineage_chain</code>). &quot;השם קיים בקובץ, אבל תחת אב אחר&quot; אומר שהשם נמצא בקובץ המאושר באותו דור, אבל לא תחת האב שבעץ.</p>
        </div>

        <h2 id="s5">5. מה חסר ועוד לא נבנה</h2>
        <div className="box">
          <ol>
            <li><b>מסך &quot;רשימת המאושרים&quot;:</b> לראות את הקובץ המאושר, לחפש שם ולהוסיף שם בלחיצה, עם ביטול. השמות שחסרים, עם מספר התיקים לכל שם, מופיעים במסך הזה (סעיף 4). <span className="tag g">קיים</span> <Link href="/admin/lineage/approved">המאושרים בעץ</Link></li>
            <li><b>התאמה גמישה:</b> שניסוח אחר של אותו שם (&quot;שרייבר&quot; ו&quot;שרייבער&quot;, עם או בלי &quot;ומרת ...&quot;) ייחשב תואם. צריך הרצה יבשה לפני הפעלה. <span className="tag r">לא נבנה</span></li>
            <li><b>בדיקה של התיקים שכבר בממתין ובמאושר:</b> כפתור &quot;בדיקה מחדש&quot; עובר רק על הבדיקה המעמיקה. אין כרגע כלי שמחזיר את {n(pending)} התיקים מסעיף 4 לבדיקה מעמיקה. <span className="tag r">מחכה להחלטה שלך</span></li>
            <li><b>מסך לדוח הפערים:</b> <span className="tag g">נבנה: הרשימה בתחתית המסך הזה</span></li>
          </ol>
        </div>

        <h2 id="list">רשימת {n(faults.total)} התיקים שלא עוברים את חמשת הדורות</h2>
        <p>הממתינים לאישור ראשונים, לפי הדור שנכשל. &quot;עבר לממתין&quot; מלא רק כשיש ביומן מעבר סטטוס. השם הוא שם המשפחה כמו שנשמר בתיק.</p>
        <input id="q" type="search" placeholder="חיפוש לפי ת.ז., שם או השם שנכשל" value={q} onChange={e => setQ(e.target.value)} />
        <div className="scroll big"><table id="t">
          <thead><tr><th>שם</th><th>ת.ז.</th><th>סטטוס</th><th>דור</th><th>השם שנכשל</th><th>סוג התקלה</th><th>נרשם</th><th>עבר לממתין</th></tr></thead>
          <tbody>
            {rows.map((r: FaultRow) => (
              <tr key={r.id} className={r.status === 'pending' ? 'pending' : undefined}>
                <td>{r.family || '-'}</td><td>{r.id_number ?? '-'}</td><td>{statusLabel(r.status)}</td><td>{r.generation ?? '-'}</td>
                <td>{r.detail || '-'}</td><td>{FAULT_LABEL[r.type]}</td><td>{day(r.created_at)}</td><td>{day(data.movedAt[r.id])}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="src">מקור הרשימה: <code>/api/admin/lineage/system-status</code>, מחושב בכל טעינה, באותה בדיקה <code>classifyLineage</code>.</p>
      </main>
    </div>
  )
}
