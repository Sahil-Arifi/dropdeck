import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { build } from "esbuild";
import { authCookie } from "./auth.mjs";

const origin = "https://dashboard.example";
const oldKey = process.env.DROPDECK_SIGNING_KEY;
let worker;

// Bundle the real Worker against a tiny, temporary asset manifest. No build
// output, deployment bindings, real identities or live upstream services needed.
before(async () => {
  process.env.DROPDECK_SIGNING_KEY = randomBytes(32).toString("hex");
  const dir = await mkdtemp(join(tmpdir(), "dd-worker-"));
  const outfile = join(dir, "worker.mjs");
  try {
    await build({
      entryPoints: [fileURLToPath(new URL("../cloudflare/worker.mjs", import.meta.url))],
      outfile,
      platform: "node",
      format: "esm",
      bundle: true,
      plugins: [{
        name: "test-assets",
        setup(builder) {
          builder.onResolve({ filter: /dist\/files\.json$/ }, () => ({ namespace: "fixture", path: "files" }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            loader: "json",
            contents: JSON.stringify({
              "/index.html": ["text/html", Buffer.from("dashboard").toString("base64")],
              "/assets/main-abcDEF12.js": ["text/javascript", Buffer.from("app").toString("base64")],
              "/companion.zip": ["application/zip", "AQI="],
            }),
          }));
        },
      }],
    });
    worker = (await import(pathToFileURL(outfile))).default;
  } finally {
    await unlink(outfile).catch(() => {});
    await rmdir(dir);
  }
});

after(() => {
  if (oldKey === undefined) delete process.env.DROPDECK_SIGNING_KEY;
  else process.env.DROPDECK_SIGNING_KEY = oldKey;
});

function fixture(t, { offline = false, outage = false } = {}) {
  const oldCache = globalThis.caches;
  const stored = new Map(), reads = [], pending = [], upstream = [];
  globalThis.caches = { default: {
    async match(key) {
      reads.push(key);
      if (outage) throw Error("Cache unavailable");
      return stored.get(key.url)?.clone();
    },
    async put(key, response) {
      if (outage) throw Error("Cache unavailable");
      stored.set(key.url, response);
    },
  } };
  t.after(() => {
    if (oldCache === undefined) delete globalThis.caches;
    else globalThis.caches = oldCache;
  });
  t.mock.method(globalThis, "fetch", async (address, init) => {
    const url = new URL(address);
    upstream.push({ url, headers: new Headers(init?.headers) });
    if (!offline && url.hostname === "www.freetogame.com")
      return Response.json([{ id: 101, title: "Fortnite", thumbnail: "https://www.freetogame.com/a.jpg" }]);
    if (!offline && url.pathname === "/api/featuredcategories/")
      return Response.json({ specials: { items: [{
        name: "Fixture", type: 0, id: 10, discounted: true, final_price: 500, original_price: 1000, currency: "USD",
      }] } });
    if (!offline && url.pathname === "/search/results/" && url.searchParams.has("start") &&
        url.searchParams.get("count") === "32")
      return Response.json({ success: 1, start: Number(url.searchParams.get("start")),
        total_count: 800, results_html: '<a data-ds-appid="501"></a>' });
    if (!offline && url.pathname === "/api/appdetails/" && url.searchParams.get("appids") === "501")
      return Response.json({ 501: { success: true, data: {
        price_overview: { initial: 3000, final: 1200, currency: "USD" },
      } } });
    if (!offline && url.pathname.endsWith("/GetItems/v1/") && url.searchParams.get("input_json").includes('"appid":501'))
      return Response.json({ response: { store_items: [{
        appid: 501, item_type: 0, type: 0, success: 1, visible: true, name: "Extra Sale",
      }] } });
    throw Error("Offline fixture");
  });
  async function request(path, options = {}) {
    const response = await worker.fetch(new Request(origin + path, options), {}, {
      waitUntil(promise) { pending.push(promise); },
    });
    await Promise.all(pending);
    return response;
  }
  return { request, stored, reads, upstream };
}

test("catalog cache canonicalizes regions and never forwards identity, cookies or request headers", async (t) => {
  const { request, stored, reads, upstream } = fixture(t);
  const one = await request("/api/free?cc=us", { headers: { Cookie: "private=1", Range: "bytes=0-3" } });
  assert.equal(one.status, 200);
  assert.match(one.headers.get("Cache-Control"), /s-maxage=300/);
  const two = await request("/api/free");
  assert.deepEqual(await two.json(), await one.json());
  assert.equal(stored.size, 1);
  assert.equal(reads[0].url, reads[1].url);
  assert.ok(reads.every((key) => !key.headers.has("Cookie") && !key.headers.has("Range")));
  assert.ok(upstream.every(({ headers }) => !headers.has("Cookie") && !headers.has("Authorization")));
  await request("/api/free?cc=GB");
  assert.equal(stored.size, 2);
});

