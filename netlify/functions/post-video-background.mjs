import { getItem, patchItem, cleanupAssets, uploadToYouTube, setThumbnail, deleteProduction, finishAndRemove } from "../lib/queue.mjs";
import { xfetch } from "../lib/llm.mjs";
const keepMs = () => Math.max(0, Number(process.env.POSTED_CARD_KEEP_MIN) || 0) * 60e3;
const tags = (v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\n]+/) : []).map((h) => String(h).replace(/^#/, "").trim()).filter(Boolean);
// Background function (up to 15 min): download from Cloudinary, post to YouTube, then delete the Cloudinary copy.
export default async (req) => {
  if (!process.env.WORKER_SECRET || req.headers.get("x-worker-secret") !== process.env.WORKER_SECRET) return;
  const { id } = await req.json().catch(() => ({}));
  const it = id && (await getItem(id));
  if (!it || it.status !== "ready" || !it.cloudinary) return;
  await patchItem(id, { status: "posting", postingAt: new Date().toISOString() });
  try {
    const v = await xfetch(it.cloudinary.url, {}, { timeout: 180000, label: "Downloading the video from Cloudinary" });
    if (!v.ok) throw new Error("Couldn't download the video from Cloudinary (" + v.status + ").");
    const youtubeId = await uploadToYouTube(Buffer.from(await v.arrayBuffer()), {
      title: it.idea.title,
      description: `${it.caption || ""}\n\n${tags(it.hashtags).map((h) => "#" + h).join(" ")} #Shorts`.trim(),
      tags: tags(it.hashtags),
    });
    // Thumbnail: best effort. A refusal (e.g. unverified channel) never undoes the post; the reason is kept in the posted log.
    let thumbNote = { thumbSet: false, thumbError: null };
    if (it.thumb?.url) {
      try {
        const tr = await xfetch(it.thumb.url, {}, { timeout: 60000, label: "Downloading the thumbnail from Cloudinary" });
        if (!tr.ok) throw new Error("Couldn't download the thumbnail from Cloudinary (" + tr.status + ").");
        await setThumbnail(youtubeId, Buffer.from(await tr.arrayBuffer()));
        thumbNote = { thumbSet: true, thumbError: null };
      } catch (e) { thumbNote = { thumbSet: false, thumbError: String(e.message).slice(0, 200) }; }
    }
    await patchItem(id, { status: "posted", youtubeId, postedAt: new Date().toISOString(), error: null, ...thumbNote });
    await deleteProduction(id).catch(() => {}); // posted: the saved script and voice are no longer needed
    try {
      await cleanupAssets(id); // video file and thumbnail
      // Posted and gone from Cloudinary: the card is no longer needed. POSTED_CARD_KEEP_MIN (default 0) can keep it on screen for a while;
      // post-due then removes it. If the Cloudinary delete failed, the card stays and post-due retries the delete every 15 minutes.
      if (keepMs() === 0) await finishAndRemove(id);
    } catch (e) { await patchItem(id, { cleanupError: String(e.message).slice(0, 200) }); }
  } catch (e) {
    await patchItem(id, { status: "failed", failedAt: new Date().toISOString(), error: String(e.message).slice(0, 300) });
  }
};
