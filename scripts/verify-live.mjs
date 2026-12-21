// Read-only deployment smoke test. No sign-in, browser state or direct store requests.
import assert from "node:assert/strict";
import bundle from "../dist/worker-assets.json" with { type:"json" };
import headers from "../cloudflare/headers.json" with { type:"json" };
import companion from "../companion/manifest.json" with { type:"json" };
import { dashboard } from "../companion/catalog.js";

async function read(path) {
  const url = new URL(path, dashboard);
  assert.equal(url.origin, new URL(dashboard).origin);
  const response = await fetch(url, {
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(24000),
  });
  assert.equal(response.status, 200, path + " HTTP " + response.status);
  assert.equal(response.headers.has("set-cookie"), false, path);
  for (const [name, value] of Object.entries(headers))
    assert.equal(response.headers.get(name), value, path + " " + name);
  return response;
}

const entries = Object.entries(bundle.manifest);
const paths = new Set(entries.map(([path]) => path));
for (const path of ["/index.html", "/dropdeck-companion.zip", "/robots.txt", "/sitemap.xml"])
  assert.ok(paths.has(path), path);
for (const [path, destination] of [["/",dashboard],["/setup",dashboard+"#auto-claim"]]) {
  const response = await fetch("https://dropdeckapp.pages.dev"+path, {
    method: "HEAD", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 301, path);
  assert.equal(response.headers.get("location"), destination);
}
console.log("Dashboard and setup shortcuts point to the installed extension’s origin.");
for (let i = 0; i < entries.length; i += 4) {
  await Promise.all(entries.slice(i, i + 4).map(async ([file, {hash, size}]) => {
    const expected = bundle.assets[hash];
    const response = await read(file === "/index.html" ? "/" : file);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length === size && bytes.equals(Buffer.from(expected.base64, "base64")),
      file + " differs from this build");
    assert.equal(response.headers.get("content-type").split(";")[0], expected.type.split(";")[0], file);
    if (file === "/dropdeck-companion.zip" || file === "/index.html")
      assert.match(response.headers.get("cache-control"), /no-cache/);
    if (file.startsWith("/assets/")) assert.match(response.headers.get("cache-control"), /immutable/);
  }));
}
console.log(entries.length + " public files match this build including companion " + companion.version + ".");
const listing = await (await read("/api/extension")).json();
assert.equal(typeof listing.available, "boolean");
console.log("Chrome Web Store install button", listing.available ? "available" : "hidden until public");
const previous = new Set();
for (const path of ["/api/free?cc=US", "/api/deals?cc=US&browser=1", "/api/deals?cc=US&browser=1&q=cyberpunk",
  "/api/deals?cc=US&page=1", "/api/deals?cc=US&page=2"]) {
  const response = await read(path);
  if (path.includes("&q=")) assert.match(response.headers.get("cache-control"), /no-store/);
  const {games, sources, hasMore} = await response.json();
  assert.ok(Array.isArray(games) && games.length > 0, path + " empty");
  if (path.startsWith("/api/deals") && !path.includes("&q=")) {
    if (path.includes("&page=")) {
      assert.equal(typeof hasMore, "boolean");
      assert.ok(games.some(g => !previous.has(g.id)), path + " has no new deals");
    }
    for (const g of games) previous.add(g.id);
  }
  assert.ok(sources.some(source => source.ok), path + " unavailable");
  const unavailable = sources.filter(source => !source.ok).map(source => source.name);
  console.log(path, games.length, "results.", unavailable.length ? "Unavailable feeds " + unavailable.join(", ") : "All feeds available.");
}
