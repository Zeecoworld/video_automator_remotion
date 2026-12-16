// Builds a givemotion composition (one HTML page) from the planned, timed scenes. No AI and no network: the same scenes always give the
// same page. It is (1) the starting point the AI director improves and (2) the safe fallback when the AI is out of quota or fails,
// so a video is always produced. Pure functions, so they can be tested without a browser.
export const W = 1080, H = 1920;
export const OV = 0.35; // seconds a scene overlaps the one before it (the hand-over)

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// JSON that is safe inside a <script> tag
const js = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");
const clean = (w) => String(w).toLowerCase().replace(/[^a-z0-9$%]/g, "");

// Looks: tokens for each look. blueprint / synthwave follow givemotion's own "Terminal" and "Neon Night" looks (references/styles.md).
const TOKENS = {
  blueprint: { bg: "#04122b", surface: "#0a1f45", ink: "#f2f7ff", muted: "#9db6d9", accent: "#4dd0ff", accent2: "#ffd54f", bg2: "#0b3a7a" },
  synthwave: { bg: "#0d0620", surface: "#1a0b3a", ink: "#f5f3ff", muted: "#b6a9e0", accent: "#ff3df2", accent2: "#00e5ff", bg2: "#4a0d6e" },
  default: { bg: "#0b0d12", surface: "#151a23", ink: "#f2f4f8", muted: "#9aa3b2", accent: "#5b8cff", accent2: "#38e1c7", bg2: "#1b1f3a" },
};
export const tokensFor = (theme) => {
  const t = TOKENS[theme?.look] || TOKENS.default;
  // the default look keeps the channel's own palette (rotating accent), the technical looks use their fixed tokens
  return theme?.look && theme.look !== "default" ? t : { ...t, accent: theme?.accent || t.accent, bg: theme?.bg1 || t.bg, bg2: theme?.bg2 || t.bg2 };
};

// Largest headline size that keeps the wrapped headline inside its band (about 340 px tall), estimated from glyph widths.
export function headSize(text, maxH = 340) {
  const words = String(text).split(/\s+/).filter(Boolean);
  for (const size of [190, 170, 150, 132, 116, 102, 90, 78]) {
    const cw = size * 0.6, limit = 940 / cw;
    let lines = 1, cur = 0;
    for (const w of words) { const len = w.length + (cur ? 1 : 0); if (cur && cur + len > limit) { lines++; cur = w.length; } else cur += len; }
    if (words.every((w) => w.length <= limit) && lines * size * 1.02 <= maxH) return size;
  }
  return 70;
}

// Words of the headline, with the emphasised ones wrapped so the page can colour them.
function emphasise(text, emphasis) {
  const em = new Set((emphasis || []).map(clean));
  return String(text).split(/\s+/).filter(Boolean).map((w) => `<span class="w${em.has(clean(w)) ? " em" : ""}">${esc(w)}</span>`).join(" ");
}

