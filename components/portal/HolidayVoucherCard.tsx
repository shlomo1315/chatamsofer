'use client'

import { useEffect, useState, type ReactNode } from 'react'
import type { VoucherState } from '@/lib/holidayVoucherState'

// ─────────────────────────────────────────────────────────────────────────────
// שובר החלוקה באזור האישי — כיוון ב׳ ("הודעה ממוקדת") שאושר במוקאפ 06.12.2026
// (~/Downloads/mockups/portal-voucher-modal.html).
//
//   released  → כרטיס בדף: השובר (מיני, בעיצוב חנוכה) + הדפסה/שמירה,
//               וחלון קטן באמצע עם טשטוש בכל כניסה: "שימו לב! ממתין לכם שובר"
//   cardLinked → כרטיס "הכרטיס שלכם פעיל" + חלון "הכרטיס שלכם פעיל"
//   pending   → כרטיס שקט "השובר יישלח למייל שלכם"
//   no_center → כרטיס "עוד לא בחרתם מוקד" עם כפתור "בחירת מוקד"
//   none      → כלום
// ─────────────────────────────────────────────────────────────────────────────

const PDF_URL = '/api/portal/holiday-voucher-state?pdf=1'
const API = '/api/portal/holiday-voucher-state'

/** השובר בקטן — אותו עיצוב כמו ה-PDF הצבעוני (כחול עמוק וזהב). */
function MiniVoucher({ s }: { s: VoucherState }) {
  const c = s.center
  return (
    <div className="hv-mv" role="img" aria-label="תצוגה מקדימה של השובר">
      <div className="fr" />
      <div className="in">
        <div className="hd">
          <div><small>בס״ד · שובר מענק</small><div className="t">חנוכה</div><small>{s.distributionName}</small></div>
        </div>
        <div className="fam"><small>לכבוד</small>{s.familyName}</div>
        <div className="ctr">{c?.label}</div>
        {c?.address ? <div className="row">כתובת: {c.address}</div> : null}
        {c?.hours ? <div className="row">{c.hours}</div> : null}
        <div className="warn">בשום אופן אין לבוא בימים ושעות אחרות!</div>
      </div>
      {s.amount ? <div className="amt">{s.amount.toLocaleString('he-IL')} ₪</div> : null}
    </div>
  )
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)

