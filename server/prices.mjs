export { getMarketLinks } from "./prices-links.mjs";
import {
  edition, popularity, productKey, productType, rankProducts,
  relevance, reviewStats, sameProduct, searchTerm, steamReviews,
} from "./products.mjs";

const STEAM = "Steam";
const GOG = "GOG";
const SDB = "SuperDuperBundle";
const SHARK = "CheapShark";
const SHARK_API = "https://www.cheapshark.com/api/1.0/";
const cache = new Map();
const retryAfter = new Map();

// Cache completed public responses only. A Worker cannot share a live request
// or its response stream across separate invocations.
async function getJson(endpoint, params, minutes = 15, timeout = 3400) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(params).toString();
  const cached = cache.get(url.href);
  if (cached?.expires > Date.now()) return cached.value;
  if (retryAfter.get(url.hostname) > Date.now()) throw new Error("Rate limited");
  const response = await fetch(url.href, {
    signal: AbortSignal.timeout(timeout),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers:
      typeof window === "undefined"
        ? {
            Accept: "application/json",
            "User-Agent": "Dropdeck/1.5 (game price comparison; +https://games.dropdeck-app.workers.dev/)",
          }
        : { Accept: "application/json" },
  });
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After")) || 60;
    retryAfter.set(url.hostname, Date.now() + seconds * 1000);
    throw new Error("Rate limited");
  }
  if (!response.ok) throw new Error("HTTP " + response.status);
  const value = await response.json();
  if (cache.size >= 80) cache.delete(cache.keys().next().value);
  cache.set(url.href, { value, expires: Date.now() + minutes * 60_000 });
  return value;
}

function asset(value) {
  if (typeof value !== "string") return "";
  return /^https:\/\/(?:[a-z0-9.-]+\.steamstatic\.com|(?:www\.)?cheapshark\.com|superduperbundle\.com|images\.(?:greenmangaming|gog-statics)\.com)\//i.test(
    value,
  )
    ? value
    : "";
}

function steamArt(id, file = "header") {
  return "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/" + id + "/" + file + ".jpg";
}

function capsule(thumb, id) {
  const src = asset(thumb);
  const bareApp = src.match(/\/apps\/(\d+)\/capsule_/);
  return bareApp ? steamArt(bareApp[1]) : src || (id ? steamArt(id) : "");
}

function steamMetadata(ids, country, minutes, timeout) {
  const request = {
    ids,
    context: { language: "english", country_code: country, steam_realm: 1 },
    data_request: { include_assets: true, include_reviews: true },
  };
  return getJson("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/",
    { input_json: JSON.stringify(request) }, minutes, timeout);
}

function steamArtwork(assets) {
  if (!assets?.asset_url_format) return {};
  const image = filename =>
    "https://shared.akamai.steamstatic.com/store_item_assets/" +
    assets.asset_url_format.replace("${FILENAME}", filename);
  const cover = assets.main_capsule_2x || assets.header_2x || assets.main_capsule || assets.header;
  const hero = assets.library_hero_2x || assets.library_hero;
  return { ...(cover && { image: image(cover) }), ...(hero && { hero: image(hero) }) };
}