const CSS = (T, look) => `
  :root { --bg:${T.bg}; --bg2:${T.bg2}; --surface:${T.surface}; --ink:${T.ink}; --muted:${T.muted}; --accent:${T.accent}; --accent2:${T.accent2}; }
  html, body { background: var(--bg); }
  body { color: var(--ink); font-family: Inter, system-ui, sans-serif; overflow: hidden; }
  #bg, #bg * { position: absolute; }
  #bg { inset: 0; background: radial-gradient(ellipse at 50% 35%, var(--bg2), var(--bg) 78%); }
  .grid { inset: -300px; ${look === "blueprint" ? "background-image: linear-gradient(rgba(120,200,255,.10) 2px, transparent 2px), linear-gradient(90deg, rgba(120,200,255,.10) 2px, transparent 2px), linear-gradient(rgba(120,200,255,.24) 3px, transparent 3px), linear-gradient(90deg, rgba(120,200,255,.24) 3px, transparent 3px); background-size: 60px 60px, 60px 60px, 300px 300px, 300px 300px;" : look === "synthwave" ? "top: 1000px; height: 1700px; background-image: linear-gradient(var(--accent) 3px, transparent 3px), linear-gradient(90deg, var(--accent) 3px, transparent 3px); background-size: 110px 110px; transform: perspective(520px) rotateX(64deg); transform-origin: 50% 0; opacity: .5; -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 28%);" : "display:none;"} }
  .sun { left: 270px; top: 460px; width: 540px; height: 540px; opacity: .55; border-radius: 50%; background: linear-gradient(180deg, #ffe066, #ff3d9a); box-shadow: 0 0 140px #ff3d9a; -webkit-mask-image: linear-gradient(180deg,#000 0%,#000 46%,transparent 46%,transparent 51%,#000 51%,#000 63%,transparent 63%,transparent 69%,#000 69%,#000 79%,transparent 79%,transparent 86%,#000 86%); ${look === "synthwave" ? "" : "display:none;"} }
  .glow { width: 1000px; height: 1000px; border-radius: 50%; background: radial-gradient(closest-side, var(--accent), transparent); opacity: .22; filter: blur(30px); }
  .scan { left: 0; right: 0; height: 4px; background: var(--accent); opacity: .28; box-shadow: 0 0 40px 12px var(--accent); ${look === "blueprint" ? "" : "display:none;"} }
  .scene { padding: 0; }
  .head { position: absolute; left: 70px; right: 70px; top: 290px; margin: 0; text-align: center; font-weight: 900; line-height: 1.0; letter-spacing: -0.035em; text-shadow: 0 6px 30px rgba(0,0,0,.45); }
  .head .w { display: inline-block; }
  .head .em, .em { color: var(--accent); }
  .band { position: absolute; left: 90px; right: 90px; top: 640px; height: 500px; }
  .win { position: absolute; left: 0; right: 0; top: 0; border-radius: 30px; background: rgba(8,14,32,.92); border: 2px solid rgba(255,255,255,.18); box-shadow: 0 30px 80px rgba(0,0,0,.5); overflow: hidden; }
  .win .bar { height: 64px; display: flex; align-items: center; gap: 12px; padding: 0 26px; background: rgba(255,255,255,.07); font-size: 28px; color: var(--muted); font-family: "JetBrains Mono", monospace; }
  .win .bar i { width: 16px; height: 16px; border-radius: 50%; display: block; }
  pre.code { margin: 0; padding: 26px 30px; font-family: "JetBrains Mono", monospace; font-size: 34px; line-height: 1.5; min-height: 320px; white-space: pre; }
  .caret { display: inline-block; width: .55em; height: 1.1em; vertical-align: -0.18em; background: var(--accent); }
  .k { color: #ff80ab; } .s { color: #ffd54f; } .n { color: #82b1ff; } .c { color: #6f86b8; font-style: italic; }
  .done { position: absolute; right: 30px; bottom: 24px; padding: 12px 26px; border-radius: 16px; background: var(--accent); color: #04122b; font-weight: 800; font-size: 32px; }
  .bubble { position: absolute; max-width: 700px; padding: 24px 30px; border-radius: 30px; font-size: 40px; line-height: 1.3; }
  .bubble.u { right: 0; top: 10px; background: rgba(255,255,255,.16); }
  .bubble.a { left: 0; top: 190px; background: var(--accent); color: #04122b; font-weight: 700; }
  .node { position: absolute; left: 80px; right: 80px; height: 96px; border-radius: 26px; background: rgba(6,10,26,.86); display: flex; align-items: center; gap: 24px; padding: 0 30px; font-size: 40px; font-weight: 700; }
  .node b { width: 54px; height: 54px; border-radius: 50%; background: var(--accent); color: #04122b; display: grid; place-items: center; font-size: 30px; }
  .node.last { background: var(--accent); color: #04122b; } .node.last b { background: #04122b; color: var(--accent); }
  .card { position: absolute; top: 20px; width: 270px; height: 200px; border-radius: 24px; background: rgba(6,10,26,.86); padding: 24px; font-size: 32px; font-weight: 700; }
  .card u { display: block; text-decoration: none; margin-top: 14px; font-size: 64px; color: var(--accent); }
  .bar2 { position: absolute; bottom: 0; width: 100px; border-radius: 14px 14px 0 0; background: rgba(255,255,255,.3); }
  .steps { position: absolute; left: 70px; right: 70px; top: 640px; display: flex; flex-direction: column; gap: 22px; }
  .step { display: flex; align-items: center; gap: 28px; padding: 26px 32px; border-radius: 28px; background: rgba(6,10,26,.86); border: 2px solid rgba(255,255,255,.14); font-size: 46px; font-weight: 700; line-height: 1.15; }
  .step b { flex: none; width: 70px; height: 70px; border-radius: 50%; background: var(--accent); color: #04122b; display: grid; place-items: center; font-size: 38px; }
  .stat { position: absolute; left: 0; right: 0; top: 680px; text-align: center; }
  .stat .v { font-size: 250px; font-weight: 900; line-height: 1; color: var(--accent); letter-spacing: -0.04em; text-shadow: 0 0 60px color-mix(in oklab, var(--accent) 40%, transparent); }
  .stat .l { font-size: 56px; font-weight: 700; color: var(--muted); margin-top: 20px; }
  .chips { position: absolute; left: 70px; right: 70px; top: 760px; display: flex; flex-wrap: wrap; gap: 24px; justify-content: center; }
  .chip { padding: 22px 44px; border-radius: 999px; background: rgba(6,10,26,.88); border: 3px solid var(--accent); font-size: 52px; font-weight: 800; color: var(--ink); text-transform: capitalize; }
  .outro { position: absolute; left: 70px; right: 70px; top: 700px; text-align: center; }
  .outro h2 { margin: 0; font-size: 150px; font-weight: 900; letter-spacing: -0.035em; line-height: 1; }
  .outro p { margin: 30px 0 0; font-size: 56px; font-weight: 700; color: var(--accent); }
  .tag { position: absolute; left: 0; right: 0; top: 228px; text-align: center; font-size: 34px; font-weight: 700; letter-spacing: .12em; color: var(--muted); text-transform: uppercase; }
  .cap { position: absolute; left: 60px; right: 60px; top: 1240px; text-align: center; font-size: 88px; font-weight: 850; line-height: 1.12; letter-spacing: -0.02em; }
  .cap .cw { display: inline-block; margin: 0 .1em; color: var(--ink); text-shadow: 0 6px 24px rgba(0,0,0,.7), 0 0 2px #000; }
  #prog { position: absolute; left: 0; top: 0; height: 10px; width: 100%; background: var(--accent); transform-origin: 0 50%; }
`;

