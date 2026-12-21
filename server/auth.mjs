import { createHmac, timingSafeEqual } from "node:crypto";

export function requestOrigin(req) {
  const host = req.headers.host;
  if (!host || !/^(?:[a-z0-9.-]+|\[::1\])(?::\d{1,5})?$/i.test(host)) return null;
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const http =
    local && process.env.VERCEL_ENV !== "production" && req.headers["x-forwarded-proto"] !== "https";
  try {
    return new URL((http ? "http://" : "https://") + host).origin;
  } catch {
    return null;
  }
}

export function sameOrigin(req) {
  const origin = requestOrigin(req);
  return !!origin && req.headers.origin === origin;
}

export function authReady() {
  return /^[a-f\d]{64}$/i.test(process.env.DROPDECK_SIGNING_KEY || "");
}

function cookieName(origin, purpose) {
  return (origin.startsWith("https:") ? "__Host-" : "") + "dropdeck_" + purpose;
}

function sign(origin, purpose, data) {
  const key = Buffer.from(process.env.DROPDECK_SIGNING_KEY, "hex");
  return createHmac("sha256", key).update([origin, purpose, data].join("|")).digest("base64url");
}

export function authCookie(origin, purpose, value = "", seconds = 0) {
  const name = cookieName(origin, purpose);
  let token = "";
  if (value) {
    if (!authReady()) throw new Error("Steam sign-in is unavailable.");
    const data = value + "." + (Math.floor(Date.now() / 1000) + seconds);
    token = data + "." + sign(origin, purpose, data);
  }
  return (
    name +
    "=" +
    token +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    seconds +
    (origin.startsWith("https:") ? "; Secure" : "")
  );
}

export function readCookie(req, purpose) {
  const origin = requestOrigin(req);
  if (!origin || !authReady()) return null;
  const prefix = cookieName(origin, purpose) + "=";
  const entries = (req.headers.cookie || "").split(/;\s*/).filter((c) => c.startsWith(prefix));
  if (entries.length !== 1) return null;
  const token = entries[0].slice(prefix.length);
  const match = /^([\w-]+)\.(\d{10})\.([\w-]{43})$/.exec(token);
  if (!match || Number(match[2]) * 1000 <= Date.now()) return null;
  const expected = sign(origin, purpose, match[1] + "." + match[2]);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(match[3])) ? match[1] : null;
}

export function readSession(req) {
  const id = readCookie(req, "session");
  return id && /^\d{17}$/.test(id) ? id : null;
}
