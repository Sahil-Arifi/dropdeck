// Run npm run bundle first. Only the bundled assets and synthetic API results
// below are available to a fresh browser context. No running server required.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import bundle from "../dist/worker-assets.json" with { type: "json" };

// Serve only files in the same allowlist sent to Cloudflare Static Assets.
function asset(path) {
  const entry = bundle.manifest[path === "/" ? "/index.html" : path];
  if (!entry) return null;
  const { type, base64 } = bundle.assets[entry.hash];
  const body = Buffer.from(base64, "base64");
  assert.equal(body.length, entry.size, path);
  const headers = {};
  let applies = false;
  for (const line of bundle.config._headers.split("\n")) {
    if (line.startsWith("/")) applies = line.endsWith("*") ? path.startsWith(line.slice(0,-1)) : path === line;
    else if (applies && line.trim()) {
      const colon = line.indexOf(":");
      headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
  }
  return { contentType: type, headers, body };
}
assert.equal(asset("/dropdeck.mjs"), null);
assert.equal(asset("/worker-assets.json"), null);

const origin = "https://dashboard.invalid";
const now = new Date("2027-01-05T12:00:00Z");
const end = "2027-01-28T16:00:00Z";
const later = "2027-02-01T00:00:00Z";
const game = (title, kind, store, extra = {}) => ({
  id: title, title, kind, store, image: origin + "/avatar.svg",
  url: "https://store.invalid/" + encodeURIComponent(title), ...extra,
});
const games = [
  // An unrated game must remain in both the carousel and shelf when a rated game exists.
  game("Tide Runner", "keep", "Steam", { endsAt: later }),
  game("Northbound", "keep", "Epic Games", { endsAt: end, originalPrice: 25, currency: "USD", rating: 93, reviewCount: 3200 }),
  game("Paper Plane", "play", "Steam"),
  game("Little Cove", "keep", "itch.io"),
  game("Copper Leaf", "perk", "Prime Gaming", { endsAt: end }),
  game("Quiet Grove", "upcoming", "GOG", { startsAt: end, endsAt: later }),
  game("Unreleased", "upcoming", "GOG", { startsAt: later }),
  game("Snow World", "trial", "Steam", { endsAt: end }),
  game("Tide Runner DLC", "dlc", "Steam", { endsAt: end }),
  game("Northbound Starter Pack", "keep", "Epic Games", { endsAt: end }),
  game("Expired", "keep", "Steam", { endsAt: "2027-01-01T00:00:00Z" }),
];
const prices = [game("Skylark", "deal", "Steam", { id: "steam-42" })];
const feed = (games) => ({ games, updated: +now, sources: [{ name: "Steam", ok: true, count: games.length }] });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
const errors = [];
const role = (page, type, name) => page.getByRole(type, { name, exact: true });
const button = (page, name) => role(page, "button", name);
async function pageFor(mobile) {
  const context = await browser.newContext({
    offline: true, serviceWorkers: "block", timezoneId: "UTC", locale: "en-US",
    viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? "reduce" : "no-preference",
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && request.method() === "GET") {
      if (url.pathname === "/api/library") return route.fulfill({ json: {
        local: true, login: true, sync: true, steam: null, entries: [],
      } });
      if (url.pathname === "/api/free") return route.fulfill({ json: feed(games) });
      if (url.pathname === "/api/deals") return route.fulfill({ json: feed(url.searchParams.get("q") === "Skylark" ? prices : []) });
      if (!url.pathname.startsWith("/api/")) {
        const response = asset(url.pathname);
        if (response) return route.fulfill(response);
      }
    }
    errors.push("Unexpected request " + request.method() + " " + url.pathname);
    await route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(now);
  await page.goto(origin);
  await page.locator(".slideStatus").waitFor({ state: "attached" });
  return page;
}

async function closeDialog(page) {
  await button(page, "Close").click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
}

async function slideshow(page) {
  assert.equal(await page.locator(".panorama .art").first().evaluate(img => getComputedStyle(img).objectFit), "cover");
  const slides = page.locator(".spotlight .dots [aria-pressed]");
  assert.deepEqual(await slides.evaluateAll(nodes => nodes.map(n => n.getAttribute("aria-label"))),
    ["Show Northbound", "Show Tide Runner"]);
  const listing = await page.locator(".browse .game h3").allTextContents();
  assert.deepEqual(listing, ["Northbound", "Tide Runner"]);
  const progress = page.locator(".spotlight .dots i");
  const timing = await progress.evaluate(el => getComputedStyle(el).animationDuration);
  assert.equal(timing, "10s");
  await page.locator('.dots [aria-label="Show Tide Runner"][aria-pressed="true"]').waitFor({ timeout: 14500 });
  assert.equal(await page.locator(".spotlight .billboard:not(.leaving) h1").textContent(), "Tide Runner");
  const transition = await page.locator(".panorama:not(.leaving)").evaluate(el => getComputedStyle(el).animationDuration);
  assert.equal(transition, "1.45s");
  assert.equal(await page.locator(".billboard.leaving[inert]").count(), 1);
  await button(page, "Pause slideshow").click();
  assert.equal(await progress.evaluate(el => getComputedStyle(el).animationPlayState), "paused");
  await button(page, "Previous game").click();
  assert.equal(await page.locator(".spotlight .billboard:not(.leaving) h1").textContent(), "Northbound");
  console.log("Ten-second automatic advance, 1.45s crossfade, pause, manual navigation and limited-game eligibility passed.");
}

async function controls(page) {
  const dialog = page.getByRole("dialog");
  await button(page, "Pick a random free game").click();
  let previous, anchor, box;
  for (let i = 0; i < 4; i++) {
    if (i) await button(dialog, "Pick another").click();
    const title = await dialog.locator("h2").textContent();
    await dialog.evaluate(d=>Promise.allSettled(d.getAnimations().map(a=>a.finished)));
    const next = await button(dialog,"Pick another").boundingBox();
    const frame = await dialog.boundingBox();
    assert.equal(await role(dialog,"link","See in store").count(),1);
    if (i) { assert.deepEqual(next,anchor); assert.deepEqual(frame,box); }
    anchor = next;
    box = frame;
    assert.ok(["Northbound", "Tide Runner", "Little Cove", "Paper Plane"].includes(title), title);
    assert.notEqual(title, previous);
    previous = title;
  }
  await closeDialog(page);
  await button(page, "Steam").click();
  assert.deepEqual(await page.locator(".browse .game h3").allTextContents(), ["Tide Runner"]);
  assert.equal(await page.locator(".spotlight .dots [aria-pressed]").count(), 2);
  await button(page, "All stores").click();
  const more = role(page, "combobox", "More stores");
  assert.equal(await page.locator(".browse").getByRole("combobox").count(), 1);
  await more.click();
  await role(page, "option", "itch.io").click();
  await button(page, "Little Cove").waitFor();
  assert.equal(await page.locator(".spotlight").count(), 1);
  assert.equal(await page.locator(".game").count(), 1);
  await button(page, "Filters").click();
  assert.equal(await role(dialog, "combobox", "Store").count(), 0);
  await role(dialog, "combobox", "Offer type").click();
  await role(page, "option", "Limited-time games").click();
  await button(dialog, "Apply filters").click();
  await page.getByText("No games match these filters").waitFor();
  await button(page, "Show all games").click();
  await page.locator(".spotlight .billboard:not(.leaving) h1").waitFor();
  console.log("Shuffle, reroll, single store dropdown and independent filters passed.");
}

async function notifications(page) {
  await button(page, "Notifications").click();
  const dialog = page.getByRole("dialog");
  const content = await dialog.innerText();
  assert.match(content, /January 2027/);
  assert.match(content, /Northbound/);
  assert.match(content, /Quiet Grove/);
  assert.match(content, /Shop Keeper Fest/);
  assert.doesNotMatch(content, /Unreleased|Expired|Sheep Fest|Tide Runner\s*Steam/);
  await button(page, "Manage notifications").click();
  await role(dialog, "checkbox", "Epic Games").uncheck();
  await closeDialog(page);
  await button(page, "Notifications").click();
  assert.doesNotMatch(await dialog.innerText(), /Northbound/);
  await closeDialog(page);
  console.log("Current-month giveaway, release, sale and store notification filters passed.");
}

async function calendarAndBookmarks(page) {
  await button(page, "Sales calendar").click();
  const calendar = page.locator(".calendar");
  const store = role(calendar, "combobox", "Store");
  await store.press("Enter");
  await store.press("s");
  await store.press("Enter");
  assert.equal(await store.innerText(), "Steam");
  assert.equal(await calendar.locator(".saleRow").filter({ hasNotText: "Steam" }).count(), 0);
  assert.equal(await calendar.getByText("Winter Sale").count(), 0, "Expired sales should disappear");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(calendar, "Add to calendar – Steam Shop Keeper Fest").click(),
  ]);
  assert.equal(file.suggestedFilename(), "Steam Shop Keeper Fest.ics");
  const reminder = await readFile(await file.path(), "utf8");
  assert.match(reminder, /SUMMARY:Steam Shop Keeper Fest\r\n/);
  assert.match(reminder, /DTSTART:20270125T180000Z\r\nDTEND:20270201T180000Z/);
  assert.match(reminder, /TRIGGER:-P1D/);

  await button(page, "Discover").click();
  const shelf = page.locator(".browse");
  await button(shelf, "Save Northbound").click();
  await button(shelf, "Unsave Northbound").waitFor();
  await button(page, "Library").click();
  await button(page, "Owned · 0").waitFor();
  await button(page, "Saved · 1").click();
  await button(page, "Northbound").click();
  const details = page.getByRole("dialog");
  assert.equal(await role(details, "link", "See in store").getAttribute("href"), games[1].url);
  await button(details, "Mark as claimed").click();
  await button(page, "Owned · 1").waitFor();
  await button(page, "Unsave Northbound").click();
  await button(page, "Saved · 0").waitFor();
  await button(page, "Owned · 1").click();
  await button(page, "Northbound").click();
  await button(details, "Remove from library").click();
  await button(page, "Owned · 0").waitFor();
  await button(page, "Discover").click();
  console.log("Keyboard store selection, sale reminder download and separate bookmark and ownership records passed.");
}