// Steam's small search thumbnails and large artwork use different hashes.
// Resolve the actual image URLs in one optional, time-bounded call.
async function addSteamDetails(games, country) {
  const kinds = { apps: "appid", subs: "packageid", bundles: "bundleid" };
  const targets = new Map();
  for (const game of games) {
    const match = game.image.match(/\/steam\/(apps|subs|bundles)\/(\d+)\//);
    if (!match && !game.appId) continue;
    const type = match ? kinds[match[1]] : "appid";
    const id = match ? Number(match[2]) : game.appId;
    const key = type + id;
    if (!targets.has(key)) targets.set(key, { games: [], ref: { [type]: id } });
    targets.get(key).games.push(game);
  }
  if (!targets.size) return;
  const info = await steamMetadata(Array.from(targets.values(), target => target.ref), country, 360, 1400);
  const labels = { 1: "demo", 2: "mod", 4: "dlc", 5: "guide", 6: "software", 11: "music" };
  for (const item of info.response?.store_items ?? []) {
    const { item_type, id, assets, name, type: appType } = item;
    const type = ["appid", "packageid", "bundleid"][item_type];
    const target = targets.get(type + id);
    if (!target) continue;
    for (const game of target.games) {
      if (name && productKey(name) !== productKey(game.title)) continue;
      Object.assign(game, steamReviews(item));
      if (item_type === 2 || (item_type === 0 && labels[appType])) {
        game.productType = productType(game.title, item_type === 2 ? "bundle" : labels[appType]);
        if (appType === 4 && item_type === 0) game.requiresBase = true;
      }
      Object.assign(game, steamArtwork(assets));
    }
  }
}

function offerPrice(price, list, currency) {
  if (!Number.isFinite(list) || list <= price) return { price, currency };
  const discount = Math.min(99, Math.round(100 * (1 - price / list)));
  return { price, currency, originalPrice: list, discount };
}

async function steamGames(query, country) {
  const params = { l: "english", cc: country };
  if (query) params.term = query;
  const path = query ? "storesearch/" : "featuredcategories/";
  const data = await getJson("https://store.steampowered.com/api/" + path, params);
  const items = query ? data.items : [...data.specials.items, ...(data.top_sellers?.items ?? [])];
  return steamListings(items, country, query);
}

function steamListings(items, country, query) {
  const games = [];
  for (const item of items) {
    const { id, name, type, discount_expiration: end } = item;
    if (!Number.isSafeInteger(id) || !name || ![0, "app"].includes(type)) continue;
    if (!query && (!item.discounted || (end && end * 1000 <= Date.now()))) continue;
    const price = (item.price?.final ?? item.final_price) / 100;
    const original = (item.price?.initial ?? item.original_price) / 100;
    const currency = item.price?.currency ?? item.currency;
    if (!(price > 0) || !Number.isFinite(price) || !/^[A-Z]{3}$/.test(currency)) continue;
    const url = "https://store.steampowered.com/app/" + id + "/?cc=" + country;
    const offer = {
      store: STEAM,
      source: STEAM,
      url,
      type: "direct",
      drm: STEAM,
      region: country,
      ...offerPrice(price, original, currency),
    };
    if (end) offer.endsAt = new Date(end * 1000).toISOString();
    games.push({
      id: "steam-" + id,
      appId: id,
      title: name,
      url,
      offers: [offer],
      image: asset(item.large_capsule_image) || asset(item.header_image) || capsule(item.tiny_image, id),
    });
  }
  return games;
}

const europe = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" "),
);

const eurozone = new Set("AT BE BG HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES".split(" "));
const gogCurrencies = new Map(Object.entries({
  AU: "AUD", BR: "BRL", CA: "CAD", CH: "CHF", DK: "DKK", GB: "GBP",
  NO: "NOK", NZ: "NZD", PL: "PLN", SE: "SEK",
}));

// GOG also returns games matching tags and descriptions. Accept matching
// product titles only, using the actual storefront currency, never a converted price.
async function gogGames(query, country) {
  const data = await getJson("https://catalog.gog.com/v1/catalog", {
    query, countryCode: country, locale: "en-US", limit: 20, order: "desc:score",
    currencyCode: eurozone.has(country) ? "EUR" : gogCurrencies.get(country) || "USD",
  }, 10, 2400);
  const games = [];
  for (const item of data.products) {
    const { id, title, storeLink: url, productState, productType: kind } = item;
    if (!/^\d+$/.test(id) || !title || !["default", "early-access"].includes(productState) ||
        !["game", "pack", "dlc"].includes(kind) ||
        !/^https:\/\/www\.gog\.com\/en\/game\/[\w-]+\/?$/.test(url) ||
        !Number.isFinite(relevance(title, query))) continue;
    const { finalMoney, baseMoney } = item.price || {};
    const price = Number(finalMoney?.amount);
    const currency = finalMoney?.currency;
    if (!Number.isFinite(price) || price <= 0 || !/^[A-Z]{3}$/.test(currency)) continue;
    const original = baseMoney?.currency === currency ? Number(baseMoney.amount) : undefined;
    games.push({
      id: "gog-" + id, title, url,
      image: asset(item.coverHorizontal),
      hero: asset(item.galaxyBackgroundImage),
      // GOG uses "pack" even for base games sold with bonus files.
      ...(kind === "dlc" && { productType: productType(title, "dlc"), requiresBase: true }),
      offers: [{
        store: GOG, source: GOG, type: "direct", drm: "DRM-free", region: country, url,
        ...offerPrice(price, original, currency),
      }],
    });
  }
  return games;
}

