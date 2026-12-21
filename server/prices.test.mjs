import test from "node:test";
import assert from "node:assert/strict";
import { getMarketLinks } from "./prices-links.mjs";
import {
  productType, edition, productKey, relevance, searchTerm, compareProducts, rankProducts,
  popularity, sameProduct, steamReviews,
} from "./products.mjs";

const steam = (name, id = 1, currency = "USD") => ({
  name,
  id,
  type: "app",
  price: { initial: 4000, final: 3000, currency },
});
const key = (store_name, price, region = "Global", overrides = {}) => ({
  store_name,
  price,
  region,
  drm: "Steam",
  checked_at: new Date().toISOString(),
  store_type: "marketplace",
  ...overrides,
});
const bundle = (name, offers, overrides = {}) => ({
  name,
  offers,
  id: "example",
  steam_app_id: 1,
  url: "https://superduperbundle.com/game/example/?utm_source=example",
  list_price: 40,
  currency: "USD",
  state: "price",
  ...overrides,
});
const deal = (title, overrides = {}) => ({
  title,
  dealID: "abc%2B123%3D",
  storeID: "15",
  gameID: "101",
  salePrice: "19.45",
  normalPrice: "40",
  ...overrides,
});
const gog = (title, id, amount, overrides = {}) => ({
  title, id, productState: "default", productType: "game",
  price: {
    finalMoney: { amount, currency: "USD" },
    baseMoney: { amount: "59.99", currency: "USD" },
  },
  storeLink: "https://www.gog.com/en/game/" + title.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
  ...overrides,
});

async function mockedSearch(t, fixtures) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const url = new URL(address);
    calls.push(url);
    const endpoint = url.pathname.split("/").filter(Boolean).at(-1);
    const value =
      fixtures[endpoint] ??
      (endpoint === "catalog" ? { products: [] } : undefined) ??
      (endpoint === "stores" ? [{ storeID: "15", storeName: "Fanatical", isActive: 1 }] : undefined);
    if (value === undefined) throw new Error("Missing fixture for " + endpoint);
    assert.match(options.headers["User-Agent"], /Dropdeck/);
    return typeof value === "function" ? value(url) : Response.json(value);
  });
  const { searchDeals, moreDeals } = await import("./prices.mjs?test=" + encodeURIComponent(t.name));
  return { searchDeals, moreDeals, calls };
}

test("more deals batches regional prices and skips duplicates, expired discounts, free games and DLC", async t => {
  const ids = [1, 1, 2, 3, 4, 5, 6, 7, 8];
  const { moreDeals, calls } = await mockedSearch(t, {
    results: {
      success: 1, start: 32, total_count: 41,
      results_html: ids.map(id => `<a data-ds-appid="${id}"></a>`).join(""),
    },
    appdetails: Object.fromEntries(ids.map(id => [id, {
      success: true, data: { price_overview: { initial: 5000, final: id === 4 ? 0 : id === 5 ? 5000 : 2400, currency: "CAD" } },
    }])),
    v1: { response: { store_items: [...new Set([...ids, 9])].map(id => ({
      id, appid: id, item_type: 0, type: id === 2 ? 4 : 0, visible: id !== 3, success: 1,
      is_free: id === 6, name: "Series " + id,
      reviews: { summary_filtered: { review_count: id === 8 ? 50000 : 50, percent_positive: 90 } },
      best_purchase_option: { active_discounts: [{ discount_end_date: id === 7 ? 1 : 4000000000 }] },
      assets: { asset_url_format: "steam/apps/" + id + "/${FILENAME}", header_2x: "large.jpg" },
    })) } },
    lookup: { results: [
      bundle("Series 1", [key("Key shop", 12)]),
      bundle("Series 1 Deluxe Edition", [key("Wrong edition", 2)]),
      bundle("Series 1", [key("Wrong app", 3)], { steam_app_id: 10 }),
    ] },
  });
  const data = await moreDeals("ca", 2);
  assert.equal(data.hasMore, false);
  assert.deepEqual(data.games.map(g => g.title), ["Series 8", "Series 1"]);
  const row = data.games[1];
  assert.match(row.image, /large\.jpg$/);
  assert.match(row.url, /app\/1\/\?cc=CA$/);
  assert.deepEqual(row.offers.map(o => [o.store, o.price, o.currency]), [["Steam", 24, "CAD"], ["Key shop", 12, "USD"]]);
  assert.equal(row.offers[0].endsAt, new Date(4000000000000).toISOString());
  assert.equal(calls.length, 4);
  assert.equal(calls[0].searchParams.get("start"), "32");
  assert.equal(calls[0].searchParams.get("specials"), "1");
  assert.equal(calls[0].searchParams.get("cc"), "CA");
  assert.equal(calls.find(u => u.pathname.endsWith("/appdetails/")).searchParams.get("appids"), "1,2,3,4,5,6,7,8");
  assert.deepEqual(await moreDeals("CA", 2), data);
  assert.equal(calls.length, 4);
});

