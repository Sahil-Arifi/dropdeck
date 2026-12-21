import test from "node:test";
import assert from "node:assert/strict";
import { getFree, searchFree } from "./free.mjs";

const now = "2026-12-16T10:00:00.000Z";
const earlier = "2026-12-09T16:00:00.000Z";
const end = "2026-12-17T16:00:00.000Z";
const later = "2026-12-20T16:00:00.000Z";
const image = "https://www.gamerpower.com/offers/test.jpg";

function setup(t, handler) {
  t.mock.method(Date, "now", () => Date.parse(now));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const response = handler(new URL(url), options);
    if (response === undefined) throw new Error("Simulated outage");
    if (response instanceof Response) return response;
    return typeof response === "string" ? new Response(response) : Response.json(response);
  });
}

function epicGame(name, startDate = earlier, endDate = end, pct = 0) {
  const promotion = { startDate, endDate, discountSetting: { discountPercentage: pct } };
  return {
    title: name,
    id: name,
    productSlug: "base-game",
    status: "ACTIVE",
    keyImages: [{ type: "OfferImageWide", url: "https://cdn1.epicgames.com/game.jpg" }],
    price: { totalPrice: { discountPrice: 0, originalPrice: 0, currencyCode: "USD" } },
    promotions: { promotionalOffers: [{ promotionalOffers: [promotion] }], upcomingPromotionalOffers: [] },
  };
}

test("Steam retries one transient outage, respects backoff, and never treats a failure as a verified giveaway", async t => {
  let specials = 0, regular = 0;
  setup(t, url => {
    if (url.pathname !== "/search/results/") return;
    if (url.searchParams.has("specials")) {
      specials++;
      return specials === 1 ? new Response(null, {status:503}) : {success:1,results_html:""};
    }
    regular++;
    return new Response(null, {status:429,headers:{"Retry-After":"90"}});
  });
  const {sources,games} = await getFree();
  assert.equal(specials, 2);
  assert.equal(regular, 1);
  assert.equal(sources.find(s => s.name === "Steam").ok, true);
  assert.equal(sources.find(s => s.name === "Steam Free to Play").ok, false);
  assert.deepEqual(games, []);
});

function giveaway(id, name, overrides) {
  return {
    id,
    title: name + " (Epic Games) Giveaway",
    image,
    status: "Active",
    worth: "$9.99",
    platforms: "PC, Epic Games Store",
    type: "Game",
    end_date: "2026-12-17 23:59:00",
    gamerpower_url: "https://www.gamerpower.com/giveaway-" + id,
    ...overrides,
  };
}

test("regional Epic listing takes precedence, keeps earlier end, drops expired and non-free promotions", async (t) => {
  let region;
  setup(t, (url) => {
    if (url.pathname === "/freeGamesPromotions") {
      region = url.searchParams.get("country");
      const elements = [
        epicGame("Game A"),
        epicGame("Expired", earlier, now),
        epicGame("Mystery Game 12", end, later),
        epicGame("Discount only", end, later, 15),
        { ...epicGame("Paid"), price: { totalPrice: { discountPrice: 1200 } } },
      ];
      elements[2].keyImages[0].url += "?quality=high";
      return { data: { Catalog: { searchStore: { elements } } } };
    }
    if (url.pathname === "/api/giveaways") return [giveaway(1, "Game A")];
  });
  const { games, sources } = await getFree("us");
  assert.equal(region, "US");
  assert.deepEqual(
    games.map((g) => [g.title, g.kind]),
    [
      ["Game A", "keep"],
      ["Mystery Game", "upcoming"],
    ],
  );
  assert.equal(games[0].url, "https://store.epicgames.com/en-US/p/base-game");
  assert.equal(games[0].image, "https://cdn1.epicgames.com/game.jpg?h=540&quality=high&resize=1&w=960");
  assert.equal(games[0].hero, "https://cdn1.epicgames.com/game.jpg");
  assert.equal(games[1].image, "https://cdn1.epicgames.com/game.jpg?quality=high");
  assert.equal(games[0].originalPrice, 9.99);
  assert.equal(games[0].endsAt, end);
  assert.equal(games[1].startsAt, end);
  assert.equal(games[1].url, "https://store.epicgames.com/en-US/free-games");
  assert.equal(sources.filter((s) => s.ok).length, 2);
  assert.equal(
    sources.reduce((sum, source) => sum + source.count, 0),
    games.length,
  );
});