test("only featured prices use shared keys, separating the US browser merge from the full feed", async (t) => {
  const { request, stored, reads, upstream } = fixture(t);
  for (const url of ["/api/deals?q=&cc=US&browser=1", "/api/deals?cc=us&browser=1", "/api/deals"]) {
    const reply = await request(url);
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get("Cache-Control"), /s-maxage=120/);
  }
  assert.equal(reads[0].url, reads[1].url);
  assert.notEqual(reads[0].url, reads[2].url);
  assert.equal(stored.size, 2);
  assert.ok(!upstream.some(({ url }) => url.pathname === "/search/results/"));
  for (const url of ["/api/deals?cc=US&q=Example&compare=1&browser=1", "/api/deals?q=Double+Dragon"]) {
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  }
  assert.ok(!upstream.some(({ url }) => url.pathname === "/search/results/" && url.searchParams.get("term") === "Example"));
  await request("/api/deals", { headers: { Authorization: "Bearer fixture" } });
  assert.equal(reads.length, 3);
});

test("additional deals use one shared key per region and page, and survive a key seller outage", async t => {
  const { request, stored, reads, upstream } = fixture(t);
  const page = await request("/api/deals?cc=us&page=1");
  assert.equal(page.status, 200);
  const data = await page.json();
  assert.ok(data.hasMore && data.updated);
  assert.equal(data.games[0].title, "Extra Sale");
  assert.equal(data.sources[1].ok, false);
  const cached = await request("/api/deals?page=1&browser=1");
  assert.deepEqual(await cached.json(), data);
  assert.equal(reads[0].url, reads[1].url);
  assert.equal(upstream.length, 4);
  assert.equal((await (await request("/api/deals?page=20")).json()).hasMore, false);
  await request("/api/deals?page=1&cc=GB");
  assert.equal(stored.size, 3);
  assert.ok(!upstream.some(({ url }) => url.hostname.includes("cheapshark")));
});

test("private profiles, login and logout stay out of cache and keep both Steam cookie headers", async (t) => {
  const { request, reads } = fixture(t);
  const id = "00000000000000001";
  const cookie = authCookie(origin, "session", id, 60).split(";")[0];
  const own = await request("/api/library", { headers: { Cookie: cookie } });
  assert.equal((await own.json()).steam, id);
  assert.equal((await (await request("/api/library")).json()).steam, null);
  const start = await request("/api/steam");
  assert.equal(start.status, 303);
  assert.equal(new URL(start.headers.get("Location")).origin, "https://steamcommunity.com");
  const logout = await request("/api/steam", { method: "POST", headers: { Origin: origin } });
  assert.equal(logout.status, 204);
  assert.equal(logout.headers.getSetCookie().length, 2);
  for (const reply of [own, start, logout]) {
    assert.equal(reply.headers.get("Cache-Control"), "private, no-store");
    assert.equal(reply.headers.get("Referrer-Policy"), "no-referrer");
  }
  assert.equal(reads.length, 0);
});