test("more deals stops at a real end and rejects a missing or mismatched page", async t => {
  const { moreDeals, calls } = await mockedSearch(t, {
    results: url => Response.json({ success: 1, start: 32, total_count: 30, results_html: "" }),
  });
  assert.equal((await moreDeals("US", 2)).hasMore, false);
  await assert.rejects(moreDeals("US", 3), /unavailable/);
  await assert.rejects(moreDeals("US", 0), /Invalid/);
  await assert.rejects(moreDeals("US", 21), /Invalid/);
  assert.equal(calls.length, 2);
});

test("combines matching editions, preserves key metadata and links each price to its source", async (t) => {
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam("Café™: Dawn"), steam("Café™: Dawn Soundtrack", 2)] },
    lookup: {
      results: [
        bundle("Cafe Dawn", [key("Eneba", 11), key("Steam", 39, "Global", { store_type: "official" })]),
        bundle("Cafe Dawn Deluxe", [key("Example", 8.52)], { id: "deluxe" }),
      ],
    },
    deals: [deal("Cafe Dawn")],
    v1: {
      response: {
        store_items: [
          {
            id: 1,
            item_type: 0,
            assets: {
              asset_url_format: "steam/apps/1/${FILENAME}?t=123",
              main_capsule: "x/capsule_616x353.jpg",
              library_hero: "y/library_hero.jpg",
            },
          },
        ],
      },
    },
  });
  const { games, sources } = await searchDeals("Cafe Dawn");
  assert.deepEqual(
    sources.map((x) => x.ok),
    [true, true, true, true],
  );
  assert.equal(games.length, 3);
  const first = games[0];
  assert.equal(first.title, "Café™: Dawn");
  assert.deepEqual(
    first.offers.map((o) => o.store),
    ["Eneba", "Fanatical", "Steam"],
  );
  assert.deepEqual(
    first.offers.map((o) => o.type),
    ["key", "unknown", "direct"],
  );
  assert.equal(first.offers[0].url, "https://superduperbundle.com/game/example/?utm_source=example");
  assert.equal(first.offers[1].url, "https://www.cheapshark.com/redirect?dealID=abc%2B123%3D");
  assert.equal(first.offers[2].price, 30);
  assert.equal(first.offers[2].discount, 25);
  assert.equal(games.find((g) => g.title.endsWith("Deluxe")).offers.length, 1);
  const callCount = calls.length;
  await searchDeals("  Cafe   Dawn  ");
  assert.equal(calls.length, callCount);
});

