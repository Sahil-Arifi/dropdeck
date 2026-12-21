// Run npm run bundle && node scripts/test-prices.mjs. Chromium has no network
// access. The Worker and the browser's optional US price feed are both stubbed.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import bundle from "../dist/worker-assets.json" with { type: "json" };

const origin = "https://dashboard.invalid";
const now = new Date("2027-01-05T12:00:00Z");
const image = origin + "/avatar.svg";
const free = [
  { id: "steam-10", title: "Tide Runner", kind: "keep", endsAt: "2027-02-01T00:00:00Z" },
  { id: "steam-11", title: "Tide Runner DLC", kind: "dlc" },
  { id:"steam-12", title:"Tide Cats", kind:"play", reviewCount:4, rating:100 },
].map(game => ({ ...game, image, store: "Steam", url: "https://store.invalid/" + game.id }));

// Deliberately unsorted. The cheapest key is for GOG, and the cheapest Steam
// key is global. Only the browser feed supplies the Epic and unspecified offers.
const offers = [
  ["Steam", "Steam", "direct", "US", 19.95, "Steam"],
  ["First Seller", "Steam", "key", "Global", 7.59, "SuperDuperBundle"],
  ["Second Seller", "GOG", "key", "US", 3.49, "SuperDuperBundle"],
  ["Third Seller", "Steam", "key", "US", 16.95, "SuperDuperBundle"],
].map(([store, drm, type, region, price, source]) => ({
  store, drm, type, region, price, source, currency: "USD", originalPrice: 39.95,
  url: "https://store.invalid/" + encodeURIComponent(store),
}));
const prices = [
  ["Tide Aster", 300, 96],
  ["Tide Domain", 12000, 62],
  ["Tide Zenith", 12000, 87],
  ["Tide Bonus DLC", 150000, 99],
].map(([title, reviewCount, rating], i) => ({
  id: "steam-" + (100 + i), title, image, reviewCount, rating, offers,
  productType: title.endsWith("DLC") ? "DLC" : "Game",
}));
const stores = [
  { storeID: "25", storeName: "Epic Games", isActive: 1 },
  { storeID: "600", storeName: "Shop Direct", isActive: 1 },
];
const deals = stores.map(({ storeID }, i) => ({
  storeID, title: "Tide Zenith", steamAppID: "102", gameID: "1", dealID: "fixture" + i,
  normalPrice: "39.95", salePrice: i ? "15.24" : "12.35",
}));
const feed = games => ({ games, updated: +now, sources: [{ name: "Steam", ok: true, count: games.length }] });

function asset(path) {
  const entry = bundle.manifest[path === "/" ? "/index.html" : path];
  if (!entry) return;
  const { type, base64 } = bundle.assets[entry.hash];
  const body = Buffer.from(base64, "base64");
  assert.equal(body.length, entry.size, path);
  const headers = {};
  let applies = false;
  for (const line of bundle.config._headers.split("\n")) {
    if (line.startsWith("/")) applies = line.endsWith("*") ? path.startsWith(line.slice(0, -1)) : path === line;
    else if (applies && line.trim()) {
      const colon = line.indexOf(":");
      headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
  }
  return { contentType: type, headers, body };
}

const role = (parent, type, name) => parent.getByRole(type, { name, exact: true });
const button = (parent, name) => role(parent, "button", name);
async function choose(page, parent, label, value) {
  await role(parent, "combobox", label).click();
  await role(page, "option", value).click();
}

async function settle(target) {
  await target.evaluate(async el => {
    await document.fonts.ready;
    const transitions = el.getAnimations({ subtree: true })
      .filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime));
    await Promise.allSettled(transitions.map(animation => animation.finished));
  });
}

