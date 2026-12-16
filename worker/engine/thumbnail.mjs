// Thumbnail for each video: pick a vivid frame, lay out the headline words, render a 1280x720 still with Remotion.
// Everything here is best effort: if it fails the video still ships (without a custom thumbnail).
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 8e6, ...opts }, (e, out, err) => (e ? rej(new Error(`${cmd} failed: ${String(err || e.message).slice(-200)}`)) : res({ out, err }))));

// ---- headline words ----
const FILLER = new Set(["i", "we", "you", "how", "to", "the", "a", "an", "and", "of", "for", "in", "on", "with", "is", "are", "my", "your", "so", "that", "this", "it", "can", "will", "do", "does", "did", "just", "actually", "really"]);
const cleanWord = (w) => String(w).replace(/[^\p{L}\p{N}$%+?!.\-]/gu, "").replace(/^[-.]+|[-.]+$/g, "");
// idea.thumbnail (max 4 words, written by the idea model) is used first; otherwise the strongest words of the title.
export function thumbWords(idea) {
  const from = (s) => String(s || "").split(/\s+/).map(cleanWord).filter(Boolean);
  let w = from(idea?.thumbnail).slice(0, 4);
  if (!w.length) {
    const t = from(idea?.title), key = t.filter((x) => !FILLER.has(x.toLowerCase()));
    w = (key.length >= 2 ? key : t).slice(0, 3);
  }
  w = w.map((x) => x.toUpperCase());
  const fit = w.filter((x) => x.length <= 14); // a word that long cannot fit the headline area
  w = fit.length ? fit : w.slice(0, 1).map((x) => x.slice(0, 14));
  while (w.length > 1 && w.join(" ").length > 30) w.pop();
  return w.length ? w : ["WATCH", "THIS"];
}
// 1 short word stays on one line; otherwise balanced into at most 2 lines (3 for long 4-word texts).
export function layoutLines(words) {
  const total = words.join(" ").length;
  if (words.length === 1 || total <= 9) return [words.join(" ")];
  const maxLines = words.length >= 4 && total > 22 ? 3 : 2;
  let best = null;
  const splits = maxLines === 2 ? words.slice(1).map((_, i) => [i + 1]) : words.slice(1).flatMap((_, i) => words.slice(i + 2).map((__, j) => [i + 1, i + 2 + j]));
  for (const cut of splits) {
    const parts = []; let prev = 0;
    for (const c of [...cut, words.length]) { parts.push(words.slice(prev, c).join(" ")); prev = c; }
    const score = Math.max(...parts.map((p) => p.length));
    if (!best || score < best.score) best = { parts, score };
  }
  return best.parts;
}
// Biggest font size that fits the ~800 x 560 text area, capped so short words don't become absurd.
export function fitSize(lines) {
  const longest = Math.max(...lines.map((l) => l.length), 1);
  return Math.round(Math.max(60, Math.min(210, 770 / (longest * 0.66), 540 / (lines.length * 1.05))));
}

// ---- backdrop frame ----
// Samples a few moments of the video and keeps the most colourful, reasonably bright one. Returns a jpg path or null.
export async function pickFrame(video, durationSec, dir) {
  const dur = Math.max(2, Number(durationSec) || 20), cands = [];
  for (const [k, f] of [0.16, 0.3, 0.45, 0.6, 0.75].entries()) {
    const file = path.join(dir, `thumb-cand-${k}.jpg`);
    try {
      await run("ffmpeg", ["-y", "-v", "error", "-ss", (dur * f).toFixed(2), "-i", video, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", file]);
      if (!fs.existsSync(file) || fs.statSync(file).size < 1000) continue;
      let score = 0;
      try {
        const { out } = await run("ffmpeg", ["-v", "error", "-i", file, "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"]);
        const g = (key) => Number((out.match(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`)) || [])[1]);
        const sat = g("SATAVG"), y = g("YAVG");
        if (Number.isFinite(sat) && Number.isFinite(y)) score = sat - Math.abs(y - 110) * 0.3;
      } catch { /* unscored frame is still usable */ }
      cands.push({ file, score });
    } catch { /* try the next moment */ }
  }
  if (!cands.length) return null;
  return cands.sort((a, b) => b.score - a.score)[0].file;
}

// Renders thumb.jpg (under 2 MB, YouTube's limit) and returns its path. `renderer` = { renderStill, selectComposition }.
export async function renderThumbnail({ video, durationSec, dir, idea, theme, channel, serveUrl, renderer }) {
  const words = thumbWords(idea), lines = layoutLines(words), size = fitSize(lines);
  let bg = ""; const frame = await pickFrame(video, durationSec, dir).catch(() => null);
  if (frame) bg = "data:image/jpeg;base64," + fs.readFileSync(frame).toString("base64");
  const hot = Number(idea?.spark) >= 80;
  const inputProps = { lines, size, theme, channel: channel || "", bg, badge: hot ? "HOT" : "" };
  const output = path.join(dir, "thumb.jpg");
  const composition = await renderer.selectComposition({ serveUrl, id: "Thumb", inputProps });
  for (const q of [92, 78, 62]) {
    await renderer.renderStill({ composition, serveUrl, output, inputProps, imageFormat: "jpeg", jpegQuality: q });
    if (fs.statSync(output).size < 1.9e6) return output;
  }
  throw new Error("thumbnail is larger than 2 MB even at low quality");
}
