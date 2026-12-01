const encoder = new TextEncoder();

function toBase64Url(bytes) {
  let str = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    str += String.fromCharCode(arr[i]);
  }
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function timingSafeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

async function signPayload(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret || "dev-insecure-default-secret")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toBase64Url(sig);
}

const VIEWER_TOKEN_RE = /^v1\.([a-f0-9-]{36})\.(\d{10,})\.([A-Za-z0-9_-]{43})$/;
const OWNER_TOKEN_RE = /^o1\.(\d{10,})\.([A-Za-z0-9_-]{43})$/;

export async function issueViewerToken(secret, userId = crypto.randomUUID(), issuedAt = Date.now()) {
  const payload = `v1.${userId}.${issuedAt}`;
  const sig = await signPayload(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifyViewerToken(secret, token) {
  if (typeof token !== "string" || token.length > 256) return null;
  const match = VIEWER_TOKEN_RE.exec(token.trim());
  if (!match) return null;
  const [, userId, tsStr] = match;
  const payload = `v1.${userId}.${tsStr}`;
  const expected = await signPayload(secret, payload);
  if (!timingSafeEqualStrings(`${payload}.${expected}`, token.trim())) return null;
  return { userId, issuedAt: Number(tsStr) };
}

export async function issueOwnerToken(secret, issuedAt = Date.now()) {
  const payload = `o1.${issuedAt}`;
  const sig = await signPayload(secret, `owner:${payload}`);
  return `${payload}.${sig}`;
}

export async function verifyOwnerToken(secret, token, maxAgeMs = 14 * 24 * 60 * 60 * 1000) {
  if (typeof token !== "string" || token.length > 256) return false;
  const match = OWNER_TOKEN_RE.exec(token.trim());
  if (!match) return false;
  const ts = Number(match[1]);
  if (!Number.isFinite(ts) || Date.now() - ts > maxAgeMs) return false;
  const payload = `o1.${match[1]}`;
  const expected = await signPayload(secret, `owner:${payload}`);
  return timingSafeEqualStrings(`${payload}.${expected}`, token.trim());
}
