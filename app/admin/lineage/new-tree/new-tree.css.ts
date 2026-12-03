// עיצוב לשונית "עץ הדורות החדש" — מועתק מהמוקאפ שאושר ("ב׳ · העץ", mockup-lineage-approve-up.html, 30.11).
// ממוקד תחת .nt כדי לא להשפיע על שאר המסכים. body של המוקאפ = .nt.
// ההבדלים היחידים: חיפוש אדם ותיבת החסימה (אין להם מקבילה במוקאפ), ובלי hqbar (כלי של המוקאפ בלבד).
export const NEW_TREE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Assistant:wght@400;600;800&family=Frank+Ruhl+Libre:wght@500;700;900&display=swap');
.nt{
  --bg:#f4f0e7;--card:#fbf9f3;--ink:#1d1b17;--mut:#6b665a;--line:#ddd6c5;
  --ok:#2c7a4b;--ok-bg:#dcecdf;--wait:#b9a76f;--wait-bg:#efe8d3;--acc:#7a2e2e;
  --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;
  --r:10px;--t0:13px;--t1:15px;--t2:19px;--t3:24px;--t4:32px;--t5:44px;
  margin:0;background:var(--bg);color:var(--ink);font-family:Assistant,sans-serif;font-size:var(--t1);line-height:1.55;min-height:100vh;direction:rtl
}
.nt *{box-sizing:border-box}
.nt button{font:inherit;cursor:pointer;color:inherit}
.nt .num{font-variant-numeric:tabular-nums}
.nt bdi{unicode-bidi:isolate}
.nt .wrap{max-width:1280px;margin:0 auto;padding:var(--s5)}
.nt h1{font:900 var(--t4)/1.15 'Frank Ruhl Libre',serif;margin:0 0 var(--s4);text-wrap:balance}
.nt .card{background:var(--card);border:1px solid var(--line);border-radius:var(--r)}
.nt .back{display:inline-block;margin-bottom:var(--s3);font-size:var(--t0);color:var(--acc);font-weight:700;text-decoration:none}

