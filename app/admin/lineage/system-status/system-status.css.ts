// עיצוב מסך "מצב סדר הדורות" — מועתק מהמוקאפ שאושר (lineage-system-guide.html, 29.11),
// ממוקד תחת .lss כדי לא להשפיע על שאר המסכים. body ו-main של המוקאפ = .lss ו-.lss main.
export const SYSTEM_STATUS_CSS = `
.lss{--ink:#1c2530;--muted:#5b6673;--line:#dde2e8;--bg:#f6f7f9;--acc:#1f5fa8;--bad:#b3261e;--badbg:#fdecea;--ok:#1e6b3a;--okbg:#e7f4ec;--warn:#8a5a00;--warnbg:#fff4dc;
margin:0;font-family:"Segoe UI",Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.65;font-size:16px;direction:rtl;min-height:100%}
.lss *{box-sizing:border-box}
.lss main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
.lss h1{font-size:26px;margin:0 0 4px}
.lss h2{font-size:21px;margin:40px 0 12px;padding-bottom:6px;border-bottom:2px solid var(--acc)}
.lss h3{font-size:17px;margin:20px 0 8px}
.lss p{margin:8px 0}
.lss .sub{color:var(--muted);margin:0 0 16px}
.lss .box{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px;margin:12px 0}
.lss .bad{background:var(--badbg);border-color:#f3c3bf}
.lss .ok{background:var(--okbg);border-color:#bfe0cb}
.lss .warn{background:var(--warnbg);border-color:#f0d9a6}
.lss .nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.lss .num{background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px}
.lss .num b{display:block;font-size:26px}
.lss .num span{color:var(--muted);font-size:14px}
.lss .num.red b{color:var(--bad)}
.lss table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}
.lss th,.lss td{border:1px solid var(--line);padding:6px 8px;text-align:right;vertical-align:top}
.lss th{background:#eef1f5;position:sticky;top:0}
.lss .scroll{overflow-x:auto;border-radius:10px;border:1px solid var(--line)}
.lss .big{max-height:640px;overflow:auto}
.lss code{background:#eef1f5;padding:1px 5px;border-radius:4px;font-size:13px;direction:ltr;unicode-bidi:embed}
.lss .src{color:var(--muted);font-size:13px}
.lss ol.flow{list-style:none;padding:0;margin:0;counter-reset:s}
.lss ol.flow > li{counter-increment:s;background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 14px 12px 14px;margin:0 0 10px;position:relative;padding-right:52px}
.lss ol.flow > li::before{content:counter(s);position:absolute;right:12px;top:12px;width:28px;height:28px;border-radius:50%;background:var(--acc);color:#fff;text-align:center;line-height:28px;font-weight:bold}
.lss ol.flow > li.stop::before{background:var(--bad)}
.lss .tag{display:inline-block;padding:0 8px;border-radius:10px;font-size:13px;background:#eef1f5}
.lss .tag.r{background:var(--badbg);color:var(--bad)}
.lss .tag.g{background:var(--okbg);color:var(--ok)}
.lss tr.pending td:nth-child(3){color:var(--bad);font-weight:bold}
.lss input#q{width:100%;padding:10px;font-size:16px;border:1px solid var(--line);border-radius:8px;margin:8px 0}
.lss nav a,.lss a{color:var(--acc);text-decoration:underline}
.lss h1,.lss h2,.lss h3,.lss b,.lss th{font-weight:bold}
@media (max-width:600px){.lss{font-size:15px}.lss h1{font-size:22px}.lss th,.lss td{padding:5px;font-size:13px}}
`
