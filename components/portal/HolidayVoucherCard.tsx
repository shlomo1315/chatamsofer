'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { splitHours } from '@/lib/holidayHoursDisplay'
import type { VoucherState } from '@/lib/holidayVoucherState'

// ─────────────────────────────────────────────────────────────────────────────
// כרטיס השובר + חלונית "הדף עצמו" (כיוון א׳ מהמוקאפ) באזור האישי.
//
//   released  → כרטיס "השובר שלכם מוכן" + חלונית שקופצת בכל כניסה עד שהודפס
//   pending   → כרטיס שקט "השובר יישלח למייל שלכם"
//   no_center → כרטיס "עוד לא בחרתם מוקד" עם כפתור "בחירת מוקד"
//   none      → כלום
//
// הנתונים (מוקד, כתובת, שעות, שם החלוקה) מגיעים חיים מהשרת.
// ─────────────────────────────────────────────────────────────────────────────

const PDF_URL = '/api/portal/holiday-voucher-state?pdf=1'
const API = '/api/portal/holiday-voucher-state'

function Hours({ hours }: { hours: string }) {
  return <>{splitHours(hours).map((p, i) =>
    p.ltr ? <span key={i} className="hv-ltr hv-num">{p.text}</span> : <span key={i}>{p.text}</span>)}</>
}

/** משפט הנחיה: "בימים א׳–ה׳ בין 10:00 ל-14:00" כשהשעות במבנה מוכר, אחרת הטקסט כמות שהוא. */
function HoursSentence({ hours }: { hours: string }) {
  const m = hours.match(/^(.*?)\s*(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})\s*$/)
  if (!m) return hours ? <>בימים ושעות: <Hours hours={hours} /></> : null
  const days = m[1].trim()
  return <>{days ? <>בימים <span style={{ whiteSpace: 'nowrap' }}>{days}</span> </> : null}בין <span className="hv-ltr hv-num">{m[2]}</span> ל-<span className="hv-ltr hv-num">{m[3]}</span></>
}