// ---- scene bodies ----------------------------------------------------------------------------------------------------------------
function body(s, tag) {
  const id = `s${s.i}`, size = headSize(s.headline || "");
  const head = s.headline ? `<h1 class="head" style="font-size:${size}px">${emphasise(s.headline, s.emphasis)}</h1>` : "";
  const label = tag ? `<div class="tag">${esc(tag)}</div>` : "";
  let inner = "";
  if (s.layout === "outro") inner = `<div class="outro"><h2>${esc(tag || "Follow")}</h2><p>Follow for more</p></div>`;
  else if (s.layout === "stat" && s.stat) inner = `${head}<div class="stat"><div class="v" id="${id}v">${esc(s.stat.value)}</div><div class="l">${esc(s.stat.label || "")}</div></div>`;
  else if (s.layout === "steps" && s.items?.length >= 2) inner = `${head}<div class="steps">${s.items.map((t, k) => `<div class="step"><b>${k + 1}</b><span>${esc(t)}</span></div>`).join("")}</div>`;
  else if (s.layout === "ui" && s.ui) {
    const u = s.ui;
    if (u.kind === "editor" && !u.realCode) inner = `${head}${(s.keywords || []).length ? `<div class="chips">${s.keywords.slice(0, 3).map((k) => `<div class="chip">${esc(k)}</div>`).join("")}</div>` : ""}`;
    else if (u.kind === "editor") inner = `${head}<div class="band"><div class="win"><div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span>${esc(u.file || "main.js")}</span></div><pre class="code" id="${id}c"></pre><div class="done" id="${id}d">✓ Done</div></div></div>`;
    else if (u.kind === "chat") inner = `${head}<div class="band"><div class="bubble u" id="${id}u">${esc(u.user)}</div><div class="bubble a" id="${id}a">${esc((u.reply || "").slice(0, 120))}</div></div>`;
    else if (u.kind === "dashboard") inner = `${head}<div class="band">${(u.labels || []).slice(0, 3).map((l, k) => `<div class="card" style="left:${k * 295}px">${esc(l)}<u>+${(k + 2) * 18}%</u></div>`).join("")}${[0.4, 0.65, 0.5, 0.85, 0.7, 1, 0.8].map((v, k) => `<div class="bar2" style="left:${k * 128}px;height:${Math.round(240 * v)}px"></div>`).join("")}</div>`;
    else inner = `${head}<div class="band">${(u.nodes || []).slice(0, 4).map((n, k, a) => `<div class="node${k === a.length - 1 ? " last" : ""}" style="top:${k * 120}px"><b>${k + 1}</b>${esc(n)}</div>`).join("")}</div>`;
  } else {
    const chips = (s.keywords || []).slice(0, 3).map((k) => `<div class="chip">${esc(k)}</div>`).join("");
    inner = `${head}${chips ? `<div class="chips">${chips}</div>` : ""}`;
  }
  return `<section class="scene" id="${id}" data-start="${s.cs.toFixed(3)}" data-duration="${s.cd.toFixed(3)}">${label}${inner}</section>`;
}