async function fits(page, dialog) {
  const initial = page.viewportSize();
  const compact = initial.width > 640 ? { width: 812, height: 375 } : { width: 320, height: 568 };
  for (const viewport of [compact, initial]) {
    await page.setViewportSize(viewport);
    await settle(dialog);
    const fits = await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      el.scrollHeight <= el.clientHeight + 1 && el.getBoundingClientRect().right <= innerWidth + 1);
    assert.ok(fits, "Only the offer list or game results should scroll at " + viewport.width + "px");
  }
}

async function compare(page, requests) {
  const dialog = page.getByRole("dialog");
  const groups = page.locator(".comparisonGroup");
  const search = page.locator(".priceSearch");
  const rows = dialog.locator(".offerRow");
  const title = "Tide Zenith";
  const firstPrice = () => rows.first().locator(".price b").innerText();
  const card = search.locator(".game").filter({ has: button(page, title) });
  await button(page, title).waitFor();
  await settle(search);
  assert.deepEqual(await groups.locator("h2").allTextContents(), ["Free games", "Game price comparison", "DLC & extra pack prices"]);
  assert.deepEqual(await groups.nth(0).locator("h3:visible").allTextContents(), ["Tide Runner"]);
  const more = groups.nth(0).locator(".relatedFree summary");
  await more.click();
  assert.equal(await groups.nth(0).locator(".relatedFree h3 button").innerText(), "Tide Cats");
  await more.click();
  assert.deepEqual(await groups.nth(1).locator("h3").allTextContents(), [title, "Tide Domain", "Tide Aster"]);
  assert.deepEqual(await groups.nth(2).locator("h3").allTextContents(), ["Tide Runner DLC", "Tide Bonus DLC"]);
  assert.equal(await card.locator(".cardPrice b").innerText(), "$3.49");
  const before = [...requests];
  await button(card, title).click();
  await rows.first().waitFor();
  await settle(dialog);
  await fits(page, dialog);
  const layout = () => Promise.all([dialog.boundingBox(), role(dialog, "combobox", "Delivery").boundingBox()]);
  const initial = await layout();
  assert.equal(await firstPrice(), "$3.49");
  assert.equal(await rows.count(), 6);
  assert.equal(await role(dialog, "link", "See in store").count(), 3);
  assert.equal(await role(dialog, "link", "See offers").count(), 3);
  assert.equal(await role(rows.first(), "link", "See offers").getAttribute("href"), offers[2].url);

  await choose(page, dialog, "Delivery", "Keys");
  await choose(page, dialog, "Activation", "Steam");
  await choose(page, dialog, "Offer region", "Global only");
  assert.equal(await rows.count(), 1);
  assert.equal(await firstPrice(), "$7.59 USD");
  assert.deepEqual(await layout(), initial);
  await choose(page, dialog, "Offer region", /^United States\s*US$/);
  assert.equal(await firstPrice(), "$16.95");
  await choose(page, dialog, "Store", "Epic Games");
  assert.equal(await rows.count(), 0);
  await button(dialog, "Clear filters").click();
  assert.equal(await rows.count(), 6);
  assert.deepEqual(await layout(), initial);

  await choose(page, dialog, "Delivery", "Direct");
  assert.equal(await rows.count(), 2);
  assert.equal(await firstPrice(), "$12.35");
  assert.equal(await role(rows.first(), "link", "See in store").getAttribute("href"),
    "https://www.cheapshark.com/redirect?dealID=fixture0");
  await choose(page, dialog, "Delivery", "Unspecified");
  assert.equal(await rows.count(), 1);
  assert.equal(await firstPrice(), "$15.24");
  for (const value of ["Accounts", "Gifts"]) {
    await choose(page, dialog, "Delivery", value);
    assert.equal(await rows.count(), 0);
    await role(dialog, "link", "G2A").waitFor({ state: "attached" });
    assert.deepEqual(await layout(), initial);
  }
  await button(dialog, "Close").click();
  await dialog.waitFor({ state: "detached" });

  const delivery = role(search, "combobox", "Delivery");
  // Mobile card selection can scroll the filters off screen. Start the
  // comparison where the user can actually see and press all four controls.
  await page.evaluate(() => window.scrollTo({top:0,behavior:"instant"}));
  const anchor = await delivery.boundingBox();
  assert.ok(anchor.y > 0 && anchor.y + anchor.height <= page.viewportSize().height);
  await choose(page, search, "Delivery", "Keys");
  await choose(page, search, "Activation", "Steam");
  await choose(page, search, "Offer region", "Global only");
  assert.deepEqual(await delivery.boundingBox(), anchor);
  await search.locator(".dealRefine summary").click();
  await choose(page, search, "Store", "First Seller");
  assert.equal(await card.locator(".cardPrice b").innerText(), "$7.59");
  await button(card, title).click();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  assert.equal(await firstPrice(), "$7.59 USD");
  assert.equal(await role(dialog, "combobox", "Store").innerText(), "First Seller");
  await button(dialog, "Close").click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(requests, before, "Filtering and opening the comparison must reuse the current price snapshot");
}

