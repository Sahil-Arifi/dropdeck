import { Buffer } from "node:buffer";

// Existing libraries remain readable. Only large shelves need compression to fit in a D1 row.
const compressed = "gzip:";
export async function loadShelf(db, id) {
  const row = await db.prepare("SELECT body,version FROM libraries WHERE owner=?").bind(id).first();
  if (!row) return { data: { entries: [] }, version: 0 };
  let body = row.body;
  if (body.startsWith(compressed)) {
    const bytes = Buffer.from(body.slice(compressed.length), "base64");
    const json = new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"));
    body = await new Response(json).text();
  }
  return { data: JSON.parse(body), version: row.version };
}

export async function storeShelf(db, id, data, version) {
  let serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > 1_400_000) {
    const stream = new Response(serialized).body.pipeThrough(new CompressionStream("gzip"));
    serialized = compressed + Buffer.from(await new Response(stream).arrayBuffer()).toString("base64");
    if (serialized.length > 1_500_000) throw new Error("Library too large");
  }
  const updated = version
    ? await db
        .prepare("UPDATE libraries SET body=?,version=version+1 WHERE owner=? AND version=?")
        .bind(serialized, id, version)
        .run()
    : await db
        .prepare("INSERT OR IGNORE INTO libraries (owner,body) VALUES (?,?)")
        .bind(id, serialized)
        .run();
  if (!updated.success || updated.meta.changes !== 1) throw new Error("Library version changed");
}
