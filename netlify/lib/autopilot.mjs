// AUTO-QUEUE: ideas with a high "spark" (popularity spike) go to video production by themselves, no ticking needed.
//
// Spark (0-100) is computed in generate.mjs: Breakout on Google Trends = 100, big rising searches 70-95, "trending now" 85,
// plain YouTube autocomplete <= 55. An idea is auto-queued only when its spark is at least AUTO_MIN_SPARK.
//
// Settings (Netlify env vars, all optional):
//   AUTO_QUEUE=off        switch the auto-queue off
//   AUTO_MIN_SPARK=80     minimum spark an idea needs (0-100)
//   AUTO_MAX_PER_RUN=3    most videos started in one run
//   AUTO_MAX_PENDING=6    most videos allowed to be waiting (rendering or scheduled) at once; keeps the render quota and the queue sane
//   AUTO_SLOTS=09:00,14:00,19:00   daily post times, 24-hour
//   AUTO_TZ=UTC           time zone those slots are in, e.g. Africa/Lagos or Europe/Zurich
import { getStore } from "@netlify/blobs";
import { listItems, putItem, makeItem, listPosted } from "./queue.mjs";
import { dispatchRender } from "./dispatch.mjs";

export const autoConfig = () => {
  const env = process.env, num = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+v) && v !== undefined && v !== "" ? +v : d));
  return {
    enabled: String(env.AUTO_QUEUE || "on").toLowerCase() !== "off",
    minSpark: num(env.AUTO_MIN_SPARK, 80, 0, 100),
    maxPerRun: num(env.AUTO_MAX_PER_RUN, 3, 1, 5),
    maxPending: num(env.AUTO_MAX_PENDING, 6, 1, 40),
    slots: parseSlots(env.AUTO_SLOTS) || ["09:00", "14:00", "19:00"],
    tz: validTz(env.AUTO_TZ) || "UTC",
  };
};

function validTz(tz) { try { if (!tz) return null; new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return null; } }
export function parseSlots(text) {
  const list = String(text || "").split(/[,\s]+/).filter(Boolean);
  return list.length && list.every((x) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(x)) ? [...new Set(list.map((x) => x.padStart(5, "0")))].sort() : null;
}

// ---- time-zone maths without libraries ----
const parts = (ms, tz) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
  .formatToParts(new Date(ms)).map((x) => [x.type, +x.value]));
const offsetMs = (tz, ms) => { const p = parts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
const zonedToUtc = (y, m, d, hh, mm, tz) => { const guess = Date.UTC(y, m - 1, d, hh, mm); return guess - offsetMs(tz, guess - offsetMs(tz, guess)); };

// The next n daily slots (in tz) that are at or after `from` and not within 20 minutes of a time already taken.
export function nextSlots(n, from, slots, tz, taken = []) {
  const out = [], start = parts(from, tz);
  for (let d = 0; out.length < n && d < 400; d++) {
    const day = new Date(Date.UTC(start.year, start.month - 1, start.day + d));
    for (const s of slots) {
      const [hh, mm] = s.split(":").map(Number);
      const t = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hh, mm, tz);
      if (t < from || out.length >= n) continue;
      if ([...taken, ...out].some((x) => Math.abs(x - t) < 20 * 60e3)) continue;
      out.push(t);
    }
  }
  return out;
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Returns { queued, reason, ... }. Safe to call often: it does nothing when there is no room or nothing is hot enough.
export async function autoQueue(ideas) {
  const cfg = autoConfig(), meta = getStore("yt-ideas"), log = async (r) => { await meta.setJSON("auto-last", { at: new Date().toISOString(), ...r }).catch(() => {}); return r; };
  if (!cfg.enabled) return log({ queued: 0, reason: "off" });
  if (!Array.isArray(ideas) || !ideas.length) return log({ queued: 0, reason: "no ideas" });

  // Best-effort lock so a scheduled top-up and a manual refresh can't both pick the same ideas.
  const lock = await meta.get("auto-lock", { type: "json" }).catch(() => null);
  if (lock && Date.now() - lock.at < 3 * 60e3) return { queued: 0, reason: "busy" };
  await meta.setJSON("auto-lock", { at: Date.now() }).catch(() => {});
  try {
    const items = await listItems(), posted = await listPosted();
    const pending = items.filter((i) => ["rendering", "ready", "posting"].includes(i.status)).length;
    const room = Math.min(cfg.maxPerRun, cfg.maxPending - pending);
    if (room <= 0) return log({ queued: 0, reason: `queue is full (${pending} waiting, limit ${cfg.maxPending})` });

    // Never pick something already in the queue (any state) or already posted.
    const seen = new Set([...items.map((i) => i.idea), ...posted].flatMap((x) => [norm(x?.query), norm(x?.title)]).filter(Boolean));
    const hot = ideas.filter((i) => i?.title && (Number(i.spark ?? i.score) || 0) >= cfg.minSpark)
      .sort((a, b) => (Number(b.spark ?? b.score) || 0) - (Number(a.spark ?? a.score) || 0));
    const picks = [];
    for (const i of hot) {
      if (picks.length >= room) break;
      const keys = [norm(i.query), norm(i.title)].filter(Boolean);
      if (keys.some((k) => seen.has(k))) continue;
      keys.forEach((k) => seen.add(k));
      picks.push({ ...i, spark: Number(i.spark ?? i.score) || 0 });
    }
    if (!picks.length) return log({ queued: 0, reason: hot.length ? "hot ideas are already queued or posted" : `no idea reached spark ${cfg.minSpark}` });

    // Post times: the next free daily slots, at least 45 minutes out so the render can finish first.
    const taken = items.filter((i) => i.status !== "failed" || i.cloudinary).map((i) => Date.parse(i.publishAt)).filter(Boolean);
    const times = nextSlots(picks.length, Date.now() + 45 * 60e3, cfg.slots, cfg.tz, taken);
    const made = picks.map((p, k) => makeItem(p, times[k], { auto: true }));
    await dispatchRender(made); // throws if GitHub refuses: nothing is stored then, and the next run tries again
    await Promise.all(made.map(putItem));
    return log({ queued: made.length, titles: made.map((m) => m.idea.title), sparks: made.map((m) => m.idea.spark) });
  } catch (e) {
    return log({ queued: 0, reason: "error: " + String(e.message).slice(0, 160) });
  } finally {
    await meta.delete("auto-lock").catch(() => {});
  }
}