async function crowdedMerge(page) {
  const title = "Cyberpunk 2077", expansion = "Cyberpunk 2077: Phantom Liberty";
  const matches = Array.from({ length: 30 }, (_, i) => ({
    ...deals[0], title: "Cyberpunk Runner " + i, gameID: String(500 + i), steamAppID: null, dealID: "crowd" + i,
  }));
  await page.route(origin + "/api/deals?cc=US&q=Cyberpunk&browser=1", route => route.fulfill({ json: feed([
    { ...prices[2], id: "steam-1091500", title },
    { ...prices[3], id: "steam-2138330", title: expansion, requiresBase: true },
  ]) }));
  await page.route("https://www.cheapshark.com/api/1.0/deals*", route => route.fulfill({
    headers: { "access-control-allow-origin": "*" }, json: matches,
  }), { times: 1 });
  await button(page.locator(".priceSearch"), "Reset filters").click();
  const query = role(page, "textbox", "Search games and prices");
  await query.fill("Cyberpunk");
  await query.press("Enter");
  const groups = page.locator(".comparisonGroup");
  await button(page, title).waitFor();
  assert.equal(await groups.locator("h3").count(), 24, "US browser offers fill the combined result limit");
  assert.equal(await groups.filter({ hasText: "Game price comparison" }).locator("h3").first().innerText(), title);
  assert.deepEqual(await groups.filter({ hasText: "DLC & extra pack prices" }).locator("h3").allTextContents(), [expansion]);
  console.log("Crowded US offer merge preserves the top base game and its DLC.");
}

async function addGame(page) {
  await button(page, "Library").click();
  await button(page, "Add game").click();
  const dialog = page.getByRole("dialog");
  await settle(dialog);
  const query = dialog.getByPlaceholder("Search by title");
  const anchor = await query.boundingBox();
  await query.fill("Tide");
  await button(dialog, "Add Tide Zenith on Steam").waitFor();
  const titles = await dialog.locator(".importResults strong").allTextContents();
  assert.deepEqual(titles.slice(0, 3), ["Tide Zenith", "Tide Domain", "Tide Aster"]);
  assert.deepEqual(await query.boundingBox(), anchor);
  await fits(page, dialog);
  for (const store of ["Xbox", "PlayStation", "Nintendo"]) {
    await choose(page, dialog, "Store", store);
    await button(dialog, "Add Tide Zenith on " + store).waitFor();
  }
}

