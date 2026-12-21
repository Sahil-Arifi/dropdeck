// These feeds are public. No account identifiers, cookies, or authorization headers.
import {steamReviews} from "./products.mjs";
const EPIC = "Epic Games";
const EPIC_STORE = "https://store.epicgames.com/en-US/";
const STEAM = "https://store.steampowered.com/";
const STEAM_ART = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/";
const LOOT = "https://feed.eikowagenknecht.com/lootscraper_";
const GP = "GamerPower";
const PRIME = "Prime Gaming";
const INDIE = "IndieGala";

async function read(url, as = "json") {
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error("Feed returned " + response.status);
  return response[as]();
}

// Steam search and metadata are read-only. One short retry covers a lost
// connection or transient gateway failure. Respect rate limits and Retry-After.
async function steamRead(url) {
  for (const timeout of [4000, 2000]) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (response.ok) return await response.json();
    } catch (error) {
      if (timeout === 4000 && (error.name === "TimeoutError" || error instanceof TypeError)) continue;
      throw error;
    }
    await response.body?.cancel().catch(() => {});
    if (timeout !== 4000 || ![502, 503, 504].includes(response.status) || response.headers.has("Retry-After"))
      throw new Error("Steam unavailable");
  }
}

function link(value, allowed) {
  if (!value?.startsWith?.("https://")) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && !url.port && allowed.test(url.hostname)) return url.href;
  } catch {
    /* Malformed data should drop one offer, not the whole catalog. */
  }
}

function text(value = "") {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return String(value)
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp|#\d{1,6});/g,
      (_, code) => entities[code] ?? String.fromCodePoint(Number(code.slice(1))),
    )
    .trim();
}