test("retired endpoints and malformed or oversized requests stop before cache, D1 or upstream calls", async (t) => {
  const { request, reads, upstream } = fixture(t);
  for (const path of ["/api/receipts", "/api/receipts/status", "/api/receipts/request", "/api/receipts/verify", "/api/receipts/forget"]) {
    assert.equal((await request(path)).status, 410);
    assert.equal((await request(path, { method: "POST" })).status, 410);
  }
  for (const path of ["/api/free?cc=US&cc=GB", "/api/free?q=abc", "/api/deals?browser=2", "/api/deals?q=" + "X".repeat(81),
      "/api/free?page=1", "/api/deals?page=21", "/api/deals?page=-1", "/api/deals?page=1&page=2",
      "/api/deals?page=01", "/api/deals?q=Game&page=1", "/api/deals?compare=1&page=1"])
    assert.equal((await request(path)).status, 400);
  assert.equal((await request("/api/library", { method: "DELETE" })).status, 405);
  assert.equal((await request("/api/free", { method: "POST" })).status, 405);
  const post = (body, headers = {}) => request("/api/library", {
    method: "POST", body, headers: { Origin: origin, "Content-Type": "application/json", ...headers },
  });
  assert.equal((await post("{}", { Origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await post("{}", { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post("{}", { "Content-Length": "17000" })).status, 413);
  assert.equal((await post("🌐".repeat(4100))).status, 413);
  assert.equal((await post('{"action":"receipts","enabled":true}')).status, 410);
  assert.equal(reads.length + upstream.length, 0);
});

test("upstream failures and empty results never enter shared cache", async (t) => {
  const { request, stored } = fixture(t, { offline: true });
  const free = await request("/api/free?cc=PT");
  const deals = await request("/api/deals?cc=PT");
  const extra = await request("/api/deals?cc=PT&page=1");
  assert.equal(extra.status, 503);
  assert.equal(free.status, 503);
  assert.deepEqual((await deals.json()).games, []);
  assert.equal(stored.size, 0);
  for (const response of [free, deals, extra]) assert.equal(response.headers.get("Cache-Control"), "private, no-store");
});

test("cache outages leave live feeds available", async (t) => {
  const { request } = fixture(t, { outage: true });
  assert.equal((await request("/api/free?cc=IE")).status, 200);
});

test("asset responses support HEAD and conditional GET, with immutable caching only on hashed files", async (t) => {
  const { request } = fixture(t);
  const html = await request("/");
  assert.equal(await html.text(), "dashboard");
  const tag = html.headers.get("ETag");
  assert.ok(tag);
  assert.equal(html.headers.get("Cache-Control"), "no-cache");
  assert.match(html.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  const head = await request("/index.html", { method: "HEAD" });
  assert.equal(head.headers.get("ETag"), tag);
  assert.equal(head.headers.get("Content-Length"), "9");
  assert.equal(head.body, null);
  const conditional = await request("/", { headers: { "If-None-Match": '"other", W/' + tag } });
  assert.equal(conditional.status, 304);
  assert.equal(conditional.body, null);
  assert.match((await request("/assets/main-abcDEF12.js")).headers.get("Cache-Control"), /immutable/);
  assert.equal((await request("/companion.zip")).headers.get("Cache-Control"), "no-cache");
  assert.equal((await request("/missing")).status, 404);
  assert.equal((await request("/", { method: "POST" })).status, 405);
});

test("rate limits apply to API calls before store or account access, never to static assets", async t => {
  const {upstream} = fixture(t);
  const keys = [];
  const env = {API_RATE:{limit({key}) { keys.push(key); return {success:false}; }}};
  const call = path => worker.fetch(new Request(origin+path, {headers:{"CF-Connecting-IP":"192.0.2.1"}}),env);
  const res = await call("/api/deals?q=Fixture");
  assert.equal(res.status,429);
  assert.equal(res.headers.get("Retry-After"),"60");
  assert.equal((await call("/api/library")).status,429);
  assert.equal((await call("/")).status,200);
  assert.deepEqual(keys,["/api/deals:192.0.2.1","/api/library:192.0.2.1"]);
  assert.equal(upstream.length,0);
});

test("install button requires Dropdeck's public listing and caches a single shared answer", async t => {
  const id = "nbjmggkglanmfdkbadebglpcpodcclkp";
  const root = "https://chromewebstore.google.com/detail/";
  const path = "/api/extension";
  const stored = new Map();
  const cache = globalThis.caches;
  globalThis.caches = { default: {
    async match(key) { return stored.get(key.url)?.clone(); },
    async put(key, value) { stored.set(key.url, value); }
  }};
  t.after(() => { if (cache === undefined) delete globalThis.caches; else globalThis.caches = cache; });
  let upstream, hits = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    hits++;
    assert.equal(url, root + id + "?hl=en");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers, undefined);
    if (upstream === null) throw Error("offline");
    return new Response(upstream, { headers: { "Content-Type": "text/html; charset=UTF-8" } });
  });
  const get = async (suffix = "", method = "GET") => {
    const writes = [];
    const res = await worker.fetch(new Request(origin + path + suffix, { method, headers: { Cookie:"local=1" } }),
      {}, { waitUntil(p) { writes.push(p); } });
    await Promise.all(writes);
    return res;
  };
  assert.equal((await get("?id=other")).status, 400);
  assert.equal((await get("", "POST")).status, 405);
  assert.equal(hits, 0);
  const html = '<title>Dropdeck · Auto-claim - Chrome Web Store</title><meta property="og:url" content="' + root + 'dropdeck-%C2%B7-auto-claim/' + id + '">';
  for (const sample of [null, '<title>Chrome Web Store</title>', html.replace(id, "a".repeat(32)),
    html.replace("Dropdeck","Another"), html]) {
    stored.clear();
    upstream = sample;
    const previousHits = hits;
    const expected = {available: sample === html};
    const result = await get();
    assert.deepEqual(await result.json(), expected);
    assert.match(result.headers.get("Cache-Control"), /public, max-age=300/);
    assert.deepEqual(await (await get()).json(), expected);
    assert.equal(hits, previousHits + 1);
  }
});