async function marketplaceRecovery(page) {
  const search = page.locator(".priceSearch");
  let attempts = 0;
  await page.route(origin + "/api/deals?cc=CA&q=Tide", async route => {
    if (++attempts === 1) return route.fulfill({ status: 503, body: "Unavailable" });
    const listings = ["direct", "account", "gift"].map((type, i) => ({
      ...offers[i], type, region: "CA", currency: "CAD", price: 5 + i,
    }));
    return route.fulfill({ json: feed([{ ...prices[2], offers: listings }]) });
  });
  await choose(page, search, "Shopping region", /^Canada\s*CA$/);
  const retry = button(search, "Retry");
  await retry.waitFor();
  await choose(page, search, "Delivery", "Gifts");
  assert.equal(await retry.count(), 1, "A delivery filter must not hide the feed outage");
  await retry.click();
  const card = search.locator(".game").filter({ has: button(page, "Tide Zenith") });
  await card.waitFor();
  for (const [type, price, drm] of [["Gifts", "CA$7.00", "GOG"], ["Accounts", "CA$6.00", "Steam"]]) {
    if (type !== "Gifts") await choose(page, search, "Delivery", type);
    assert.equal(await card.locator(".cardPrice b").innerText(), price);
    await button(card, "Tide Zenith").click();
    const dialog = page.getByRole("dialog");
    const row = dialog.locator(".offerRow");
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator(".price b").innerText(), price);
    assert.equal(await row.locator(".offerInfo p").innerText(), type.slice(0, -1) + " · " + drm + " · Canada");
    assert.equal(await dialog.locator(".warning").count(), type === "Accounts" ? 1 : 0);
    if (type === "Accounts") {
      await button(dialog, "Reset filters").click();
      assert.equal(await row.count(), 3);
      assert.equal(await dialog.locator(".warning").count(), 1, "Account warning should remain with mixed results");
    }
    await button(dialog, "Close").click();
    await dialog.waitFor({ state: "detached" });
  }
  assert.equal(attempts, 2, "The successful response is reused across delivery filters");
  console.log("Failed feed retry, shopping region, gift and account price filters passed.");
}

async function fixture(browser, mobile) {
  const viewport = mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport, offline: true, serviceWorkers: "block", timezoneId: "UTC", locale: "en-US",
    isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? "reduce" : "no-preference",
  });
  const errors = [], requests = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.origin === origin) {
      if (url.pathname === "/api/library") return route.fulfill({ json: {
        local: true, login: true, sync: true, steam: null, entries: [],
      } });
      if (url.pathname === "/api/free") return route.fulfill({ json: feed(free) });
      if (url.pathname === "/api/deals") {
        requests.push(url.href);
        return route.fulfill({ json: feed(prices) });
      }
      const response = asset(url.pathname);
      if (response) return route.fulfill(response);
    }
    if (request.method() === "GET" && url.origin === "https://www.cheapshark.com" &&
        ["/api/1.0/deals", "/api/1.0/stores"].includes(url.pathname)) {
      requests.push(url.href);
      return route.fulfill({ headers: { "access-control-allow-origin": "*" },
        json: url.pathname.endsWith("/stores") ? stores : deals });
    }
    errors.push("Unexpected " + request.method() + " " + url.origin + url.pathname);
    await route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(7500);
  await page.clock.setFixedTime(now);
  await page.goto(origin);
  return { context, page, errors, requests, viewport };
}

