// Build-time only. The input catalogs are public and independent of account history.
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { coverKey } from "../app/cover-key.mjs";

async function read(local, url) {
  if (local) return JSON.parse(await readFile(local, "utf8"));
  const response = await fetch(url, { credentials:"omit", signal:AbortSignal.timeout(30000) });
  if (!response.ok) throw Error("Public catalog unavailable");
  return response.json();
}
const [catalog, past] = await Promise.all([
  read(process.argv[2],"https://raw.githubusercontent.com/Ephellon/game-store-catalog/main/epic/!.json"),
  read(process.argv[3],"https://raw.githubusercontent.com/josephmate/EpicFreeGamesList/HEAD/epic_free_games.json"),
]);
const slugs = new Map();
const images = new Map();
for (const row of past) {
  if (row.platform && row.platform !== "pc") continue;
  const name = coverKey(row.gameTitle);
  const slug = /^https:\/\/store\.epicgames\.com\/en-US\/p\/([\w-]+)\/?$/i.exec(row.epicStoreLink)?.[1];
  if (name && slug) slugs.set(name, slugs.has(name) && slugs.get(name) !== slug ? "" : slug);
}
for (const [title, row] of catalog) {
  if (typeof title !== "string" || row.type !== "game" || !URL.canParse(row.image)) continue;
  const name = coverKey(title);
  if (!name || name.length>180 || (row.price !== "Free" && !slugs.has(name))) continue;
  const url = new URL(row.image);
  if (url.origin !== "https://cdn1.epicgames.com" || url.pathname.length>390 || url.username || url.password) continue;
  images.set(name, images.has(name) && images.get(name) !== url.pathname ? "" : url.pathname);
}
const index = Object.fromEntries([...new Set([...slugs.keys(), ...images.keys()])].sort()
  .map(name=>[name,[images.get(name)||"",slugs.get(name)||""]]).filter(([,entry])=>entry.some(Boolean)));
if (Object.keys(index).length < 850 || Object.keys(index).length>5000) throw Error("Unexpected Epic catalog");
// Epic's separate bundles catalog has its own landscape images and routes.
// Keep only the CDN filename and an independently checked store destination.
index["borderlands the handsome collection"] = [
  "https://cdn2.unrealengine.com/Diesel/bundles/borderlands-the-handsome-collection/EGS_BorderlandsTheHandsomeCollection_GearboxSoftware_S1-2560x1440-6a050f8fb6779371abd58ecbbb6a1e62c8520dc2.jpg",
  "bundles/borderlands-the-handsome-collection",
];
// The legacy US page can show a 404. Keep the user's localized store search.
index["shadowrun collection"] = ["https://cdn2.unrealengine.com/landscape-image-shadowcoll-2560x1440-777100077.jpg",""];
const json = JSON.stringify(index) + "\n";
await writeFile(new URL("../app/epic-art.json",import.meta.url),json);
console.log(Object.keys(index).length, "public Epic titles ·",gzipSync(json).length,"bytes gzip");