test("keeps regional Steam and global USD keys distinct and drops mismatched or stale stock", async (t) => {
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam("Test & more", 1, "CAD")] },
    lookup: {
      results: [
        bundle("Test & more", [
          key("CA", 12, "CA"),
          key("World", 8),
          key("NA", 9, "North America"),
          key("US", 2, "US"),
          key("Other", 3, "Europe"),
          key("Missing", 3, null),
          key("Official", 4, "Global", { store_type: "official" }),
          key("Expired", 1, "Global", { checked_at: "2020-03-01T00:00:00Z" }),
        ]),
      ],
    },
  });
  const { games, sources } = await searchDeals("Test & more", "ca");
  assert.deepEqual(
    sources.map((s) => s.name),
    ["Steam", "SuperDuperBundle", "GOG"],
  );
  assert.deepEqual(
    games[0].offers.map((o) => [o.store, o.currency]),
    [
      ["Steam", "CAD"],
      ["World", "USD"],
      ["NA", "USD"],
      ["CA", "USD"],
    ],
  );
  assert.equal(games[0].offers[1].discount, undefined);
  assert.equal(calls[0].searchParams.get("term"), "Test & more");
  assert.equal(calls[0].searchParams.get("cc"), "CA");
  assert.equal(
    calls.some((url) => url.hostname.includes("cheapshark")),
    false,
  );
});

test("featured sales use a single key lookup, return only paid discounts, and resolve wide artwork", async (t) => {
  const special = {
    type: 0,
    id: 3,
    name: "Example",
    discounted: true,
    final_price: 1500,
    original_price: 5000,
    currency: "USD",
  };
  const { searchDeals, calls } = await mockedSearch(t, {
    featuredcategories: {
      specials: {
        items: [
          special,
          { ...special, id: 4, name: "Ended", discount_expiration: 1 },
          { ...special, id: 5, name: "Free", final_price: 0 },
          { ...special, id: 6, name: "Full", discounted: false },
        ],
      },
    },
    lookup: { results: [bundle("Example", [key("Example store", 12.99)], { steam_app_id: 3 })] },
    deals: [deal("Full price", { salePrice: "40" })],
    v1: {
      response: {
        store_items: [
          {
            id: 3,
            item_type: 0,
            assets: {
              asset_url_format: "steam/apps/3/${FILENAME}?t=123",
              main_capsule: "x/capsule_616x353.jpg",
              library_hero: "y/library_hero.jpg",
            },
          },
        ],
      },
    },
  });
  const { games } = await searchDeals();
  assert.equal(calls.find((u) => u.pathname.endsWith("lookup/")).searchParams.get("steam_ids"), "3");
  assert.equal(games.length, 1);
  assert.equal(games[0].offers[0].price, 12.99);
  assert.match(games[0].image, /x\/capsule_616x353.jpg\?t=123$/);
  assert.match(games[0].hero, /y\/library_hero.jpg\?t=123$/);
});

test("rejects unsafe URLs, respects rate limits and still serves working providers", async (t) => {
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: () => new Response("slow down", { status: 429, headers: { "retry-after": "20" } }),
    lookup: {
      results: [
        bundle("Test No", [key("Fake", 1)], { url: "https://superduperbundle.com.invalid/game/example/" }),
      ],
    },
    deals: [deal("Test OK", { thumb: "javascript:alert()" }), deal("Test Bad", { dealID: "x&next=bad" })],
  });
  const { games, sources } = await searchDeals("Test");
  assert.equal(sources[0].ok, false);
  assert.equal(sources[0].error, "Rate limited");
  assert.deepEqual(
    games.map((g) => g.title),
    ["Test OK"],
  );
  assert.equal(games[0].image, "");
  await searchDeals("Different game");
  assert.equal(calls.filter((u) => u.hostname === "store.steampowered.com").length, 1);
});

test("marketplace links encode user input and preserve G2A format, region and platform filters", () => {
  const title = "Game & sequel #2";
  const account = getMarketLinks(title, "US", { type: "account", drm: "Steam", region: "Global" });
  assert.deepEqual(
    account.map((link) => link.store),
    ["G2A"],
  );
  const url = new URL(account[0].url);
  assert.equal(url.searchParams.get("query"), title);
  assert.equal(url.searchParams.get("f[platform][0]"), "1");
  assert.equal(url.searchParams.get("f[region][0]"), "8355");
  assert.equal(url.searchParams.get("f[type][0]"), "9");
  const keys = getMarketLinks(title, "US", { type: "key", drm: "Steam", region: "US" });
  assert.match(new URL(keys[0].url).searchParams.get("query"), /Key United States/);
  assert.deepEqual(getMarketLinks("  "), []);
});

