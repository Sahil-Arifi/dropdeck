import { getFree } from "../server/free.mjs";
const cache = new Map();
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const cc = new URL(req.url, "https://dropdeck.invalid").searchParams.get("cc")?.toUpperCase();
  const country = cc && /^[A-Z]{2}$/.test(cc) ? cc : "US";
  let data = cache.get(country);
  // Let a partial snapshot expire by the end of one edge cache interval.
  const ttl = data?.sources.some(source => !source.ok) ? 300000 : 600000;
  if (!data || Date.now() - data.updated >= ttl) {
    const catalog = await getFree(country);
    const updated = Date.now();
    if (catalog.games.length) {
      if (cache.size >= 6) cache.delete(cache.keys().next().value);
      data = { ...catalog, updated };
      cache.set(country, data);
    } else if (!data || updated - data.updated > 3600000)
      return res.status(503).json({ ...catalog, updated });
  }
  res.setHeader("Cache-Control", "public, max-age=90, s-maxage=300, stale-while-revalidate=60");
  return res.json(data);
}
