import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import headers from "./headers.json" with { type: "json" };
import files from "../dist/files.json" with { type: "json" };

// Only bundled files can enter this map. Never retain a request or a response stream.
const decoded = new Map();
function asset(path) {
  if (!Object.hasOwn(files, path)) return null;
  if (!decoded.has(path)) {
    const [type, encoded] = files[path];
    const body = Buffer.from(encoded, "base64");
    const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
    const cache = /^\/assets\/.+-[\w-]{8,}\.\w+$/.test(path)
      ? "public, max-age=31536000, immutable"
      : type.startsWith("text/html") || type === "application/zip"
        ? "no-cache"
        : "public, max-age=86400";
    decoded.set(path, { body, etag, type, cache });
  }
  return decoded.get(path);
}

export function serveAsset(request, path) {
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  const file = asset(path === "/" ? "/index.html" : path);
  if (!file) return new Response(null, { status: 404, headers: { ...headers, "Cache-Control": "no-store" } });
  const { type, body, cache, etag } = file;
  const output = { ...headers, "Content-Type": type, "Cache-Control": cache, ETag: etag };
  const tags = request.headers.get("If-None-Match") || "";
  if (tags.split(",").some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag))
    return new Response(null, { status: 304, headers: output });
  return new Response(request.method === "HEAD" ? null : body, {
    headers: { ...output, "Content-Length": String(body.byteLength) },
  });
}