test("a real Steam app thumbnail links to the same library ID, a package does not", async (t) => {
  const { searchDeals } = await mockedSearch(t, {
    storesearch: { items: [] },
    lookup: { results: [] },
    deals: [
      deal("World", {
        thumb: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/999/header.jpg",
      }),
      deal("World Extra", {
        gameID: "202",
        steamAppID: "111",
        steamRatingCount: "20000",
        steamRatingPercent: "98",
        thumb: "https://shared.akamai.steamstatic.com/store_item_assets/steam/subs/111/header.jpg",
      }),
    ],
  });
  const data = await searchDeals("World");
  assert.deepEqual(
    data.games.map((g) => g.id),
    ["steam-999", "cs-202"],
  );
  assert.equal(data.games[1].rating, undefined);
});

test("US browser comparisons merge the public price feed once without dropping the other sources", async (t) => {
  const { calls } = await mockedSearch(t, {
    deals: [
      deal("World", {
        thumb: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/88/header.jpg",
      }),
    ],
  });
  const { addUSOffers } = await import("./prices.mjs?browser");
  const base = {
    games: [
      {
        id: "steam-88",
        title: "World",
        image: "",
        offers: [
          {
            store: "Steam",
            source: "Steam",
            price: 45,
            currency: "USD",
            url: "https://store.steampowered.com/app/88/",
          },
        ],
      },
    ],
    sources: [{ name: "Steam", ok: true, count: 1 }],
  };
  const data = await addUSOffers(Promise.resolve(base), "World");
  assert.deepEqual(
    data.games[0].offers.map((o) => o.price),
    [19.45, 45],
  );
  assert.equal(data.sources[1].name, "CheapShark");
  assert.equal(data.sources[1].ok, true);
  assert.equal(calls.length, 2);
});

test("word boundaries, aliases and sequel numbers exclude unrelated titles", () => {
  assert.equal(searchTerm("GTA5").query, "Grand Theft Auto V");
  assert.equal(searchTerm("rdr2").query, "Red Dead Redemption 2");
  assert.equal(productKey("Baldur’s Gate III"), productKey("BG3"));
  assert.equal(productKey("GTA 5"), productKey("Grand Theft Auto V"));
  assert.notEqual(productKey("Game"), productKey("Game+"));
  for (const [title, term] of [
    ["Dragon Song Tavern", "GTA"],
    ["The Bogtavern", "GTA 5"],
    ["Dark Souls III", "Ark"],
    ["Final Fantasy XIV", "Final Fantasy IV"],
    ["FIFA 20", "FIFA 2"],
    ["Grand Theft Auto IV", "GTA 5"],
    ["Elden Ring", "Ring Elden"],
    ["Halo: Reach", "Halo 3"],
  ])
    assert.equal(relevance(title, term), Infinity);
  assert.ok(Number.isFinite(relevance("The Witcher 3: Wild Hunt", "Witcher 3")));
});

test("product names distinguish games, editions, add-ons, packs and bundles", () => {
  assert.equal(productType("Garry's Mod"), "Game");
  assert.equal(productType("The Jackbox Party Pack 5"), "Game");
  assert.equal(productType("Series: Quest", "dlc"), "DLC");
  assert.equal(productType("Series: Quest Soundtrack", "dlc"), "Soundtrack");
  assert.equal(productType("Series - 3 Pack", "dlc"), "Pack");
  assert.equal(productType("Series - Total Conversion", "mod"), "Mod");
  assert.equal(productType("Series - Deluxe Bundle"), "Bundle");
  assert.equal(productType("Series Deluxe Edition"), "Game");
  assert.equal(edition("Series Ultimate Edition"), "Ultimate");
  assert.equal(edition("Series: Game of the Year Edition"), "Game of the Year");
});

