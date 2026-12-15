// עיצוב "עץ הדורות" — כיוון א ("תיק אדם") מהמוקאפ שאושר (docs/mockups/mockup-lineage-tree-v2.html, 03.12).
// מועתק אחד לאחד, ממוקד תחת .lt כדי לא להשפיע על שאר המסכים: body של המוקאפ = .lt,
// body.merging = .lt.merging. לא הועתקו: רצועת המוקאפ, תפריט הצד (קיים במעטפת הניהול)
// וכיוון ב (עמודות). כיוון ג (לוח דור) משמש כתצוגת "כל הדור" מסרגל הדורות, כמו במוקאפ.
export const NEW_TREE_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&display=swap');
.lt{
  --bg:#F4F2EE; --surface:#FCFBF8; --ink:#14213D;
  --ink-70:rgba(20,33,61,.72); --ink-40:rgba(20,33,61,.42); --ink-12:rgba(20,33,61,.12); --ink-06:rgba(20,33,61,.055);
  --accent:#1F5FAD; --accent-30:rgba(31,95,173,.32); --accent-12:rgba(31,95,173,.12); --accent-06:rgba(31,95,173,.06);
  --ok:#2E7048; --ok-bg:rgba(46,112,72,.11); --wait:#B07800; --wait-bg:rgba(176,120,0,.13); --no:#B0352B; --no-bg:rgba(176,53,43,.10);
  --t12:12px; --t13:13px; --t15:15px; --t19:19px; --t24:24px; --t32:32px;
  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s5:24px; --s6:32px; --s7:48px; --s8:64px;
  --r1:10px; --r2:16px;
  --shadow:0 8px 24px -12px rgba(20,33,61,.45);
  --ease-in:cubic-bezier(.22,1,.36,1);
  font-family:Heebo,system-ui,sans-serif;background:var(--bg);color:var(--ink);font-size:var(--t15);line-height:1.5;-webkit-font-smoothing:antialiased;
  direction:rtl;min-height:100vh;padding:var(--s5) var(--s6) 120px;min-width:0
}
.lt *{box-sizing:border-box}
.lt button{font:inherit;color:inherit;cursor:pointer}
.lt bdi{unicode-bidi:isolate}
.lt .num{font-variant-numeric:tabular-nums}
.lt :focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}

.lt .top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,360px);gap:var(--s4) var(--s5);align-items:end;margin-bottom:var(--s5)}
.lt .top h1{margin:0;font-size:var(--t32);font-weight:900;letter-spacing:-.02em;line-height:1.1}
.lt .top p{margin:var(--s1) 0 0;color:var(--ink-70);font-size:var(--t15)}
.lt .quick{margin-top:var(--s2);font-size:var(--t13);color:var(--ink-70)}
.lt .quick a{display:inline-flex;align-items:center;margin-inline-start:var(--s2);color:var(--accent);text-decoration:underline;text-underline-offset:3px;font-size:var(--t13);min-height:32px}
.lt .search{position:relative}
.lt .search input{width:100%;height:44px;border:1px solid var(--ink-12);background:var(--surface);border-radius:999px;padding:0 var(--s4);font:inherit;color:var(--ink)}
.lt .search input:focus{outline:2px solid var(--accent);outline-offset:1px}
.lt .search kbd{position:absolute;inset-inline-end:14px;top:11px;font:600 var(--t12) Heebo;color:var(--ink-40);border:1px solid var(--ink-12);border-radius:6px;padding:0 6px}
.lt .hits{position:absolute;inset-inline:0;top:50px;background:var(--surface);border:1px solid var(--ink-12);border-radius:var(--r1);box-shadow:var(--shadow);z-index:30;overflow:hidden}
.lt .hits button{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s2);width:100%;text-align:start;background:none;border:0;border-bottom:1px solid var(--ink-06);padding:var(--s2) var(--s3);min-height:44px;align-items:center}
.lt .hits button:hover,.lt .hits button.on{background:var(--accent-06)}
.lt .hits small{color:var(--ink-70);font-size:var(--t12)}
.lt .hits .empty{padding:var(--s3);color:var(--ink-70);font-size:var(--t13);border:0;text-align:start}

