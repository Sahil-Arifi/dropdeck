import { readFileSync, writeFileSync } from "node:fs";
import { zipSync } from "fflate";
const names = [
  "manifest.json",
  "popup.html",
  "popup.css",
  "popup.js",
  "worker.js",
  "partner.js",
  "page.js",
  "catalog.js",
  "sync.js",
  "library.js",
  "consoles.js",
  "console-games.js",
  "steam-ready.js",
  "steam.js",
  "status.js",
  "icon16.png",
  "icon32.png",
  "icon48.png",
  "icon128.png",
];
const files = Object.fromEntries(names.map((n) => [n, readFileSync("companion/" + n)]));
files["LICENSE.txt"] = Buffer.from(readFileSync("LICENSE", "utf8") +
  "\nSource and setup: https://github.com/Sahil-Arifi/dropdeck\n" +
  "Public game title index: Steam Games DB and Wikipedia contributors, Lists of Xbox One games A–L and M–Z.\n" +
  "Dataset credits and links: https://github.com/Sahil-Arifi/dropdeck/blob/main/docs/DEVELOPMENT.md#catalog-and-artwork\n");
writeFileSync("public/dropdeck-companion.zip", zipSync(files, { level: 9, mtime: new Date(2026, 0, 1) }));