test("GTA 5 uses one expanded search per source and puts the game before Shark Card bundles", async (t) => {
  const name = "Grand Theft Auto V Enhanced";
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam(name), steam("Grand Theft Auto IV", 2)] },
    lookup: { results: [bundle(name, [key("Eneba", 19)])] },
    deals: [deal("The Bogtavern"), deal(name + " and Great White Shark Card"), deal("Dragon Song Tavern")],
  });
  const { games } = await searchDeals("GTA 5");
  assert.deepEqual(
    games.map((g) => g.productType),
    ["Game", "Bundle"],
  );
  assert.equal(games[0].title, name);
  assert.equal(games[0].offers.length, 2);
  assert.equal(calls.filter((c) => c.searchParams.get("term") === "Grand Theft Auto V").length, 1);
  assert.equal(calls.length, 6);
});

test("Steam metadata labels DLC with no title hint without contaminating other editions", async (t) => {
  const title = "Series: North";
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam("Series", 1), steam(title, 2)] },
    lookup: { results: [] },
    deals: [deal(title + " Deluxe Edition", { steamAppID: "2" })],
    v1: { response: { store_items: [{ item_type: 0, id: 2, type: 4, name: title }] } },
  });
  const { games } = await searchDeals("Series");
  assert.deepEqual(
    games.map((g) => [g.title, g.productType]),
    [
      ["Series", "Game"],
      [title + " Deluxe Edition", "Game"],
      [title, "DLC"],
    ],
  );
  assert.equal(games[2].requiresBase, true);
  assert.equal(new Set(games.map((g) => g.id)).size, 3);
  const dlc = await searchDeals("Series DLC");
  assert.deepEqual(
    dlc.games.map((g) => g.title),
    [title],
  );
  assert.equal(calls.filter((u) => u.pathname.endsWith("GetItems/v1/")).length, 1);
});

test("same store keeps separate launchers and regions, while exact duplicates use the cheapest", async (t) => {
  const { searchDeals } = await mockedSearch(t, {
    storesearch: { items: [steam("Game")] },
    lookup: {
      results: [
        bundle("Game", [
          key("Shop", 15),
          key("Shop", 12),
          key("Shop", 16, "US"),
          key("Shop", 13, "Global", { drm: "Epic Games" }),
          key("Shop", 1, "Europe"),
          key("Shop", 2, "US", { store_type: "account" }),
        ]),
      ],
    },
    deals: [],
  });
  const { games } = await searchDeals("Game");
  assert.deepEqual(
    games[0].offers.map((o) => [o.price, o.region, o.drm]),
    [
      [12, "Global", "Steam"],
      [13, "Global", "Epic Games"],
      [16, "US", "Steam"],
      [30, "US", "Steam"],
    ],
  );
});

test("a shared title with conflicting Steam IDs does not absorb ambiguous offers", async (t) => {
  const { searchDeals } = await mockedSearch(t, {
    storesearch: { items: [steam("Game", 101), steam("Game", 202)] },
    lookup: { results: [] },
    deals: [deal("Game")],
  });
  const { games } = await searchDeals("Game");
  assert.equal(games.length, 3);
  assert.ok(games.every((g) => g.offers.length === 1));
});

test("only a nonempty featured catalog is public and comparisons omit the separate free search", async (t) => {
  const { calls } = await mockedSearch(t, {
    featuredcategories: {
      specials: {
        items: [
          {
            id: 100,
            type: 0,
            name: "Series",
            discounted: true,
            final_price: 2200,
            original_price: 3200,
            currency: "USD",
          },
        ],
      },
    },
    storesearch: { items: [steam("Series", 100)] },
    lookup: { results: [] },
  });
  const { default: handler } = await import("../api/deals.mjs");
  const request = async (url) => {
    let cache, body;
    await handler(
      { method: "GET", url },
      {
        setHeader(name, value) {
          if (name === "Cache-Control") cache = value;
        },
        json(data) {
          body = data;
        },
      },
    );
    return { cache, body };
  };
  const featured = await request("/api/deals?cc=US&browser=1");
  assert.equal(featured.cache, "public, max-age=60, s-maxage=120");
  assert.equal(featured.body.games.length, 1);
  const detail = await request("/api/deals?cc=US&browser=1&q=Series&compare=1");
  assert.equal(detail.cache, "private, no-store");
  assert.equal(detail.body.games.length, 1);
  assert.ok(calls.every((u) => !u.pathname.includes("search/results") && !u.hostname.includes("cheapshark")));
});

