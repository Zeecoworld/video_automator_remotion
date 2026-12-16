// The AI "motion designer" for the givemotion engine. It starts from a working composition (gm-compose.mjs), asks the AI model to
// direct it (better choreography, hierarchy, camera), runs givemotion's own checker on every answer and feeds the problems back, then
// (optionally) lets the model look at a contact sheet of the real frames. The first answer that passes the checker wins. If the AI is
// busy, out of quota or keeps failing, the baseline composition is rendered instead, so a video is always produced.
// This follows givemotion's own loop (Direct > Write > check > review > render) from its skill pack, read straight from the installed package.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { llmTextMeta, isTransient } from "../../netlify/lib/llm.mjs";
import { buildComposition, extractHtml, summariseIssues, hasErrors } from "./gm-compose.mjs";
import { QuotaError, isQuotaMessage, parseRetryAfterSec, isDailyQuota } from "./quota.mjs";

const require = createRequire(import.meta.url);
export const gmRoot = () => path.dirname(require.resolve("givemotion/package.json"));
const approxTokens = (s) => Math.ceil(String(s).length / 4);

// ---- givemotion CLI ---------------------------------------------------------------------------------------------------------------
export function runGm(args, { cwd, timeoutMs = 25 * 60 * 1000, onLine } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(gmRoot(), "src", "cli.js"), ...args], { cwd, env: process.env });
    let out = "", err = "", buf = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const feed = (chunk) => { if (!onLine) return; buf += chunk; let i; while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } };
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; feed(String(d)); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out, err: err + String(e.message) }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

export async function checkPage(dir, file = "composition.html") {
  const r = await runGm(["check", file, "--json"], { cwd: dir, timeoutMs: 5 * 60 * 1000 });
  try { return JSON.parse(r.out.slice(r.out.indexOf("{"))); }
  catch { return { ok: false, errors: 1, warnings: 0, issues: [{ severity: "error", code: "check-failed", message: `givemotion check could not read the page: ${(r.err || r.out).slice(0, 300)}` }] }; }
}

// Render to MP4. onProgress(0..1) fires as frames are captured.
export async function renderPage(dir, file, out, { onProgress, workers } = {}) {
  const args = ["render", file, "-o", out, "--progress", "json", ...(workers ? ["--workers", String(workers)] : [])];
  const r = await runGm(args, {
    cwd: dir,
    onLine: (line) => { try { const j = JSON.parse(line); if (j.event === "progress" && j.phase === "frames" && j.total) onProgress?.(j.done / j.total); } catch { /* not a progress line */ } },
  });
  if (r.code !== 0 || !fs.existsSync(path.resolve(dir, out))) throw new Error(`givemotion render failed (exit ${r.code}): ${(r.err || r.out).split("\n").filter(Boolean).slice(-6).join(" | ").slice(0, 600)}`);
}

async function contactSheet(dir, file = "composition.html") {
  const r = await runGm(["snapshot", file, "-o", "review"], { cwd: dir, timeoutMs: 5 * 60 * 1000 });
  const f = path.join(dir, "review", "sheet.png");
  return r.code === 0 && fs.existsSync(f) ? fs.readFileSync(f).toString("base64") : null;
}

// ---- the brief and the docs the model reads -----------------------------------------------------------------------------------------
const STYLE_FOR = { blueprint: "Terminal", synthwave: "Neon Night", default: "Midnight Tech" };
function styleSection(look) {
  try {
    const md = fs.readFileSync(path.join(gmRoot(), "skills", "givemotion", "references", "styles.md"), "utf8");
    const re = new RegExp(`## \\d ${STYLE_FOR[look] || STYLE_FOR.default}[\\s\\S]*?(?=\\n## |$)`);
    return (md.match(re) || [""])[0].trim();
  } catch { return ""; }
}
function docs({ look, hasCode }) {
  const ref = path.join(gmRoot(), "skills", "givemotion");
  const read = (f) => { try { return fs.readFileSync(path.join(ref, f), "utf8"); } catch { return ""; } };
  const parts = [["SKILL.md (core)", read("SKILL.md")], ["genres/vertical.md", read("references/genres/vertical.md")], [`look: ${look}`, styleSection(look)]];
  if (hasCode) parts.push(["genres/code-explainer.md", read("references/genres/code-explainer.md")], ["techniques/code-on-screen.md", read("references/techniques/code-on-screen.md")]);
  parts.push(["techniques/impacts-and-energy.md", read("references/techniques/impacts-and-energy.md").slice(0, 5000)]);
  return parts.filter(([, t]) => t).map(([n, t]) => `===== ${n} =====\n${t}`).join("\n\n");
}