/* סרגל הדורות */
.lt .gens{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:var(--s1);margin-bottom:var(--s5)}
.lt .gen{background:none;border:1px solid transparent;border-radius:var(--r1);padding:var(--s2) var(--s2) 10px;text-align:start;min-height:56px;display:flex;flex-direction:column;gap:2px;transition:background .25s ease-out,border-color .25s ease-out;min-width:0}
.lt .gen:hover:not(:disabled){background:var(--ink-06)}
.lt .gen .gl{font-size:var(--t12);font-weight:600;color:var(--ink-70);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lt .gen .gn{font-size:var(--t15);font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lt .gen .gb{height:3px;border-radius:2px;background:var(--ink-12);overflow:hidden;margin-top:2px}
.lt .gen .gb i{display:block;height:100%;background:var(--ok);transition:width .6s var(--ease-in)}
.lt .gen .gd{font-size:11px;font-weight:700;color:var(--accent)}
.lt .gen.on{background:var(--surface);border-color:var(--ink-12)}
.lt .gen.here .gl{color:var(--accent)}
.lt .gen:disabled{opacity:.42;cursor:default}

.lt .work{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:var(--s5);align-items:start}
.lt .card{background:var(--surface);border:1px solid var(--ink-12);border-radius:var(--r2);min-width:0}
.lt .lbl{font-size:var(--t12);font-weight:700;color:var(--ink-70);letter-spacing:.01em}

/* שרשרת */
.lt .crumb{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s1);margin-bottom:var(--s4)}
.lt .crumb button{background:none;border:0;padding:var(--s1) var(--s2);border-radius:999px;min-height:32px;font-size:var(--t13);color:var(--ink-70);display:inline-flex;gap:6px;align-items:center;max-width:260px}
.lt .crumb button span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lt .crumb button:hover{background:var(--ink-06);color:var(--ink)}
.lt .crumb button i{font-style:normal;font-size:11px;font-weight:800;color:var(--ink-40)}
.lt .crumb .sep{color:var(--ink-40);font-size:var(--t12)}
.lt .crumb .dt{width:7px;height:7px;border-radius:50%;flex:none}

/* כותרת האדם */
.lt .focus{padding:var(--s5);border-bottom:1px solid var(--ink-12)}
.lt .focus .g{font-size:var(--t13);font-weight:700;color:var(--accent)}
.lt .focus h2{margin:var(--s1) 0 var(--s2);font-size:var(--t24);font-weight:800;line-height:1.25;text-wrap:balance;overflow-wrap:anywhere}
.lt .meta{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s4);align-items:center;font-size:var(--t13);color:var(--ink-70)}
.lt .meta b{color:var(--ink);font-weight:800}

.lt .chip{display:inline-flex;align-items:center;gap:6px;font-size:var(--t12);font-weight:700;border-radius:999px;padding:2px 10px;white-space:nowrap}
.lt .chip::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.lt .c-ok{color:var(--ok);background:var(--ok-bg)} .lt .c-wait{color:var(--wait);background:var(--wait-bg)} .lt .c-no{color:var(--no);background:var(--no-bg)}
/* 🔴 15.12 (שלמה): השם עצמו בצבע הסטטוס, בכל מקום בעץ — ירוק מאושר · כתום ממתין · אדום נדחה */
.lt .t-ok{color:var(--ok)!important} .lt .t-wait{color:var(--wait)!important} .lt .t-no{color:var(--no)!important}
.lt .d-ok{background:var(--ok)} .lt .d-wait{background:var(--wait)} .lt .d-no{background:var(--no)}

/* מקטעים */
.lt .sec{padding:var(--s4) var(--s5) var(--s5)}
.lt .sec+.sec{border-top:1px solid var(--ink-12)}
.lt .sech{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--s2);margin-bottom:var(--s3)}
.lt .sech h3{margin:0;font-size:var(--t15);font-weight:800}
.lt .sech h3 span{color:var(--ink-70);font-weight:500}
.lt .tools{display:flex;gap:var(--s2);flex-wrap:wrap}

