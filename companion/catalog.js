export const dashboard = "https://games.dropdeck-app.workers.dev/";
const epic = "store.epicgames.com",
  gala = "freebies.indiegala.com",
  prime = "luna.amazon.com";
const destinations = [
  ["Epic Games", epic, /^\/en-US\/p\/[a-z0-9_-]+\/?$/i, [epic, "www.epicgames.com"]],
  ["IndieGala", gala, /^\/[a-z0-9-]+\/?$/i, [gala]],
  ["GOG", "www.gog.com", /^\/(?:[a-z]{2}\/)?game\/[a-z0-9_-]+\/?$/i, ["www.gog.com"]],
  ["Prime Gaming", prime, /^\/claims\/[a-z0-9-]+\/dp\/amzn1\.pg\.item\.[0-9a-f-]+\/?$/i, [prime]],
  ["Steam", "store.steampowered.com", /^\/app\/[1-9]\d*(?:\/[\w-]+)?\/?$/, ["store.steampowered.com"]],
  ["itch.io", /^[a-z0-9-]+\.itch\.io$/, /^\/[a-z0-9-]+\/?$/i],
  ["STOVE", "store.onstove.com", /^\/en\/games\/\d+\/?$/],
];

export const stores = destinations.map(([name, , , hosts]) => ({
  name,
  mode: hosts ? "auto" : "review",
  origins: (hosts || []).map((h) => "https://" + h + "/*"),
}));

// Epic redirects between two English product routes. Keep one key for claim history.
export function epicProductURL(url) {
  const product = /^https:\/\/store\.epicgames\.com\/(?:en-US\/)?p\/([\w-]+)\/?(?:\?lang=en-US)?$/.exec(url);
  return product ? "https://store.epicgames.com/en-US/p/" + product[1] : null;
}

// Steam redirects app URLs to their public title slug.
export function steamProductURL(url) {
  const app = /^https:\/\/store\.steampowered\.com\/app\/([1-9]\d*)(?:\/[\w-]+)?\/?$/.exec(url);
  return app ? "https://store.steampowered.com/app/" + app[1] + "/" : null;
}

// A listing is only a candidate. Each store page must independently establish its own free offer.
export function candidate(input, now = Date.now()) {
  if (!input || typeof input !== "object") return;
  const { store, id, title, image, url, kind, startsAt, endsAt } = input;
  const dest = destinations.find(([name]) => name === store);
  if (!dest || (store === "Prime Gaming" ? kind !== "perk" : kind !== "keep")) return;
  if (![title, id, url].every((s) => typeof s === "string" && s.trim() && !/[\x00-\x1f\x7f]/.test(s))) return;
  if (title.length > 240 || id.length > 300 || url.length > 500 || !URL.canParse(url)) return;
  if (startsAt != null && !(Date.parse(startsAt) <= now)) return;
  if (endsAt != null && !(Date.parse(endsAt) > now)) return;
  if (input.productType && input.productType !== "Game") return;
  if (!endsAt && !["IndieGala", "GOG"].includes(store)) return;
  if (
    /\b(?:DLC|soundtrack|trial|demo|free weekend|season pass|upgrade|beta|currency|expansion|bundle|mod pack|packs?|add[ -]?on)\b/i.test(
      title,
    )
  )
    return;
  const productURL = store === "Epic Games" ? epicProductURL(url) : url;
  if (!productURL) return;
  const u = new URL(productURL),
    [, host, path] = dest;
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash || u.href !== productURL)
    return;
  if (typeof host === "string" ? u.hostname !== host : !host.test(u.hostname)) return;
  if (!path.test(u.pathname)) return;
  const game = {
    id,
    title,
    store,
    kind,
    url: productURL,
    startsAt: startsAt || undefined,
    endsAt: endsAt || undefined,
    image: typeof image === "string" && /^https:\/\//.test(image) && image.length <= 2048 ? image : "",
  };
  let reason = "";
  if (store === "Steam") {
    game.url = steamProductURL(url);
    if (!game.url) return;
    if (input.steamKeep === true && input.source === "Steam" &&
        id === "steam-" + u.pathname.split("/")[2]) game.steamKeep = true;
    else reason = "Open Steam to review this offer.";
  }
  if (!dest[3]) reason = "Open the store to claim this game.";
  if (store === "Prime Gaming" && !/-(?:epic|aga)\/dp\//.test(u.pathname))
    reason = "Claim and redeem the partner code on the store.";
  return { game, reason };
}

export function queue(games, enabled, results, manual, now = Date.now()) {
  const seen = new Map(),
    rows = [];
  for (const raw of games) {
    const item = candidate(raw, now);
    if (!item || !enabled.includes(item.game.store)) continue;
    const key = item.game.url.replace(/\/$/, "");
    // A verified official Steam row can arrive after an alert for the same app.
    const previousIndex = seen.get(key);
    if (previousIndex !== undefined && !(item.game.steamKeep && !rows[previousIndex].game.steamKeep)) continue;
    const prev = results.find((r) => (epicProductURL(r.url) ?? (steamProductURL(r.url) || r.url).replace(/\/$/, "")) === key);
    const verifiedAfterAlert = item.game.steamKeep && [
      "Open Steam to claim this game.", "Open Steam to review this offer.", "Open the store to claim this game.",
    ].includes(prev?.reason);
    if (
      prev &&
      (prev.attempted ||
        ["owned", "claimed"].includes(prev.status) ||
        (!manual && !verifiedAfterAlert && prev.status === "review" && (item.reason || (!prev.login && now - prev.at < 86400000))))
    )
      continue;
    if (previousIndex !== undefined) rows[previousIndex] = item;
    else {
      seen.set(key, rows.length);
      rows.push(item);
    }
  }
  return rows;
}
