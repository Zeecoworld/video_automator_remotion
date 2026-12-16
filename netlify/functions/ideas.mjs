import { getStore } from "@netlify/blobs";
import { load, loadSearch } from "../lib/generate.mjs";
import { autoConfig } from "../lib/autopilot.mjs";
export default async (req) => {
  const u = new URL(req.url), q = u.searchParams.get("q");
  const data = (q ? await loadSearch(q.slice(0, 80)) : await load()) || { updatedAt: null, ideas: [] };
  const c = autoConfig(), last = q ? null : await getStore("yt-ideas").get("auto-last", { type: "json" }).catch(() => null);
  // The open Ideas page asks "anything new?" every ~90 seconds with the versions it has; when nothing changed, answer in a few bytes.
  const since = u.searchParams.get("since");
  if (!q && since && since === data.updatedAt && (u.searchParams.get("auto") || "") === (last?.at || "")) return Response.json({ unchanged: true }, { headers: { "cache-control": "no-store" } });
  return Response.json({ ...data, auto: q ? null : { enabled: c.enabled, minSpark: c.minSpark, last } }, { headers: { "cache-control": "no-store" } });
};