/* שורת אדם */
.lt .rows{display:flex;flex-direction:column}
.lt .row{display:grid;grid-template-columns:22px minmax(0,1fr) auto 40px;gap:var(--s3);align-items:center;min-height:52px;padding:6px var(--s2) 6px 0;padding-inline-start:var(--s3);border-radius:var(--r1);cursor:pointer;position:relative;transition:background .25s ease-out,transform .25s ease-out}
.lt .row+.row{box-shadow:0 -1px 0 var(--ink-06)}
.lt .row:hover{background:var(--ink-06)}
.lt .row:active{transform:scale(.99)}
.lt .row .mark{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;justify-self:center}
.lt .row .mark .dot{width:10px;height:10px;border-radius:50%}
.lt .row .nm{min-width:0;display:flex;flex-direction:column}
.lt .row .nm bdi{font-weight:600;overflow-wrap:anywhere;line-height:1.35}
.lt .row .nm small{font-size:var(--t12);color:var(--ink-70)}
.lt .row .nm small b{color:var(--ink);font-weight:700}
.lt .more{width:40px;height:40px;border-radius:50%;border:0;background:none;color:var(--ink-70);font-size:20px;line-height:1;display:grid;place-items:center}
.lt .more:hover{background:var(--ink-12);color:var(--ink)}
.lt .row.sel{background:var(--accent-06)}
.lt .row.sel::before{content:"";position:absolute;inset-inline-start:0;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--accent)}
.lt .row.flash{animation:lt-flash 1.2s var(--ease-in)}
@keyframes lt-flash{0%{background:var(--ok-bg)}100%{background:transparent}}

