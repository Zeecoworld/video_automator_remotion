// Starts render runs on GitHub Actions. Shared by the Queue API (new videos) and dispatch-due (retries and parked jobs).
import { createSign, createPrivateKey } from "node:crypto";

const GH = "https://api.github.com";
const baseHeaders = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "yt-idea-engine" };

// --- GitHub App auth: short-lived tokens, nothing to expire or rotate by hand ---------------------------------------------
// Needs GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY (the .pem text, or that text base64-encoded) in Netlify.
// If they are not set, the old GITHUB_TOKEN (personal access token) is used instead.
const b64url = (x) => Buffer.from(x).toString("base64url");

// Accepts the private key however it got pasted: PEM with real line breaks, literal \\n or spaces, quoted, base64 of the .pem file,
// or just the base64 body with the BEGIN/END lines left out.
function readPrivateKey() {
  const raw = (process.env.GITHUB_APP_PRIVATE_KEY || "").trim().replace(/^["']|["']$/g, "");
  const hint = `value is ${raw.length} characters; a full key is roughly 1600-1700 (PEM) or 2200-2300 (base64)`;
  const fromPem = (txt) => {
    const m = txt.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
    if (!m) return null;
    const body = m[2].replace(/\\n/g, "").replace(/\s+/g, "");
    return `-----BEGIN ${m[1]}-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END ${m[1]}-----\n`;
  };
  const tries = [];
  if (raw.includes("BEGIN")) tries.push(() => fromPem(raw));
  const b64 = raw.replace(/\s+/g, "");
  tries.push(() => fromPem(Buffer.from(b64, "base64").toString("utf8"))); // base64 of the .pem file
  for (const type of ["pkcs8", "pkcs1"]) // base64 body only, no BEGIN/END lines
    tries.push(() => createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type }));
  for (const t of tries) {
    try { const k = t(); if (k) return typeof k === "string" ? createPrivateKey(k) : k; } catch { /* try the next form */ }
  }
  throw new Error(`no usable private key found (${hint}). Paste the whole .pem file contents, or its base64 form`);
}

function appJwt() {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(process.env.GITHUB_APP_ID).trim() }))}`;
  return `${data}.${createSign("RSA-SHA256").update(data).sign(readPrivateKey()).toString("base64url")}`;
}

async function installationToken(repo) {
  let jwt;
  try { jwt = appJwt(); } catch (e) { throw new Error(`GITHUB_APP_PRIVATE_KEY could not be read (${e.message}). Paste the full .pem file, or its base64 form.`); }
  const h = { ...baseHeaders, Authorization: `Bearer ${jwt}` };
  const inst = await fetch(`${GH}/repos/${repo}/installation`, { headers: h });
  if (inst.status === 404) throw new Error(`The GitHub App is not installed on ${repo}. Install it from the app's page and select this repository.`);
  if (!inst.ok) throw new Error(`GitHub App sign-in failed (${inst.status}): ${(await inst.text()).slice(0, 200)}. Check GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY.`);
  const { id } = await inst.json();
  const t = await fetch(`${GH}/app/installations/${id}/access_tokens`, { method: "POST", headers: h });
  if (t.status !== 201) throw new Error(`GitHub would not issue an app token (${t.status}): ${(await t.text()).slice(0, 200)}`);
  return (await t.json()).token;
}

async function getToken(repo) {
  if (process.env.GITHUB_APP_ID && process.env.GITHUB_APP_PRIVATE_KEY) return installationToken(repo);
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  throw new Error("Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY (recommended) or GITHUB_TOKEN in Netlify.");
}

const CHUNK = 5; // videos per render run; bigger requests start several runs in parallel
export async function dispatchRender(all) {
  const { GITHUB_REPO } = process.env;
  if (!GITHUB_REPO) throw new Error("GITHUB_REPO is not set in Netlify (use owner/name).");
  const token = await getToken(GITHUB_REPO);
  for (let k = 0; k < all.length; k += CHUNK) {
    const items = all.slice(k, k + CHUNK);
    const r = await fetch(`${GH}/repos/${GITHUB_REPO}/dispatches`, {
      method: "POST",
      headers: { ...baseHeaders, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ event_type: "render-videos", client_payload: { payload: JSON.stringify({ items: items.map(({ id, idea }) => ({ id, idea })) }) } }),
    });
    if (r.status !== 204) throw new Error(`GitHub answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
}
export const MAX_PER_RUN = CHUNK;

// How long Retry waits before the render starts. Gives free-tier rate limits time to clear. Default 5 minutes (RETRY_DELAY_MIN).
export const retryDelayMs = () => Math.max(0, Number(process.env.RETRY_DELAY_MIN ?? 5) || 0) * 60e3;
