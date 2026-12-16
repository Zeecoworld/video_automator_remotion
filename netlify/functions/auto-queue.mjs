import { load } from "../lib/generate.mjs";
import { autoQueue } from "../lib/autopilot.mjs";
// Runs every 2 hours: tops the queue up from the latest ideas as slots free up (videos post and their cards disappear).
// The same pick also runs right after every trending refresh. Does nothing when the queue is full or no idea is hot enough.
export default async () => {
  const data = await load().catch(() => null);
  if (data?.ideas?.length) await autoQueue(data.ideas);
};
export const config = { schedule: "0 */2 * * *" };