// ---- the page --------------------------------------------------------------------------------------------------------------------
export function buildComposition({ scenes, durationSec, theme, channel = "", title = "", hasVoice = false, hasScore = true }) {
  const look = theme?.look || "default", T = tokensFor(theme);
  const sc = scenes.map((s, i) => ({ ...s, cs: Math.max(0, s.start - (i ? OV : 0)), cd: s.dur + (i ? OV : 0) }));
  const data = sc.map((s) => ({
    i: s.i, layout: s.layout, cs: s.cs, cd: s.cd, start: s.start, dur: s.dur, beats: s.reveal || [],
    code: s.ui?.kind === "editor" && s.ui.realCode ? (s.ui.code || []).join("\n") : "", kind: s.ui?.kind === "editor" && !s.ui.realCode ? "" : (s.ui?.kind || ""), stat: s.stat?.value || "", lead: s.voiceStart != null ? s.voiceStart - s.start : 0.25,
  }));
  const words = scenes.flatMap((s) => (s.words || []).map((w) => ({ text: w.w, start: +(s.start + w.start).toFixed(3), end: +(s.start + w.end).toFixed(3) })));
  const html = `<!doctype html>
<html data-width="${W}" data-height="${H}" data-fps="30" data-duration="${durationSec.toFixed(3)}" data-safe-zone="shorts">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>${CSS(T, look)}</style>
</head>
<body>
<div id="bg"><div class="glow" id="g1"></div><div class="glow" id="g2"></div><div class="grid" id="grid"></div><div class="sun"></div><div class="scan" id="scan"></div></div>
${sc.map((s) => body(s, s.layout === "outro" ? channel : s.i === 0 ? channel : "")).join("\n")}
<div id="caps"></div>
<div id="prog"></div>
${hasVoice ? '<audio src="voice.wav"></audio>' : ""}
${hasScore ? '<audio src="score.wav"></audio>' : ""}
<script>
const D = ${js(data)}, WORDS = ${js(words)}, LOOK = ${js(look)}, TOTAL = ${durationSec.toFixed(3)}, ACC = ${js(T.accent)}, INK = ${js(T.ink)};
// ambient: the background is never frozen
const bg = gm.timeline();
bg.fromTo('#g1', { x: -500, y: 100 }, { x: 200, y: 500, duration: TOTAL, ease: 'sine.inOut' }, 0)
  .fromTo('#g2', { x: 500, y: 1300 }, { x: -200, y: 700, duration: TOTAL, ease: 'sine.inOut' }, 0)
  .fromTo('#prog', { scaleX: 0 }, { scaleX: 1, duration: TOTAL, ease: 'none' }, 0);
if (LOOK === 'blueprint') { bg.fromTo('#grid', { x: 0, y: 0 }, { x: -300, y: -150, duration: TOTAL, ease: 'none' }, 0).fromTo('#scan', { y: -100 }, { y: 2000, duration: 5, ease: 'none', repeat: Math.ceil(TOTAL / 5) }, 0); }
if (LOOK === 'synthwave') { bg.fromTo('#grid', { y: 0 }, { y: 440, duration: TOTAL, ease: 'none' }, 0); }

// code typing and syntax colour (the editor scene shows the real code written for that scene)
const KWS = new Set('const let var await async import from return def function class if else elif for while in not and or try except catch export default new print True False None null true false self this SELECT FROM WHERE'.split(' '));
const esc2 = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function paint(t) {
  return t.split('\\n').map((l) => {
    if (/^\\s*(#|\\/\\/|--)/.test(l)) return '<span class="c">' + esc2(l) + '</span>';
    return l.split(/("[^"]*"|'[^']*'|\\b\\w+\\b)/).map((p) => !p ? '' : /^["']/.test(p) ? '<span class="s">' + esc2(p) + '</span>' : /^\\d+$/.test(p) ? '<span class="n">' + p + '</span>' : KWS.has(p) ? '<span class="k">' + p + '</span>' : esc2(p)).join('');
  }).join('\\n');
}

D.forEach((s) => {
  const q = '#s' + s.i, tl = gm.timeline(q), lead = s.i ? ${OV} : 0, t0 = lead + 0.05;
  const add = (sel, vars, at) => { if (document.querySelector(q + ' ' + sel)) tl.from(q + ' ' + sel, vars, at); };
  if (s.i) tl.from(q, { opacity: 0, y: 70, duration: 0.4, ease: 'expo.out' }, 0);
  tl.to(q, { opacity: 0, y: -60, duration: 0.32, ease: 'power2.in' }, s.cd - 0.34);
  add('.tag', { opacity: 0, y: -20, duration: 0.5 }, t0);
  add('.head .w', { y: 110, opacity: s.i ? 0 : 0.4, rotate: 5, duration: 0.65, ease: 'expo.out', stagger: 0.07 }, t0);
  add('.chip', { scale: 0.6, opacity: 0, duration: 0.5, ease: 'back.out(1.8)', stagger: 0.15 }, t0 + 0.5);
  add('.step', { x: -120, opacity: 0, duration: 0.5, ease: 'expo.out', stagger: Math.max(0.35, (s.dur * 0.55) / 4) }, t0 + 0.5);
  add('.win', { scale: 0.85, opacity: 0, y: 60, duration: 0.6, ease: 'expo.out' }, t0 + 0.2);
  add('.bubble.u', { scale: 0.7, opacity: 0, duration: 0.45, ease: 'back.out(1.6)' }, t0 + 0.3);
  add('.bubble.a', { scale: 0.7, opacity: 0, duration: 0.45, ease: 'back.out(1.6)' }, t0 + 1.4);
  add('.node', { x: 200, opacity: 0, duration: 0.45, ease: 'expo.out', stagger: 0.45 }, t0 + 0.3);
  add('.card', { y: 60, opacity: 0, duration: 0.5, ease: 'expo.out', stagger: 0.2 }, t0 + 0.3);
  add('.bar2', { scaleY: 0, transformOrigin: '50% 100%', duration: 0.6, ease: 'expo.out', stagger: 0.08 }, t0 + 1.0);
  add('.stat .v', { scale: 0.5, opacity: 0, duration: 0.7, ease: 'back.out(1.7)' }, t0 + 0.4);
  add('.stat .l', { y: 40, opacity: 0, duration: 0.5 }, t0 + 0.9);
  add('.outro h2', { scale: 0.7, opacity: 0, duration: 0.7, ease: 'back.out(1.6)' }, 0.1);
  add('.outro p', { y: 40, opacity: 0, duration: 0.5 }, 0.6);
  // gentle hold: the hero keeps breathing
  if (document.querySelector(q + ' .head')) tl.to(q + ' .head', { scale: 1.035, duration: Math.max(1, s.cd - 1), ease: 'sine.inOut' }, t0 + 0.6);
  if (s.kind === 'editor' && s.code) {
    const pre = document.querySelector(q + 'c'), done = document.querySelector(q + 'd');
    const total = s.code, end = Math.max(1.2, Math.min(s.dur - 1.0, 6)), cps = Math.min(70, Math.max(16, total.length / end));
    tl.from(done, { scale: 0, opacity: 0, duration: 0.4, ease: 'back.out(2)' }, t0 + 0.4 + end);
    gm.onFrame(q, (t) => { const n = Math.max(0, Math.floor((t - (lead + 0.5)) * cps)); pre.innerHTML = paint(total.slice(0, n)) + (n < total.length ? '<span class="caret"></span>' : ''); });
  }
  if (s.layout === 'stat' && s.stat) {
    const el = document.querySelector(q + 'v'), m = String(s.stat).match(/^(\\D*)([\\d,.]+)(.*)$/);
    if (m) { const num = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length;
      gm.onFrame(q, (t) => { const p = Math.min(1, Math.max(0, (t - (lead + 0.3)) / 1.1)), e = 1 - Math.pow(1 - p, 3); el.textContent = m[1] + (num * e).toFixed(dec).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',') + m[3]; }); }
  }
});

// captions: 2 to 4 words at a time, each word pops just before it is spoken, the spoken word lights up
const phrases = [[]];
WORDS.forEach((w, i) => { const cur = phrases[phrases.length - 1], prev = WORDS[i - 1];
  if (cur.length && (cur.length >= 3 || w.start - prev.end > 0.3 || /[.!?,]$/.test(prev.text))) phrases.push([]);
  phrases[phrases.length - 1].push(w); });
const capTl = gm.timeline(), holder = document.getElementById('caps');
phrases.filter((p) => p.length).forEach((ph, p, all) => {
  const el = document.createElement('div'); el.className = 'cap';
  el.innerHTML = ph.map((w) => '<span class="cw">' + w.text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</span>').join(' ');
  holder.appendChild(el);
  const t0 = ph[0].start - 0.06, endAt = ph[ph.length - 1].end, nextT0 = all[p + 1] ? all[p + 1][0].start - 0.06 : Infinity;
  const t1 = isFinite(nextT0) ? Math.max(t0 + 0.3, Math.min(nextT0 - 0.22, endAt + 0.5)) : endAt + 0.35;
  capTl.fromTo(el, { opacity: 0, y: 36, scale: 0.85 }, { opacity: 1, y: 0, scale: 1, duration: 0.2, ease: 'back.out(2)' }, t0)
       .to(el, { opacity: 0, y: -24, duration: isFinite(nextT0) ? 0.2 : 0.4, ease: 'power2.in' }, t1);
  el.querySelectorAll('.cw').forEach((sp, i) => { const w = ph[i];
    capTl.to(sp, { color: ACC, scale: 1.1, duration: 0.07 }, w.start - 0.03).to(sp, { color: INK, scale: 1, duration: 0.07 }, Math.max(w.start + 0.1, w.end)); });
});
</script>
</body>
</html>
`;
  return html;
}