const SYSTEM = `You are a senior motion designer directing a vertical (1080x1920) YouTube Short with givemotion: HTML in, video out. You are given the givemotion skill docs and a WORKING composition. Return an improved, complete version of that page.
Hard rules (a page that breaks them is thrown away):
1. Keep every scene's data-start and data-duration, the <html> data-duration, and the <audio src="voice.wav"> and <audio src="score.wav"> tags exactly as they are.
2. Keep the caption system (the #caps element and the script that builds it from WORDS) and every spoken word. Do not change, add or remove narration, numbers, code or claims.
3. Use only built-in fonts (Inter, JetBrains Mono, Space Grotesk, Bebas Neue) and no network requests, no external files except voice.wav and score.wav.
4. Keep key text inside the shorts safe zone (top 220 px and bottom 380 px stay free) and keep headlines, code and cards from overlapping each other or the captions band (y 1200-1480).
5. Reply with ONE \`\`\`html block holding the complete page, and nothing else.
Your craft goes into HOW things move and look: choreograph the hero of each scene with gm.timeline (fast in with blur or overshoot, a slow settle, a hold that keeps breathing), one hero per moment, the key word in the accent colour, a secondary detail that sells it (glow, shadow, follow-through), ambient motion so the frame is never still, hand-overs between scenes that carry something across, and a camera push toward what the viewer should read next. Make code readable (32 px or larger) and let it type in. Follow the look's palette and motion personality.`;

function briefText({ scenes, durationSec, look, title, channel }) {
  const rows = scenes.map((s) => `- scene ${s.i} [${s.layout}] ${s.start.toFixed(2)}s to ${(s.start + s.dur).toFixed(2)}s: headline "${s.headline || ""}"${s.narration ? `; narration: "${s.narration}"` : ""}${s.items?.length ? `; items: ${s.items.join(" | ")}` : ""}${s.stat ? `; stat: ${s.stat.value} ${s.stat.label || ""}` : ""}${s.ui?.realCode ? `; code (${s.ui.file}):\n${s.ui.code.map((l) => "    " + l).join("\n")}` : ""}`).join("\n");
  return `Video: "${title}"${channel ? ` for the channel ${channel}` : ""}. Total ${durationSec.toFixed(1)} s. Look: ${look}.\nScenes (these times are fixed by the voiceover):\n${rows}`;
}

// Is the answer a usable page? Returns "" when fine, otherwise the reason (sent back to the model).
export function validatePage(html, { durationSec, hasVoice, hasScore, narration }) {
  if (!/<html[\s>]/i.test(html)) return "the reply contained no complete <html> page";
  if (!/data-width="1080"/.test(html) || !/data-height="1920"/.test(html)) return 'the <html> tag must keep data-width="1080" data-height="1920"';
  const d = html.match(/<html[^>]*data-duration="([\d.]+)"/i);
  if (!d || Math.abs(+d[1] - durationSec) > 0.1) return `the <html> data-duration must stay ${durationSec.toFixed(3)}`;
  if (hasVoice && !/<audio[^>]+voice\.wav/i.test(html)) return 'the <audio src="voice.wav"> tag is missing';
  if (hasScore && !/<audio[^>]+score\.wav/i.test(html)) return 'the <audio src="score.wav"> tag is missing';
  const low = html.toLowerCase(), need = [...new Set(String(narration).toLowerCase().match(/[a-z]{4,}/g) || [])];
  const missing = need.filter((w) => !low.includes(w));
  if (need.length && missing.length / need.length > 0.1) return `spoken words are missing from the page (for example: ${missing.slice(0, 5).join(", ")}); keep the whole caption system`;
  if (/https?:\/\/(?!www\.w3\.org)/i.test(html.replace(/<!--[\s\S]*?-->/g, ""))) return "the page must not load anything from the network";
  return "";
}

const score = (r) => (r?.errors || 0) * 100 + (r?.warnings || 0);