test("Cyberpunk ranks by reviews and keeps the GOG early-access price on SFX only", async (t) => {
  const main = "Cyberpunk 2077", sfx = "Cyberpunk SFX", expansion = main + ": Phantom Liberty";
  const metadata = (id, name, review_count, percent_positive, type = 0) => ({
    item_type: 0, id, name, type, reviews: { summary_filtered: { review_count, percent_positive } },
  });
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam(sfx, 1465260), steam(main, 1091500), steam(expansion, 2138330)] },
    catalog: { products: [
      gog(sfx, 1, "0.85", { productState: "early-access" }),
      gog(main, 2, "17.99", { productType: "pack" }),
      gog(expansion, 3, "17.99", { productType: "dlc" }),
      gog(main + ": Ultimate Edition", 4, "31.99", { productType: "pack" }),
      gog("Unrelated", 5, "0.01"),
      gog(main, 6, "0.05", { storeLink: "https://www.gog.com.example.org/en/game/fake" }),
      gog(main, 7, "0.03", { productState: "unavailable" }),
    ] },
    lookup: { results: [
      bundle(main, [key("Shop", 21.28, "Global", { drm: "GOG" })], { steam_app_id: 1091500 }),
    ] },
    stores: [{ storeID: "7", storeName: "GOG", isActive: 1 }],
    deals: [
      deal(sfx, { storeID: "7", steamAppID: "1465260", salePrice: "0.79" }),
      deal(main, { storeID: "7", steamAppID: "1091500", salePrice: "9.99" }),
    ],
    v1: { response: { store_items: [
      metadata(1465260, sfx, 209, 80), metadata(1091500, main, 920463, 87),
      metadata(2138330, expansion, 23041, 89, 4),
    ] } },
  });
  const { games } = await searchDeals("Cyberpunk");
  assert.equal(games.length, 4);
  assert.equal(games[0].title, main);
  assert.equal(games[0].reviewCount, 920463);
  assert.equal(games[0].rating, 87);
  assert.equal(games[0].productType, "Game");
  assert.equal(games[0].offers[0].price, 17.99);
  assert.equal(games[0].offers[0].source, "GOG");
  assert.equal(games[0].url, games[0].offers[0].url);
  assert.equal(games.find((g) => g.title === sfx).offers[0].price, 0.85);
  assert.equal(games.find((g) => g.edition === "Ultimate").offers[0].price, 31.99);
  assert.equal(games.find((g) => g.title === expansion).requiresBase, true);
  const details = calls.filter((url) => url.pathname.endsWith("GetItems/v1/"));
  assert.equal(details.length, 1);
  assert.equal(JSON.parse(details[0].searchParams.get("input_json")).data_request.include_reviews, true);
  assert.equal(calls.filter((url) => url.hostname === "catalog.gog.com").length, 1);
  const exact = await searchDeals(sfx);
  assert.deepEqual(exact.games.map((g) => [g.title, g.offers[0].price]), [[sfx, 0.85]]);
});

test("crowded comparisons keep top games and add-ons through both result limits", async (t) => {
  const base = "Series", expansion = "Series Expansion";
  const others = Array.from({ length: 30 }, (_, i) => "Series Spin-Off " + i);
  const { searchDeals } = await mockedSearch(t, {
    storesearch: { items: [steam(base), ...others.map((name, i) => steam(name, i + 2))] },
    lookup: { results: [] },
    catalog: { products: [gog(expansion, 70, "8.00", { productType: "dlc" })] },
    deals: others.map((title, i) => deal("Series Another " + i, { gameID: String(100 + i) })),
  });
  const data = await searchDeals("Series", "US", false);
  const { addUSOffers } = await import("./prices.mjs?crowded");
  const merged = await addUSOffers(Promise.resolve(data), "Series");
  assert.equal(merged.sources.at(-1).count, 30);
  for (const { games } of [data, merged]) {
    assert.equal(games.length, 24);
    assert.equal(games[0].title, base);
    assert.equal(games.filter(g => g.productType === "Game").length, 23);
    assert.deepEqual(games.filter(g => g.requiresBase).map(g => g.title), [expansion]);
  }
  const onlyDlc = await searchDeals("Series DLC");
  assert.deepEqual(onlyDlc.games.map(g => g.title), [expansion]);
});