/* ---- הכלל ---- */
.nt .rule{display:grid;grid-template-columns:1fr 1fr;margin-bottom:var(--s5);overflow:hidden}
.nt .rule>div{padding:var(--s4) var(--s5);display:grid;grid-template-columns:44px 1fr;gap:var(--s3);align-items:center}
.nt .rule>div+div{border-inline-start:1px solid var(--line)}
.nt .rule .ar{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font:900 24px/1 Assistant}
.nt .rule .up .ar{background:var(--ok);color:#fff}
.nt .rule .down .ar{background:var(--wait-bg);color:var(--mut);position:relative}
.nt .rule .down .ar::after{content:"";position:absolute;width:30px;height:2px;background:var(--acc);transform:rotate(-45deg)}
.nt .rule b{display:block;font:700 var(--t2)/1.25 'Frank Ruhl Libre',serif}
.nt .rule span{color:var(--mut);font-size:var(--t0)}

.nt .grid{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:var(--s5);align-items:start}
.nt .lbl{font-size:var(--t0);color:var(--mut);font-weight:600;letter-spacing:.02em;margin:0 0 var(--s3)}

/* ---- חיפוש אדם (אין במוקאפ: בלעדיו אי אפשר להגיע לאדם בעץ של 11 אלף נפשות) ---- */
.nt .find{margin-bottom:var(--s4);position:relative}
.nt .find input{width:100%;min-height:44px;border:1px solid var(--line);background:#fff;border-radius:8px;padding:8px 14px;font:inherit;color:var(--ink)}
.nt .hits{position:absolute;inset-inline:0;top:100%;z-index:5;margin-top:4px;background:#fff;border:1px solid var(--line);border-radius:8px;max-height:320px;overflow:auto}
.nt .hits button{display:flex;gap:var(--s2);align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:8px 14px;border:0;border-top:1px solid var(--line);background:none;text-align:start}
.nt .hits button:first-child{border-top:0}
.nt .hits button:hover{background:#f1ecdf}
.nt .hits small{color:var(--acc);font-weight:700;white-space:nowrap}

/* ---- סולם הדורות ---- */
.nt .ladder{padding:var(--s4) var(--s5)}
.nt .lad{display:grid;grid-template-columns:56px 1fr 88px;gap:var(--s3);align-items:center;padding:6px 0;border-top:1px solid var(--line)}
.nt .lad:first-of-type{border-top:0}
.nt .lad .g{font:700 var(--t1)/1 'Frank Ruhl Libre',serif;color:var(--acc)}
.nt .lad .n{text-align:end;font-size:var(--t0);direction:ltr}
.nt .lad .n b{font-size:var(--t1)}
.nt .lad.hit{background:#eef5ef}
.nt .bar{height:8px;border-radius:4px;background:var(--wait-bg);overflow:hidden}
.nt .bar i{display:block;height:100%;background:var(--ok);transition:width .5s ease-out}

/* ---- פאנל פעולה ---- */
.nt .act{padding:var(--s5);position:sticky;top:64px}
.nt .act h2{font:900 var(--t3)/1.2 'Frank Ruhl Libre',serif;margin:0 0 var(--s1);text-wrap:balance}
.nt .act .gtag{color:var(--acc);font-weight:700;margin-bottom:var(--s4)}
.nt .eff{list-style:none;margin:0 0 var(--s4);padding:0}
.nt .eff li{display:grid;grid-template-columns:28px 1fr;gap:var(--s2);padding:var(--s2) 0;border-top:1px solid var(--line);font-size:var(--t0)}
.nt .eff li:first-child{border-top:0}
.nt .eff .i{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-weight:900;font-size:14px}
.nt .eff .iu{background:var(--ok);color:#fff}.nt .eff .ik{background:var(--ok-bg);color:var(--ok)}.nt .eff .id{background:var(--wait-bg);color:var(--mut)}
.nt .eff b{display:block;font-size:var(--t1)}
.nt .btn{border:1px solid var(--ink);background:transparent;border-radius:8px;padding:12px 18px;min-height:48px;font-weight:800;width:100%}
.nt .btn.main{background:var(--ok);border-color:var(--ok);color:#fff}
.nt .btn.main[disabled]{background:#c9c5b8;border-color:#c9c5b8;cursor:default}
.nt .btn:active:not([disabled]){transform:scale(.98)}
.nt .note{font-size:var(--t0);color:var(--mut);margin:var(--s3) 0 0}
.nt .log{margin-top:var(--s4);border-top:1px solid var(--line);padding-top:var(--s3);font-size:var(--t0)}
.nt .log div{padding:3px 0;color:var(--mut)}
.nt .log u{color:var(--acc);cursor:pointer}
.nt .log .gone{text-decoration:line-through;opacity:.6}
.nt .block{margin:0 0 var(--s4);padding:var(--s3) var(--s4);border:1px solid var(--acc);border-radius:8px;background:#f6e9e6;font-size:var(--t0)}
.nt .block b{display:block;font-size:var(--t1);color:var(--acc)}
.nt .block a{color:var(--acc);font-weight:700}
.nt .err{margin:var(--s3) 0 0;color:var(--acc);font-size:var(--t0);font-weight:700}

/* ---- העץ לפי דורות ---- */
.nt .tree{padding:var(--s5) var(--s4)}
.nt .trow{display:grid;grid-template-columns:72px 1fr;gap:var(--s3);align-items:center;position:relative}
.nt .trow .g{font:900 var(--t2)/1 'Frank Ruhl Libre',serif;color:var(--acc)}
.nt .trow .g small{display:block;font:400 11px/1.4 Assistant;color:var(--mut);margin-top:2px}
.nt .tnodes{display:flex;flex-wrap:wrap;gap:var(--s2);justify-content:center;padding:var(--s2) 0}
.nt .stem{display:grid;grid-template-columns:72px 1fr;gap:var(--s3)}
.nt .stem i{display:block;width:2px;height:22px;margin:0 auto;background:var(--line);position:relative}
.nt .stem i.on{background:var(--ok)}
.nt .stem i.on::after{content:"▲";position:absolute;top:-4px;left:50%;transform:translateX(-50%);color:var(--ok);font-size:10px}
.nt .node{display:flex;gap:var(--s2);align-items:center;border:1px solid var(--line);background:#fff;border-radius:8px;padding:8px 14px;min-height:44px;font-weight:700;text-align:start;transition:opacity .2s,box-shadow .2s}
.nt .node .dot{flex:none;width:12px;height:12px;border-radius:50%;background:var(--wait)}
.nt .node.ok .dot{background:var(--ok)}
.nt .node.up{border-color:var(--ok);box-shadow:0 0 0 2px var(--ok-bg);border-style:dashed}
.nt .node.sel{box-shadow:0 0 0 2px var(--ink);border-style:solid;border-color:var(--ink)}
.nt .node.st-ok{background:var(--ok-bg);border-color:var(--ok);border-width:2px}
.nt .node.st-ok .dot{background:var(--ok)}
.nt .node.st-no{background:#f6dcd7;border-color:#b3261e;border-width:2px}
.nt .node.st-no .dot{background:#b3261e}
.nt .node.st-wait{background:#fff4d6;border-color:#d99a00;border-width:2px}
.nt .node.st-wait .dot{background:#d99a00}
.nt .badges{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;font-weight:600}
.nt .stb{display:inline-block;padding:1px 10px;border-radius:999px;font-size:12px;font-weight:800;line-height:1.6;color:#fff}
.nt .stb.st-ok{background:#1f6b3d}
.nt .stb.st-no{background:#b3261e}
.nt .stb.st-wait{background:#8a5a00}
.nt .stb.st-dup{background:#5b3a8c}
.nt .cnt{display:inline-flex;gap:4px;align-items:center;font-size:12px;color:var(--ink);background:#fff;border:1px solid var(--line);border-radius:999px;padding:1px 8px}
.nt .rejbox{margin-top:var(--s4);padding:var(--s3) var(--s4);border:2px solid #b3261e;border-radius:8px;background:#fdf1ef;display:grid;gap:var(--s2)}
.nt .rejbox textarea{width:100%;border:1px solid var(--line);border-radius:8px;padding:8px 12px;font:inherit;background:#fff}
.nt .btn.reject{margin-top:var(--s3);background:#b3261e;border-color:#b3261e;color:#fff}
.nt .btn.reject[disabled]{background:#d9b3af;border-color:#d9b3af;cursor:default}
.nt .rejbox .btn:not(.reject){margin-top:0}
.nt .dups{margin:0 0 var(--s4);padding:var(--s3) var(--s4);border:2px solid #5b3a8c;border-radius:8px;background:#efe9f7;font-size:var(--t0)}
.nt .dups>b{display:block;color:#5b3a8c;font-size:var(--t1);margin-bottom:var(--s2)}
.nt .dg{padding:var(--s2) 0;border-top:1px solid #d6cbe8}
.nt .dg .btn.merge{margin-top:var(--s2);min-height:40px;padding:6px 12px;background:#5b3a8c;border-color:#5b3a8c;color:#fff}
.nt .node small{display:block;font-weight:600;font-size:11px;color:var(--ok)}
.nt .node.kid{font-weight:600;font-size:var(--t0);padding:6px 10px}
.nt .kidnote{text-align:center;font-size:var(--t0);color:var(--mut);margin-top:var(--s1)}
.nt .kidnote b{color:var(--acc)}
.nt .more{font-size:var(--t0);color:var(--mut);align-self:center}

@keyframes pop{0%{transform:scale(1)}40%{transform:scale(1.04)}100%{transform:scale(1)}}
.nt .just{animation:pop .35s ease-out}

@media(max-width:860px){
  .nt .wrap{padding:var(--s4)}
  .nt h1{font-size:var(--t3)}
  .nt .rule{grid-template-columns:1fr}
  .nt .rule>div+div{border-inline-start:0;border-top:1px solid var(--line)}
  .nt .rule>div{padding:var(--s3) var(--s4)}
  .nt .grid{grid-template-columns:1fr}
  .nt .act{position:static}
  .nt .tree{padding:var(--s3)}
  .nt .trow,.nt .stem{grid-template-columns:48px 1fr}
}
@media(prefers-reduced-motion:reduce){.nt *{transition:none!important;animation:none!important}}
.nt .ctx{position:fixed;z-index:60;min-width:230px;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 32px rgba(20,33,61,.18);padding:6px;display:flex;flex-direction:column;gap:2px}
.nt .ctx-h{padding:6px 10px 8px;border-bottom:1px solid var(--line);margin-bottom:4px;font-weight:800;font-size:14px;display:flex;flex-direction:column}
.nt .ctx-h small{font-weight:500;font-size:12px;color:#64748b}
.nt .ctx button{all:unset;cursor:pointer;padding:9px 10px;border-radius:7px;font-size:14px;font-weight:700;text-align:start}
.nt .ctx button:hover:not(:disabled){background:#f1f5f9}
.nt .ctx button:disabled{opacity:.4;cursor:default}
.nt .ctx .ok{color:#166534}.nt .ctx .no{color:#b91c1c}.nt .ctx .wait{color:#a16207}
.nt .ctx .add{color:#14213D}.nt .ctx .find{color:#0369a1}
.nt .addbox,.nt .cands{border:1px solid #bae6fd;background:#f0f9ff;border-radius:10px;padding:12px;margin:10px 0;display:flex;flex-direction:column;gap:8px}
.nt .addbox input{border:1px solid var(--line);border-radius:8px;padding:9px 10px;font-size:15px;background:#fff}
.nt .addbox .rel{display:flex;gap:6px}
.nt .addbox .rel button{border:1px solid var(--line);background:#fff;border-radius:999px;padding:4px 14px;font-weight:700}
.nt .addbox .rel button.on{background:#14213D;color:#fff;border-color:#14213D}
.nt .addbox .warn,.nt .cands .warn{color:#a16207;font-size:13px;margin:0}
.nt .cands ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto}
.nt .cands li{background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.nt .cands li.green{border-color:#86efac}.nt .cands li.yellow{border-color:#fcd34d}
.nt .cands label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
.nt .cands label input{margin-top:3px;width:16px;height:16px}
.nt .cands label span{display:flex;flex-direction:column;gap:2px;min-width:0}
.nt .cands label a{font-weight:800;color:#14213D}
.nt .cands small{font-size:12px;color:#475569}

/* ---- ילדים: רשימה מסודרת + מיזוג ידני (03.12) ---- */
.nt .kids{display:flex;flex-direction:column;gap:var(--s3);min-width:0}
.nt .kids-h{display:flex;flex-direction:column;gap:2px}
.nt .kids-h b{font:700 var(--t1)/1.3 'Frank Ruhl Libre',serif}
.nt .kids-h span{font-size:12px;color:var(--mut)}
.nt .kclu{border:2px solid #5b3a8c;background:#f4effa;border-radius:10px;padding:var(--s2);display:flex;flex-direction:column;gap:6px}
.nt .kclu-h{display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center;justify-content:space-between;padding:2px 4px 4px}
.nt .kclu-h b{color:#5b3a8c;font-size:var(--t0)}
.nt .kclu-a{display:flex;gap:6px;flex-wrap:wrap}
.nt .kbtn{border:1px solid var(--ink);background:#fff;border-radius:8px;padding:6px 12px;min-height:36px;font-weight:800;font-size:var(--t0)}
.nt .kbtn.main{background:#5b3a8c;border-color:#5b3a8c;color:#fff}
.nt .kbtn[disabled]{opacity:.5;cursor:default}
.nt .krest{display:flex;flex-direction:column;gap:6px}
.nt .krest-h{font-size:12px;color:var(--mut);font-weight:700;margin-top:var(--s1)}
.nt .krow{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:var(--s2);align-items:center;background:#fff;border:1px solid var(--line);border-inline-start-width:5px;border-radius:8px;padding:8px 10px;cursor:pointer;user-select:none;transition:background .12s,box-shadow .12s}
.nt .krow:hover{background:#faf7ef}
.nt .krow:focus-visible{outline:2px solid #5b3a8c;outline-offset:1px}
.nt .krow.st-ok{border-inline-start-color:var(--ok)}
.nt .krow.st-wait{border-inline-start-color:#d99a00}
.nt .krow.st-no{border-inline-start-color:#b3261e;background:#fdf3f1}
.nt .krow.on{background:#ece3f8;box-shadow:0 0 0 2px #5b3a8c}
.nt .kchk{width:22px;height:22px;border:2px solid #8b7fa3;border-radius:5px;display:grid;place-items:center;font-weight:900;font-size:14px;color:#fff;background:#fff}
.nt .krow.on .kchk{background:#5b3a8c;border-color:#5b3a8c}
.nt .kmain{display:flex;flex-direction:column;min-width:0}
.nt .kname{font-weight:700;font-size:var(--t0);overflow-wrap:anywhere}
.nt .kmain .badges{margin-top:2px}
.nt .kopen{border:0;background:none;color:var(--acc);font-weight:800;font-size:12px;padding:6px 4px;white-space:nowrap}
.nt .kopen:hover{text-decoration:underline}
.nt .kbar{position:sticky;bottom:12px;z-index:4;display:flex;flex-wrap:wrap;gap:var(--s2);align-items:center;background:#14213D;color:#fff;border-radius:10px;padding:10px 12px;box-shadow:0 10px 24px rgba(20,33,61,.25)}
.nt .kbar b{margin-inline-end:auto}
.nt .kbar .kbtn{border-color:#fff}
.nt .ctx-sep{height:1px;background:var(--line);margin:4px 0}
.nt .ctx .mrg{color:#5b3a8c}

/* ---- חלון המיזוג — באמצע המסך עם טשטוש ---- */
.nt .mdl-bg{position:fixed;inset:0;z-index:80;background:rgba(20,33,61,.35);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);display:grid;place-items:center;padding:var(--s4)}
.nt .mdl{width:min(620px,100%);max-height:calc(100vh - 32px);overflow-y:auto;background:var(--card);border-radius:14px;padding:var(--s5);box-shadow:0 24px 60px rgba(20,33,61,.3);display:flex;flex-direction:column;gap:var(--s3)}
.nt .mdl h3{margin:0;font:900 var(--t3)/1.2 'Frank Ruhl Libre',serif}
.nt .mdl-list{display:flex;flex-direction:column;gap:6px}
.nt .mdl-row{display:flex;gap:var(--s2);align-items:flex-start;background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer;font-weight:700;font-size:var(--t0)}
.nt .mdl-row.on{border-color:#5b3a8c;box-shadow:0 0 0 2px #5b3a8c;background:#f4effa}
.nt .mdl-row input{margin-top:4px;width:18px;height:18px;flex:none}
.nt .mdl-row span{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere;flex:1}
.nt .mdl-rm{flex:none;border:1px solid var(--line);background:#fff;border-radius:6px;width:30px;height:30px;font-weight:900;color:#b3261e}
.nt .mdl-rm:hover{background:#fdf1ef}
.nt .mdl-name{display:flex;flex-direction:column;gap:4px}
.nt .mdl-name input{border:1px solid var(--line);border-radius:8px;padding:10px 12px;font:inherit;background:#fff;min-height:44px}
.nt .mdl .warn{color:#a16207;font-size:13px;margin:0;font-weight:700}
.nt .mdl-a{display:grid;grid-template-columns:2fr 1fr;gap:var(--s2)}
.nt .mdl-a .btn.main{background:#5b3a8c;border-color:#5b3a8c}
`
