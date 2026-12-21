import { createHash } from "node:crypto";
import headers from "../cloudflare/headers.json" with {type:"json"};
import { build } from "esbuild";
import { readFileSync, readdirSync, writeFileSync, unlinkSync } from "node:fs";
import { extname } from "node:path";
const types = {
  ".zip": "application/zip",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".js": "text/javascript;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".html": "text/html;charset=utf-8",
  ".txt": "text/plain;charset=utf-8",
  ".xml": "application/xml;charset=utf-8",
};
const files = {};
for (const name of readdirSync("dist", { recursive: true })) {
  const type = types[extname(name)];
  if (!type) continue;
  files["/" + name] = [type, readFileSync("dist/" + name).toString("base64")];
}
// Build a separate allowlisted asset set so public files bypass the Worker.
// Neither the server module nor the deployment metadata can enter the manifest.
const manifest = {}, assets = {};
for (const [path, [type, base64]] of Object.entries(files)) {
  const content = Buffer.from(base64, "base64");
  const hash = createHash("sha256").update(type).update(content).digest("hex").slice(0,32);
  manifest[path] = {hash, size:content.length};
  assets[hash] = {type, base64};
}
const rules = [
  "/*", ...Object.entries(headers).map(([key,value]) => "  "+key+": "+value),
  "/assets/*", "  Cache-Control: public, max-age=31536000, immutable",
  "/fonts/*", "  Cache-Control: public, max-age=86400",
  "/stores/*", "  Cache-Control: public, max-age=86400",
  "/dropdeck-companion.zip", "  Cache-Control: no-cache",
  "/", "  Cache-Control: no-cache", ""
].join("\n");
writeFileSync("dist/worker-assets.json", JSON.stringify({manifest,assets,config:{_headers:rules}}));
const embedded = process.argv.includes("--embedded");
writeFileSync("dist/files.json", JSON.stringify(embedded ? files : {}));
await build({
  entryPoints: ["cloudflare/worker.mjs"],
  outfile: "dist/dropdeck.mjs",
  bundle: true,
  format: "esm",
  minify: true,
  platform: "node",
  target: "es2022",
  external: ["node:*"],
});
unlinkSync("dist/files.json");