test("Steam search sends a scoped name query before pagination and verifies availability in the chosen region", async (t) => {
  const term = "Sky & Sea #2";
  const entries = [
    {},
    { is_free_temporarily: true, free_weekend: { end_time: Date.parse(end) / 1000 } },
    { is_free: false },
    { visible: false },
    { type: 4 },
    { assets: {} },
    { name: "Unrelated game" },
    { is_free_temporarily: true, free_weekend: { end_time: Date.parse(earlier) / 1000 } },
  ].map((props, i) => ({
    appid: 200 + i,
    name: term + " " + i,
    is_free: true,
    visible: true,
    type: 0,
    success: 1,
    assets: { main_capsule: "cover.jpg" },
    ...props,
  }));
  let calls = 0;
  setup(t, (url) => {
    calls++;
    if (url.pathname === "/search/results/") {
      assert.equal(url.searchParams.get("term"), term);
      assert.equal(url.searchParams.get("maxprice"), "free");
      assert.equal(url.searchParams.get("cc"), "CA");
      const rows = [entries[0], ...entries].map((i) => '<a data-ds-appid="' + i.appid + '"></a>');
      return { success: 1, results_html: rows.join("") };
    }
    if (url.pathname.includes("/GetItems/")) {
      const { ids, context } = JSON.parse(url.searchParams.get("input_json"));
      assert.equal(context.country_code, "CA");
      assert.deepEqual(
        ids.map((i) => i.appid),
        entries.map((i) => i.appid),
      );
      return { response: { store_items: entries } };
    }
  });
  assert.deepEqual(await searchFree("  "), []);
  const results = await searchFree("  " + term + "  ", "ca");
  assert.equal(calls, 2);
  assert.deepEqual(
    results.map((g) => [g.id, g.kind, g.source]),
    [
      ["steam-200", "play", "Steam Free to Play"],
      ["steam-201", "trial", "Steam"],
    ],
  );
  assert.equal(results[1].endsAt, end);
});

test("Steam metadata distinguishes full licenses, DLC, free weekends, permanently free and paid", async (t) => {
  const offer = {
    is_free_to_keep: true,
    final_price_in_cents: "0",
    original_price_in_cents: "1999",
    free_to_keep_ends: Date.parse(end) / 1000,
  };
  const items = [
    { best_purchase_option: offer },
    { type: 4, item_type: 0, is_free_temporarily: true, best_purchase_option: { ...offer, included_game_count: 0 } },
    { is_free_temporarily: true },
    {},
    { is_free: false },
    { best_purchase_option: { ...offer, free_to_keep_ends: Date.parse(earlier) / 1000 } },
  ].map((item, i) => ({
    name: "Game " + i,
    appid: i + 1,
    type: 0,
    is_free: true,
    success: 1,
    visible: true,
    assets: { main_capsule: "abc/capsule.jpg" },
    ...item,
  }));
  setup(t, (url) => {
    if (url.pathname === "/search/results/")
      return {
        success: 1,
        results_html: items.map((i) => '<a data-ds-appid="' + i.appid + '"></a>').join(""),
      };
    if (url.pathname.includes("/GetItems/")) return { response: { store_items: items } };
  });
  const { games } = await getFree();
  assert.deepEqual(
    games.map((g) => g.kind),
    ["keep", "trial", "dlc", "play"],
  );
  assert.equal(games[0].originalPrice, 19.99);
  assert.deepEqual(games.filter(g => g.steamKeep).map(g => [g.id, g.source]), [["steam-1", "Steam"]]);
  assert.ok(games.slice(1).every(g => !("steamKeep" in g)));
  assert.equal(games[0].endsAt, end);
  assert.equal(games[0].url, "https://store.steampowered.com/app/1/");
  assert.equal(
    games[0].image,
    "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/abc/capsule.jpg",
  );
});