async function pagedDeals(browser) {
  const { context, page, errors } = await fixture(browser, false);
  const calls = [];
  const first = Promise.withResolvers();
  const deal = (id, title, offer = offers[0]) => ({
    id, title, image, productType: "Game", offers: [{ ...offer, discount: 50 }],
  });
  const base = deal("steam-201", "Harbor");
  const canada = { ...offers[0], region: "CA", currency: "CAD" };
  await page.route("https://www.cheapshark.com/api/1.0/deals*", route => route.fulfill({
    headers: { "access-control-allow-origin": "*" }, json: [],
  }));
  await page.route(origin + "/api/deals?*", async route => {
    const url = new URL(route.request().url());
    const send = (games, hasMore = true) => route.fulfill({ json: { ...feed(games), hasMore } });
    if (!url.searchParams.has("page")) return send(url.searchParams.get("cc") === "CA"
      ? [deal("steam-301", "North Shore", canada)] : [base]);
    calls.push(url.search);
    if (url.search === "?cc=US&page=1") {
      await first.promise;
      return send([
        { ...base, title: "Renamed Duplicate" }, { ...base, id: "gog-201", title: "Harbor™" },
        deal("steam-202", "Harbor Lights"), deal("steam-203", "Keys Only", offers[1]),
      ]);
    }
    if (url.search === "?cc=US&page=2") {
      if (calls.length === 2) return route.fulfill({ status: 503, body: "Unavailable" });
      return send([deal("steam-204", "Ashore")], false);
    }
    // One duplicate-only page should advance without another click.
    if (url.search === "?cc=CA&page=1") return send([deal("steam-301", "North Shore", canada)]);
    if (url.search === "?cc=CA&page=2") return send([deal("steam-302", "Northern Lights", canada)], false);
    return route.fulfill({ status: 400, body: "Unexpected page" });
  });

  const search = page.locator(".priceSearch");
  const titles = () => search.locator(".game h3").allTextContents();
  const more = button(page, "Show more");
  await button(page, "Deals").click();
  await button(search, "Harbor").waitFor();
  await choose(page, search, "Delivery", "Direct");
  assert.deepEqual(calls, [], "Additional pages load only on request");
  const pending = page.waitForRequest(origin + "/api/deals?cc=US&page=1");
  await more.dblclick();
  await pending;
  assert.deepEqual(await titles(), ["Harbor"]);
  first.resolve();
  await button(search, "Harbor Lights").waitFor();
  assert.deepEqual(calls, ["?cc=US&page=1"], "Repeated clicks share the pending page");
  assert.deepEqual(await titles(), ["Harbor", "Harbor Lights"], "Skip duplicates and apply the current filter");
  assert.equal(await role(search, "combobox", "Delivery").innerText(), "Direct");
  await more.click();
  const retry = button(page, "Retry");
  await retry.waitFor();
  assert.deepEqual(await titles(), ["Harbor", "Harbor Lights"]);
  await retry.click();
  await button(search, "Ashore").waitFor();
  assert.deepEqual(await titles(), ["Harbor", "Harbor Lights", "Ashore"], "New deals follow the previous last title");
  assert.equal(await more.count(), 0);
  assert.equal(await retry.count(), 0);
  await button(search, "Reset filters").click();
  assert.deepEqual(await titles(), ["Harbor", "Harbor Lights", "Keys Only", "Ashore"]);

  await choose(page, search, "Shopping region", /^Canada\s*CA$/);
  await button(search, "North Shore").waitFor();
  assert.deepEqual(await titles(), ["North Shore"]);
  await more.click();
  await button(search, "Northern Lights").waitFor();
  assert.deepEqual(await titles(), ["North Shore", "Northern Lights"]);
  assert.equal(await more.count(), 0);
  assert.deepEqual(calls, ["?cc=US&page=1", "?cc=US&page=2", "?cc=US&page=2", "?cc=CA&page=1", "?cc=CA&page=2"]);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("Deals pagination, concurrent clicks, deduplication, filters, retry and region reset passed.");
}

async function run(browser, mobile) {
  const { context, page, errors, requests, viewport } = await fixture(browser, mobile);
  const query = role(page, "textbox", "Search games and prices");
  if (mobile) await page.getByRole("search").tap();
  await query.fill("Tide");
  await query.press("Enter");
  await compare(page, requests);
  if (!mobile) {
    await crowdedMerge(page);
    await query.fill("Tide");
    await query.press("Enter");
    await button(page, "Tide Zenith").waitFor();
  }
  await marketplaceRecovery(page);
  await addGame(page);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(viewport.width + "px price ranking, filters, store links, stable comparison and library search passed.");
}

const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  await Promise.all([run(browser, false), run(browser, true), pagedDeals(browser)]);
} finally {
  await browser.close();
}