/* מצב מיזוג */
.lt.merging .row.can .mark{border:2px solid var(--accent-30);background:var(--surface)}
.lt.merging .row.can .mark .dot{display:none}
.lt.merging .row.mk{background:var(--accent-12)}
.lt.merging .row.mk .mark{background:var(--accent);border-color:var(--accent)}
.lt.merging .row.mk .mark::after{content:"✓";color:#fff;font-size:12px;font-weight:900;line-height:1}
.lt.merging .row:not(.can){opacity:.45}

/* הצעת מיזוג */
.lt .sug{border:1px solid var(--accent-30);background:var(--accent-06);border-radius:var(--r2);padding:var(--s3);position:relative}
.lt .sug+.sug{margin-top:var(--s3)}
.lt .sug .sh{display:flex;flex-wrap:wrap;gap:var(--s1) var(--s3);align-items:baseline;padding:0 var(--s2) var(--s2)}
.lt .sug .sh b{font-weight:800}
.lt .sug .sh span{font-size:var(--t13);color:var(--ink-70)}
.lt .sug .sh .lvl{font-size:11px;font-weight:800;border-radius:999px;padding:1px 8px;background:var(--accent);color:#fff}
.lt .sug .sh .lvl.mid{background:var(--accent-12);color:var(--accent)}
.lt .sug .rows{background:var(--surface);border-radius:var(--r1);border:1px solid var(--ink-12);padding:2px}
.lt .sug .acts{display:flex;flex-wrap:wrap;gap:var(--s2);padding:var(--s3) var(--s2) 0}

/* כפתורים */
.lt .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid var(--ink-12);background:var(--surface);font-size:var(--t15);font-weight:600;transition:background .25s ease-out,transform .25s ease-out,border-color .25s ease-out;text-align:center}
.lt .btn:hover{border-color:var(--ink-40)}
.lt .btn:active{transform:scale(.98)}
.lt .btn.pri{background:var(--accent);border-color:var(--accent);color:#fff}
.lt .btn.pri:hover{background:#184E91}
.lt .btn.ok{background:var(--ok);border-color:var(--ok);color:#fff}
.lt .btn.danger{color:var(--no);border-color:rgba(176,53,43,.35)}
.lt .btn.sm{min-height:36px;padding:0 14px;font-size:var(--t13)}
.lt .btn.on{background:var(--accent-12);border-color:var(--accent);color:var(--accent)}
.lt .btn:disabled{opacity:.45;cursor:not-allowed;transform:none}
.lt .btn.wide{width:100%}
.lt .link{background:none;border:0;padding:0;color:var(--accent);text-decoration:underline;text-underline-offset:3px;font-size:var(--t13);font-weight:600;min-height:32px}
.lt .link:disabled{color:var(--ink-40);cursor:not-allowed;text-decoration:none}

.lt .note{font-size:var(--t13);color:var(--ink-70);margin:var(--s2) 0 0}
.lt .empty{padding:var(--s5);text-align:center;color:var(--ink-70);font-size:var(--t13);border:1px dashed var(--ink-12);border-radius:var(--r1)}

/* פאנל הפעולה */
.lt .panel{position:sticky;top:var(--s4);display:flex;flex-direction:column;gap:var(--s4)}
.lt .act{padding:var(--s5)}
.lt .act h2{margin:var(--s1) 0 var(--s2);font-size:var(--t19);font-weight:800;line-height:1.3;overflow-wrap:anywhere}
.lt .eff{list-style:none;margin:var(--s4) 0;padding:0;display:flex;flex-direction:column;gap:var(--s3)}
.lt .eff li{display:grid;grid-template-columns:24px minmax(0,1fr);gap:var(--s2);font-size:var(--t13);color:var(--ink-70)}
.lt .eff li b{display:block;color:var(--ink);font-size:var(--t15);font-weight:700}
.lt .eff .i{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-weight:900;font-size:var(--t13)}
.lt .i.up{background:var(--ok-bg);color:var(--ok)} .lt .i.dn{background:var(--ink-06);color:var(--ink-70)} .lt .i.mg{background:var(--accent-12);color:var(--accent)}
.lt .act .btns{display:flex;flex-direction:column;gap:var(--s2)}
.lt .reason{background:var(--no-bg);color:var(--no);border-radius:var(--r1);padding:var(--s3);font-size:var(--t13);margin-top:var(--s3)}
.lt .ladder{padding:var(--s4) var(--s5)}
.lt .lad{display:grid;grid-template-columns:48px minmax(0,1fr) 64px;gap:var(--s2);align-items:center;font-size:var(--t12);padding:3px 0}
.lt .lad .bar{height:6px;border-radius:3px;background:var(--ink-12);overflow:hidden}
.lt .lad .bar i{display:block;height:100%;background:var(--ok);transition:width .6s var(--ease-in)}
.lt .lad .n{text-align:end;color:var(--ink-70)}
.lt .lad.here{font-weight:800}
.lt .lad.here .n{color:var(--ink)}

/* משפחות שכתבו את השם + יומן (קיימים במערכת, אין להם מקבילה במוקאפ) */
.lt .cands ul{list-style:none;margin:var(--s3) 0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:360px;overflow-y:auto}
.lt .cands li{border:1px solid var(--ink-12);border-radius:var(--r1);padding:var(--s2) var(--s3)}
.lt .cands li.green{border-color:rgba(46,112,72,.45)}.lt .cands li.yellow{border-color:rgba(176,120,0,.45)}
.lt .cands label{display:flex;gap:var(--s2);align-items:flex-start;cursor:pointer}
.lt .cands label input{margin-top:3px;width:16px;height:16px;accent-color:var(--accent)}
.lt .cands label span{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:var(--t13)}
.lt .cands label a{font-weight:700;color:var(--ink);overflow-wrap:anywhere}
.lt .cands small{font-size:var(--t12);color:var(--ink-70)}
.lt .log summary{cursor:pointer;font-size:var(--t12);font-weight:700;color:var(--ink-70);min-height:32px;display:flex;align-items:center}
.lt .log div{font-size:var(--t12);color:var(--ink-70);padding:3px 0}
.lt .log .gone{text-decoration:line-through;opacity:.6}

/* כיוון ג: לוח דור (תצוגת "כל הדור") */
.lt .boardh{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:var(--s3);margin-bottom:var(--s4)}
.lt .boardh h2{margin:0;font-size:var(--t24);font-weight:900;letter-spacing:-.01em}
.lt .boardh p{margin:0;color:var(--ink-70);font-size:var(--t13)}
.lt .board{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:var(--s3)}
.lt .fam.wide{grid-column:1/-1}
.lt .famh{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s2);align-items:center;padding:var(--s3) var(--s4);border-bottom:1px solid var(--ink-12);background:none;border-width:0 0 1px;border-style:solid;border-color:var(--ink-12);width:100%;text-align:start;border-radius:var(--r2) var(--r2) 0 0}
.lt .famh:hover{background:var(--ink-06)}
.lt .famh b{font-weight:800;overflow-wrap:anywhere}
.lt .famh small{display:block;font-size:var(--t12);color:var(--ink-70)}
.lt .fam .body{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:0 var(--s3);padding:var(--s1)}
.lt .more-fams{display:flex;justify-content:center;margin-top:var(--s4)}

/* פס המיזוג הצף (שכבת הזכוכית היחידה) */
.lt .mbar{position:fixed;inset-inline:0;bottom:var(--s4);margin:0 auto;width:min(680px,calc(100% - 24px));background:rgba(252,251,248,.78);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);border:1px solid var(--ink-12);box-shadow:var(--shadow),inset 0 1px 0 rgba(255,255,255,.7);border-radius:var(--r2);padding:var(--s3) var(--s4);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s2) var(--s3);align-items:center;z-index:40;animation:lt-up .5s var(--ease-in)}
.lt .mbar b{font-weight:800}
.lt .mbar p{margin:0;font-size:var(--t12);color:var(--ink-70)}
.lt .mbar .tools{justify-content:flex-end}
@keyframes lt-up{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}

/* תפריט קליק ימני */
.lt .ctx{position:fixed;z-index:60;min-width:248px;max-width:calc(100vw - 16px);background:var(--surface);border:1px solid var(--ink-12);border-radius:var(--r1);box-shadow:var(--shadow);padding:var(--s1);animation:lt-pop .18s ease-out}
.lt .ctx .ch{padding:var(--s2) var(--s3);border-bottom:1px solid var(--ink-06);margin-bottom:2px}
.lt .ctx .ch bdi{display:block;font-weight:800;font-size:var(--t13);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px}
.lt .ctx .ch small{font-size:var(--t12);color:var(--ink-70)}
.lt .ctx button{display:grid;grid-template-columns:20px minmax(0,1fr);gap:var(--s2);align-items:center;width:100%;text-align:start;background:none;border:0;border-radius:8px;min-height:40px;padding:0 var(--s3);font-size:var(--t13);font-weight:600}
.lt .ctx button:hover:not(:disabled){background:var(--ink-06)}
.lt .ctx button:disabled{opacity:.4;cursor:not-allowed}
.lt .ctx button i{font-style:normal;text-align:center;font-weight:900}
.lt .ctx .x-ok i{color:var(--ok)} .lt .ctx .x-no{color:var(--no)} .lt .ctx .x-mg i{color:var(--accent)}
.lt .ctx hr{border:0;border-top:1px solid var(--ink-06);margin:2px 0}
@keyframes lt-pop{from{opacity:0;transform:scale(.97)}to{opacity:1;transform:none}}

/* חלון באמצע עם טשטוש */
.lt .scrim{position:fixed;inset:0;z-index:70;background:rgba(20,33,61,.32);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);display:grid;place-items:center;padding:var(--s3);animation:lt-fade .25s ease-out}
.lt .dlg{background:var(--surface);border-radius:var(--r2);box-shadow:var(--shadow);width:min(600px,100%);max-height:calc(100vh - 24px);overflow-y:auto;padding:var(--s5);animation:lt-pop .3s var(--ease-in)}
.lt .dlg h2{margin:0 0 var(--s1);font-size:var(--t24);font-weight:800;line-height:1.2}
.lt .dlg .sub{margin:0 0 var(--s4);color:var(--ink-70);font-size:var(--t13)}
.lt .opts{display:flex;flex-direction:column;gap:var(--s2);margin-bottom:var(--s4)}
.lt .opt{display:grid;grid-template-columns:22px minmax(0,1fr) 36px;gap:var(--s3);align-items:center;border:1px solid var(--ink-12);border-radius:var(--r1);padding:var(--s2) var(--s2) var(--s2) var(--s3);padding-inline-start:var(--s3);cursor:pointer;transition:border-color .25s ease-out,background .25s ease-out}
.lt .opt:hover{border-color:var(--ink-40)}
.lt .opt.on{border-color:var(--accent);background:var(--accent-06)}
.lt .opt input{width:18px;height:18px;accent-color:var(--accent);margin:0}
.lt .opt bdi{font-weight:600;overflow-wrap:anywhere;display:block;line-height:1.35}
.lt .opt small{font-size:var(--t12);color:var(--ink-70)}
.lt .opt .rm{width:36px;height:36px;border-radius:50%;border:0;background:none;color:var(--ink-70);font-size:18px}
.lt .opt .rm:hover:not(:disabled){background:var(--no-bg);color:var(--no)}
.lt .opt .rm:disabled{opacity:.35;cursor:not-allowed}
.lt .field label{display:block;font-size:var(--t13);font-weight:700;margin-bottom:6px}
.lt .field input,.lt .field textarea{width:100%;border:1px solid var(--ink-40);border-radius:var(--r1);padding:var(--s3);font:inherit;color:var(--ink);background:#fff}
.lt .field textarea{resize:vertical;min-height:84px}
.lt .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:var(--s2)}
.lt .chips button{border:1px dashed var(--accent-30);background:none;border-radius:999px;font-size:var(--t12);color:var(--accent);font-weight:600;min-height:32px;padding:0 12px}
.lt .chips button.on{border-style:solid;border-color:var(--accent);background:var(--accent-12)}
.lt .sum{list-style:none;padding:var(--s3) var(--s4);margin:var(--s4) 0;background:var(--bg);border-radius:var(--r1);display:flex;flex-direction:column;gap:6px;font-size:var(--t13)}
.lt .sum b{font-weight:800}
.lt .dlg .foot{display:flex;flex-wrap:wrap;gap:var(--s2);justify-content:flex-start}
.lt .warn{background:var(--wait-bg);color:var(--wait);border-radius:var(--r1);padding:var(--s2) var(--s3);font-size:var(--t13);margin:0 0 var(--s3)}
.lt .warn .link{color:var(--wait)}