test("direct GOG offers use regional prices, preserve alternate keys and never convert currencies", async (t) => {
  const title = "Local Game";
  const { searchDeals, calls } = await mockedSearch(t, {
    storesearch: { items: [steam(title, 1, "GBP")] },
    catalog: { products: [
      gog(title, 300, "19.99", { price: {
        finalMoney: { amount: "14.99", currency: "GBP" }, baseMoney: { amount: "70", currency: "USD" },
      } }),
    ] },
    lookup: { results: [bundle(title, [
      key("World", 11, "Global", { drm: "GOG" }),
      key("Wrong region", 4, "US"), key("No region", 3, null),
    ])] },
  });
  const { games } = await searchDeals(title, "GB");
  const params = calls.find((u) => u.hostname === "catalog.gog.com").searchParams;
  assert.equal(params.get("countryCode"), "GB");
  assert.equal(params.get("currencyCode"), "GBP");
  assert.deepEqual(games[0].offers.map((o) => [o.store, o.currency, o.region, o.drm, o.type]), [
    ["GOG", "GBP", "GB", "DRM-free", "direct"],
    ["Steam", "GBP", "GB", "Steam", "direct"],
    ["World", "USD", "Global", "GOG", "key"],
  ]);
  assert.equal(games[0].offers[0].discount, undefined);
});

test("rankings prefer exact titles, then popular matches over a handful of perfect reviews", () => {
  const popular = { title: "The Witcher 3", reviewCount: 100000, rating: 94 };
  const small = { title: "Witcher Dice", reviewCount: 3, rating: 100 };
  const exact = { title: "Witcher" };
  const sorted = rankProducts([small, popular, exact], "Witcher");
  assert.deepEqual(sorted, [exact, popular, small]);
  assert.ok(compareProducts(popular, small, "Witcher") < 0);
  assert.ok(popularity(popular) > popularity(small));
  assert.equal(popularity({ reviewCount: 100, rating: 900 }), 0);
  assert.deepEqual(steamReviews({ reviews: { summary_unfiltered: { review_count: 7, percent_positive: 100 } } }),
    { reviewCount: 7, rating: 100 });
  assert.equal(sameProduct({ title: "A", productType: "DLC" }, { title: "A", productType: "Game" }), false);
  assert.equal(sameProduct({ title: "A", edition: "Deluxe" }, { title: "A", edition: "Standard" }), false);
});

test("browser-only CheapShark results carry ratings and do not override direct prices", async (t) => {
  const { calls } = await mockedSearch(t, {
    stores: [{ storeID: "7", storeName: "GOG", isActive: 1 }],
    deals: [
      deal("Quest Two", { storeID: "7", salePrice: "0.50", steamAppID: "42", steamRatingCount: "47600", steamRatingPercent: "87" }),
      deal("Quest One", { storeID: "7", steamAppID: "44", steamRatingCount: "1", steamRatingPercent: "100" }),
    ],
  });
  const { addUSOffers } = await import("./prices.mjs?browser-ratings");
  const offer = { store: "GOG", source: "GOG", price: 14, currency: "USD", type: "direct",
    region: "US", drm: "DRM-free", url: "https://www.gog.com/en/game/quest_two" };
  const original = { games: [{ id: "gog-42", title: "Quest Two", image: "", offers: [offer] }], sources: [] };
  const { games } = await addUSOffers(Promise.resolve(original), "Quest");
  assert.equal(games[0].title, "Quest Two");
  assert.equal(games[0].rating, 87);
  assert.equal(games[0].reviewCount, 47600);
  assert.deepEqual(games[0].offers, [offer]);
  assert.equal(calls.length, 2);
});