export default function HolidayVoucherCard({ onPickCenter }: { onPickCenter?: () => void }) {
  const [s, setS] = useState<VoucherState | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let alive = true
    void fetch(API, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: VoucherState | null) => {
        if (!alive || !d) return
        setS(d)
        // 🔴 קופץ בכל כניסה: ממתין שובר (שוחרר) או "הכרטיס פעיל".
        if (d.state === 'released' || d.cardLinked) setOpen(true)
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
  const toCard = () => {
    setOpen(false)
    document.getElementById('hv-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <>
      <style>{CSS}</style>

      {s.cardLinked ? (
        <section className="hv-card hv-vcard" id="hv-card" aria-label="כרטיס החלוקה">
          {c ? <div className="thumb"><MiniVoucher s={s} /></div> : null}
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>הכרטיס שלכם פעיל</h4>
            <p>המערכת מזהה שכבר הפעלתם את הכרטיס שלכם. אין צורך בפעולה נוספת.</p>
            <div className="hv-acts"><span className="hv-ok">✓ הופעל{s.amount ? ` · ${s.amount.toLocaleString('he-IL')} ₪` : ''}{s.expiry ? ` · בתוקף עד ${s.expiry}` : ''}</span></div>
          </div>
        </section>
      ) : s.state === 'released' ? (
        <section className="hv-card hv-vcard" id="hv-card" aria-label="שובר חלוקת החגים">
          <div className="thumb"><MiniVoucher s={s} /></div>
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>השובר שלכם מוכן להדפסה</h4>
            <p>{c?.label}{c?.hours ? <> · {c.hours}</> : null}</p>
            <div className="hv-must">ללא שובר מודפס לא יינתן הכרטיס.</div>
            <div className="hv-acts">
              <button type="button" className="hv-btn hv-ink" onClick={printVoucher}>🖨 הדפסת השובר</button>
              <a className="hv-btn hv-gh" href={PDF_URL} download="holiday-voucher.pdf">שמירה כ-PDF</a>
            </div>
          </div>
        </section>
      ) : s.state === 'pending' ? (
        <section className="hv-card" aria-label="שובר חלוקת החגים">
          <span className="ic"><Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon></span>
          <div>
            <span className="hv-eyebrow">{s.distributionName}</span>
            <h4>נרשמתם למוקד {c?.label}</h4>
            <p>השובר יישלח למייל שלכם ויופיע כאן בימים הקרובים.</p>
          </div>
        </section>
      ) : (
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

      {open && (s.state === 'released' || s.cardLinked) && (
        <div className="hv-scrim" onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="hv-modal" role="dialog" aria-modal="true" aria-labelledby="hv-h">
            <button type="button" className="hv-x" onClick={() => setOpen(false)} aria-label="סגירה">×</button>
            {s.cardLinked ? (
              <div className="hv-mb">
                <div className="ic ok">✓</div>
                <span className="hv-eyebrow">{s.distributionName}</span>
                <h2 id="hv-h">הכרטיס שלכם פעיל</h2>
                <p>המערכת מזהה שכבר הפעלתם את הכרטיס שלכם.{s.expiry ? <> בתוקף עד {s.expiry}.</> : null} חג שמח!</p>
                <div className="hv-acts"><button type="button" className="hv-btn hv-ink" onClick={() => setOpen(false)}>סגירה</button></div>
              </div>
            ) : (
              <div className="hv-mb">
                <div className="ic">🎟</div>
                <span className="hv-eyebrow">{s.distributionName}</span>
                <h2 id="hv-h">שימו לב! ממתין לכם שובר</h2>
                <p>{c?.label}{c?.hours ? <><br />{c.hours}</> : null}</p>
                <div className="hv-must">ללא שובר מודפס לא יינתן הכרטיס.</div>
                <div className="hv-acts">
                  <button type="button" className="hv-btn hv-gold" onClick={printVoucher}>🖨 הדפסת השובר</button>
                  <button type="button" className="hv-btn hv-gh" onClick={toCard}>צפייה בשובר</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}

// כיוון ב׳ מהמוקאפ, עם קידומת hv- כדי לא להתנגש בשאר האזור האישי.
const CSS = `
.hv-card,.hv-scrim{--hv-ink:#17153B;--hv-mut:#6B6E7B;--hv-line:#E6E2D8;--hv-bg:#F3F1EA;--hv-gold:#C9A24A;--hv-gold50:#FBF4E4;--hv-navy:#112551;--hv-em:#0E5242;--hv-em50:#E7F4EF;--hv-red:#B91C1C;--hv-red50:#FEF2F2}
.hv-btn{border:0;border-radius:12px;min-height:46px;padding:10px 20px;font:inherit;font-weight:800;font-size:15px;display:inline-flex;align-items:center;gap:8px;justify-content:center;cursor:pointer;text-decoration:none;transition:transform .15s}
.hv-btn:active{transform:scale(.98)}
.hv-btn:focus-visible,.hv-x:focus-visible{outline:2px solid #17153B;outline-offset:2px}
/* ⚠️ !important: עיצוב כללי של האזור האישי דרס את צבע הטקסט בכפתור (06.12) */
.hv-ink,.hv-ink:hover,.hv-ink:visited{background:#17153B!important;color:#fff!important}
.hv-gold,.hv-gold:hover,.hv-gold:visited{background:#C9A24A!important;color:#fff!important}
.hv-gh,.hv-gh:visited{background:#fff!important;color:#17153B!important;border:1px solid #E6E2D8!important}.hv-gh:hover{background:#F3F1EA!important}
.hv-card{display:grid;grid-template-columns:auto 1fr auto;gap:16px;align-items:center;background:#fff;border:1px solid var(--hv-line);border-radius:22px;padding:24px;margin-bottom:16px;color:var(--hv-ink)}
.hv-card .ic{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:var(--hv-em50);color:var(--hv-em)}
.hv-card .ic.warn{background:var(--hv-gold50);color:var(--hv-gold)}
.hv-card h4{font-size:22px;font-weight:900;line-height:1.25;margin:4px 0 6px}
.hv-card p{color:var(--hv-mut);font-size:14.5px;line-height:1.6;margin:0}
.hv-vcard{grid-template-columns:150px 1fr}
.hv-eyebrow{font-size:12px;font-weight:800;color:var(--hv-gold);letter-spacing:.04em}
.hv-acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.hv-must{margin-top:12px;border-inline-start:4px solid var(--hv-red);background:var(--hv-red50);color:#7f1d1d;padding:8px 12px;border-radius:8px;font-weight:700;font-size:14px;text-align:right}
.hv-ok{display:inline-flex;align-items:center;gap:6px;background:var(--hv-em50);color:var(--hv-em);font-weight:800;border-radius:999px;padding:6px 12px;font-size:14px}
.hv-mv{container-type:inline-size;aspect-ratio:210/297;width:100%;background:#FFFBF2;border:1px solid #E0CFA0;position:relative;box-shadow:0 10px 30px -14px rgba(0,0,0,.35)}
.hv-mv .fr{position:absolute;inset:2.5cqw;border:.6cqw solid var(--hv-gold)}
.hv-mv .in{position:absolute;inset:6cqw;display:flex;flex-direction:column;gap:2.4cqw;overflow:hidden}
.hv-mv .hd{background:var(--hv-navy);color:#fff;padding:3cqw 4cqw}
.hv-mv .hd .t{font-size:11cqw;font-weight:900;color:#FADB8C;line-height:1}
.hv-mv .hd small{display:block;font-size:2.6cqw;opacity:.9}
.hv-mv .fam{font-size:4.6cqw;font-weight:900;line-height:1.2}.hv-mv .fam small{display:block;font-size:2.4cqw;color:var(--hv-mut);font-weight:500}
.hv-mv .amt{position:absolute;inset-inline-start:6cqw;top:30cqw;border:.6cqw solid var(--hv-ink);background:#FFFBF2;padding:1cqw 2.5cqw;font-weight:900;font-size:5cqw}
.hv-mv .ctr{background:var(--hv-navy);color:#fff;text-align:center;padding:2.4cqw;font-weight:900;font-size:4.4cqw}
.hv-mv .row{border:.4cqw solid var(--hv-ink);border-top:0;padding:1.6cqw 2.4cqw;font-size:2.8cqw;font-weight:700}
.hv-mv .warn{border:.5cqw solid var(--hv-ink);padding:1.6cqw;text-align:center;font-size:2.5cqw;font-weight:800}
.hv-scrim{position:fixed;inset:0;z-index:1000;background:rgba(23,21,59,.35);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);display:grid;place-items:center;padding:24px 14px;overflow:auto}
.hv-modal{background:#fff;border-radius:26px;width:100%;max-width:520px;position:relative;box-shadow:0 40px 90px -30px rgba(23,21,59,.55);animation:hv-pop .28s cubic-bezier(.2,.7,.2,1);color:var(--hv-ink)}
@keyframes hv-pop{from{opacity:0;transform:translateY(12px) scale(.98)}to{opacity:1;transform:none}}
.hv-x{position:absolute;top:14px;inset-inline-start:14px;width:40px;height:40px;border-radius:12px;border:0;background:var(--hv-bg);color:var(--hv-mut);font-size:22px;line-height:1;cursor:pointer}
.hv-mb{padding:36px 34px 30px;text-align:center}
.hv-mb .ic{width:72px;height:72px;border-radius:22px;margin:0 auto 14px;display:grid;place-items:center;font-size:34px;background:var(--hv-gold50);color:var(--hv-gold)}
.hv-mb .ic.ok{background:var(--hv-em50);color:var(--hv-em)}
.hv-mb h2{font-size:30px;font-weight:900;margin:4px 0 10px;line-height:1.15}
.hv-mb p{color:var(--hv-mut);margin:0;font-size:15.5px;line-height:1.6}
.hv-mb .hv-acts{justify-content:center}
@media (max-width:560px){
  .hv-card{grid-template-columns:auto 1fr;padding:16px}
  .hv-card > .hv-btn{grid-column:1/-1}
  .hv-vcard{grid-template-columns:96px 1fr}
  .hv-mb{padding:56px 20px 22px}
  .hv-mb h2{font-size:26px}
}
@media (prefers-reduced-motion:reduce){.hv-modal{animation:none}.hv-btn{transition:none}}
`