function MiniVoucher({ s }: { s: VoucherState }) {
  const c = s.center
  return (
    <div className="hv-vch" role="img" aria-label="תצוגה מקדימה של שובר חלוקת החגים">
      <div className="f1" />
      <div className="f2">
        <span className="bsd">בס&quot;ד</span>
        <div className="band">חלוקת חגים</div>
        <div className="org">היכל החתם סופר</div>
        <div className="sub">{s.distributionName}</div>
        <div className="fam">{s.familyName.startsWith('משפחת') ? s.familyName : `משפחת ${s.familyName}`}</div>
        <div className="ccard">
          <div className="ct">מוקד האיסוף שלכם</div>
          <div className="cn">{c?.label}</div>
          {c?.address ? <div className="cd">כתובת: {c.address}</div> : null}
          {c?.hours ? <div className="cd">ימים ושעות: <Hours hours={c.hours} /></div> : null}
          <div className="co">האיסוף אך ורק במוקד זה — לא ניתן לאסוף במוקד אחר</div>
        </div>
        <div className="al">חובה להדפיס שובר זה ולהציגו במוקד איסוף הכרטיס. ללא השובר לא תוכלו לאסוף את הכרטיס!</div>
        <div className="al cu"><b>בשום אופן אין לבוא בימים ושעות אחרות!</b>בסיום ימי החלוקה יבוטלו הכרטיסים שלא נאספו.</div>
        <div className="act"><b>הפעלת הכרטיס — חובה לפני השימוש</b>ההפעלה רק מהמספרים הרשומים בתיק, לפי ההוראות שיימסרו במוקד.</div>
        <div className="foot">בברכת חג כשר ושמח · איגוד הצאצאים היכל החתם סופר</div>
      </div>
    </div>
  )
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

export default function HolidayVoucherCard({ onPickCenter }: { onPickCenter?: () => void }) {
  const [s, setS] = useState<VoucherState | null>(null)
  const [open, setOpen] = useState(false)
  // 🔴 06.12: חלונית צד שקופצת בכל כניסה — "ממתין לכם שובר" / "כבר הפעלתם את הכרטיס".
  const [side, setSide] = useState(false)

  useEffect(() => {
    let alive = true
    void fetch(API, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: VoucherState | null) => {
        if (!alive || !d) return
        setS(d)
        if (d.state === 'released' || d.cardLinked) setSide(true)
        // קופצת בכל כניסה עד שהמשפחה הדפיסה — ולא למי שכבר הפעיל כרטיס (כבר היה במוקד).
        if (d.state === 'released' && !d.printed && !d.cardLinked) setOpen(true)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!s || s.state === 'none') return null

  const c = s.center
  const printVoucher = () => {
    window.open(PDF_URL, '_blank', 'noopener')
    setS(p => (p ? { ...p, printed: true } : p))
    void fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'printed' }),
    }).catch(() => {})
  }

  return (
    <>
      <style>{CSS}</style>
      {side && !open && (
        <aside className={`hv-side-note ${s.cardLinked ? 'ok' : ''}`} role="status" aria-live="polite">
          <button type="button" className="hv-x" onClick={() => setSide(false)} aria-label="סגירה">×</button>
          {s.cardLinked ? (
            <>
              <b>✓ הכרטיס שלכם פעיל</b>
              <p>המערכת מזהה שכבר הפעלתם את הכרטיס שלכם ב{s.distributionName}. אין צורך בפעולה נוספת. חג שמח!</p>
            </>
          ) : (
            <>
              <b>שימו לב! ממתין לכם שובר ל{s.distributionName}</b>
              <p>הדפיסו אותו והביאו למוקד {c?.label}. ללא שובר מודפס לא יינתן הכרטיס.</p>
              <button type="button" className="hv-btn hv-em" onClick={() => { setSide(false); setOpen(true) }}>הצגת השובר</button>
            </>
          )}
        </aside>
      )}
      {s.state === 'released' && (
        <section className="hv-card" aria-label="שובר חלוקת החגים">
          <span className="ic"><Icon><path d="M6 9V2h12v7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></Icon></span>
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>השובר שלכם מוכן להדפסה</h4>
            <p>{c?.label}{c?.hours ? <> · <Hours hours={c.hours} /></> : null}</p>
          </div>
          <button type="button" className="hv-btn hv-em" onClick={() => setOpen(true)}>הצגת השובר</button>
        </section>
      )}
      {s.state === 'pending' && (
        <section className="hv-card" aria-label="שובר חלוקת החגים">
          <span className="ic"><Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon></span>
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>נרשמתם למוקד {c?.label}</h4>
            <p>השובר יישלח למייל שלכם ויופיע כאן בימים הקרובים.</p>
          </div>
        </section>
      )}
      {s.state === 'no_center' && (
        <section className="hv-card" aria-label="שובר חלוקת החגים">
          <span className="ic warn"><Icon><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="10" r="2.5" /></Icon></span>
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>עוד לא בחרתם מוקד איסוף</h4>
            <p>בלי מוקד אין שובר. בחרו מוקד, והשובר יופיע כאן כשיישלח.</p>
          </div>
          {onPickCenter && <button type="button" className="hv-btn hv-ink" onClick={onPickCenter}>בחירת מוקד</button>}
        </section>
      )}

      {open && s.state === 'released' && (
        <div className="hv-scrim" onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="hv-modal" role="dialog" aria-modal="true" aria-labelledby="hv-h">
            <button type="button" className="hv-x" onClick={() => setOpen(false)} aria-label="סגירה">×</button>
            <div className="hv-in">
              <div className="hv-paper"><MiniVoucher s={s} /></div>
              <div className="hv-side">
                <span className="k">{s.distributionName}</span>
                <h3 id="hv-h">זה השובר שלכם. הדפיסו אותו.</h3>
                <p>מביאים את הדף המודפס למוקד {c?.label}{c?.hours ? <>, <HoursSentence hours={c.hours} /></> : null}.</p>
                <div className="hv-must">בלי שובר מודפס לא מקבלים את הכרטיס.</div>
                <div className="hv-acts">
                  <button type="button" className="hv-btn hv-em" onClick={printVoucher}>הדפסת השובר</button>
                  <a className="hv-btn hv-gh" href={PDF_URL} download="holiday-voucher.pdf">שמירה כקובץ PDF</a>
                </div>
                {s.email ? <p className="hv-mailed">נשלח גם למייל <b className="hv-ltr">{s.email}</b></p> : null}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// העיצוב מועתק מהמוקאפ (כיוון א׳), עם קידומת hv- כדי לא להתנגש בשאר האזור האישי.
const CSS = `
.hv-card,.hv-scrim{--hv-ink:#17162B;--hv-mut:#5D6170;--hv-line:#E3E0D6;--hv-bg:#F4F2EC;--hv-em:#0E5242;--hv-em50:#E7F4EF;--hv-cu:#B47137;--hv-cu50:#FCF2E8;--hv-parch:#FEFCF9;--hv-bord:#8C2F39;--hv-bord50:#F9ECEC;--hv-amb:#93590A;--hv-amb50:#FDF2DE}
.hv-ltr{direction:ltr;unicode-bidi:isolate;display:inline-block}
.hv-num{font-variant-numeric:tabular-nums}
.hv-btn{border:0;border-radius:12px;min-height:44px;padding:10px 18px;font:inherit;font-weight:700;font-size:15px;display:inline-flex;align-items:center;gap:8px;justify-content:center;cursor:pointer;text-decoration:none;transition:transform .15s,background .18s}
.hv-btn:active{transform:scale(.98)}
.hv-btn:focus-visible,.hv-x:focus-visible{outline:2px solid #17153B;outline-offset:2px}
.hv-em{background:var(--hv-em);color:#fff}.hv-em:hover{background:#0A3F33}
.hv-ink{background:var(--hv-ink);color:#fff}
.hv-gh{background:transparent;color:var(--hv-ink);border:1px solid var(--hv-line)}.hv-gh:hover{background:var(--hv-bg)}
.hv-card{display:grid;grid-template-columns:auto 1fr auto;gap:16px;align-items:center;background:#fff;border:1px solid var(--hv-line);border-radius:18px;padding:24px;margin-bottom:16px;color:var(--hv-ink)}
.hv-card .ic{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:var(--hv-em50);color:var(--hv-em)}
.hv-card .ic.warn{background:var(--hv-amb50);color:var(--hv-amb)}
.hv-card h4{font-size:19px;font-weight:700;line-height:1.3;margin:0}
.hv-card p{color:var(--hv-mut);font-size:13.5px;margin:0}
.hv-eyebrow{font-size:12px;font-weight:700;color:var(--hv-mut);letter-spacing:.04em}
.hv-scrim{position:fixed;inset:0;z-index:1000;background:rgba(23,22,43,.42);display:grid;place-items:center;padding:32px 16px;overflow:auto}
.hv-modal{background:#fff;border-radius:18px;box-shadow:0 1px 0 rgba(255,255,255,.6) inset,0 30px 80px -20px rgba(23,22,43,.45);width:100%;max-width:880px;position:relative;animation:hv-pop .26s cubic-bezier(.2,.7,.2,1);color:var(--hv-ink)}
@keyframes hv-pop{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}
.hv-x{position:absolute;inset-block-start:12px;inset-inline-end:12px;width:40px;height:40px;border-radius:10px;border:0;background:transparent;color:var(--hv-mut);font-size:22px;line-height:1;z-index:3;cursor:pointer}
.hv-x:hover{background:var(--hv-bg);color:var(--hv-ink)}
.hv-in{display:grid;grid-template-columns:minmax(0,400px) 1fr;gap:32px;padding:32px}
.hv-paper{background:#E9E6DD;border-radius:12px;padding:24px}
.hv-side{display:flex;flex-direction:column;gap:16px;padding-top:24px}
.hv-side .k{font-size:12px;color:var(--hv-em);font-weight:700;letter-spacing:.04em}
.hv-side h3{font-size:38px;font-weight:900;line-height:1.05;letter-spacing:-.02em;text-wrap:balance;margin:0}
.hv-side p{color:var(--hv-mut);margin:0;font-size:15px;line-height:1.55}
.hv-acts{display:grid;gap:8px;margin-top:8px}
.hv-acts .hv-em{min-height:56px;font-size:19px}
.hv-must{border-inline-start:3px solid var(--hv-bord);padding:8px 12px;background:var(--hv-bord50);font-size:13.5px;font-weight:500;color:var(--hv-bord)}
.hv-side .hv-mailed{margin-top:auto;border-top:1px solid var(--hv-line);padding-top:12px;font-size:13.5px}
.hv-mailed b{color:var(--hv-ink);font-weight:500}
.hv-vch{container-type:inline-size;background:var(--hv-parch);aspect-ratio:210/297;width:100%;position:relative;box-shadow:0 1px 2px rgba(0,0,0,.06),0 8px 24px -10px rgba(0,0,0,.18)}
.hv-vch .f1{position:absolute;inset:2.4cqw;border:.5cqw dashed var(--hv-cu)}
.hv-vch .f2{position:absolute;inset:3.6cqw;border:.15cqw solid var(--hv-em);display:flex;flex-direction:column}
.hv-vch .bsd{position:absolute;inset-block-start:1.2cqw;inset-inline-start:1.6cqw;font-size:1.7cqw;color:var(--hv-mut)}
.hv-vch .band{background:var(--hv-em);color:#fff;height:11cqw;display:grid;place-items:center;font-weight:900;font-size:7.4cqw;letter-spacing:-.01em;margin-top:2.4cqw}
.hv-vch .org{text-align:center;color:var(--hv-em);font-size:2.1cqw;font-weight:700;margin-top:1.6cqw}
.hv-vch .sub{text-align:center;color:var(--hv-cu);font-size:2cqw;margin-top:.6cqw}
.hv-vch .fam{text-align:center;font-size:4cqw;font-weight:900;margin-top:2.6cqw}
.hv-vch .ccard{margin:2.6cqw 4cqw 0;border:.7cqw solid var(--hv-em);background:var(--hv-em50)}
.hv-vch .ccard .ct{background:var(--hv-em);color:#fff;font-size:2cqw;font-weight:700;padding:.8cqw 2cqw}
.hv-vch .ccard .cn{font-size:4.2cqw;font-weight:900;padding:1.4cqw 2cqw 0;line-height:1.2}
.hv-vch .ccard .cd{font-size:2cqw;padding:.6cqw 2cqw 0;color:var(--hv-ink)}
.hv-vch .ccard .co{font-size:1.9cqw;font-weight:700;color:var(--hv-bord);padding:1cqw 2cqw 1.4cqw}
.hv-vch .al{margin:2cqw 4cqw 0;border:.4cqw solid var(--hv-ink);padding:1.2cqw 2cqw;font-size:1.9cqw;font-weight:700;text-align:center;line-height:1.45}
.hv-vch .al.cu{border-color:var(--hv-cu);background:var(--hv-cu50);font-weight:500}
.hv-vch .al.cu b{display:block;font-weight:900;font-size:2.2cqw}
.hv-vch .act{margin:2cqw 4cqw 0;font-size:1.8cqw;line-height:1.5}
.hv-vch .act b{display:block;color:var(--hv-em);font-size:2cqw}
.hv-vch .foot{margin-top:auto;text-align:center;font-size:1.7cqw;color:var(--hv-mut);padding-bottom:2cqw}
@media (max-width:900px){
  .hv-in{grid-template-columns:1fr;gap:16px;padding:24px;padding-top:64px}
  .hv-side{padding-top:0;order:-1}
  .hv-paper{padding:12px}
}
@media (max-width:560px){
  .hv-scrim{padding:12px 8px;align-items:start}
  .hv-side h3{font-size:30px}
  .hv-paper{max-width:300px;margin:0 auto;width:100%}
  .hv-card{grid-template-columns:auto 1fr;padding:16px}
  .hv-card .hv-btn{grid-column:1/-1}
}
@media (prefers-reduced-motion:reduce){.hv-modal{animation:none}.hv-btn{transition:none}}
/* 06.12 — חלונית הצד בכניסה */
.hv-side-note{--hv-ink:#17162B;--hv-mut:#5D6170;--hv-em:#0E5242;--hv-bg:#F4F2EC;position:fixed;z-index:999;inset-block-end:24px;inset-inline-start:24px;max-width:340px;background:#fff;border:2px solid #B47137;border-radius:16px;box-shadow:0 20px 50px -18px rgba(23,22,43,.45);padding:18px 18px 16px;color:var(--hv-ink);display:flex;flex-direction:column;gap:8px;animation:hv-pop .3s cubic-bezier(.2,.7,.2,1)}
.hv-side-note.ok{border-color:#0E5242}
.hv-side-note b{font-size:17px;font-weight:900;line-height:1.3;padding-inline-end:28px}
.hv-side-note.ok b{color:#0E5242}
.hv-side-note p{margin:0;color:var(--hv-mut);font-size:14px;line-height:1.5}
.hv-side-note .hv-x{inset-block-start:6px;inset-inline-end:6px;width:34px;height:34px;font-size:20px}
@media (max-width:560px){.hv-side-note{inset-inline:12px;inset-block-end:12px;max-width:none}}
@media (prefers-reduced-motion:reduce){.hv-side-note{animation:none}}
`