test("Steam keep eligibility requires an official active zero-price single-game license", async (t) => {
  const promo = { is_free_to_keep: true, final_price_in_cents: "0", free_to_keep_ends: Date.parse(end) / 1000 };
  const examples = [
    [{}, {}],
    [{ is_free_temporarily: true }, { final_price_in_cents: 0 }],
    ...[null, false, "", "  ", "0.00", 1, "1", undefined].map(final_price_in_cents => [{}, { final_price_in_cents }]),
    ...[null, 0, 1.5, Date.parse(now) / 1000, Date.parse(end), "tomorrow", undefined]
      .map(free_to_keep_ends => [{}, { free_to_keep_ends }]),
    [{}, { is_free_to_keep: "true" }],
    [{}, { is_free_to_keep: false }],
    [{}, { must_purchase_as_set: true }],
    [{}, { included_game_count: 2 }],
    [{ is_free: false }, {}],
    [{ type: undefined, item_type: 0 }, {}],
    [{ type: 4 }, {}],
    [{ free_weekend: { end_time: Date.parse(end) / 1000 } }, {}],
    [{ is_free_temporarily: true }, { is_free_to_keep: false }],
  ];
  const items = examples.map(([item, offer], index) => ({
    appid: 300 + index, name: "Game " + index, type: 0, visible: true, success: 1, is_free: true,
    assets: { main_capsule: "cover.jpg" }, best_purchase_option: { ...promo, ...offer }, ...item,
  }));
  setup(t, url => {
    if (url.pathname === "/search/results/" && !url.searchParams.has("specials"))
      return { success: 1, results_html: items.map(i => '<a data-ds-appid="' + i.appid + '"></a>').join("") };
    if (url.pathname.includes("/GetItems/")) return { response: { store_items: items } };
    if (url.pathname === "/api/giveaways")
      return [giveaway(100, "Third party", { platforms: "PC, Steam", title: "Third party (Steam) Giveaway", steamKeep: true })];
  });
  const { games } = await getFree();
  assert.ok(games.some(g => g.source === "GamerPower" && g.store === "Steam"));
  for (const rows of [games, await searchFree("Game")]) {
    assert.deepEqual(rows.filter(g => "steamKeep" in g).map(g => [g.id, g.kind, g.source, g.steamKeep, g.endsAt]), [
      ["steam-300", "keep", "Steam", true, end],
      ["steam-301", "keep", "Steam", true, end],
    ]);
  }
});

test("a verified Steam fallback wins over a matching partner giveaway when specials fail", async (t) => {
  setup(t, url => {
    if (url.pathname === "/search/results/" && url.searchParams.get("category1") === "998")
      return { success: 1, results_html: '<a data-ds-appid="300"></a>' };
    if (url.pathname.includes("/GetItems/"))
      return { response: { store_items: [{
        appid: 300, name: "River City", type: 0, item_type: 0, visible: true, success: 1,
        is_free: true, is_free_temporarily: true, assets: { main_capsule: "cover.jpg" },
        best_purchase_option: {
          is_free_to_keep: true, final_price_in_cents: "0", original_price_in_cents: "1499",
          free_to_keep_ends: Date.parse(end) / 1000, included_game_count: 1,
        },
      }] } };
    if (url.pathname === "/api/giveaways")
      return [giveaway(100, "River City", { platforms: "PC, Steam", title: "River City (Steam) Giveaway" })];
  });
  const { games, sources } = await getFree();
  assert.equal(sources.find(s => s.name === "Steam").ok, false);
  assert.equal(sources.find(s => s.name === "GamerPower").ok, true);
  assert.equal(games.length, 1);
  const [game] = games;
  assert.equal(game.id, "steam-300");
  assert.equal(game.url, "https://store.steampowered.com/app/300/");
  assert.equal(game.source, "Steam");
  assert.equal(game.steamKeep, true);
  assert.equal(game.endsAt, end);
  assert.equal(game.originalPrice, 14.99);
});

