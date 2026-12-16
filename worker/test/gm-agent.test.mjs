import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planScenes, layoutTimeline, audioCues, pickTheme } from "../engine/planner.mjs";
import { buildComposition, extractHtml, summariseIssues, hasErrors, headSize } from "../engine/gm-compose.mjs";
import { directComposition, validatePage } from "../engine/gm-agent.mjs";
import { wavFromPcm, assembleVoice, synthScore, SR } from "../engine/audio.mjs";
import { QuotaError } from "../engine/quota.mjs";

process.env.GM_VISUAL_REVIEW = "0";
const SCRIPT = { scenes: [
  { narration: "Your python loop is slow and you probably do not know why.", headline: "Slow loops", keywords: ["python", "code"] },
  { narration: "A list comprehension is shorter and runs faster.", headline: "List comprehensions", code: ["nums = [1, 2, 3, 4]", "sq = [n * n for n in nums]", "print(sq)"], language: "python", filename: "speed.py" },
  { narration: "It can be thirty percent faster on big lists.", headline: "Real speed", stat: { value: "30%", label: "faster" } },
  { narration: "Follow for more python tips every day.", headline: "More tips" },
] };
function fixture(look = "blueprint") {
  const planned = planScenes(SCRIPT, "Faster Python Loops");
  const durs = planned.map((s) => 2 + s.narration.split(" ").length / 3.2);
  const { scenes, durationSec } = layoutTimeline(planned, durs, "Faster Python Loops");
  const segs = planned.map((s, i) => Buffer.alloc(Math.floor(durs[i] * SR) * 2));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gm-"));
  fs.writeFileSync(path.join(dir, "voice.wav"), wavFromPcm(assembleVoice(scenes, segs, durationSec)));
  fs.writeFileSync(path.join(dir, "score.wav"), wavFromPcm(synthScore(scenes, audioCues(scenes), durationSec)));
  return { dir, scenes, durationSec, theme: pickTheme("Faster Python Loops", look), channel: "Python with Isaac", title: "Faster Python Loops", hasVoice: true, hasScore: true, narration: scenes.map((s) => s.narration).join(" ") };
}

test("a composition has one timed scene per planned scene, the audio tracks and the exact duration", () => {
  const f = fixture(), html = buildComposition(f);
  assert.match(html, new RegExp(`data-duration="${f.durationSec.toFixed(3)}"`));
  assert.equal((html.match(/<section class="scene"/g) || []).length, f.scenes.length);
  assert.match(html, /<audio src="voice\.wav">/); assert.match(html, /<audio src="score\.wav">/);
  assert.match(html, /speed\.py/); assert.match(html, /sq = \[n \* n for n in nums\]/); // the real code of the scene, not a stock snippet
  assert.equal(validatePage(html, f), "");
});
test("the same scenes always give the same page", () => { const f = fixture(); assert.equal(buildComposition(f), buildComposition(f)); });
test("a headline is sized so it fits its band", () => {
  assert.ok(headSize("Slow loops") >= 132); assert.ok(headSize("A very long headline about the way python loops work") <= 102); assert.ok(headSize("x".repeat(80)) >= 70);
});
test("html is pulled out of fenced or chatty answers", () => {
  assert.equal(extractHtml("Sure!\n```html\n<!doctype html><html><body>a</body></html>\n```\nDone"), "<!doctype html><html><body>a</body></html>");
  assert.equal(extractHtml("<html data-width=\"1\"></html> trailing"), "<html data-width=\"1\"></html>");
  assert.equal(extractHtml("no page here"), "");
});
test("pages that break the rules are rejected with a reason", () => {
  const f = fixture(), ok = buildComposition(f);
  assert.match(validatePage("hello", f), /no complete/);
  assert.match(validatePage(ok.replace(/data-duration="[\d.]+"/, 'data-duration="99"'), f), /data-duration/);
  assert.match(validatePage(ok.replace('<audio src="voice.wav">', ""), f), /voice\.wav/);
  assert.match(validatePage(ok.replace(/WORDS = \[.*?\],/s, "WORDS = [],").replace(/Slow loops|List comprehensions/g, ""), { ...f, narration: f.narration + " unrelated vocabulary missing everywhere" }), /spoken words/);
  assert.match(validatePage(ok.replace("</body>", '<script src="https://cdn.example.com/x.js"></script></body>'), f), /network/);
});
test("check results become short lines, errors first", () => {
  const lines = summariseIssues({ issues: [{ severity: "warning", code: "a", message: "w" }, { severity: "error", code: "b", selector: "#x", time: 1.5, message: "e", fix: "do it" }, { severity: "note", code: "c" }] });
  assert.equal(lines.length, 2); assert.match(lines[0], /^ERROR \[b\] @1\.5s #x e Fix: do it/); assert.match(lines[1], /^WARN/);
  assert.equal(hasErrors({ errors: 0, ok: true }), false); assert.equal(hasErrors({ errors: 2 }), true);
});

// The rest drives the real givemotion checker, so it needs a browser (set GIVEMOTION_CHROME, or have givemotion's own installed).
const haveChrome = !!process.env.GIVEMOTION_CHROME && fs.existsSync(process.env.GIVEMOTION_CHROME);
const baselineOf = (messages) => messages[0].content.match(/<working_composition>\n([\s\S]*?)\n<\/working_composition>/)[1];
test("the director fixes what the checker finds and keeps the fixed page", { skip: !haveChrome, timeout: 240000 }, async () => {
  const f = fixture(); let calls = 0;
  const llm = async (_s, messages) => { calls++; const base = baselineOf(messages);
    return { text: "```html\n" + (calls === 1 ? base.replace("</body>", '<p style="position:absolute;left:-40px;top:900px;font-size:30px;color:#fff">cut off</p></body>') : base) + "\n```", provider: "Fake", model: "m" }; };
  const r = await directComposition(f, { llm, log: () => {}, maxRounds: 3 });
  assert.equal(r.source, "director"); assert.ok(r.rounds >= 2); assert.ok(!/cut off/.test(r.html));
});
test("when the AI keeps failing the baseline page is used", { skip: !haveChrome, timeout: 240000 }, async () => {
  const f = fixture(), llm = async () => ({ text: "I cannot do that.", provider: "Fake", model: "m" });
  const r = await directComposition(f, { llm, log: () => {}, maxRounds: 2 });
  assert.equal(r.source, "baseline"); assert.match(r.html, /<section class="scene"/);
});
test("quota exhaustion parks the job, unless attempts are used up", { skip: !haveChrome, timeout: 240000 }, async () => {
  const f = fixture(), llm = async () => { throw new Error("Gemini (429): quota exceeded. Please retry in 3h2m."); };
  await assert.rejects(() => directComposition(f, { llm, log: () => {}, maxRounds: 2, parksLeft: 2 }), (e) => e instanceof QuotaError && e.retryAfterSec === 3 * 3600 + 120);
  const r = await directComposition(f, { llm, log: () => {}, maxRounds: 2, parksLeft: 0 });
  assert.equal(r.source, "baseline");
});