function regionFits(region, country) {
  if (region === country || region === "Global") return true;
  if (region === "North America") return country === "US" || country === "CA";
  if (region === "Europe") return europe.has(country);
  return false;
}

async function bundleGames(query, country, featured) {
  const params = { client: "free-games-redeemer" };
  if (query) {
    if (query.length < 2) return [];
    params.q = query;
    params.limit = 5;
  } else {
    const ids = [...new Set(featured.map((game) => game.appId))];
    if (!ids.length) return [];
    params.steam_ids = ids.join(",");
  }
  const data = await getJson("https://superduperbundle.com/api/v1/lookup/", params);
  const games = [];
  for (const entry of data.results) {
    const { name, url, steam_app_id: id, list_price: list, currency } = entry;
    if (
      !name ||
      entry.state !== "price" ||
      currency !== "USD" ||
      !/^https:\/\/superduperbundle\.com\/game\//.test(url)
    )
      continue;
    const offers = [];
    for (const row of entry.offers ?? []) {
      const { store_name: store, price, checked_at: checkedAt } = row;
      const official = row.store_type === "official";
      // The feed publishes only US storefront prices. Outside the US, keep
      // only third-party keys explicitly labelled for the selected region.
      if (official && country !== "US") continue;
      const region = official ? "US" : row.region;
      if (!regionFits(region, country) || !store || !Number.isFinite(price) || price <= 0) continue;
      if (!official && !["marketplace", "retailer"].includes(row.store_type)) continue;
      if (!checkedAt || !(Date.parse(checkedAt) >= Date.now() - 72 * 3600_000)) continue;
      offers.push({
        store,
        source: SDB,
        url,
        checkedAt,
        region,
        drm: row.drm || "Unknown",
        type: official ? "direct" : "key",
        ...offerPrice(price, country === "US" ? list : null, currency),
      });
    }
    if (!offers.length) continue;
    games.push({
      id: "sdb-" + entry.id,
      appId: Number.isSafeInteger(id) && id > 0 ? id : undefined,
      title: name,
      url,
      offers,
      image: asset(entry.image) || (id ? steamArt(id) : ""),
    });
  }
  return games;
}

const directStores = new Map([
  ["1", ["Steam", "Steam"]],
  ["7", ["GOG", "DRM-free"]],
  ["13", ["Ubisoft Store", "Ubisoft Connect"]],
  ["25", ["Epic Games", "Epic Games"]],
]);

