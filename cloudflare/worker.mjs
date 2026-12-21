import headers from "./headers.json" with { type: "json" };
import { serveAsset } from "./static.mjs";
import extension from "../api/extension.mjs";
import steam from "../api/steam.mjs";
import free from "../api/free.mjs";
import deals from "../api/deals.mjs";
import { dealPage } from "../server/prices.mjs";
import library from "../api/library.mjs";

const routes = new Map([
  ["/api/extension", extension],
  ["/api/steam", steam],
  ["/api/free", free],
  ["/api/deals", deals],
  ["/api/library", library],
]);
const privateHeaders = { ...headers, "Cache-Control": "private, no-store" };
const maxBody = 16_000;

function reject(status, extra) {
  return new Response(null, { status, headers: { ...privateHeaders, ...extra } });
}

// Only public feeds have shared keys. Each extra deals page is cached once
// per region. The initial US feed has a variant for browser price merging.
function publicQuery(url, prices) {
  const params = url.searchParams;
  const allowed = prices ? ["cc", "q", "browser", "compare", "page"] : ["cc"];
  if (params.size > allowed.length) return null;
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) return null;
  }
  const country = params.get("cc") || "US";
  const browser = params.get("browser") ?? "0";
  const compare = params.get("compare") ?? "0";
  const term = params.get("q")?.trim() || "";
  const page = prices ? dealPage(params) : 0;
  if (page < 0 || !/^[a-z]{2}$/i.test(country) || !/^[01]$/.test(browser) || !/^[01]$/.test(compare) ||
      term.length > (compare === "1" ? 320 : 80) || /[\x00-\x1f\x7f]/.test(term))
    return null;
  const cc = country.toUpperCase();
  const clean = new URLSearchParams({ cc });
  if (page) clean.set("page", String(page));
  else if (cc === "US" && browser === "1") clean.set("browser", "1");
  if (term) {
    clean.set("q", term.slice(0, 80));
    if (compare === "1") clean.set("compare", "1");
  }
  return { path: url.pathname + "?" + clean, search: !!term };
}

async function readBody(request) {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxBody)) return reject(413);
  if (!request.body) return undefined;
  const bytes = new Uint8Array(maxBody);
  let size = 0;
  for await (const chunk of request.body) {
    if (size + chunk.byteLength > maxBody) return reject(413);
    bytes.set(chunk, size);
    size += chunk.byteLength;
  }
  if (!size) return undefined;
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    return reject(400);
  }
}

async function api(request, url, handler, env, ctx) {
  const listing = handler === extension;
  const feed = handler === free || handler === deals || listing;
  if (request.method !== "GET" && (request.method !== "POST" || feed))
    return reject(405, { Allow: feed ? "GET" : "GET, POST" });
  if (url.search.length > (handler === steam ? 8192 : 3072)) return reject(414);

  let path = url.pathname + url.search;
  let shared = false;
  if (listing) {
    if (url.search) return reject(400);
    shared = true;
  } else if (feed) {
    const query = publicQuery(url, handler === deals);
    if (!query) return reject(400);
    path = query.path;
    shared = !query.search && !request.headers.has("Authorization");
  }
  const cache = shared && globalThis.caches?.default;
  const key = cache && new Request(url.origin + "/.dropdeck/cache/v4" + path);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return hit;
    } catch {
      // Cache outages must not take the live feed offline.
    }
  }

  // Never expose incoming credentials, arbitrary forwarding headers or D1 to a feed.
  const req = { method: request.method, url: path, headers: {} };
  if (!feed) {
    req.headers = {
      host: url.host,
      "x-forwarded-proto": url.protocol.slice(0, -1),
      cookie: request.headers.get("Cookie") || "",
      origin: request.headers.get("Origin"),
      "content-type": request.headers.get("Content-Type"),
    };
    if (handler === library) req.db = env.DB;
    if (req.method === "POST") {
      if (req.headers.origin !== url.origin) return reject(403);
      if (handler === library && !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || ""))
        return reject(415);
      req.body = await readBody(request);
      if (req.body instanceof Response) return req.body;
    }
  }

  const outgoing = new Headers(privateHeaders);
  let status = 200;
  let payload = null;
  let fresh = false;
  const res = {
    setHeader(name, value) {
      outgoing.delete(name);
      for (const entry of [].concat(value)) outgoing.append(name, entry);
      return res;
    },
    status(code) {
      status = code;
      return res;
    },
    end(body = null) {
      payload = body;
    },
    json(data) {
      if (listing) {
        fresh = typeof data.available === "boolean";
      } else if (shared) {
        const age = Date.now() - data.updated;
        fresh = Array.isArray(data.games) && data.games.length > 0 && age >= 0 && age < 600_000;
      }
      outgoing.set("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(data));
    },
  };
  await handler(req, res);
  const control = outgoing.get("Cache-Control") || "";
  const cacheable = shared && fresh && status === 200 &&
    /^public,/.test(control) && !/private|no-store|no-cache/i.test(control) &&
    !outgoing.has("Set-Cookie") && !outgoing.has("Vary");
  if (!cacheable) outgoing.set("Cache-Control", "private, no-store");

  const response = new Response(payload, { status, headers: outgoing });
  if (cache && cacheable && ctx?.waitUntil && payload.length <= 1_000_000) {
    // Use the serialized JSON directly instead of teeing a live response stream.
    const stored = new Response(payload, { headers: outgoing });
    ctx.waitUntil(cache.put(key, stored).catch(() => {}));
  }
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/receipts" || url.pathname.startsWith("/api/receipts/")) return reject(410);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return reject(400);
    const handler = routes.get(url.pathname);
    if (!handler) return serveAsset(request, url.pathname);
    try {
      // Cloudflare supplies the client address. It stays at the edge and out of logs and D1.
      const address = request.headers.get("CF-Connecting-IP");
      if (address && env?.API_RATE) {
        const {success} = await env.API_RATE.limit({key: url.pathname + ":" + address});
        if (!success) return reject(429, {"Retry-After":"60"});
      }
      return await api(request, url, handler, env, ctx);
    } catch {
      return reject(503);
    }
  },
};