async function library(page) {
  await button(page, "Library").click();
  await button(page, "Add game").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Search by title").fill("Skylark");
  await button(dialog, "Add Skylark on Steam").click();
  await button(dialog, "Added Skylark on Steam").waitFor();
  await closeDialog(page);
  await button(page, "Skylark").waitFor();
  await page.reload();
  await button(page, "Library").click();
  await button(page, "Skylark").click();
  await button(dialog, "Remove from library").click();
  await page.getByText("No games in your library yet").waitFor();
  console.log("Guest library import, persistence after reload and removal passed.");
}

async function libraryArtwork(page) {
  const gallery = page.locator(".library");
  const covers = gallery.locator(".game").filter({ hasText: /Artwork sample/ }).locator(".cover");
  async function checkImages(scope, ratios) {
    const images = scope.locator("img.art");
    await images.last().scrollIntoViewIfNeeded();
    assert.equal(await images.count(), ratios.length);
    const frames = await images.evaluateAll(async elements => Promise.all(elements.map(async img => {
      await img.decode();
      const style = getComputedStyle(img);
      return {
        ratio: img.naturalWidth / img.naturalHeight, fit: style.objectFit, transform: style.transform,
        frame: [img.clientWidth, img.clientHeight],
      };
    })));
    assert.deepEqual(frames.map(x => x.ratio), ratios);
    for (const { fit, transform, frame } of frames) {
      assert.equal(fit, "contain");
      assert.equal(transform, "none");
      assert.deepEqual(frame, frames[0].frame);
      assert.ok(frame.every(n => n > 0));
    }
  }
  const ratios = [1, 2 / 3, 2];
  const sample = button(gallery, "Artwork sample 1");
  await sample.hover();
  await checkImages(covers, ratios);
  await sample.click();
  await checkImages(page.locator("dialog .detailArt"), [1]);
  await closeDialog(page);
  await button(gallery, "List view").click();
  await checkImages(covers, ratios);
  await button(gallery, "Grid view").click();
  console.log("Uncropped square, portrait and wide library covers passed in grid, list and details.");
}