test("untrusted targets, expired offers, loot, and recycled deals never override live regional data", async (t) => {
  const requested = [];
  setup(t, (url) => {
    requested.push(url.host);
    if (url.pathname === "/api/giveaways")
      return [
        giveaway(1, "Good", { open_giveaway_url: "https://www.gamerpower.com/open/test" }),
        giveaway(2, "Bad URL", { gamerpower_url: "https://www.gamerpower.com.evil.example/" }),
        giveaway(3, "Bad image", { image: "https://www.gamerpower.com@evil.example/track" }),
        giveaway(4, "Expired", { end_date: "2026-10-10 23:59:00" }),
        giveaway(5, "Loot", { type: "Other" }),
        giveaway(6, "No deadline", { end_date: "N/A" }),
        giveaway(3887, "Later promo", { end_date: "2028-01-01 23:59:00" }),
      ];
    if (url.pathname === "/open/test")
      return new Response(null, {
        status: 302,
        headers: { location: "https://store.epicgames.com.evil.example/p/game" },
      });
  });
  const { games } = await getFree("GB");
  assert.equal(games.length, 2);
  assert.equal(games[0].url, "https://www.gamerpower.com/giveaway-1");
  assert.equal(games[1].image, image);
  assert.equal(games[0].originalPrice, undefined);
  assert.ok(requested.every((host) => !host.includes("evil.example")));
});

test("Prime claims stay distinct from unrestricted offers and use Luna product URLs", async (t) => {
  function entry(title, until, domain = "luna.amazon.com") {
    return (
      "<entry><title>Amazon Prime (Game, PC) - " +
      title +
      '</title><link href="https://' +
      domain +
      '/claims/game/dp/item?tracking=test"/>' +
      '<img src="https://m.media-amazon.com/images/cover.jpg"/><b>Offer valid from:</b> 2026-12-01 18:00</li>' +
      "<b>Offer valid to:</b> " +
      until +
      "</li></entry>"
    );
  }
  setup(t, (url) => {
    if (url.pathname.endsWith("amazon_game.xml"))
      return (
        '<feed xmlns="atom">' +
        entry("A &amp; B", "2026-12-22 00:00") +
        entry("Old", "2026-12-16 00:00") +
        entry("Bad", "2026-12-22 00:00", "fake.example") +
        "</feed>"
      );
  });
  const { games } = await getFree();
  assert.equal(games.length, 1);
  assert.equal(games[0].title, "A & B");
  assert.equal(games[0].kind, "perk");
  assert.equal(games[0].endsAt, "2026-12-22T00:00:00.000Z");
  assert.equal(games[0].url, "https://luna.amazon.com/claims/game/dp/item");
});

test("outages do not publish sample data or internal error details", async (t) => {
  setup(t, () => undefined);
  const { games, sources } = await getFree();
  assert.deepEqual(games, []);
  assert.ok(sources.every((s) => !s.ok && !s.count && s.error === "Feed unavailable"));
});

test("GOG artwork and an earlier exact deadline enrich only the matching live title", async t => {
  const row = {platforms:"PC, GOG",title:"Circle Empires (GOG) Giveaway",end_date:"2026-12-21 23:59:00"};
  setup(t, u => u.hostname==="www.gamerpower.com" ? [giveaway(3894, "Fixture", row)] : undefined);
  const {games} = await getFree();
  assert.equal(games[0].endsAt, "2026-12-21T14:00:00.000Z");
  assert.ok(games[0].hero.endsWith("834740/library_hero.jpg"));
  row.title = "Different Title (GOG) Giveaway";
  assert.equal((await getFree()).games[0].hero, undefined);
});