/* הודעה תחתונה */
.lt .toast{position:fixed;inset-inline:0;margin:0 auto;bottom:var(--s4);width:max-content;max-width:calc(100% - 24px);background:var(--ink);color:var(--bg);border-radius:999px;padding:var(--s2) var(--s2) var(--s2) var(--s4);padding-inline-start:var(--s5);display:flex;gap:var(--s3);align-items:center;font-size:var(--t13);font-weight:600;z-index:80;animation:lt-up .4s var(--ease-in)}
.lt.merging .toast{bottom:150px}
.lt .toast button{background:rgba(255,255,255,.14);border:0;color:var(--bg);border-radius:999px;min-height:32px;padding:0 14px;font-weight:700;font-size:var(--t13);flex:none}
.lt .toast.err{background:var(--no)}
@keyframes lt-fade{from{opacity:0}to{opacity:1}}

/* ── טלפון ── */
@media (max-width:1100px){.lt .work{grid-template-columns:minmax(0,1fr)}.lt .panel{position:static}}
@media (max-width:760px){
  .lt{padding:var(--s4) var(--s4) 140px}
  .lt .top{grid-template-columns:minmax(0,1fr)}
  .lt .top h1{font-size:var(--t24)}
  .lt .gens{grid-template-columns:repeat(6,minmax(0,1fr))}
  .lt .gen{min-height:48px;padding:6px}
  .lt .focus{padding:var(--s4)}
  .lt .focus h2{font-size:var(--t19)}
  .lt .sec{padding:var(--s3) var(--s3) var(--s4)}
  .lt .row{grid-template-columns:18px minmax(0,1fr) 40px;padding-inline-start:var(--s2);gap:var(--s2)}
  .lt .row>.chip{display:none}
  .lt .mbar{grid-template-columns:minmax(0,1fr)}
  .lt .mbar .tools{justify-content:stretch}
  .lt .mbar .tools .btn{flex:1}
  .lt .dlg{padding:var(--s4)}
  .lt .dlg h2{font-size:var(--t19)}
  .lt .dlg .foot .btn{flex:1}
  .lt.merging .toast{bottom:190px}
  .lt .ladder{display:none}
}
@media (prefers-reduced-motion:reduce){.lt *,.lt *::before,.lt *::after{animation:none!important;transition:none!important}}
`
