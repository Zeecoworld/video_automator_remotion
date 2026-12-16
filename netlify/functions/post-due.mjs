import { listItems, patchItem, cleanupAssets, finishAndRemove } from "../lib/queue.mjs";
// Runs every 15 minutes: posts videos whose scheduled time has arrived, and tidies up posted ones.
const keepMs = () => Math.max(0, Number(process.env.POSTED_CARD_KEEP_MIN) || 0) * 60e3;
export default async () => {
  const now = Date.now();
  let started = 0;
  for (const it of await listItems()) {
    if (it.status === "posting" && now - new Date(it.updatedAt) > 30 * 60 * 1000) await patchItem(it.id, { status: "failed", failedAt: new Date().toISOString(), error: "Posting timed out. Use Retry." });
    if (it.status === "ready" && it.cloudinary && new Date(it.publishAt) <= now && started < 3) {
      started++;
      await fetch(`${process.env.URL}/.netlify/functions/post-video-background`, { method: "POST", headers: { "x-worker-secret": process.env.WORKER_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ id: it.id }) });
    }
    // Clean-up for posted videos: finish a Cloudinary delete that failed earlier, then remove the card (also removes older posted cards).
    if (it.status === "posted") {
      try {
        if (it.cloudinary?.publicId || it.thumb?.publicId) await cleanupAssets(it.id);
        if (now - Date.parse(it.postedAt || it.updatedAt) >= keepMs()) await finishAndRemove(it.id);
      } catch (e) { await patchItem(it.id, { cleanupError: String(e.message).slice(0, 200) }); }
    }
  }
};
export const config = { schedule: "*/15 * * * *" };