async function importedLibrary(page) {
  // Simulate the extension writing in its own tab, while Library is already open.
  const sync = await page.context().newPage();
  await sync.goto(origin + "/#sync-claims");
  const entry = game => ({ shelf: "claimed", game, recorded: +now });
  const guest = Array.from({ length: 21 }, (_, i) => entry(game("Guest " + (i + 1), "keep", "GOG")));
  const imported = (title, store, image = "") => entry(game(title, "deal", store, {
    id: "import:" + store + ":" + title.toLowerCase(), owned: true, imported: true, image,
  }));
  const archive = [
    imported("Northbound", "Epic Games"), imported("Tide Runner", "Epic Games"),
    ...[300,200,600].map((width,i) => imported("Artwork sample " + (i+1), "PlayStation", "data:image/svg+xml," +
      encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="300"><rect width="100%" height="100%"/></svg>`))),
    ...Array.from({ length: 197 }, (_, i) => imported("Archive " + (i + 4), i % 2 ? "Steam" : "Epic Games")),
  ];
  const key = "dropdeck.local.1.guest";
  await sync.evaluate(([key, initial]) => localStorage.setItem(key, JSON.stringify(initial)), [key, guest]);
  await button(page, "Owned · 21").waitFor();
  await sync.evaluate(([key, rows]) => {
    localStorage.setItem(key, JSON.stringify([...rows, ...JSON.parse(localStorage.getItem(key))]));
  }, [key, archive]);
  await sync.close();
  await button(page, "Owned · 223").waitFor();
  await page.evaluate(() => {
    const at = Date.now();
    const library = {
      enabled: ["Steam", "Epic Games", "GOG"], running: false, lastRun: at, results: {
        "Epic Games": { status: "synced", count: 102, added: 102, at },
        Steam: { status: "partial", count: 100, added: 100, at },
        GOG: { status: "sign-in", count: 0, added: 0, at },
      },
    };
    document.documentElement.dataset.dropdeck = JSON.stringify({
      version: "2.0", enabled: ["Epic Games"], hours: 6, lastRun: 0, sync: true, library,
    });
    window.dispatchEvent(new Event("dropdeck:status"));
  });
  const status = page.locator(".librarySync");
  await status.getByText(/Last import/).click();
  assert.match(await status.innerText(), /102 found · 102 added/);
  assert.match(await status.innerText(), /Partial import/);
  assert.match(await status.innerText(), /Sign in at store/);
  const cards = page.locator(".library .game");
  assert.equal(await cards.count(), 24);
  assert.equal(await cards.first().locator("img.art").count(), 1, "Current catalog fills missing cover");
  const cover = await cards.nth(1).locator(".titleCover span").boundingBox();
  assert.ok(cover?.height > 0 && cover.width > 0, "Missing art has a title cover");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await libraryArtwork(page);
  await button(page, "Show more games").click();
  assert.equal(await cards.count(), 48);
  const search = role(page, "textbox", "Search library");
  await search.fill("archive 200");
  await button(page, "Archive 200").waitFor();
  assert.equal(await cards.count(), 1);
  await search.press("Escape");
  assert.equal(await cards.count(), 24);
  await role(page, "combobox", "Library store").click();
  await role(page, "option", "GOG").click();
  await button(page, "Guest 21").waitFor();
  assert.equal(await cards.count(), 21);
  await button(page, "Discover").click();
  const offer = title => page.locator(".browse .game").filter({ has: button(page, title) });
  await offer("Northbound").getByText("In your library").waitFor();
  assert.doesNotMatch(await offer("Tide Runner").innerText(), /In your library/i);
  await button(offer("Northbound"), "Northbound").click();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await button(offer("Northbound"), "Northbound").click();
  await button(page, "Remove from library").click();
  await button(page, "Library").click();
  await button(page, "Owned · 222").waitFor();
  const entries = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  assert.deepEqual(entries.slice(-21), guest);
  assert.ok(!entries.some(e => e.game.title === "Northbound"));
  console.log("Library import status, 223 games, covers, search, filters, store-specific matches and removal passed.");
}

async function mobileLayout(page) {
  async function fits() {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator("dialog[open]").evaluateAll(nodes =>
      nodes.every(d => d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().right <= innerWidth + 1)), true);
  }
  await button(page, "Play slideshow").waitFor();
  await fits();
  await button(page, "Filters").click();
  await fits();
  await closeDialog(page);
  await button(page, "Library").click();
  await button(page, "Add game").click();
  await role(page, "combobox", "Store").click();
  await role(page, "option", "GOG").click();
  await page.getByPlaceholder("Search by title").fill("Pocket Worlds");
  await button(page, "Add Pocket Worlds on GOG").click();
  await button(page, "Added Pocket Worlds on GOG").waitFor();
  await fits();
  await closeDialog(page);
  await fits();
  console.log("Mobile viewport, reduced motion, filter dialog and manual store selection passed.");
}

async function headerLinks(page) {
  const links = [
    ["Dropdeck on GitHub", "https://github.com/Sahil-Arifi/dropdeck"],
    ["Buy me a coffee", "https://buymeacoffee.com/sahilszn"],
  ];
  for (const [label, url] of links) {
    const item = role(page, "link", label);
    assert.equal(await item.getAttribute("href"), url);
    assert.match(await item.getAttribute("rel"), /noreferrer/);
  }
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 375, 393, 412, 448, 480, 640, 768, 920, 921, 960, 1024, 1181, 1280, 1371, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const fits = await page.locator("header").evaluate(h => {
      const items = [...h.querySelectorAll(".profile > *, .brand, .search, nav")].map(i => i.getBoundingClientRect());
      return items.every((r, i) => r.width >= 24 && r.left >= 0 && r.right <= innerWidth &&
        items.slice(i+1).every(s => r.top >= s.bottom || s.top >= r.bottom || r.left >= s.right || s.left >= r.right));
    });
    assert.ok(fits, "All header controls should fit at " + width);
  }
  console.log("GitHub, coffee, search and account controls fit at 17 widths.");
}

try {
  const header = await pageFor(false);
  await headerLinks(header);
  await header.context().close();
  const desktop = await pageFor(false);
  await slideshow(desktop);
  await controls(desktop);
  await notifications(desktop);
  await calendarAndBookmarks(desktop);
  await library(desktop);
  await importedLibrary(desktop);
  await desktop.context().close();
  const mobile = await pageFor(true);
  await calendarAndBookmarks(mobile);
  await mobileLayout(mobile);
  await importedLibrary(mobile);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
