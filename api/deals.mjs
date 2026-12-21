import { dealPage, moreDeals, searchDeals } from "../server/prices.mjs";
import { searchFree } from "../server/free.mjs";
import { rankProducts, relevance, searchTerm } from "../server/products.mjs";
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const params = new URL(req.url, "https://dropdeck.invalid").searchParams;
  const q = params.get("q")?.trim().slice(0, 80) || "",
    cc = params.get("cc") || "US";
  const page = dealPage(params);
  if (page < 0 || (page && !/^[a-z]{2}$/i.test(cc))) return res.status(400).end();
  if (page) {
    let data;
    try {
      data = await moreDeals(cc, page);
    } catch {
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(503).end();
    }
    res.setHeader("Cache-Control", data.games.length ? "public, max-age=60, s-maxage=120" : "private, no-store");
    return res.json({ ...data, updated: Date.now() });
  }
  const { query, dlc } = searchTerm(q);
  const [data, matches] = await Promise.all([
    searchDeals(q, cc, params.get("browser") !== "1"),
    query.length > 1 && !dlc && params.get("compare") !== "1" ? searchFree(query, cc).catch(() => []) : [],
  ]);
  res.setHeader(
    "Cache-Control",
    !q && data.games.length ? "public, max-age=60, s-maxage=120" : "private, no-store",
  );
  return res.json({
    ...data,
    matches: rankProducts(matches.filter(
      (game) => Number.isFinite(relevance(game.title, query)) || game.id === "steam-" + query,
    ), query),
    updated: Date.now(),
  });
}