// ---- the director ---------------------------------------------------------------------------------------------------------------------
// Returns { html, source: "director" | "baseline", rounds, tokens, provider, note }. Throws QuotaError when the AI is out of quota and
// no usable page exists yet (the job is parked and resumes later); other AI trouble falls back to the baseline.
export async function directComposition(ctx, { log = console.log, onStage, maxRounds = Number(process.env.GM_ROUNDS || 3), onQuota = process.env.GM_ON_QUOTA || "park", parksLeft = 2, llm = llmTextMeta } = {}) {
  const { dir, scenes, durationSec, theme, channel, title, hasVoice, hasScore } = ctx;
  const look = theme?.look || "default", hasCode = scenes.some((s) => s.ui?.realCode);
  const narration = scenes.map((s) => s.narration).join(" ");
  const baseline = buildComposition({ scenes, durationSec, theme, channel, title, hasVoice, hasScore });
  fs.writeFileSync(path.join(dir, "composition.html"), baseline);
  const base = await checkPage(dir);
  log(`Baseline page: ${base.errors} errors, ${base.warnings} warnings.`);
  if (hasErrors(base)) log(`Baseline problems: ${summariseIssues(base, 5).join(" || ")}`);

  const result = (html, source, extra = {}) => ({ html, source, rounds: 0, tokens: 0, provider: "", note: "", ...extra });
  if (process.env.GM_DIRECTOR === "0" || !maxRounds) return result(baseline, "baseline", { note: "AI direction switched off" });

  const system = SYSTEM, first = `${briefText({ scenes, durationSec, look, title, channel })}\n\nTHE SKILL DOCS (examples inside them are for reference only; do not copy their sizes or timing):\n${docs({ look, hasCode })}\n\nTHE WORKING COMPOSITION TO IMPROVE (return this page, improved):\n<working_composition>\n${baseline}\n</working_composition>\nReturn the improved complete page in one \`\`\`html block.`;
  const messages = [{ role: "user", content: first }];
  let best = null, bestReport = null, tokens = approxTokens(system) + approxTokens(first), provider = "", rounds = 0, note = "";
  const visual = process.env.GM_VISUAL_REVIEW !== "0" && !!process.env.GEMINI_API_KEY;

  const ask = async (opts = {}) => {
    const r = await llm(system, messages, { temperature: 0.5, maxTokens: 24000, ...opts });
    rounds++; provider = `${r.provider} ${r.model}`; tokens += approxTokens(r.text);
    return r.text;
  };
  const tryPage = async (text) => { // -> { html, report, reason }
    const html = extractHtml(text);
    const reason = validatePage(html, { durationSec, hasVoice, hasScore, narration });
    if (reason) return { html, reason };
    fs.writeFileSync(path.join(dir, "candidate.html"), html);
    const report = await checkPage(dir, "candidate.html");
    return { html, report };
  };

  try {
    for (let round = 1; round <= maxRounds; round++) {
      await onStage?.(`AI motion designer, round ${round} of ${maxRounds}`);
      const text = await ask();
      messages.push({ role: "assistant", content: text });
      const t = await tryPage(text);
      if (t.reason) { log(`Round ${round}: page rejected (${t.reason}).`); messages.push({ role: "user", content: `Your page was rejected: ${t.reason}. Return the complete corrected page in one \`\`\`html block.` }); tokens += 80; continue; }
      log(`Round ${round}: ${t.report.errors} errors, ${t.report.warnings} warnings (${provider}).`);
      if (!best || score(t.report) < score(bestReport)) { best = t.html; bestReport = t.report; }
      if (score(t.report) === 0) break;
      if (round === maxRounds) break;
      const lines = summariseIssues(t.report);
      const msg = `givemotion check found these problems. Fix every ERROR and as many WARN as you can without changing timing or words, then return the complete page again:\n${lines.join("\n")}`;
      messages.push({ role: "user", content: msg }); tokens += approxTokens(msg);
    }

    // One look at the real frames (Gemini only): the model critiques the contact sheet and fixes the worst problems.
    if (best && visual && bestReport && !hasErrors(bestReport)) {
      try {
        await onStage?.("AI motion designer: reviewing the frames");
        fs.writeFileSync(path.join(dir, "composition.html"), best);
        const sheet = await contactSheet(dir);
        if (sheet) {
          messages.push({ role: "user", content: "Here is a contact sheet of the frames of the current page. Judge it as a viewer on a phone: is there one clear hero per moment, is every line readable, is anything cut off, overlapping or empty, do the hand-overs flow? Fix the five worst problems and return the complete page again. If it is already strong, return it unchanged.", images: [{ mime: "image/png", data: sheet }] });
          tokens += 1600;
          const text = await ask({ needVision: true });
          messages.push({ role: "assistant", content: text });
          const t = await tryPage(text);
          if (!t.reason && score(t.report) <= score(bestReport)) { best = t.html; bestReport = t.report; log(`Frame review: kept the revised page (${t.report.errors} errors, ${t.report.warnings} warnings).`); }
          else log(`Frame review: kept the previous page${t.reason ? ` (revision rejected: ${t.reason})` : ""}.`);
        }
      } catch (e) { log(`Frame review skipped: ${String(e.message).slice(0, 160)}`); }
    }
  } catch (e) {
    const msg = String(e.message || e);
    if (best && !hasErrors(bestReport)) { note = `AI stopped early (${msg.slice(0, 120)}); using the last good page`; log(note); }
    else if (isQuotaMessage(msg) && onQuota === "park" && parksLeft > 0) {
      throw new QuotaError(msg.slice(0, 300), { retryAfterSec: parseRetryAfterSec(msg), daily: isDailyQuota(msg, parseRetryAfterSec(msg)) });
    } else if (isTransient(msg) && !isQuotaMessage(msg) && parksLeft > 0) {
      throw e; // a busy server: the worker waits and retries from saved progress
    } else { note = `AI direction unavailable (${msg.slice(0, 140)}); using the baseline page`; log(note); }
  }

  if (best && !hasErrors(bestReport)) return result(best, "director", { rounds, tokens, provider, note });
  return result(baseline, "baseline", { rounds, tokens, provider, note: note || "no AI page passed the checker; using the baseline page" });
}
