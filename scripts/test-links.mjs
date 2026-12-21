import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { dashboard } from "../companion/catalog.js";
import { getMarketLinks } from "../server/prices-links.mjs";
import { sales, calendarFile } from "../server/sales.mjs";
const read = (f) => readFileSync(f, "utf8");
const html = read("index.html");
const schema = JSON.parse(html.split('<script type="application/ld+json">')[1].split("</script>")[0]);
assert.equal(schema.url, dashboard);
assert.equal(schema.name, "Dropdeck");
assert.ok(html.includes(`rel="canonical" href="${dashboard}"`));
assert.ok(html.includes(`property="og:url" content="${dashboard}"`));
assert.ok(read("public/sitemap.xml").includes(`<loc>${dashboard}</loc>`));
assert.ok(read("public/robots.txt").includes(`Sitemap: ${dashboard}sitemap.xml`));
const {default:pages} = await import("../cloudflare/shortcut/_worker.js");
const home = new Request(dashboard);
const service = {DASHBOARD:{fetch:request=>request}};
assert.equal(await pages.fetch(home,service),home);
assert.equal((await pages.fetch(new Request(dashboard+"setup"),service)).headers.get("location"),dashboard+"#auto-claim");
assert.equal((await pages.fetch(new Request("https://preview.example/api/library"),service)).status,404);
const md = ["README.md", "SETUP.md", "PRIVACY.md", "docs/DEVELOPMENT.md"];
let local = 0;
for (const f of md)
  for (const [, url] of read(f).matchAll(/(?:\]\(|href="|src=")([^"\)\s>]+)/g)) {
    if (/^https:/.test(url)) continue;
    const [path, anchor] = url.split("#"),
      abs = path ? resolve(dirname(f), path) : resolve(f);
    assert.ok(existsSync(abs), f + " → " + url);
    if (anchor)
      assert.ok(
        read(abs)
          .split("\n")
          .some(
            (s) =>
              /^#+ /.test(s) &&
              s
                .toLowerCase()
                .replace(/^#+ /, "")
                .replace(/[^a-z0-9 -]/g, "")
                .replace(/\s+/g, "-") === anchor,
          ),
        f + " → " + url,
      );
    local++;
  }
const manifest = JSON.parse(read("companion/manifest.json"));
const files = [
  manifest.action.default_popup,
  manifest.background.service_worker,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap((x) => x.js),
  ...Array.from(read("companion/popup.html").matchAll(/(?:src|href)="([^:"]+)"/g), ([, x]) => x),
];
for (const path of files) assert.ok(existsSync(resolve("companion", path)), path);
console.log(local + " local documentation references, " + new Set(files).size + " companion references valid");
const countries = read("app/catalog.ts")
  .match(/export const countries\s*=\s*"([A-Z ]+)"/)[1]
  .split(" ");
const marketControls = read("app/deals.tsx");
assert.match(marketControls, /if \(f.type === "direct" \|\| !title\) return null/);
const eu = marketControls.match(/"([A-Z ]{36,})"\s*\.split/)[1].split(" ");
const titles = ["Cyberpunk 2077", "Pokémon™& C++ #1 + DLC? 狐: 😀", "100% - Final! / Gold & steel"];
const sellers = {
  G2A: ["www.g2a.com", "/search", "query"],
  Eneba: ["www.eneba.com", "/store/all", "text"],
  "GG.deals": ["gg.deals", "/games/", "title"],
};
let combos = 0,
  count = 0;
for (const title of titles)
  for (const cc of countries)
    for (const type of ["key", "gift", "account", "all", "unknown"])
      for (const drm of ["Steam", "Epic Games", "GOG", "DRM-free", "Ubisoft Connect", "Rockstar", "all"])
        for (const region of [
          "all",
          cc,
          "Global",
          ...(["US", "CA"].includes(cc) ? ["North America"] : eu.includes(cc) ? ["Europe"] : []),
        ]) {
          const links = getMarketLinks(title, cc, { type, drm, region });
          combos++;
          assert.deepEqual(
            links.map((x) => x.store),
            type === "account" ? ["G2A"] : type === "gift" ? ["G2A", "Eneba"] : Object.keys(sellers),
          );
          for (const { url, store } of links) {
            const u = new URL(url);
            const [host, path, key] = sellers[store];
            count++;
            assert.equal(u.origin, "https://" + host);
            assert.equal(u.pathname, path);
            assert.equal(u.hash, "");
            assert.ok(u.searchParams.get(key)?.startsWith(title));
            if (store === "G2A") {
              assert.equal(
                u.searchParams.get("f[type][0]"),
                type === "gift" ? "8" : type === "account" ? "9" : null,
              );
              assert.equal(u.searchParams.get("f[platform][0]"), drm === "Steam" ? "1" : null);
              assert.equal(u.searchParams.get("f[region][0]"), region === "Global" ? "8355" : null);
            }
            if (store === "GG.deals") assert.equal(u.searchParams.get("region"), cc.toLowerCase());
          }
        }
for (const s of sales) {
  const ics = calendarFile(s).replace(/\r\n /g, "");
  assert.ok(ics.includes("URL:" + new URL(s.url).href + "\r\n"));
  assert.ok(ics.includes("DESCRIPTION:" + s.source + "\r\n"));
}
console.log(
  countries.length +
    " shopping countries, " +
    combos +
    " filter combinations, " +
    count +
    " generated search links, " +
    sales.length +
    " calendar files checked offline",
);
