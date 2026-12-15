// עיצוב "עץ הדורות" — מוקאפ v6 שאושר (15.12): פס דורות למעלה, מספר דור בכל שורה,
// "איפה אני" / "מצב העץ" מימין, סרגל פעולות קבוע למטה. בצבעי המערכת.
// הכול תחום תחת .lt כדי לא להשפיע על שאר המסכים. אין text-overflow:ellipsis בשום מקום.
export const NEW_TREE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Heebo:wght@300;400;500;600;700;800;900&display=swap');
.lt{
  --navy:#14213D;--navy-2:#22345E;--navy-h:#1c2b4d;
  --gold:#C0912F;--gold-2:#E2B755;--gold-soft:#F6EDD5;
  --paper:#FFFDF8;--white:#fff;--sand:#FBF8F1;--bg:#F4F2EE;
  --line:#E9E3D6;--line-2:#DCD3C1;--ink:#1B2338;--ink-2:#5E5848;--ink-3:#958C78;
  --ok:#2E7048;--ok-bg:#E6F2EA;--wait:#B07800;--wait-t:#946500;--wait-bg:#FBF1DC;--no:#B0352B;--no-bg:#F8E4E1;--law:#6E3F86;--law-bg:#F1E8F5;
  --r1:10px;--r2:14px;--r3:20px;--ease:cubic-bezier(.22,1,.36,1);
  --sh1:0 1px 2px rgba(20,33,61,.06),0 1px 1px rgba(20,33,61,.04);
  --sh2:0 12px 32px -14px rgba(20,33,61,.35);
  font-family:Heebo,system-ui,sans-serif;background:var(--bg);color:var(--ink);font-size:15px;line-height:1.5;-webkit-font-smoothing:antialiased;
  direction:rtl;min-height:100vh;padding:20px 24px 28px;min-width:0
}
.lt *{box-sizing:border-box;min-width:0}
.lt button,.lt input,.lt textarea,.lt select{font:inherit;color:inherit}
.lt button{cursor:pointer}
.lt :focus-visible{outline:2px solid #1F5FAD;outline-offset:2px}
.lt .num{font-variant-numeric:tabular-nums}
.lt bdi{unicode-bidi:isolate}
.lt kbd{font:700 10.5px Heebo;border:1px solid currentColor;border-radius:5px;padding:0 5px;opacity:.55;line-height:16px}

/* ── כותרת ── */
.lt .top{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:18px}
.lt .top h1{margin:0;font-weight:900;font-size:28px;color:var(--navy);line-height:1;letter-spacing:-.01em}
.lt .top .sp{flex:1}
.lt .search{position:relative;width:min(340px,100%)}
.lt .search input{width:100%;height:42px;border:1px solid var(--line-2);background:var(--white);border-radius:999px;padding:0 16px 0 40px;box-shadow:var(--sh1)}
.lt .search input:focus{outline:none;border-color:var(--navy)}
.lt .search kbd{position:absolute;inset-inline-end:12px;top:12px}
.lt .hits{position:absolute;inset-inline:0;top:48px;background:var(--white);border:1px solid var(--line);border-radius:14px;box-shadow:var(--sh2);z-index:40;max-height:380px;overflow:auto;padding:6px}
.lt .hits button{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:start;border:0;background:none;padding:8px 12px;border-radius:10px;min-height:44px;align-items:center}
.lt .hits button small{color:var(--ink-3);font-size:12px;white-space:nowrap}
.lt .hits button span small{white-space:normal}
.lt .hits button:hover,.lt .hits button.on{background:var(--sand)}
.lt .hits .empty{padding:14px;color:var(--ink-2);border:0;background:none}
.lt .pill{display:flex;align-items:center;gap:10px;height:42px;padding:0 16px 0 6px;background:var(--white);border:1px solid var(--line);border-radius:999px;box-shadow:var(--sh1);font-size:13px;color:var(--ink-2)}
.lt .pill b{color:var(--ink);font-weight:800}
.lt .ring{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;flex:none}
.lt .ring i{width:24px;height:24px;border-radius:50%;background:var(--white)}
.lt .today{display:flex;align-items:center;gap:8px;height:42px;padding:0 14px;border-radius:999px;background:var(--navy);color:#fff;font-size:13px;font-weight:600}
.lt .today b{color:var(--gold-2);font-weight:900;font-size:16px;display:inline-block}
.lt .today b.bump{animation:lt-bump .5s var(--ease)}
@keyframes lt-bump{40%{transform:scale(1.5)}}
.lt .ghost{height:42px;border:1px solid var(--line-2);background:var(--white);border-radius:999px;padding:0 14px;font-size:13px;font-weight:700;color:var(--navy);display:flex;align-items:center;gap:7px}
.lt .ghost i{font-style:normal;background:var(--law-bg);color:var(--law);border-radius:99px;padding:0 7px;font-size:11.5px;font-weight:800}
.lt .ghost[aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}

.lt .work{display:grid;grid-template-columns:300px minmax(0,1fr);gap:20px;align-items:start}

/* ── פאנל הניווט ── */
.lt .nav{position:sticky;top:16px;background:var(--white);border:1px solid var(--line);border-radius:var(--r3);box-shadow:var(--sh1);display:flex;flex-direction:column;max-height:calc(100vh - 32px);overflow:hidden}
.lt .tabs{display:flex;gap:4px;padding:8px;border-bottom:1px solid var(--line)}
.lt .tabs button{flex:1;border:0;background:none;border-radius:10px;min-height:38px;font-weight:700;font-size:13.5px;color:var(--ink-2)}
.lt .tabs button[aria-selected=true]{background:var(--sand);color:var(--navy);box-shadow:inset 0 0 0 1px var(--line)}
.lt .nb{overflow:auto;padding:14px 12px 16px;scrollbar-width:thin}
.lt .cap{font-size:11.5px;font-weight:700;color:var(--ink-3);letter-spacing:.04em;margin:0 6px 8px}
.lt .rt{list-style:none;margin:0;padding:0}
.lt .st{position:relative;display:flex;align-items:center;gap:12px;padding:6px 8px;border-radius:10px;min-height:38px}
.lt .st::after{content:"";position:absolute;right:19px;top:calc(50% + 6px);height:calc(100% - 4px);width:2px;background:var(--ok)}
.lt .st.w::after{background:repeating-linear-gradient(var(--line-2) 0 4px,transparent 4px 8px)}
.lt .st:last-child::after{display:none}
.lt .st .d{position:relative;z-index:1;width:14px;height:14px;margin:0 5px;border-radius:50%;background:var(--white);border:2.5px solid var(--wait);flex:none}
.lt .st.s-ok .d{background:var(--ok);border-color:var(--ok)}
.lt .st.s-no .d{border-color:var(--no)}
.lt .st .t{flex:1;min-width:0}
.lt .st .t b{display:block;font-weight:600;font-size:13.5px;line-height:1.3}
.lt .st .t small{font-size:11px;color:var(--ink-3)}
.lt .st.past{cursor:pointer}.lt .st.past:hover{background:var(--sand)}
.lt .st.me{background:var(--navy);color:#fff;margin:6px 0;padding:10px 8px;box-shadow:var(--sh2)}
.lt .st.me .d{border-color:var(--gold-2);background:var(--navy);box-shadow:0 0 0 4px rgba(226,183,85,.25);animation:lt-pulse 1.8s ease-in-out infinite}
@keyframes lt-pulse{50%{box-shadow:0 0 0 8px rgba(226,183,85,0)}}
.lt .st.me .t b{font-weight:800;font-size:15px;color:#fff}
.lt .st.me .t small{color:var(--gold-2);font-weight:700}
.lt .st.me::after{background:repeating-linear-gradient(var(--line-2) 0 4px,transparent 4px 8px)}
.lt .st.dn{cursor:pointer}.lt .st.dn:hover{background:var(--sand)}
.lt .st.dn .d{width:10px;height:10px;margin:0 7px;border:2px solid var(--line-2)}
.lt .st.dn::after{background:repeating-linear-gradient(var(--line-2) 0 4px,transparent 4px 8px)}
.lt .st .n{font-size:12px;color:var(--ink-2);white-space:nowrap}
.lt .st .n i{font-style:normal;color:var(--wait);font-weight:700}
.lt .gl{display:grid;grid-template-columns:44px 1fr 40px;gap:8px;align-items:center;padding:5px 6px;border-radius:8px;font-size:12.5px;width:100%;border:0;background:none;text-align:start}
.lt button.gl:hover{background:var(--sand)}
.lt .gl.here{background:var(--sand);font-weight:800}
.lt .gl .bar{height:8px;border-radius:9px;background:#EFEAE0;overflow:hidden;display:flex}
.lt .gl .bar i{height:100%;background:var(--ok)}
.lt .gl .bar u{height:100%;background:var(--no);opacity:.7}
.lt .gl .p{text-align:start;color:var(--ink-2);font-size:12px}
.lt .gl small{grid-column:2/-1;margin-top:-4px;font-size:10.5px;color:var(--ink-3)}
.lt .sepl{height:1px;background:var(--line);margin:14px 4px}
.lt .crumbs{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 4px 8px;font-size:12px;color:var(--ink-3)}
.lt .crumbs button{border:0;background:var(--sand);border-radius:7px;padding:2px 8px;font-weight:700;font-size:12px;color:var(--navy)}
.lt .br{display:grid;grid-template-columns:1fr 70px;gap:2px 10px;width:100%;border:0;background:none;text-align:start;padding:8px;border-radius:10px;align-items:center}
.lt .br:hover{background:var(--sand)}
.lt .br b{font-weight:700;font-size:13.5px;line-height:1.3}
.lt .br .c{font-size:11.5px;color:var(--ink-3);text-align:end}
.lt .br .bar{grid-column:1/-1;height:6px;border-radius:9px;background:#EFEAE0;overflow:hidden}
.lt .br .bar i{display:block;height:100%;background:var(--ok)}
.lt .br.mine{background:var(--gold-soft)}
.lt .br.mine b::before{content:"📍 "}
.lt .navlinks{display:flex;flex-direction:column;gap:2px;margin-top:6px}
.lt .navlinks a,.lt .navlinks summary{font-size:12.5px;font-weight:700;color:var(--navy);padding:6px;border-radius:8px;cursor:pointer;text-decoration:none}
.lt .navlinks a:hover,.lt .navlinks summary:hover{background:var(--sand)}
.lt .log div{font-size:12px;color:var(--ink-2);padding:3px 6px}
.lt .log .gone{text-decoration:line-through;opacity:.6}

/* ── הבמה ── */
.lt .col{min-width:0}
.lt .stage{position:relative;background-color:var(--paper);background-image:radial-gradient(rgba(20,33,61,.07) 1px,transparent 1.2px);background-size:20px 20px;border:1px solid var(--line);border-radius:var(--r3);padding:16px 20px 28px;box-shadow:var(--sh1)}
.lt .elev{position:relative;z-index:2;background:var(--white);border:1px solid var(--line);border-radius:16px;padding:14px 18px 10px;margin-bottom:22px;box-shadow:var(--sh1)}
.lt .eh{display:flex;align-items:baseline;gap:8px;margin-bottom:12px;flex-wrap:wrap}
.lt .eh .k{font-size:14px;font-weight:600;color:var(--ink-2)}
.lt .eh .big{font-size:34px;font-weight:900;color:var(--navy);line-height:.9;letter-spacing:-.02em}
.lt .eh .of{font-size:14px;color:var(--ink-3)}
.lt .eh .sp{flex:1}
.lt .eh .zn{align-self:center;font-size:12px;font-weight:700;border-radius:999px;padding:3px 12px;background:var(--sand);border:1px solid var(--line);color:var(--ink-2)}
.lt .eh .zn.add{background:var(--gold-soft);border-color:#E7D3A3;color:#7a5b16}
.lt .steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(var(--gens,12),1fr)}
.lt .steps li{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;padding:4px 0 2px;border-radius:10px}
.lt .steps li.past:hover small,.lt .steps li.fut:hover small{color:var(--navy)}
.lt .steps li::before{content:"";position:absolute;top:19px;inset-inline-start:-50%;width:100%;height:3px;background:repeating-linear-gradient(90deg,var(--line-2) 0 5px,transparent 5px 9px);z-index:0}
.lt .steps li.past::before,.lt .steps li.cur::before{background:var(--ok)}
.lt .steps li:first-child::before{display:none}
.lt .steps .c{position:relative;z-index:1;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:13px;background:var(--white);border:2px solid var(--line-2);color:var(--ink-2);transition:transform .15s var(--ease)}
.lt .steps li:hover .c{transform:scale(1.1)}
.lt .steps li.past .c{background:var(--ok);border-color:var(--ok);color:#fff}
.lt .steps li.past.s-wait .c{background:var(--white);border-color:var(--wait);color:var(--wait)}
.lt .steps li.past.s-no .c{background:var(--no);border-color:var(--no)}
.lt .steps li.cur{cursor:default}
.lt .steps li.cur .c{font-size:14px;font-weight:900;background:var(--navy);border:0;color:#fff;box-shadow:0 0 0 3px var(--gold-2),0 8px 18px -6px rgba(20,33,61,.6);transform:scale(1.28)}
.lt .steps li.cur small{margin-top:7px}
.lt .steps li.cur:hover .c{transform:scale(1.28)}
.lt .steps li.fut .c{border-color:var(--navy-2);color:var(--navy)}
.lt .steps li.none{cursor:default}.lt .steps li.none .c{opacity:.4}
.lt .steps small{font-size:10.5px;line-height:1.25;color:var(--ink-3);text-align:center;max-width:100%;padding:0 3px;margin-top:3px;text-wrap:balance}
.lt .steps li.cur small{color:var(--navy);font-weight:800}
.lt .steps li.fut small{color:var(--ink-2);font-weight:600}
.lt .zones{display:grid;grid-template-columns:repeat(var(--gens,12),1fr);margin-top:6px;font-size:10.5px;font-weight:700;color:var(--ink-3)}
.lt .zones span{position:relative;border-top:1.5px solid var(--line-2);margin:0 8px;padding-top:5px;text-align:center}
.lt .zones span::before,.lt .zones span::after{content:"";position:absolute;top:-6px;width:1.5px;height:6px;background:var(--line-2)}
.lt .zones span::before{right:0}.lt .zones span::after{left:0}
.lt .zones .z2{color:#7a5b16;border-color:#E2C88E}.lt .zones .z2::before,.lt .zones .z2::after{background:#E2C88E}
.lt .zones .z1{grid-column:2/6}.lt .zones .z2{grid-column:6/-1}

.lt .lv{position:relative;z-index:1;display:grid;grid-template-columns:52px minmax(0,1fr);column-gap:16px}
.lt .gn{position:relative;display:flex;flex-direction:column;align-items:center;gap:3px;padding-top:2px}
.lt .gn::after{content:"";position:absolute;top:70px;bottom:-4px;width:2px;background:var(--line-2);inset-inline-start:25px;border-radius:2px}
.lt .lv:last-child .gn::after{display:none}
.lt .gn .gb{width:46px;height:46px;border-radius:14px;display:grid;place-items:center;background:var(--white);border:1.5px solid var(--line-2);font-weight:900;font-size:20px;color:var(--ink-2);line-height:1;box-shadow:var(--sh1)}
.lt .gn small{font-size:10.5px;font-weight:700;color:var(--ink-3)}
.lt .lv.mine .gn .gb{background:var(--navy);color:#fff;border:0;box-shadow:0 0 0 3px var(--gold-2),0 10px 22px -8px rgba(20,33,61,.6);font-size:22px}
.lt .lv.mine .gn small{color:var(--navy)}
.lt svg.ln{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:0}
.lt .lc{min-width:0}
.lt .lh{display:flex;align-items:center;gap:8px;margin:12px 2px 10px;font-size:12.5px;color:var(--ink-3);flex-wrap:wrap}
.lt .lh b{color:var(--ink);font-weight:800;font-size:13.5px}
.lt .lh i{font-style:normal;color:var(--wait);font-weight:700}
.lt .fa{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:30px}
.lt .dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--wait);display:inline-block}
.lt .dot.s-ok{background:var(--ok)}.lt .dot.s-no{background:var(--no)}

.lt .cd{position:relative;background:var(--white);border:1px solid var(--line);border-radius:var(--r2);padding:12px 14px;text-align:start;display:flex;flex-direction:column;gap:2px;cursor:pointer;transition:transform .18s var(--ease),box-shadow .18s,border-color .18s,opacity .2s;box-shadow:var(--sh1);width:100%}
.lt .cd:hover{transform:translateY(-2px);box-shadow:var(--sh2);border-color:var(--line-2)}
.lt .cd .hd{display:flex;align-items:center;gap:7px}
.lt .cd .hd .dot{width:9px;height:9px}
.lt .cd .rel{font-size:11px;font-weight:700;color:var(--ink-3)}
.lt .cd .rel.l{color:var(--law)}
.lt .cd .dp{margin-inline-start:auto;font-size:11px;font-weight:800;color:var(--law);background:var(--law-bg);border-radius:6px;padding:0 6px;border:0}
.lt .cd .nm{font-weight:800;font-size:15px;line-height:1.25;margin-top:2px}
.lt .cd .wf{font-size:12.5px;color:var(--ink-2);line-height:1.35}
.lt .cd .ft{display:flex;gap:10px;margin-top:8px;font-size:12px;color:var(--ink-3);flex-wrap:wrap}
.lt .cd .ft b{color:var(--ink);font-weight:700}
.lt .cd .ft i{font-style:normal;color:var(--wait);font-weight:700}
.lt .cd.s-ok{background:linear-gradient(180deg,#F8FCF9,var(--ok-bg));border-color:#BFDCC9}
.lt .cd.s-ok .nm{color:var(--ok)}.lt .cd.s-wait .nm{color:var(--wait-t)}.lt .cd.s-no .nm{color:var(--no)}
.lt .cd.me .nm{color:#fff}
/* 🔴 15.12 (שלמה): השם בצבע הסטטוס בכל מקום — ירוק מאושר · כתום ממתין · אדום נדחה */
.lt .t-ok{color:var(--ok)}.lt .t-wait{color:var(--wait-t)}.lt .t-no{color:var(--no)}
.lt .gn .gb.s-ok{border-color:var(--ok);color:var(--ok)}.lt .gn .gb.s-wait{border-color:var(--wait);color:var(--wait-t)}.lt .gn .gb.s-no{border-color:var(--no);color:var(--no)}
.lt .cd.s-no{opacity:.55}.lt .cd.s-no .nm{text-decoration:line-through;text-decoration-color:var(--no)}
.lt .cd.dim{opacity:.35}
.lt .cd.mk{box-shadow:0 0 0 2.5px var(--law)}
.lt .cd.flash{animation:lt-flash 1.2s var(--ease)}
@keyframes lt-flash{from{box-shadow:0 0 0 0 rgba(226,183,85,.95)}to{box-shadow:0 0 0 22px rgba(226,183,85,0)}}
.lt .cd.par{width:280px;border:1.5px solid var(--navy)}
.lt .sib{display:flex;align-items:stretch;gap:10px;justify-content:center;margin-bottom:14px}
.lt .nb1{flex:0 1 200px;display:flex;align-items:center}
.lt .nb1 .cd{width:100%}
.lt .nb1.none{border:1.5px dashed var(--line);border-radius:var(--r2);justify-content:center;color:var(--ink-3);font-size:12.5px;min-height:96px;padding:10px;text-align:center}
.lt .nb1 .stk{position:relative;width:100%;isolation:isolate}
.lt .nb1 .stk.more::before{content:"";position:absolute;inset:6px -6px -6px 6px;border:1px solid var(--line);border-radius:var(--r2);background:var(--sand);z-index:-1}
.lt .tray{position:relative;z-index:2;display:flex;flex-wrap:wrap;gap:6px;justify-content:center;align-items:center;margin:0 auto 34px;max-width:860px;background:var(--sand);border:1px solid var(--line);border-radius:14px;padding:8px 10px}
.lt .tray.up{margin:0 auto 12px;width:fit-content;max-width:100%}
.lt .tray button{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--white);border-radius:999px;padding:3px 11px;font-size:12px;font-weight:600;min-height:30px;color:var(--ink-2)}
.lt .tray button:hover{border-color:var(--navy);color:var(--navy)}
.lt .tray button.cur{background:var(--navy);border-color:var(--navy);color:#fff}
.lt .tray button.cur bdi{color:#fff}
.lt .tray button.mk{box-shadow:0 0 0 2px var(--law)}
.lt .tray .n{font-size:11.5px;color:var(--ink-3);align-self:center;margin-inline-end:4px}
.lt .arr{flex:none;align-self:center;width:36px;height:36px;border-radius:50%;border:1px solid var(--line-2);background:var(--white);font-size:18px;color:var(--navy);box-shadow:var(--sh1)}
.lt .arr:disabled{opacity:.25;cursor:default}
.lt .cd.me{flex:0 0 330px;background:var(--navy);color:#fff;border:0;cursor:default;padding:18px 20px;box-shadow:0 0 0 3px var(--gold-2),0 22px 44px -18px rgba(14,24,48,.7);transform:none;animation:lt-in .38s var(--ease)}
@keyframes lt-in{from{opacity:0;transform:translateY(6px) scale(.98)}}
.lt .cd.me .rel{color:#aab3c7}.lt .cd.me .rel.l{color:#d4b1e6}
.lt .cd.me .nm{font-size:22px;line-height:1.15;margin-top:6px}
.lt .cd.me .wf{color:#c3cbdc}
.lt .cd.me .badge{position:absolute;top:-12px;inset-inline-start:18px;background:var(--gold-2);color:#1b130b;font-size:11.5px;font-weight:900;border-radius:999px;padding:2px 12px}
.lt .cd.me .stt{align-self:flex-start;margin-top:10px;font-size:12px;font-weight:800;border-radius:999px;padding:3px 11px;display:inline-flex;gap:6px;align-items:center}
.lt .stt.s-wait{background:rgba(240,194,122,.16);color:#f0c27a}.lt .stt.s-ok{background:rgba(143,211,166,.18);color:#8fd3a6}.lt .stt.s-no{background:rgba(241,153,143,.16);color:#f1998f}
.lt .cd.me .kp{display:grid;grid-template-columns:repeat(4,1fr);margin-top:14px;border-top:1px solid rgba(255,255,255,.12);padding-top:12px}
.lt .cd.me .kp b{display:block;font-weight:900;font-size:19px;line-height:1.1}
.lt .cd.me .kp span{font-size:11px;color:#aab3c7}
.lt .cd.me .warn{margin-top:10px;font-size:12px;color:#f0c27a;background:none;padding:0}
.lt .cd.me .warn.soft{color:#c3cbdc}
.lt .burst{position:absolute;inset:-3px;border-radius:16px;pointer-events:none;animation:lt-burst 1s var(--ease) forwards}
@keyframes lt-burst{from{box-shadow:0 0 0 0 rgba(226,183,85,.95)}to{box-shadow:0 0 0 28px rgba(226,183,85,0)}}
.lt .kids{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.lt .empty{border:1.5px dashed var(--line-2);border-radius:var(--r2);padding:22px;text-align:center;color:var(--ink-2);font-size:14px;background:var(--white)}
.lt .empty .btn{margin-top:10px}

/* ── סרגל הפעולות ── */
.lt .dock{position:sticky;bottom:14px;z-index:50;margin-top:14px;background:rgba(255,255,255,.94);-webkit-backdrop-filter:blur(10px) saturate(1.2);backdrop-filter:blur(10px) saturate(1.2);border:1px solid var(--line);border-radius:18px;padding:8px 10px 10px;box-shadow:0 16px 40px -18px rgba(20,33,61,.45),0 1px 2px rgba(20,33,61,.05)}
.lt .dctx{display:flex;align-items:center;gap:8px;padding:2px 6px 8px;font-size:12.5px;color:var(--ink-3);border-bottom:1px solid var(--line);margin-bottom:8px;flex-wrap:wrap}
.lt .dctx b{color:var(--ink);font-weight:800}
.lt .dctx .why{color:var(--no)}
.lt .dctx .sp{flex:1}
.lt .dctx .keys{display:flex;gap:10px;font-size:11.5px;flex-wrap:wrap}
.lt .dctx .keys kbd{opacity:.8;margin-inline-end:3px;color:var(--ink-2)}
.lt .drow{display:flex;align-items:center;gap:6px}
.lt .drow .sp{flex:1}
.lt .db{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:44px;padding:0 14px;border-radius:12px;border:1px solid transparent;background:none;font-weight:700;font-size:14px;color:var(--ink);white-space:nowrap;transition:background .15s,transform .1s,border-color .15s}
.lt .db svg{width:18px;height:18px;flex:none}
.lt .db:hover:not(:disabled){background:var(--sand);border-color:var(--line)}
.lt .db:active:not(:disabled){transform:scale(.97)}
.lt .db:disabled{opacity:.35;cursor:not-allowed}
.lt .db.ok{background:var(--gold-2);color:#1b130b;font-weight:900;padding:0 20px;box-shadow:0 6px 14px -8px rgba(160,110,20,.8)}
.lt .db.ok:hover:not(:disabled){background:#d9aa45;border-color:transparent}
.lt .db.ok small{font-weight:700;font-size:12px;opacity:.75}
.lt .db.no{color:var(--no)}.lt .db.mg svg{color:var(--law)}
.lt .db.nx{background:var(--navy);color:#fff;padding:0 18px}
.lt .db.nx:hover:not(:disabled){background:var(--navy-2);border-color:transparent}
.lt .dsep{width:1px;height:28px;background:var(--line);margin:0 4px}
.lt .sw{white-space:nowrap;display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--ink-2);cursor:pointer;user-select:none;padding:0 6px;height:44px;position:relative}
.lt .sw input{position:absolute;opacity:0;pointer-events:none}
.lt .sw .tr{width:36px;height:20px;border-radius:99px;background:var(--line-2);position:relative;transition:background .2s}
.lt .sw .tr::after{content:"";position:absolute;top:2px;right:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .2s var(--ease)}
.lt .sw input:checked+.tr{background:var(--navy)}
.lt .sw input:checked+.tr::after{transform:translateX(-16px)}
.lt .sw input:focus-visible+.tr{outline:2px solid #1F5FAD;outline-offset:2px}

/* ── מצב מיזוג ── */
.lt .mbar{position:sticky;bottom:120px;z-index:51;margin:14px auto 0;width:fit-content;max-width:100%;background:var(--law);color:#fff;border-radius:14px;padding:8px 10px 8px 16px;display:flex;align-items:center;gap:12px;box-shadow:var(--sh2);font-size:14px;flex-wrap:wrap}
.lt .mbar span{opacity:.85;font-size:12px}
.lt .mbar button{border:0;border-radius:9px;padding:6px 12px;font-weight:800;background:rgba(255,255,255,.16);color:#fff;min-height:36px}
.lt .mbar button:disabled{opacity:.5;cursor:not-allowed}
.lt .mbar .go{background:#fff;color:var(--law)}

/* ── רשימות (דור / כפילויות) ── */
.lt .listv .hd{display:flex;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;align-items:flex-start}
.lt .listv h2{margin:0;font-weight:900;font-size:22px;color:var(--navy)}
.lt .listv .hd p{margin:4px 0 0;color:var(--ink-2);font-size:13px;max-width:680px;line-height:1.6}
.lt .grp{padding:12px 0;border-top:1px solid var(--line)}
.lt .grp h4{margin:0 0 8px;font-weight:600;font-size:13px;color:var(--ink-2)}
.lt .grp h4 button{all:unset;cursor:pointer;color:var(--navy);font-weight:800}
.lt .kc{display:flex;flex-wrap:wrap;gap:6px}
.lt .kc button{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--white);border-radius:99px;padding:4px 12px;font-size:13px;min-height:34px}
.lt .kc button:hover{border-color:var(--navy)}
.lt .filt{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;align-items:center}
.lt .filt select{font-size:13px;padding:0 10px;min-height:36px;border-radius:999px;border:1px solid var(--line-2);background:var(--white)}
.lt .dupg{font-size:12px;color:var(--ink-3);margin:14px 0 6px}

/* הצעת מיזוג + שורת אדם (מסך הכפילויות) */
.lt .sug{border:1px solid #E0CFE8;background:#FBF7FD;border-radius:var(--r2);padding:12px}
.lt .sug .sh{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;padding:0 8px 8px}
.lt .sug .sh b{font-weight:800}
.lt .sug .sh span{font-size:13px;color:var(--ink-2)}
.lt .sug .sh .lvl{font-size:11px;font-weight:800;border-radius:999px;padding:1px 8px;background:var(--law);color:#fff}
.lt .sug .sh .lvl.mid{background:var(--law-bg);color:var(--law)}
.lt .sug .rows{background:var(--white);border-radius:var(--r1);border:1px solid var(--line);padding:2px}
.lt .sug .acts{display:flex;flex-wrap:wrap;gap:8px;padding:12px 8px 0}
.lt .rows{display:flex;flex-direction:column}
.lt .row{display:grid;grid-template-columns:22px minmax(0,1fr) auto 40px;gap:12px;align-items:center;min-height:52px;padding:6px 8px 6px 0;padding-inline-start:12px;border-radius:var(--r1);cursor:pointer;position:relative;transition:background .2s}
.lt .row+.row{box-shadow:0 -1px 0 var(--line)}
.lt .row:hover{background:var(--sand)}
.lt .row .mark{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;justify-self:center}
.lt .row .mark .dot{width:10px;height:10px}
.lt .row .nm{display:flex;flex-direction:column}
.lt .row .nm bdi{font-weight:600;overflow-wrap:anywhere;line-height:1.35}
.lt .row .nm small{font-size:12px;color:var(--ink-2)}
.lt .row .nm small b{color:var(--ink);font-weight:700}
.lt .row.mk{background:var(--law-bg)}
.lt .row.mk .mark{background:var(--law)}
.lt .row.mk .mark .dot{display:none}
.lt .row.mk .mark::after{content:"✓";color:#fff;font-size:12px;font-weight:900;line-height:1}
.lt .row.flash{animation:lt-rowflash 1.2s var(--ease)}
@keyframes lt-rowflash{0%{background:var(--gold-soft)}100%{background:transparent}}
.lt .more{width:40px;height:40px;border-radius:50%;border:0;background:none;color:var(--ink-2);font-size:20px;line-height:1;display:grid;place-items:center}
.lt .more:hover{background:var(--line)}
.lt .chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;border-radius:999px;padding:2px 10px;white-space:nowrap}
.lt .chip::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.lt .c-ok{color:var(--ok);background:var(--ok-bg)}.lt .c-wait{color:var(--wait);background:var(--wait-bg)}.lt .c-no{color:var(--no);background:var(--no-bg)}

/* ── כפתורים ── */
.lt .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--line-2);background:var(--white);border-radius:999px;min-height:40px;padding:0 18px;font-weight:800;color:var(--navy);font-size:13.5px;text-align:center}
.lt .btn:hover:not(:disabled){border-color:var(--navy)}
.lt .btn:active:not(:disabled){transform:scale(.98)}
.lt .btn.pri{background:var(--navy);border-color:var(--navy);color:#fff}
.lt .btn.gold{background:var(--gold-2);border-color:var(--gold-2);color:#1b130b}
.lt .btn.dng{background:var(--no);border-color:var(--no);color:#fff}
.lt .btn.sm{min-height:36px;padding:0 14px;font-size:13px}
.lt .btn.on{background:var(--navy);border-color:var(--navy);color:#fff}
.lt .btn:disabled{opacity:.45;cursor:not-allowed}
.lt .link{background:none;border:0;padding:0;color:var(--navy);text-decoration:underline;text-underline-offset:3px;font-size:13px;font-weight:700;min-height:28px}
.lt .note{font-size:13px;color:var(--ink-2);margin:8px 0 0}
.lt .reason{background:var(--no-bg);color:var(--no);border-radius:var(--r1);padding:12px;font-size:13px}

/* ── תפריט קליק ימני ── */
.lt .ctx{position:fixed;z-index:70;background:var(--white);border:1px solid var(--line);border-radius:14px;box-shadow:var(--sh2);padding:6px;min-width:240px;max-width:calc(100vw - 16px);animation:lt-pop .18s ease-out}
.lt .ctx .ch{padding:8px 12px 10px;border-bottom:1px solid var(--line);margin-bottom:4px}
.lt .ctx .ch bdi{display:block;font-weight:800;color:var(--navy)}
.lt .ctx .ch small{color:var(--ink-3);font-size:12px}
.lt .ctx button{display:flex;gap:10px;align-items:center;width:100%;border:0;background:none;text-align:start;padding:9px 12px;border-radius:9px;min-height:40px;font-weight:600;font-size:14px}
.lt .ctx button i{font-style:normal;width:18px;text-align:center;font-weight:900}
.lt .ctx button:hover:not(:disabled){background:var(--sand)}
.lt .ctx button:disabled{opacity:.35;cursor:not-allowed}
.lt .ctx .x-ok i{color:var(--gold)}.lt .ctx .x-no{color:var(--no)}.lt .ctx .x-mg i{color:var(--law)}
.lt .ctx hr{border:0;border-top:1px solid var(--line);margin:4px 0}
@keyframes lt-pop{from{transform:scale(.96);opacity:0}}

/* ── חלון באמצע עם טשטוש ── */
.lt .scrim{position:fixed;inset:0;z-index:90;background:rgba(14,24,48,.32);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;animation:lt-fade .2s ease-out}
@keyframes lt-fade{from{opacity:0}}
.lt .dlg{background:var(--white);border-radius:var(--r3);width:min(540px,100%);max-height:88vh;overflow:auto;padding:24px 26px;box-shadow:0 30px 80px -20px rgba(14,24,48,.6);animation:lt-pop .26s var(--ease)}
.lt .dlg h2{margin:0 0 6px;font-weight:900;font-size:22px;color:var(--navy);line-height:1.25}
.lt .dlg .sub{margin:6px 0 14px;color:var(--ink-2);font-size:14px}
.lt .opts{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.lt .opt{display:grid;grid-template-columns:22px minmax(0,1fr) 36px;gap:10px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:10px 12px;cursor:pointer}
.lt .opt.on{border-color:var(--navy);background:var(--sand)}
.lt .opt input{width:18px;height:18px;accent-color:var(--navy);margin:0}
.lt .opt bdi{font-weight:600;overflow-wrap:anywhere;display:block;line-height:1.35}
.lt .opt small{display:block;color:var(--ink-3);font-size:12px}
.lt .opt .rm{width:36px;height:36px;border-radius:50%;border:0;background:none;color:var(--ink-2);font-size:18px}
.lt .opt .rm:hover:not(:disabled){background:var(--no-bg);color:var(--no)}
.lt .opt .rm:disabled{opacity:.35;cursor:not-allowed}
.lt .field label{display:block;font-weight:700;font-size:13px;margin:14px 0 6px}
.lt .field input,.lt .field textarea{width:100%;min-height:44px;border-radius:12px;border:1px solid var(--line-2);background:#fff;padding:10px 12px}
.lt .field input:focus,.lt .field textarea:focus{outline:none;border-color:var(--navy)}
.lt .field textarea{min-height:84px;resize:vertical}
.lt .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.lt .chips button{border:1px solid var(--line-2);background:var(--white);border-radius:999px;font-size:12.5px;color:var(--navy);font-weight:700;min-height:34px;padding:0 14px}
.lt .chips button.on{background:var(--navy);border-color:var(--navy);color:#fff}
.lt .sum{list-style:none;padding:12px 14px;margin:14px 0;background:var(--sand);border:1px solid var(--line);border-radius:12px;display:flex;flex-direction:column;gap:6px;font-size:13.5px}
.lt .sum b{font-weight:800}
.lt .dlg .foot{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}
.lt .warn{background:var(--wait-bg);color:#7a5400;border-radius:var(--r1);padding:8px 12px;font-size:13px;margin:0 0 12px}
.lt .cands ul{list-style:none;margin:12px 0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto}
.lt .cands li{border:1px solid var(--line);border-radius:var(--r1);padding:8px 12px}
.lt .cands li.green{border-color:#D7BE7E;background:#FFFBF0}.lt .cands li.yellow{border-color:#E6CF9B}
.lt .cands label{display:flex;gap:8px;align-items:flex-start;cursor:pointer;margin:0;font-weight:400}
.lt .cands label input{margin-top:3px;width:16px;height:16px;accent-color:var(--navy)}
.lt .cands label span{display:flex;flex-direction:column;gap:2px;font-size:13px}
.lt .cands label a{font-weight:700;color:var(--ink);overflow-wrap:anywhere}
.lt .cands small{font-size:12px;color:var(--ink-2)}

/* ── הודעה ── */
.lt .toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:85;background:var(--navy);color:#fff;border-radius:14px;padding:9px 10px 9px 16px;display:flex;align-items:center;gap:12px;box-shadow:var(--sh2);font-weight:600;font-size:14px;max-width:calc(100% - 24px);animation:lt-drop .3s var(--ease)}
@keyframes lt-drop{from{transform:translate(-50%,-12px);opacity:0}}
.lt .toast.err{background:var(--no)}
.lt .toast button{border:0;background:var(--gold-2);color:#1b130b;border-radius:9px;padding:5px 12px;font-weight:800;flex:none}

/* 🔴 15.12 (שלמה): "יותר פרוס" — במסך העץ בלבד משחררים את רוחב המקסימום של מעטפת הניהול (1536px). */
.max-w-screen-2xl:has(.lt){max-width:none}
@media (min-width:1700px){
  .lt .work{grid-template-columns:340px minmax(0,1fr);gap:24px}
  .lt .cd.me{flex-basis:400px}
  .lt .nb1{flex-basis:260px}
  .lt .cd.par{width:340px}
  .lt .kids{grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}
  .lt .tray{max-width:1100px}
}
@media (max-width:1200px){.lt .work{grid-template-columns:260px minmax(0,1fr)}.lt .cd.me{flex-basis:290px}.lt .db{padding:0 10px}.lt .dctx .keys{display:none}}
@media (max-width:960px){
  .lt{padding:14px 14px 24px}
  .lt .work{display:flex;flex-direction:column}
  .lt .nav{position:relative;top:0;max-height:300px;order:2;width:100%}
  .lt .col{order:1;width:100%}
  .lt .dock{bottom:8px;padding:6px}.lt .dctx{display:none}
  .lt .drow{gap:4px}.lt .drow .sp,.lt .dsep,.lt .sw,.lt .db.add,.lt .db.who{display:none}
  .lt .db{flex:1;padding:0 6px;font-size:13px;gap:5px}.lt .db.ok,.lt .db.nx{flex:1.3;padding:0 8px}.lt .db.ok small{display:none}
  .lt .top{gap:8px}.lt .top h1{font-size:24px}.lt .top .sp{display:none}.lt .search{order:5;width:100%}.lt .ghost{order:6;flex:1;justify-content:center}.lt .search kbd{display:none}
  .lt .nb1{flex:1 1 45%}.lt .nb1.none{display:none}
  .lt .lv{grid-template-columns:36px minmax(0,1fr);column-gap:10px}.lt .gn .gb{width:34px;height:34px;font-size:15px;border-radius:10px}.lt .lv.mine .gn .gb{font-size:16px}.lt .gn::after{inset-inline-start:17px;top:56px}
  .lt .stage{padding:12px 12px 24px}.lt .elev{padding:12px 10px 8px}.lt .steps .c{width:24px;height:24px;font-size:11px}.lt .steps li::before{top:11px}.lt .steps li.cur .c{width:26px;height:26px;font-size:12px}.lt .steps small{display:none}.lt .eh .big{font-size:28px}
  .lt .mbar{bottom:76px}
  .lt .sib{flex-wrap:wrap}.lt .cd.me{order:-1;flex:1 1 100%}.lt .arr{display:none}
  .lt .cd.par{width:100%}
  .lt .row{grid-template-columns:18px minmax(0,1fr) 40px;gap:8px;padding-inline-start:8px}.lt .row>.chip{display:none}
  .lt .dlg{padding:18px}.lt .dlg h2{font-size:19px}.lt .dlg .foot .btn{flex:1}
}
/* ── 🗂️ כפתור הכרטסת · כיוון ג: פס "משפחה רשומה" בתחתית הכרטיס (15.12) ── */
.lt .kb{text-decoration:none;flex:none;position:relative;cursor:pointer}
.lt .kb svg{width:14px;height:14px;flex:none}
.lt .kb-c{display:flex;align-items:center;gap:7px;margin:10px -14px -12px;padding:8px 14px;border-top:1px dashed #BFDCC9;border-radius:0 0 var(--r2) var(--r2);background:rgba(46,112,72,.06);color:var(--ok);font-size:12px;font-weight:700;min-height:36px;transition:background .15s}
.lt .kb-c span{white-space:nowrap}
.lt .kb-c .go{margin-inline-start:auto;color:var(--navy);font-weight:800}
.lt .kb-c:hover{background:rgba(46,112,72,.13)}
.lt .kb-c:focus-visible{outline:2px solid var(--navy);outline-offset:-2px}
.lt .cd.me .kb-c{margin:14px -20px -18px;padding:10px 20px;border-top:1px solid rgba(255,255,255,.12);background:rgba(143,211,166,.1);color:#8fd3a6;font-size:13px;cursor:pointer}
.lt .cd.me .kb-c .go{color:var(--gold-2)}
.lt .cd.me .kb-c:hover{background:rgba(143,211,166,.18)}
.lt .tray .cg{display:inline-flex;align-items:center;border:1px solid var(--line);background:var(--white);border-radius:999px;min-height:30px}
.lt .tray .cg .chp{border:0;background:none;min-height:28px}
.lt .tray .cg.cur{background:var(--navy);border-color:var(--navy)}
.lt .tray .cg.cur .chp{background:none;color:#fff}
.lt .tray .cg.cur bdi{color:#fff}
.lt .tray .cg .kb-cc{display:inline-flex;align-items:center;height:20px;padding:0 8px;margin-inline-end:5px;border-radius:999px;background:var(--ok-bg);color:var(--ok);font-size:11px;font-weight:800;white-space:nowrap}
.lt .tray .cg .kb-cc:hover{background:var(--ok);color:#fff}
.lt .tray .cg.cur .kb-cc{background:rgba(143,211,166,.2);color:#8fd3a6}
.lt .dlg.kq{position:relative}
.lt .dlg.kq h2{padding-inline-end:36px;text-wrap:balance}
.lt .dlg.kq .sub b{color:var(--ink);font-weight:800}
.lt .dlg .x{position:absolute;top:16px;inset-inline-end:16px;width:36px;height:36px;border-radius:50%;border:0;background:none;color:var(--ink-2);font-size:20px;line-height:1}
.lt .dlg .x:hover{background:var(--sand)}
.lt .opt.kopt{grid-template-columns:22px minmax(0,1fr)}
.lt .wch{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.lt .wch button{display:flex;flex-direction:column;align-items:flex-start;gap:6px;text-align:start;border:1px solid var(--line-2);background:var(--white);border-radius:var(--r2);padding:14px 16px;min-height:96px;transition:border-color .15s,background .15s,transform .1s}
.lt .wch button:hover{border-color:var(--navy);background:var(--sand)}
.lt .wch button:active{transform:scale(.98)}
.lt .wch button svg{width:22px;height:22px;color:var(--navy)}
.lt .wch button b{font-weight:800;font-size:16px;color:var(--navy);line-height:1.2}
.lt .wch button small{font-size:12.5px;color:var(--ink-2);line-height:1.4}
.lt .wch button.pri{background:var(--navy);border-color:var(--navy)}
.lt .wch button.pri svg,.lt .wch button.pri b{color:#fff}
.lt .wch button.pri small{color:#c3cbdc}
.lt .rem{display:flex;align-items:center;gap:10px;margin-top:16px;padding-top:14px;border-top:1px solid var(--line);font-size:14px;font-weight:600;cursor:pointer;min-height:44px}
.lt .rem input{width:18px;height:18px;accent-color:var(--navy);margin:0}
.lt .rem small{margin-inline-start:auto;font-size:12px;color:var(--ink-3);font-weight:400}
.lt .tip{margin:8px 0 0;font-size:12px;color:var(--ink-3)}
.lt .tip kbd{font:700 11px Heebo;border:1px solid var(--line-2);border-radius:5px;padding:0 5px}
.lt .pref{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--ink-2)}
.lt .pref b{font-weight:800;color:var(--ink)}
.lt .pref button{border:0;background:none;padding:0;color:var(--navy);text-decoration:underline;text-underline-offset:3px;font-weight:700;font-size:13px;min-height:28px}
@media (max-width:600px){.lt .wch{grid-template-columns:1fr}.lt .wch button{min-height:0}.lt .rem small{display:none}.lt .pref{order:7;width:100%;justify-content:center}}
@media (prefers-reduced-motion:reduce){.lt *,.lt *::before,.lt *::after{animation:none!important;transition:none!important}}
`