function key(title) {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function utc(date) {
  if (!date || date === "N/A") return;
  const ms = Date.parse(date.replace(" ", "T") + "Z");
  if (Number.isFinite(ms)) return new Date(ms).toISOString();
}

function price(originalPrice, currency) {
  if (Number.isFinite(originalPrice) && originalPrice > 0 && /^[A-Z]{3}$/.test(currency)) {
    return { originalPrice, currency };
  }
}

function steamAsset(item, name) {
  const path = item.assets?.[name + "_2x"] || item.assets?.[name];
  if (path && /^[\w./-]+$/.test(path)) return STEAM_ART + item.appid + "/" + path;
}

async function steamDetails(ids, country) {
  if (!ids.length) return [];
  const request = {
    ids: ids.map((appid) => ({ appid })),
    context: { language: "english", country_code: country },
    data_request: { include_reviews: true, include_assets: true, include_basic_info: true, include_platforms: true },
  };
  const data = await steamRead(
    "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" +
      encodeURIComponent(JSON.stringify(request)),
  );
  if (!Array.isArray(data.response?.store_items)) throw new Error("Missing Steam games");
  return data.response.store_items.filter(
    (item) => item.success === 1 && item.visible && ids.includes(item.appid),
  );
}

// Search provides candidate IDs. Store metadata distinguishes 100%-off licenses,
// add-ons, free weekends and free-to-play games, and supplies exact UTC deadlines.
async function steam(country, specials, query = "") {
  const filters = specials ? "&specials=1&sort_by=Price_ASC" : "&category1=998";
  const term = query ? "&" + new URLSearchParams({ term: query }) : "";
  const results = await steamRead(
    STEAM +
      "search/results/?start=0&count=100&maxprice=free&infinite=1&l=english&cc=" +
      country +
      filters +
      term,
  );
  if (!results.success) throw new Error("Steam search unavailable");
  const ids = [
    ...new Set(Array.from(results.results_html.matchAll(/data-ds-appid="(\d+)"/g), (m) => Number(m[1]))),
  ].slice(0, 100);
  const items = await steamDetails(ids, country);
  const games = [];
  for (const item of items) {
    if (item.is_free !== true || ![0, 4].includes(item.type)) continue;
    const offer = item.best_purchase_option;
    // Steam returns cents as a string or a number. Null and empty prices must
    // never pass as zero, and a promotion needs an unexpired UNIX timestamp.
    const keep = offer?.is_free_to_keep === true;
    if (keep && (
      ![0, "0"].includes(offer.final_price_in_cents) ||
      !Number.isInteger(offer.free_to_keep_ends) || offer.free_to_keep_ends > 0xffffffff ||
      offer.free_to_keep_ends * 1000 <= Date.now()
    )) continue;
    const trial = !keep && item.is_free_temporarily;
    if (!keep && !trial && (specials || item.type === 4)) continue;
    const end = keep ? offer.free_to_keep_ends : item.free_weekend?.end_time;
    games.push({
      ...steamReviews(item),
      id: "steam-" + item.appid,
      title: item.name,
      store: "Steam",
      kind: trial ? "trial" : item.type === 4 ? "dlc" : keep ? "keep" : "play",
      ...(keep && item.type === 0 && item.visible === true && !item.free_weekend?.end_time &&
        !offer.must_purchase_as_set && !(offer.included_game_count > 1) && { steamKeep: true }),
      url: STEAM + "app/" + item.appid + "/",
      image: steamAsset(item, "main_capsule") || steamAsset(item, "header"),
      hero: steamAsset(item, "library_hero"),
      description: text(item.basic_info?.short_description),
      platforms: ["windows", "mac", "linux"]
        .filter((os) => item.platforms?.[os])
        .map((os) => ({ windows: "Windows", mac: "macOS", linux: "Linux" })[os]),
      endsAt: end > 0 ? new Date(end * 1000).toISOString() : undefined,
      ...(keep && country === "US" && price(offer.original_price_in_cents / 100, "USD")),
    });
  }
  return games;
}

function region(country) {
  return typeof country === "string" && /^[a-z]{2}$/i.test(country) ? country.toUpperCase() : "US";
}

// Steam filters its whole catalog by name before selecting the first page.
export async function searchFree(query, country = "US") {
  const term = typeof query === "string" ? query.trim().slice(0, 120) : "";
  const name = key(term.replace(/^the\s+/i, ""));
  if (!name) return [];
  const games = await steam(region(country), false, term);
  const now = Date.now();
  // Steam also returns related titles with no name match.
  return games
    .filter((g) => g.title && g.image && (!g.endsAt || Date.parse(g.endsAt) > now))
    .filter((g) => key(g.title).includes(name) || g.id === "steam-" + term)
    .map((g) => ({ ...g, source: g.kind === "play" ? "Steam Free to Play" : "Steam" }));
}

// The Epic giveaway feed sometimes supplies only an edition logo and title.
// Use an exact base-game match for optional widescreen art, never its price.
async function enrichEpic(game, country) {
  const name = game.title.replace(/\s*[-–:]?\s*(?:deluxe|ultimate|standard|gold|complete) edition$/i, "");
  const matches = await read(
    STEAM + "api/storesearch/?l=english&cc=" + country + "&term=" + encodeURIComponent(name),
  );
  const match = matches.items.find((item) => item.type === "app" && key(item.name) === key(name));
  if (!match) return;
  const [item] = await steamDetails([match.id], country);
  if (!item || item.type !== 0) return;
  Object.assign(game,steamReviews(item));
  game.hero = steamAsset(item, "library_hero") || game.hero;
  game.image = steamAsset(item,"main_capsule") || game.image;
  game.description ||= text(item.basic_info?.short_description);
}

async function epic(country, now) {
  const result = await read(
    "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=" +
      country +
      "&allowCountries=" +
      country,
  );
  const games = [];
  for (const item of result.data.Catalog.searchStore.elements) {
    if (!item.promotions || item.status !== "ACTIVE") continue;
    const total = item.price?.totalPrice;
    const promotions = [
      ...item.promotions.promotionalOffers,
      ...item.promotions.upcomingPromotionalOffers,
    ].flatMap((group) => group.promotionalOffers);
    for (const offer of promotions) {
      const future = Date.parse(offer.startDate) > now;
      if (
        !(Date.parse(offer.endDate) > now) ||
        !Number.isFinite(Date.parse(offer.startDate)) ||
        offer.discountSetting?.discountPercentage !== 0 ||
        (!future && total?.discountPrice !== 0)
      )
        continue;
      const placeholder = /^mystery game/i.test(item.title);
      if (placeholder && !future) continue;
      const slug = [
        item.offerMappings?.[0]?.pageSlug,
        item.productSlug,
        item.catalogNs?.mappings?.[0]?.pageSlug,
      ].find((value) => value && /^[a-z0-9_-]+(?:\/home)?$/i.test(value));
      const hero = ["OfferImageWide", "DieselStoreFrontWide", "VaultClosed", "Thumbnail"]
        .map((type) =>
          link(
            item.keyImages?.find((img) => img.type === type)?.url,
            /^(?:cdn\d+\.epicgames\.com|cdn\d+\.unrealengine\.com)$/,
          ),
        )
        .find(Boolean);
      const image =
        hero?.startsWith("https://cdn1.epicgames.com/") && !hero.includes("?")
          ? hero + "?h=540&quality=high&resize=1&w=960"
          : hero;
      games.push({
        id: "epic-" + item.id,
        title: placeholder ? "Mystery Game" : item.title,
        store: EPIC,
        url: EPIC_STORE + (slug && !placeholder ? "p/" + slug.replace(/\/home$/, "") : "free-games"),
        image,
        hero,
        description: item.description === item.title ? undefined : text(item.description),
        kind: future ? "upcoming" : /ADD_ON|DLC/.test(item.offerType) ? "dlc" : "keep",
        startsAt: offer.startDate,
        endsAt: offer.endDate,
        ...price(total?.originalPrice / 10 ** (total?.currencyInfo?.decimals ?? 2), total?.currencyCode),
      });
      break;
    }
  }
  await Promise.allSettled(
    games
      .filter((g) => g.kind === "keep")
      .slice(0, 2)
      .map((g) => enrichEpic(g, country)),
  );
  return games;
}

async function gog(country) {
  const base =
    "https://catalog.gog.com/v1/catalog?locale=en-US&currencyCode=USD&countryCode=" +
    country +
    "&productType=in:game&price=between:0,0&excludeTags=in:demo,mod,nsfw,sexual-content,nudity&limit=100";
  const { products, productCount } = await read(base);
  if (productCount > 100) products.push(...(await read(base + "&page=2")).products);
  return products
    .filter(
      (p) =>
        p.productType === "game" &&
        p.productState === "default" &&
        p.price?.finalMoney?.amount === "0.00" &&
        !/\b(?:demo|test|redkit|mod|patch|alpha|playable teaser|RTX|comics|prologue|fallout: london)\b/i.test(
          p.title,
        ),
    )
    .map((p) => ({
      id: "gog-" + p.id,
      title: p.title,
      store: "GOG",
      url: link(p.storeLink, /^www\.gog\.com$/),
      image: link(p.coverHorizontal, /^images\.gog-statics\.com$/),
      hero: link(p.galaxyBackgroundImage, /^images\.gog-statics\.com$/),
      genre: p.genres?.[0]?.name,
      kind: Number(p.price.baseMoney?.amount) > 0 ? "keep" : "play",
      ...price(Number(p.price.baseMoney?.amount), p.price.baseMoney?.currency),
    }));
}

async function indieGala() {
  const page = await read("https://freebies.indiegala.com/", "text");
  if (!page.includes("products-col-inner")) throw new Error("Unavailable freebies list");
  return page
    .split("products-col-inner")
    .slice(1)
    .map((row) => {
      const url = link(row.match(/href="([^"]+)"/)?.[1], /^freebies\.indiegala\.com$/);
      const image = link(row.match(/data-img-src="([^"]+)"/)?.[1], /^www\.indiegalacdn\.com$/);
      const title = text(row.match(/product-title">([^<]+)/)?.[1]);
      return { id: "indiegala-" + key(title), title, url, image, store: INDIE, kind: "keep" };
    })
    .filter((g) => !/\b(?:demo|prologue)\b/i.test(g.title));
}

async function prime() {
  const feed = await read(LOOT + "amazon_game.xml", "text");
  if (!feed.includes("<feed ")) throw new Error("Missing Atom feed");
  return Array.from(feed.matchAll(/<entry>([\s\S]+?)<\/entry>/g), ([, entry]) => {
    const url = link(text(entry.match(/<link href="([^"]+)"/)?.[1]), /^luna\.amazon\.com$/);
    const title = text(entry.match(/<title>([^<]+)<\/title>/)?.[1]).replace(/^.+?\(Game, PC\) - /, "");
    return {
      id: "prime-" + key(title),
      title,
      url: url?.split("?")[0],
      store: PRIME,
      kind: "perk",
      image: link(entry.match(/<img src="([^"]+)"/)?.[1], /^m\.media-amazon\.com$/),
      description: text(entry.match(/Description:<\/b> ([^<]+)/)?.[1]),
      genre: text(entry.match(/Genres:<\/b> ([^,<]+)/)?.[1]),
      startsAt: utc(entry.match(/Offer valid from:<\/b> ([^<]+)/)?.[1]),
      endsAt: utc(entry.match(/Offer valid to:<\/b> ([^<]+)/)?.[1]),
    };
  }).filter((g) => g.endsAt && g.url?.startsWith("https://luna.amazon.com/claims/"));
}

const destinations = {
  [EPIC]: /^store\.epicgames\.com$/,
  Steam: /^store\.steampowered\.com$/,
  GOG: /^www\.gog\.com$/,
  "itch.io": /^[a-z0-9-]+\.itch\.io$/,
  STOVE: /^store\.onstove\.com$/,
  [INDIE]: /^freebies\.indiegala\.com$/,
};

// Store artwork and precise closing times checked against the product pages.
// These only enrich matching, live GamerPower listings. They cannot create,
// extend, or resurrect an offer, including when a giveaway ID is reused.
const epicCover = (slug, asset) => ({
  url: EPIC_STORE + "p/" + slug,
  image: "https://cdn1.epicgames.com/spt-assets/" + asset + "?h=540&quality=high&resize=1&w=960",
});
const details = new Map([
  [
    3894,
    {
      title: "Circle Empires",
      until: "2026-12-21T14:00:00Z",
      url: "https://www.gog.com/en/game/circle_empires",
      image: STEAM_ART + "834740/capsule_616x353.jpg",
      hero: STEAM_ART + "834740/library_hero.jpg",
    },
  ],
  [
    3887,
    {
      until: "2027-01-03T23:00:00Z",
      ...epicCover(
        "courier-of-the-dead-a4dcd9",
        "d7fd6e5b2a3d47afb250e5ae7028105e/courier-of-the-dead-tjg6d.png",
      ),
    },
  ],
  [
    3886,
    {
      until: "2026-12-31T22:00:00Z",
      ...epicCover("bunnyhop-a179fb", "e28462dbf32e4750b6e0682e49435c2c/bunnyhop-1gna7.jpg"),
    },
  ],
  [
    3877,
    {
      until: "2027-01-09T01:28:00Z",
      ...epicCover("pinlody-midnight-gold-0befd9", "9659ffacb4dd49aa8b8a3c53be68a6fc/pinlody-6441j.jpg"),
    },
  ],
  [
    3876,
    {
      until: "2027-01-09T01:27:00Z",
      ...epicCover("wondering-heart-411758", "4b4d027289464943a73640029c3a2423/wondering-heart-1lqha.jpg"),
    },
  ],
  [3879, { until: "2026-12-17T16:00:00Z", url: EPIC_STORE + "p/skull-and-bones--deluxe-edition" }],
  [3867, { until: "2026-12-17T09:00:00Z", url: STEAM + "app/3896600/" }],
  [
    1482,
    {
      until: "2027-01-05T18:00:00Z",
      url: "https://parttimeindie.itch.io/will-glow-the-wisp",
      title: "Will Glow the Wisp",
      image: STEAM_ART + "640890/capsule_616x353.jpg",
      hero: STEAM_ART + "640890/library_hero.jpg",
    },
  ],
  [
    3861,
    {
      until: "2026-12-31T17:00:00Z",
      url: "https://garagemonke.itch.io/rulebound",
      usd: 1,
      title: "Rulebound",
      hero: STEAM_ART + "5057050/9e5e7d4ec9efba9e8c8e1410384c3de3ed392261/library_hero.jpg",
      image: STEAM_ART + "5057050/b7eb6c34d919bb5a4b3a1504ea0e389694f6dafe/capsule_616x353_2x.jpg",
    },
  ],
  [
    3878,
    {
      until: "2026-12-22T23:59:00Z",
      url: "https://store.onstove.com/en/games/107166",
      image:
        "https://d2x8kymwjom7h7.cloudfront.net/live/application_no/SGS0104044/studio/169_757x426_ts_1795376737555.png",
    },
  ],
]);

// Inspect one redirect only, without sending credentials or visiting the target.
// Keep the giveaway details page if a recognized storefront cannot be verified.
async function resolve(game, redirect) {
  const url = link(redirect, /^www\.gamerpower\.com$/);
  if (!url?.startsWith("https://www.gamerpower.com/open/")) return;
  const result = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(1700) });
  const target = link(result.headers.get("location"), destinations[game.store]);
  if (target) game.url = target.split("?")[0];
}

async function giveaways(country, now) {
  const feed = await read("https://www.gamerpower.com/api/giveaways");
  if (feed.status === 201) return [];
  const games = [],
    redirects = new Map();
  for (const item of feed) {
    if (item.status !== "Active" || !["Game", "DLC"].includes(item.type) || !item.platforms.includes("PC"))
      continue;
    const endsAt = utc(item.end_date);
    if (
      !(Date.parse(endsAt) > now) ||
      /\d+ ARP|invite code|bonus code|gift pack|beta key/i.test(item.title + " " + item.instructions)
    )
      continue;
    const store = Object.keys(destinations).find((name) =>
      (item.platforms + " " + item.title).toLowerCase().includes(name.toLowerCase()),
    );
    if (!store) continue;
    const title = text(item.title).replace(
      /\s*(?:(?:\((?:Epic Games(?: Store)?|Steam|GOG|Stove|IndieGala|itch\.?io)\)|Steam)\s*)?(?:key )?giveaway!?$/i,
      "",
    );
    const game = {
      id: "gp-" + item.id,
      title,
      store,
      endsAt,
      image: link(item.image, /^www\.gamerpower\.com$/),
      url: link(item.gamerpower_url, /^www\.gamerpower\.com$/),
      description: text(item.description),
      kind:
        item.type === "DLC"
          ? "dlc"
          : /free weekend|free trial|temporarily free to play/i.test(item.title)
            ? "trial"
            : "keep",
      ...(country === "US" && price(Number(item.worth?.replace(/^\$/, "")), "USD")),
    };
    const extra = details.get(item.id);
    if (extra && (!extra.title || key(extra.title) === key(title)) &&
        extra.until.slice(0, 10) === endsAt.slice(0, 10) &&
        destinations[store].test(new URL(extra.url).hostname)) {
      game.endsAt = new Date(Math.min(Date.parse(extra.until), Date.parse(endsAt))).toISOString();
      game.url = extra.url;
      game.image = extra.image || game.image;
      if (extra.hero) game.hero = extra.hero;
      if (extra.usd && country === "US") Object.assign(game, price(extra.usd, "USD"));
    } else {
      redirects.set(game, item.open_giveaway_url);
    }
    games.push(game);
  }
  const pending = [...redirects.keys()].sort((a, b) => Number(a.kind === "dlc") - Number(b.kind === "dlc"));
  await Promise.allSettled(pending.slice(0, 8).map((game) => resolve(game, redirects.get(game))));
  return games;
}

// The directory also contains discontinued games and ad redirects. Restrict
// this supplementary set to known publisher/store destinations.
async function freeToGame() {
  const listings = await read("https://www.freetogame.com/api/games?platform=pc");
  const links = new Map([
    ["Fortnite", EPIC_STORE + "p/fortnite"],
    ["Fall Guys", EPIC_STORE + "p/fall-guys"],
    ["Rocket League", EPIC_STORE + "p/rocket-league"],
    ["Genshin Impact", EPIC_STORE + "p/genshin-impact"],
    ["Valorant", "https://playvalorant.com/en-us/"],
    ["League of Legends", "https://www.leagueoflegends.com/en-us/"],
  ]);
  return listings
    .filter((item) => links.has(item.title))
    .map((item) => ({
      id: "ftg-" + item.id,
      title: item.title,
      genre: item.genre,
      kind: "play",
      store: links.get(item.title).startsWith(EPIC_STORE) ? EPIC : "Other",
      image: link(item.thumbnail, /^www\.freetogame\.com$/),
      url: links.get(item.title),
      description: text(item.short_description),
    }));
}

export async function getFree(country = "US") {
  country = region(country);
  const now = Date.now();
  const feeds = [
    [EPIC, epic(country, now)],
    ["Steam", steam(country, true)],
    ["GOG", gog(country)],
    [INDIE, indieGala()],
    ["LootScraper", prime()],
    // First match wins. This query can still verify a promotion if Steam specials is down.
    ["Steam Free to Play", steam(country, false)],
    [GP, giveaways(country, now)],
    ["FreeToGame", freeToGame()],
  ];
  const results = await Promise.allSettled(feeds.map(([, task]) => task));
  const offers = new Map();
  const sources = results.map((result, index) => {
    const name = feeds[index][0];
    if (result.status === "rejected") return { name, ok: false, count: 0, error: "Feed unavailable" };
    let count = 0;
    for (const g of result.value) {
      if (
        !g.url ||
        !g.image ||
        !g.title ||
        Date.parse(g.endsAt) <= now ||
        (g.kind !== "upcoming" && Date.parse(g.startsAt) > now)
      )
        continue;
      const id = g.store + ":" + key(g.title);
      const original = offers.get(id);
      if (original) {
        // Official times, product URLs and local pricing take precedence.
        original.description ||= g.description;
        if (g.kind === "keep" && original.kind === "keep" && !original.endsAt && g.endsAt)
          original.endsAt = g.endsAt;
        if (!original.originalPrice && g.originalPrice && original.kind === g.kind) {
          Object.assign(original, price(g.originalPrice, g.currency));
        }
        continue;
      }
      // Both official Steam queries can return the same limited-time license.
      offers.set(id, { platforms: ["PC"], ...g, source: g.steamKeep ? "Steam" : name });
      count++;
    }
    return { name, ok: true, count };
  });
  // A single optional lookup for non-Steam giveaways with a verified Steam
  // artwork reference. This never replaces the store, price or eligibility.
  const linked = new Map();
  for (const game of offers.values()) {
    if (game.kind !== "keep" || game.reviewCount || game.store === "Steam") continue;
    const id = (game.hero || game.image).match(/steamstatic\.com\/store_item_assets\/steam\/apps\/(\d+)\//)?.[1];
    if (id && linked.size < 32) linked.set(Number(id),game);
  }
  if (linked.size) {
    const metadata = await steamDetails([...linked.keys()],country).catch(()=>[]);
    for (const item of metadata) {
      const game = linked.get(item.appid);
      if (!game || item.type !== 0 || key(item.name) !== key(game.title)) continue;
      Object.assign(game,steamReviews(item));
      game.image = steamAsset(item,"main_capsule") || game.image;
      game.hero = steamAsset(item,"library_hero") || game.hero;
    }
  }
  const rank = { keep: 0, perk: 1, trial: 2, dlc: 3, upcoming: 4, play: 5 };
  const games = Array.from(offers.values()).sort(
    (a, b) =>
      rank[a.kind] - rank[b.kind] ||
      Number(b.source === EPIC) - Number(a.source === EPIC) ||
      Number(a.source === "GOG") - Number(b.source === "GOG") ||
      (Date.parse(a.endsAt) || Infinity) - (Date.parse(b.endsAt) || Infinity),
  );
  return { games, sources };
}
