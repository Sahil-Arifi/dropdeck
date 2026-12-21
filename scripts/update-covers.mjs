// Optional public data refresh. This script never reads the user's library.
// node scripts/update-covers.mjs                         refresh existing IDs + Steam charts
// node scripts/update-covers.mjs --refresh               rebuild the Epic giveaway seed too
// node scripts/update-covers.mjs epic.json steam.json catalog.json    use local copies of those public lists
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { coverKey } from "../app/cover-key.mjs";

const output = new URL("../app/cover-index.json", import.meta.url);
const previous = JSON.parse(await readFile(output, "utf8"));
const [epicFile, steamFile] = process.argv.slice(2);
const validId = id => /^\d{1,10}$/.test(id) && Number(id) > 0;
async function dataset(url, file) {
  if (file) return JSON.parse(await readFile(file, "utf8"));
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error("Unable to load public game index · " + response.status);
  return response.json();
}

// These equivalences are for artwork only. Keep numbers, sequel names and
// subtitles. Reject ambiguous normalized names rather than picking a remake.
function baseName(title) {
  return title
    .replace(/ (?:the )?(?:game of the year|game of year|goty|complete|definitive|ultimate|platinum|standard|deluxe|premium|enhanced(?: plus)?|\d+ year celebration|celebration|sovereign|midnight|masterpiece|gold|challenger)(?: edition)?$/, "")
    .replace(/ (?:reloaded|redux|re elected|legacy|remastered|classic|enhanced|season (?:\w+) epic pack)$/, "");
}
function addUnique(map, key, id) {
  if (!key || key.length > 180 || !validId(id)) return;
  if (map.has(key) && map.get(key) !== id) map.set(key, 0);
  else map.set(key, id);
}

const candidates = new Map();
const candidateSlugs = new Map();
async function giveaways() {
  const [epic, steam, catalog] = await Promise.all([
    dataset("https://raw.githubusercontent.com/josephmate/EpicFreeGamesList/HEAD/epic_free_games.json",
      epicFile === "--refresh" ? undefined : epicFile),
    dataset("https://raw.githubusercontent.com/Fxrlorn/Steam-Games-DB/HEAD/data/games_minified.json", steamFile),
    dataset("https://raw.githubusercontent.com/Ephellon/game-store-catalog/main/epic/!.json", process.argv[4]),
  ]);
  const steamByName = new Map(), normalized = new Map(), duplicates = new Set();
  for (const [id, title] of Object.entries(steam)) {
    if (!validId(id) || typeof title !== "string") continue;
    const key = coverKey(title);
    if (steamByName.has(key)) duplicates.add(key);
    addUnique(steamByName, key, Number(id));
    const base = baseName(coverKey(title.split(/\s*\/\s*(?=[^\x00-\x7f])/)[0]));
    if (base !== key) addUnique(normalized, base, Number(id));
  }
  const covers = new Map();
  for (const row of epic) {
    if (!["", "pc"].includes(row.platform) || typeof row.gameTitle !== "string") continue;
    const key = coverKey(row.gameTitle);
    if (!key || key.length > 180 || /^https? /.test(key)) continue;
    const candidate = Number(/^https:\/\/store\.steampowered\.com\/app\/(\d{1,10})\/?$/.exec(row.steamUrl || "")?.[1]);
    const base = baseName(key);
    const exact = typeof steam[candidate] === "string" && coverKey(steam[candidate]) === key;
    const id = exact ? candidate : steamByName.get(key) || steamByName.get(base) || normalized.get(base);
    if (id) covers.set(key, id);
    // Public cross-links can point to a DLC or soundtrack. Verify using
    // Steam's current app name and type before publishing a new alias.
    else if (validId(candidate)) {
      candidates.set(candidate, key);
      if (row.urlSlug) candidateSlugs.set(candidate, coverKey(row.urlSlug));
    }
  }
  // Add alternate store spellings and edition variants, leaving exact
  // single-title matches to the main Epic catalog.
  for (const [title, product] of catalog) {
    if (product.type !== "game" || typeof title !== "string") continue;
    const key = coverKey(title);
    if (covers.has(key) || key.length > 180) continue;
    const base = baseName(key);
    if (base === key && !/^a /.test(key)) continue;
    const id = steamByName.get(key) || steamByName.get(base) || normalized.get(base);
    if (id) covers.set(key, id);
  }
  // Steam may rename an older release to "Classic" after a new game
  // takes the same name. Resolve these through current metadata.
  for (const [id, title] of Object.entries(steam)) {
    if (!validId(id) || typeof title !== "string") continue;
    const key = coverKey(title);
    if (duplicates.has(key) && covers.has(key)) candidates.set(Number(id), key);
  }
  return covers;
}