// ---- helpers for the AI director ---------------------------------------------------------------------------------------------------
// The model may answer with a fenced block or with prose around the page: keep only the HTML document.
export function extractHtml(text) {
  const t = String(text || "");
  const fence = t.match(/```(?:html)?\s*\n([\s\S]*?)```/i);
  const src = fence ? fence[1] : t;
  const a = src.search(/<!doctype html>|<html[\s>]/i);
  if (a < 0) return "";
  const end = src.lastIndexOf("</html>");
  return (end > a ? src.slice(a, end + 7) : src.slice(a)).trim();
}

// What `givemotion check --json` found, as short lines the model can act on.
export function summariseIssues(report, max = 14) {
  const rank = (x) => (x.severity === "error" ? 0 : 1);
  return (report?.issues || []).filter((x) => x.severity === "error" || x.severity === "warning").sort((a, b) => rank(a) - rank(b)).slice(0, max)
    .map((x) => `${rank(x) === 0 ? "ERROR" : "WARN"} [${x.code}] ${x.time != null ? `@${Number(x.time).toFixed(1)}s ` : ""}${x.selector ? `${x.selector} ` : ""}${x.text ? `"${String(x.text).slice(0, 40)}" ` : ""}${x.message || ""}${x.fix ? ` Fix: ${x.fix}` : ""}`.replace(/\s+/g, " ").trim());
}
export const hasErrors = (report) => (report?.errors ?? 0) > 0 || report?.ok === false;