async function sharkGames(query) {
  const options = query
    ? { title: query, onSale: 0, pageSize: 60, sortBy: "Title" }
    : { onSale: 1, steamRating: 75, lowerPrice: 1, pageSize: 60, sortBy: "Deal Rating" };
  const [deals, stores] = await Promise.all([
    getJson(SHARK_API + "deals", options),
    getJson(SHARK_API + "stores", {}, 720),
  ]);
  const names = new Map(
    stores.filter((store) => Number(store.isActive)).map((store) => [String(store.storeID), store.storeName]),
  );
  const games = [];
  for (const row of deals) {
    const { dealID, title, gameID } = row;
    const storeID = String(row.storeID);
    const price = Number(row.salePrice);
    if (!names.has(storeID) || !title || !Number.isFinite(price) || price <= 0) continue;
    if (!/^(?:[a-zA-Z0-9+\/=]|%[a-fA-F0-9]{2})+$/.test(dealID || "")) continue;
    const [store, drm] = directStores.get(storeID) ?? [names.get(storeID), "Unknown"];
    // CheapShark returns the ID percent-encoded. Encoding it twice breaks checkout.
    const url = "https://www.cheapshark.com/redirect?dealID=" + dealID;
    const offer = {
      store,
      source: SHARK,
      url,
      drm,
      region: "US",
      type: directStores.has(storeID) ? "direct" : "unknown",
      ...offerPrice(price, Number(row.normalPrice), "USD"),
    };
    const advertised = Number(row.steamAppID);
    const art = asset(row.thumb).match(/\/steam\/(apps|subs|bundles)\/(\d+)\//);
    // CheapShark sometimes puts Steam package IDs in steamAppID. An app
    // sharing that number can be a completely unrelated game.
    const conflict = art && (art[1] !== "apps" || (advertised && advertised !== Number(art[2])));
    const appId = conflict ? undefined :
      Number.isSafeInteger(advertised) && advertised > 0 ? advertised : Number(art?.[2]) || undefined;
    games.push({
      id: appId ? "steam-" + appId : "cs-" + gameID,
      appId,
      title,
      ...(!conflict && reviewStats(row.steamRatingCount, row.steamRatingPercent)),
      image: capsule(row.thumb, appId),
      offers: [offer],
    });
  }
  return games;
}

function identity(title) {
  return title
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function orderOffers(a, b) {
  if (a.currency === b.currency)
    return (
      a.price - b.price ||
      Number(b.type === "direct") - Number(a.type === "direct") ||
      a.store.localeCompare(b.store)
    );
  if (a.currency === "USD") return 1;
  if (b.currency === "USD") return -1;
  return a.currency.localeCompare(b.currency);
}

export function offerKey(offer) {
  return [identity(offer.store), offer.currency, offer.region, offer.drm, offer.type].join("|");
}

export function mergeOffer(offers, candidate) {
  // A store may sell both a global Steam key and a region-bound key for a different launcher.
  const matching = offers.findIndex((offer) => offerKey(offer) === offerKey(candidate));
  if (matching < 0) {
    offers.push(candidate);
    return;
  }
  const previous = offers[matching];
  // Prefer the actual store over stale copies of its price in aggregators.
  if (
    candidate.source === STEAM || candidate.source === GOG ||
    (previous.source !== STEAM && previous.source !== GOG &&
      (candidate.price < previous.price ||
        (candidate.price === previous.price && candidate.source === SHARK)))
  )
    offers[matching] = candidate;
}

function prepare(game) {
  game.productType ||= productType(game.title);
  const label = edition(game.title);
  if (label) game.edition = label;
  // Keep a priced listing whose activation is unknown only where it adds information.
  game.offers = game.offers.filter(
    (o) =>
      o.type !== "unknown" ||
      !game.offers.some(
        (other) =>
          other.type !== "unknown" &&
          identity(other.store) === identity(o.store) &&
          o.region === other.region &&
          o.currency === other.currency &&
          other.price <= o.price,
      ),
  );
  game.offers.sort(orderOffers);
  game.url = game.offers[0].url;
  return game;
}

// Keep featured sales and comparison-ready listings in view alongside
// very deep discounts on inexpensive titles.
function featuredScore(game) {
  const best = game.offers[0];
  const savings = (best.originalPrice ?? best.price) - best.price;
  return (
    popularity(game) * 12 +
    (best.discount ?? 0) * 0.6 +
    Math.min(savings, 50) * 0.4 +
    Math.min(5, game.offers.length - 1) * 3 +
    (game.productType === "Game" ? 20 : 0)
  );
}

const pageSize = 32;
const maxPage = 20;

// The default feed and text searches keep their existing provider mix.
// Only explicit, bounded pages of the unfiltered catalog use Steam specials.
export function dealPage(params) {
  const input = params.get("page") ?? "0";
  if (!/^(0|[1-9]\d?)$/.test(input) || +input > maxPage || params.getAll("page").length > 1 ||
      (+input && (params.get("q")?.trim() || params.has("compare")))) return -1;
  return Number(input);
}

export async function moreDeals(country, page) {
  if (!Number.isInteger(page) || page < 1 || page > maxPage || !/^[a-z]{2}$/i.test(country))
    throw new Error("Invalid deals page");
  country = country.toUpperCase();
  const start = (page - 1) * pageSize;
  const results = await getJson("https://store.steampowered.com/search/results/", {
    start, count: pageSize, specials: 1, category1: 998, infinite: 1, l: "english", cc: country, sort_by: "_ASC",
  }, 5);
  if (!results.success || results.start !== start || !Number.isSafeInteger(results.total_count) ||
      typeof results.results_html !== "string") throw new Error("Steam search unavailable");
  const ids = new Set();
  for (const match of results.results_html.matchAll(/data-ds-appid="([1-9]\d{0,9})"/g)) {
    ids.add(Number(match[1]));
    if (ids.size === pageSize) break;
  }
  if (!ids.size) {
    if (start < results.total_count) throw new Error("Steam search unavailable");
    return { games: [], sources: [{ name: STEAM, ok: true, count: 0 }], hasMore: false };
  }
  // One batch per source. Browse supplies ratings and full artwork, whereas
  // price_overview supplies the actual currency (symbols such as $ are ambiguous).
  const appIds = [...ids];
  const [metadata, prices, keys] = await Promise.all([
    steamMetadata(appIds.map(appid => ({ appid })), country, 5, 3400),
    getJson("https://store.steampowered.com/api/appdetails/", {
      appids: appIds.join(","), cc: country, filters: "price_overview",
    }, 5),
    bundleGames("", country, appIds.map(appId => ({ appId }))).catch(() => null),
  ]);
  const items = new Map();
  for (const item of metadata.response.store_items) {
    const { appid: id, name, best_purchase_option: offer } = item;
    const price = prices[id]?.data?.price_overview;
    if (!ids.has(id) || item.success !== 1 || !item.visible || item.type !== 0 || item.item_type !== 0 ||
        item.is_free || typeof name !== "string" || !prices[id]?.success || !price ||
        !Number.isSafeInteger(price.final) || price.final <= 0 || !Number.isSafeInteger(price.initial) ||
        price.initial <= price.final || offer?.is_free_to_keep || offer?.must_purchase_as_set ||
        offer?.included_game_count > 1) continue;
    const ends = (offer?.active_discounts ?? []).map(d => d.discount_end_date)
      .filter(end => Number.isInteger(end) && end > 0 && end <= 0xffffffff);
    items.set(id, {
      id, name, price, type: 0, discounted: true,
      discount_expiration: ends.length ? Math.min(...ends) : undefined,
      ...steamReviews(item), ...steamArtwork(item.assets),
    });
  }
  const rows = steamListings(items.values(), country, "");
  const byId = new Map(rows.map(game => [game.appId, game]));
  let keyCount = 0;
  for (const listing of keys || []) {
    const game = byId.get(listing.appId);
    if (!game || !sameProduct(game, listing)) continue;
    for (const offer of listing.offers) mergeOffer(game.offers, offer);
    keyCount++;
  }
  for (const game of rows) {
    const { image, hero, reviewCount, rating } = items.get(game.appId);
    Object.assign(game, reviewStats(reviewCount, rating), image && { image }, hero && { hero });
    prepare(game);
  }
  if (!rows.length) throw new Error("Steam prices unavailable");
  return {
    games: finalGames(rows, "", false),
    sources: [{ name: STEAM, ok: true, count: rows.length }, { name: SDB, ok: !!keys, count: keyCount }],
    hasMore: page < maxPage && start + pageSize < results.total_count,
  };
}

function combine(lists, query) {
  const byTitle = new Map();
  const entries = lists.flat().filter((item) => !query || Number.isFinite(relevance(item.title, query)));
  // Bind explicit Steam IDs first. A provider with an ambiguous title and no ID
  // must not choose a match arbitrarily (e.g. a remake and its namesake).
  for (const item of entries.sort((a, b) => Number(!a.appId) - Number(!b.appId))) {
    // A single Steam app ID can represent multiple editions in third-party
    // feeds, so a shared ID is insufficient to merge their prices.
    const key = productKey(item.title);
    if (!key) continue;
    const bucket = byTitle.get(key) || [];
    const match =
      !item.appId && bucket.length > 1
        ? bucket.find((g) => !g.appId)
        : bucket.find((g) => sameProduct(g, item));
    if (!match) {
      const offers = [];
      for (const offer of item.offers) mergeOffer(offers, offer);
      bucket.push({ ...item, offers });
      byTitle.set(key, bucket);
      continue;
    }
    if (!match.image) match.image = item.image;
    if (!match.hero && item.hero) match.hero = item.hero;
    if (!match.reviewCount && item.reviewCount) Object.assign(match, reviewStats(item.reviewCount, item.rating));
    if (item.productType) match.productType = item.productType;
    if (item.requiresBase) match.requiresBase = true;
    for (const offer of item.offers) mergeOffer(match.offers, offer);
  }
  const games = [...byTitle.values()].flat().map(prepare);
  return query ? games : games.filter((g) => g.offers[0].discount > 0);
}

export async function searchDeals(query = "", country = "US", withShark = true) {
  const { query: term, dlc } = searchTerm(query);
  const code = /^[a-z]{2}$/i.test(country) ? country.toUpperCase() : "US";
  if (term && !identity(term)) return { games: [], sources: [] };
  const steam = steamGames(term, code);
  const tasks = [
    [STEAM, steam],
    [SDB, term ? bundleGames(term, code) : steam.then((games) => bundleGames("", code, games))],
  ];
  if (term.length >= 2) tasks.push([GOG, gogGames(term, code)]);
  if (withShark && code === "US") tasks.push([SHARK, sharkGames(term)]);
  const results = await Promise.allSettled(tasks.map(([, task]) => task));
  const sources = results.map((result, i) => {
    const name = tasks[i][0];
    if (result.status === "fulfilled") {
      return { name, ok: true, count: new Set(result.value.map((row) => row.id)).size };
    }
    const error = result.reason?.message === "Rate limited" ? "Rate limited" : "Temporarily unavailable";
    return { name, ok: false, count: 0, error };
  });
  const games = combine(
    results.map((result) => result.value ?? []),
    term,
  );
  await addSteamDetails(games.slice(0, 40), code).catch(() => {}); // Fall back to provider metadata.
  return { games: finalGames(games, term, dlc), sources };
}

function finalGames(games, term, dlc) {
  // Retain Steam identity on third-party rows for the optional browser merge.
  for (const game of games) if (!game.appId || game.id.startsWith("steam-")) delete game.appId;
  // Editions sometimes reuse an app ID. Keep different editions independently saveable.
  const used = new Set();
  for (const g of games) {
    if (used.has(g.id)) g.id += "-" + identity(g.title);
    used.add(g.id);
  }
  if (dlc) games = games.filter((g) => g.requiresBase || ["DLC", "Pack"].includes(g.productType));
  if (!term) return games.sort((a, b) => featuredScore(b) - featuredScore(a)).slice(0, 36);
  const ranked = rankProducts(games, term);
  const limit = 24;
  if (ranked.length <= limit) return ranked;
  // Protect both comparison sections, including after the browser merges
  // US offers. Unused slots go to the best remaining matches in rank order.
  const extra = g => g.requiresBase || g.productType !== "Game";
  const selected = new Set([
    ...ranked.filter(g => !extra(g)).slice(0, 8),
    ...ranked.filter(extra).slice(0, 8),
  ]);
  for (const game of ranked) {
    if (selected.size === limit) break;
    selected.add(game);
  }
  return ranked.filter(g => selected.has(g));
}

// CheapShark serves its public, CORS-enabled feed directly to the visitor's browser.
// No login, site session, or private profile information is sent with the search.
export async function addUSOffers(pending, query) {
  const { query: term, dlc } = searchTerm(query);
  if (term && !identity(term)) return pending;
  const [data, additional] = await Promise.all([pending, sharkGames(term).catch(() => null)]);
  const source = { name: SHARK, ok: !!additional, count: new Set((additional || []).map((g) => g.id)).size };
  const prior = data.games.map((game) => ({
    ...game,
    appId: game.appId || Number(game.id.match(/^steam-(\d+)(?:-|$)/)?.[1]) || undefined,
  }));
  const games = additional ? finalGames(combine([prior, additional], term), term, dlc) : data.games;
  return { ...data, games, sources: [...data.sources, source] };
}