const titles = epicFile ? await giveaways() : new Map(Object.entries(previous.titles ?? previous));
if (titles.size < 400 || titles.size > 5000) throw Error("Unexpected public catalog size");
// Include free-to-play titles with hashed CDN paths even outside the current charts.
const ids = new Set([...titles.values(), ...candidates.keys(), 3354750]);
const [played, sellers] = await Promise.all([
  dataset("https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"),
  dataset("https://store.steampowered.com/search/results/?filter=topsellers&category1=998&json=1&count=200&cc=US&l=english"),
]);
for (const row of played.response.ranks) if (validId(row.appid)) ids.add(Number(row.appid));
for (const row of sellers.items) {
  const id = row.logo?.match(/\/steam\/apps\/(\d+)\//)?.[1];
  if (validId(id)) ids.add(Number(id));
}

// Store only relative paths, including Valve's per-image hashes when present.
// Leave temporary outages in the previous index, never write a partial batch.
const assets = new Map();
const apps = [...ids].filter(validId);
for (let start = 0; start < apps.length; start += 64) {
  const batch = apps.slice(start, start + 64);
  const endpoint = new URL("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/");
  endpoint.searchParams.set("input_json", JSON.stringify({
    ids: batch.map(appid => ({ appid })),
    context: { language: "english", country_code: "US", steam_realm: 1 },
    data_request: { include_assets: true },
  }));
  const { response } = await dataset(endpoint);
  const items = new Map(response.store_items.filter(item => item.item_type === 0).map(item => [item.id, item]));
  for (const id of batch) {
    const item = items.get(id);
    const source = item?.assets;
    if (!source?.asset_url_format?.startsWith("steam/apps/" + id + "/")) {
      if (previous.assets?.[id]) assets.set(id, previous.assets[id]);
      continue;
    }
    const pick = (...paths) => paths.find(path => /^(?:[a-f0-9]{40}\/)?[a-z0-9_]+\.(?:jpg|png|webp)$/.test(path)) || "";
    const paths = [
      pick(source.main_capsule_2x, source.main_capsule),
      pick(source.header_2x, source.header),
      pick(source.library_hero),
    ];
    if (!paths.some(Boolean)) continue;
    assets.set(id, paths);
    if (item.type === 0 && item.name) {
      const key = coverKey(item.name);
      const alias = candidates.get(id);
      if (alias && !titles.has(alias)) {
        const oldName = baseName(alias), newName = baseName(key);
        if (oldName === newName || (oldName.length >= 5 && newName.startsWith(oldName + " ") &&
            !/^(?:\d+|i{1,3}|iv|v|vi{1,3})\b/.test(newName.slice(oldName.length + 1)))) titles.set(alias, id);
      }
      if (alias && ![...titles.values()].includes(id) && !key.startsWith(alias + " ")) {
        assets.delete(id);
        continue;
      }
      if (key && key.length <= 180 && !titles.has(key)) titles.set(key, id);
    }
  }
}
const aliases = new Map();
for (const [id, key] of candidates) {
  if (!assets.has(id) || !titles.has(key)) continue;
  const caption = candidateSlugs.get(id);
  if (caption && baseName(caption) === baseName(key)) addUnique(aliases, caption, id);
}
for (const [key,id] of titles) {
  if (!assets.has(id)) continue;
  const base = baseName(key);
  if (base !== key) addUnique(aliases, base, id);
  if (key.endsWith(" edition")) addUnique(aliases, key.slice(0,-8), id);
  if (key.includes("the complete edition")) addUnique(aliases,key.replace("the complete edition","complete edition"),id);
  if (key.includes("game of the year")) addUnique(aliases,key.replace("game of the year","game of year"),id);
}
for (const [key, id] of aliases) {
  if (id && !titles.has(key)) titles.set(key, id);
  if (id && key.endsWith(" edition") && !titles.has(key.slice(0, -8))) titles.set(key.slice(0, -8), id);
}
for (const [key,id] of titles) if (!assets.has(id)) titles.delete(key);
if (assets.size < apps.length * 0.8) throw Error("Missing public artwork metadata");
const json = JSON.stringify({ titles: Object.fromEntries([...titles].sort()), assets: Object.fromEntries(assets) }) + "\n";
await writeFile(output, json);
console.log(titles.size, "titles ·", assets.size, "asset sets ·", gzipSync(json).length, "bytes gzip");
