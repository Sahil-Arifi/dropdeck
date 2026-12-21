// These open retailer searches. They aren't priced offers or proof of compatibility.
export function getMarketLinks(title, country = "US", filters = {}) {
  const game = String(title ?? "")
    .trim()
    .slice(0, 160);
  if (!game) return [];
  const selected = (value) => (/^(?:all|any|unknown)?$/i.test(value ?? "") ? "" : String(value).trim());
  const drm = selected(filters.drm);
  const type = selected(filters.type).toLowerCase();
  const region = selected(filters.region);
  const regionName =
    /^[a-z]{2}$/i.test(region) && region.toUpperCase() !== "EU"
      ? new Intl.DisplayNames("en", { type: "region" }).of(region.toUpperCase())
      : region;
  const words = (...terms) => terms.filter(Boolean).join(" ");
  const params = new URLSearchParams();
  const steam = /^steam$/i.test(drm);
  const global = /^global$/i.test(region);
  const kind = type === "account" ? "9" : type === "gift" ? "8" : null;
  params.set("query", words(game, !steam && drm, type === "key" && "Key", !global && regionName));
  if (steam) params.set("f[platform][0]", "1");
  if (kind) params.set("f[type][0]", kind);
  if (global) params.set("f[region][0]", "8355");
  const links = [{ store: "G2A", url: "https://www.g2a.com/search?" + params }];
  if (type !== "account") {
    const text = words(game, drm, type === "key" && "Key", type === "gift" && "Gift", regionName);
    links.push({ store: "Eneba", url: "https://www.eneba.com/store/all?" + new URLSearchParams({ text }) });
    if (type !== "gift") {
      const gg = new URL("https://gg.deals/games/");
      gg.searchParams.set("title", game);
      if (/^[a-z]{2}$/i.test(country)) gg.searchParams.set("region", country.toLowerCase());
      links.push({ store: "GG.deals", url: gg.href });
    }
  }
  return links;
}
