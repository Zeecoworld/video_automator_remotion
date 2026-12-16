// Scheduled functions have a short time limit, so this just kicks off the background function.
// Runs every 6 hours so trending ideas (and the auto-queue that follows each refresh) stay fresh. The background function skips the
// work if ideas are less than 10 minutes old.
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_URL;
  await fetch(`${base}/.netlify/functions/refresh-background`, { method: "POST" });
};
export const config = { schedule: "0 */6 * * *" }; // every 6 hours, on the hour (UTC)
