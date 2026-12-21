// Run after npm run bundle. All pages, store tabs, account changes and search
// requests in this suite are confined to isolated, offline browser contexts.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { chromium } from "playwright";
import { calendarFile, sales } from "../server/sales.mjs";
import headers from "../cloudflare/headers.json" with { type: "json" };
import bundle from "../dist/worker-assets.json" with { type: "json" };

const origin = "https://dashboard.invalid";
const now = new Date("2027-01-05T12:00:00Z");
const end = "2027-01-31T12:00:00Z";
const stores = ["Steam", "Epic Games", "GOG", "Prime Gaming", "IndieGala", "itch.io", "STOVE", "Other"];
const consoles = ["Xbox", "PlayStation", "Nintendo"];
const listing = (title, store, kind, extra) => ({
  title, store, kind, id: title, url: "https://store.invalid/" + encodeURIComponent(title),
  image: origin + "/avatar.svg", ...extra,
});
const games = [
  listing("Bright Harbor", "Steam", "keep", { endsAt: end, rating: 93, reviewCount: 515, platforms: ["Windows"] }),
  listing("Aurora", "Epic Games", "keep", { endsAt: end, platforms: ["macOS"] }),
  listing("Island", "GOG", "upcoming", { startsAt: end }),
  listing("Night Train", "Prime Gaming", "perk", { endsAt: end }),
  listing("Waterfall", "IndieGala", "keep", { platforms: ["Linux"] }),
  listing("Dawn", "itch.io", "keep"),
  listing("Cliff", "STOVE", "trial", { endsAt: end }),
  listing("Rivers", "Other", "play"),
  listing("Orion", "Steam", "play"),
  listing("Bright Harbor DLC", "Steam", "dlc", { endsAt: end }),
  ...Array.from({length: 14}, (_, i) => listing("Galaxy " + (i + 1), "Steam", "play")),
];
const products = [
  ["Orion Beta", "Game", 5, 30, 500],
  ["Orion Alpha Deluxe Edition", "Game", 9, 80, 2000],
  ["Orion Music", "Soundtrack", 2, 10, 100],
  ["Orion Map", "DLC", 3, 20, 300],
].map(([title, productType, price, discount, reviewCount]) => ({
  ...listing(title, "Steam", "deal"), productType, reviewCount, rating: 90,
  offers: [{ store: "Steam", type: "direct", drm: "Steam", region: "CA", price,
    currency: "CAD", discount, source: "Steam", url: "https://store.invalid/sale" }],
}));
const feed = games => ({ games, updated: +now, sources: [{ name: "Steam", ok: true, count: games.length }] });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
after(() => browser.close());

const role = (scope, type, name) => scope.getByRole(type, { name, exact: true });
const button = (scope, name) => role(scope, "button", name);
const press = (scope, name) => button(scope, name).click();
const combo = (scope, name) => role(scope, "combobox", name);
const cards = scope => scope.locator(".game h3").allTextContents();
const dialog = page => page.getByRole("dialog");
async function close(page) {
  await press(dialog(page), "Close");
  await dialog(page).waitFor({state: "detached"});
}

async function load(t, { mobile = false, offers = games, linked = false, fail = [] } = {}) {
  const context = await browser.newContext({
    offline: true, serviceWorkers: "block", timezoneId: "UTC", locale: "en-US",
    isMobile: mobile, hasTouch: mobile, reducedMotion: "reduce",
    viewport: mobile ? { width: 360, height: 740 } : { width: 1366, height: 800 },
  });
  const errors = [], failures = new Set(fail);
  t.after(async () => { await context.close(); assert.deepEqual(errors, []); });
  const profile = { local: !linked, login: true, sync: true, steam: linked ? "76561190000000001" : null, entries: [] };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    const key = req.method() + " " + url.pathname;
    if (url.origin === origin) {
      if (failures.delete(key)) return route.fulfill({status: 503, body:"Unavailable"});
      if (key === "GET /api/free") return route.fulfill({json: feed(offers)});
      if (key === "GET /api/deals") return route.fulfill({json: feed(
        /^Orion/i.test(url.searchParams.get("q")) ? products : [],
      )});
      if (key === "GET /api/library") return route.fulfill({json: profile});
      if (key === "GET /api/extension") return route.fulfill({json: {available: false}});
      if (key === "POST /api/library") {
        const body = req.postDataJSON();
        if (body.action === "copyBrowser" && body.expected === profile.steam) profile.entries.push(...body.entries);
        else errors.push("Unexpected library write " + body.action);
        return route.fulfill({json: {ok:true}});
      }
      if (key === "POST /api/steam") {
        Object.assign(profile, {local:true, steam:null, entries:[]});
        return route.fulfill({json:{ok:true}});
      }
      const file = bundle.manifest[url.pathname === "/" ? "/index.html" : url.pathname];
      if (file) {
        const {type, base64} = bundle.assets[file.hash];
        return route.fulfill({contentType: type, headers, body: Buffer.from(base64,"base64")});
      }
    }
    if (url.origin === "https://www.cheapshark.com" && url.pathname.startsWith("/api/1.0/"))
      return route.fulfill({json: [], headers: {"access-control-allow-origin":"*"}});
    if (url.protocol === "https:" && req.isNavigationRequest())
      return route.fulfill({contentType: "text/html", body: "<title>Offline destination</title>"});
    errors.push("Unexpected request " + key);
    await route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  page.on("pageerror", e => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.goto(origin);
  return { page, failures };
}

// Exercise real anchors, including target and referrer isolation. The browser
// receives a stub document at the expected URL, never a store checkout.
async function follow(link, expected) {
  const page = link.page();
  assert.equal(await link.getAttribute("href"), expected);
  assert.equal(new URL(expected).protocol, "https:");
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.match(await link.getAttribute("rel"), /noreferrer/);
  const [tab] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await tab.waitForLoadState("domcontentloaded");
  assert.equal(tab.url(), expected);
  assert.equal(await tab.evaluate(() => window.opener === null && !document.referrer), true);
  await tab.close();
}

async function menu(scope, label) {
  const trigger = combo(scope, label);
  await trigger.click();
  const list = role(trigger.page(), "listbox", label);
  await list.waitFor();
  assert.equal(await trigger.getAttribute("aria-controls"), await list.getAttribute("id"));
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  assert.ok(await list.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 &&
      rect.top >= -1 && rect.bottom <= innerHeight + 1;
  }), label + " menu outside viewport");
  return list;
}
async function select(scope, label, option) {
  const list = await menu(scope, label);
  await role(list, "option", option).click();
  await list.waitFor({state:"detached"});
  assert.equal(await combo(scope, label).getAttribute("aria-expanded"), "false");
}

for (const mobile of [false, true]) {
  const mode = mobile ? "mobile" : "desktop";
  test(mode + " store tabs, menu keys, all free offer types, platforms and reset", async t => {
    const { page } = await load(t, { mobile });
    const panel = dialog(page);
    await page.locator(".slideStatus").waitFor({state: "attached"});
    for (const [i, store] of stores.entries()) {
      if (i < 5) await press(page, store);
      else await select(page, "More stores", store);
      assert.ok((await cards(page)).includes(games[i].title), store);
      assert.equal(await page.locator(".spotlight").count(), 1);
    }
    await press(page, "All stores");
    await press(page, "Show more games");
    await button(page, "Galaxy 14").waitFor();
    await press(page, "Filters");
    const platform = combo(panel, "Platform");
    await platform.press("End");
    const list = role(page, "listbox", "Platform");
    assert.equal(await list.locator("[data-active]").innerText(), "Linux");
    await platform.press("ArrowDown");
    assert.equal(await list.locator("[data-active]").innerText(), "Any platform");
    await platform.press("ArrowUp");
    await platform.press("Escape");
    await list.waitFor({state:"detached"});
    assert.equal(await platform.innerText(), "Any platform");
    await platform.press("Space");
    await platform.press("Tab");
    await list.waitFor({state:"detached"});
    await select(panel, "Sort by", "Title");
    await role(panel, "checkbox", "Include all itch.io titles").check();
    await press(panel, "Apply filters");
    assert.deepEqual(await cards(page.locator(".browse")), ["Aurora", "Bright Harbor"]);
    assert.ok((await cards(page)).includes("Dawn"));
    await press(page, "Filtered");
    assert.ok(!(await cards(page)).includes("Dawn"));
    for (const [label, expected] of [
      ["Free to keep", "Waterfall"], ["With Prime", "Night Train"], ["Free trial", "Cliff"],
      ["DLC, packs & extras", "Bright Harbor DLC"], ["Coming soon", "Island"], ["Free to play", "Orion"],
      ["Limited-time games", "Aurora"], ["All offers", "Night Train"],
    ]) {
      await press(page, "Filters");
      await select(panel, "Offer type", label);
      await press(panel, "Apply filters");
      assert.ok((await cards(page)).includes(expected), label);
    }
    await press(page, "Filters");
    for (const type of ["Windows", "Linux", "macOS"]) await select(panel, "Platform", type);
    await select(panel, "Sort by", "Ending soon");
    await press(panel, "Apply filters");
    assert.deepEqual(await cards(page), ["Aurora"]);
    await press(page, "Filters");
    await press(panel, "Reset");
    assert.equal(await platform.innerText(), "Any platform");
    await press(panel, "Apply filters");
    assert.ok((await cards(page)).includes("Orion"));
  });

  test(mode + " settings, console and store links, region typeahead and notification persistence", async t => {
    const {page} = await load(t, {mobile});
    const panel = dialog(page);
    await press(page, "Accounts and settings");
    assert.equal(await role(panel, "link", "Link Steam").getAttribute("href"), "/api/steam");
    const links = panel.locator(".storeAccounts a, .consoleLinks a");
    assert.equal(await links.count(), 11);
    for (const link of await links.all()) await follow(link, await link.getAttribute("href"));
    const region = combo(panel, "Shopping region");
    const options = await menu(panel, "Shopping region");
    const labels = await options.getByRole("option").allInnerTexts();
    assert.equal(new Set(labels).size, labels.length);
    assert.ok(labels.length >= 48);
    await region.press("c");
    await region.press("a");
    await region.press("Enter");
    assert.equal(await region.innerText(), "Canada");
    for (const store of stores) await role(panel, "checkbox", store).uncheck();
    await press(panel, "Set up auto-claim");
    await press(panel, "Show quick guide");
    await press(panel, "Next");
    await press(panel, "Back");
    await press(panel, "Skip guide");
    for (const text of ["Store permissions and checkout", "Library sync and privacy"])
      await panel.getByText(text, {exact:true}).click();
    await follow(role(panel, "link", "Steam’s automation rules"), "https://store.steampowered.com/subscriber_agreement/#4");
    await press(panel, "Open store accounts");
    await close(page);
    await page.reload();
    await press(page, "Notifications");
    await panel.getByText("No more deadlines or new sales this month.").waitFor();
    await press(panel, "Manage notifications");
    assert.equal(await region.innerText(), "Canada");
    assert.equal(await panel.getByRole("checkbox", {checked:true}).count(), 0);
  });
}

test("headings stay readable beside filters, store tabs and view controls", async t => {
  const {page} = await load(t, {mobile:true});
  const widths = [320, 360, 366, 367, 375, 390, 405, 412, 420, 421, 430, 640, 641, 760, 761, 920, 1024, 1440];
  async function check(view) {
    const heading = page.locator(".sectionTitle :is(h1,h2)");
    await heading.waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const width of widths) {
      await page.setViewportSize({width, height:820});
      const fits = await heading.evaluate(title => {
        const rect = title.getBoundingClientRect();
        const controls = document.querySelectorAll(".sectionTitle button, .browse .tools, .browse .storeTabs");
        return title.scrollWidth <= title.clientWidth + 1 && rect.left >= 0 && rect.right <= innerWidth &&
          [...controls].every(el => {
            const box = el.getBoundingClientRect();
            return !box.width || (box.left >= 0 && box.right <= innerWidth + 1 &&
              (rect.bottom <= box.top || rect.top >= box.bottom || rect.right <= box.left || rect.left >= box.right));
          });
      });
      assert.ok(fits, view + " heading or controls overlap at " + width + "px");
    }
  }
  await page.getByText("All limited-time free games", {exact:true}).waitFor();
  await check("Discover");
  await press(page, "Filters");
  await select(dialog(page), "Offer type", "Limited-time games");
  await press(dialog(page), "Apply filters");
  await button(page, "Limited time").waitFor();
  await check("Filtered Discover");
  for (const tab of ["Deals", "Sales calendar", "Library"]) {
    await press(page, tab);
    await check(tab);
  }
});

test("hero controls, manual claim confirmation, ownership filter and game/alert links", async t => {
  const {page} = await load(t);
  const banner = page.locator(".spotlight"), panel = dialog(page);
  await press(page, "Play slideshow");
  await press(page, "Pause slideshow");
  await press(page, "Next game");
  const aurora = button(page, "Show Aurora");
  assert.equal(await aurora.getAttribute("aria-pressed"), "true");
  await aurora.press("ArrowRight");
  assert.equal(await button(page, "Show Bright Harbor").getAttribute("aria-pressed"), "true");
  await press(banner, "Show Aurora");
  await press(banner, "Aurora");
  await page.mouse.click(5, 5);
  await panel.waitFor({state:"detached"});
  await press(banner, "Show Bright Harbor");
  await follow(role(banner, "link", "Claim for free"), games[0].url);
  await close(page);
  assert.equal(await button(banner, "In your library").count(), 0);
  await follow(role(banner, "link", "Claim for free"), games[0].url);
  await press(panel, "I claimed it");
  await press(banner, "In your library");
  await follow(role(panel, "link", "See in store"), games[0].url);
  await press(panel, "Save Bright Harbor");
  await press(panel, "Unsave Bright Harbor");
  await close(page);
  await press(page, "Filters");
  await role(panel, "checkbox", "Hide games in my library").check();
  await press(panel, "Apply filters");
  assert.deepEqual(await cards(page.locator(".browse")), ["Aurora"]);
  await press(page, "Notifications");
  assert.doesNotMatch(await panel.innerText(), /Bright Harbor\n/);
  await panel.locator(".alertRow").filter({hasText:"Island"}).click();
  assert.equal(await button(panel, "Mark as claimed").count(), 0);
  assert.equal(await button(panel, "Compare prices").count(), 0);
  await close(page);
  for (const [title, hint] of [
    ["Bright Harbor DLC", /Requires the base game/],
    ["Night Train", /eligible Amazon Prime membership/],
    ["Cliff", /Access ends/],
  ]) {
    await press(page, title);
    assert.match(await panel.innerText(), hint);
    await close(page);
  }
  await press(page, "Orion");
  await press(panel, "Compare prices");
  assert.equal(await role(page, "textbox", "Search games and prices").inputValue(), "Orion");
});

test("sales, store picker, all reminder controls, header and credit links", async t => {
  const {page} = await load(t);
  await press(page, "Notifications");
  await dialog(page).locator(".alertRow").filter({hasText:"Shop Keeper Fest"}).click();
  const calendar = page.locator(".calendar");
  const current = sales.filter(s => Date.parse(s.endsAt) > +now);
  for (const store of new Set(sales.map(s => s.store))) {
    await select(calendar, "Store", store);
    const matches = current.filter(s => s.store === store);
    assert.equal(await calendar.locator(".saleRow").count(), matches.length);
    if (!matches.length) await calendar.getByText("No more announced sales for this store.").waitFor();
  }
  await select(calendar, "Store", "All stores");
  // Chromium throttles a burst of downloads. Capture the generated files
  // here. The separate dashboard test performs an actual download.
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const href = create(blob);
      window.file = {href, blob};
      return href;
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download || this.href !== window.file?.href) return click.call(this);
      window.reminder = {file: this.download, body: window.file.blob.text()};
    };
  });
  for (const item of current) {
    const name = "Add " + item.store + " " + item.title + " to calendar";
    const row = calendar.locator(".saleRow").filter({has:button(page, name)});
    const link = Date.parse(item.startsAt) > +now ? item.source : item.url;
    assert.equal(await role(row, "link", item.title).getAttribute("href"), link);
    assert.equal(await role(row, "link", "Official dates").getAttribute("href"), item.source);
    await press(row, name);
    const actual = await page.evaluate(async () => [window.reminder.file, await window.reminder.body]);
    const expected = calendarFile(item).replace(/DTSTAMP:\d+T\d+Z/, "DTSTAMP:20270105T120000Z");
    assert.deepEqual(actual, [item.store + " " + item.title + ".ics", expected]);
  }
  await press(page, "Dropdeck");
  await page.locator(".spotlight").waitFor();
  const links = page.locator("header a, footer a");
  assert.equal(await links.count(), 6);
  for (const link of await links.all()) await follow(link, await link.getAttribute("href"));
});

test("free feed outage, refresh recovery, guest library filters and manual import fallback", async t => {
  const {page, failures} = await load(t, {fail:["GET /api/free"]});
  await press(page, "Try again");
  await button(page, "Show Aurora").waitFor();
  const refresh = page.getByTitle("Refresh listings");
  failures.add("GET /api/free");
  await refresh.click();
  const warning = page.getByText(/Couldn’t refresh/);
  await warning.waitFor();
  assert.ok((await cards(page)).includes("Orion"));
  await refresh.click();
  await warning.waitFor({state:"detached"});
  await press(page, "Library");
  await press(page, "Saved · 0");
  await press(page, "Discover games");
  await press(page, "Library");
  await page.locator(".librarySync summary").click();
  await press(page, "Set up extension");
  await close(page);
  await press(page, "Accounts");
  await close(page);
  await press(page, "Add game");
  const panel = dialog(page);
  const title = role(panel, "textbox", "Game title");
  for (const store of [...stores.filter(s => s !== "Other"), ...consoles]) await select(panel, "Store", store);
  await title.fill("abc");
  await press(panel, "Clear title");
  assert.equal(await title.inputValue(), "");
  assert.ok(await title.evaluate(el => document.activeElement === el));
  failures.add("GET /api/deals");
  await title.fill("Café Festival");
  await panel.getByText(/Search unavailable/).waitFor();
  await press(panel, "Add Café Festival on Nintendo");
  assert.ok(await button(panel, "Added Café Festival on Nintendo").isDisabled());
  await close(page);
  const search = role(page, "textbox", "Search library");
  await search.fill("cafe");
  assert.deepEqual(await cards(page), ["Café Festival"]);
  await press(page, "Clear library search");
  assert.equal(await search.inputValue(), "");
  await select(page, "Library store", "Nintendo");
  await search.fill("Unknown game");
  await press(page, "Clear filters");
  assert.equal(await combo(page, "Library store").innerText(), "All stores");
  assert.equal(await search.inputValue(), "");
  await press(page, "Café Festival");
  assert.equal(await role(panel, "link", "See in store").getAttribute("href"),
    "https://accounts.nintendo.com/portal/vgcs");
});

test("linked library, rejected write, copy retry, sign out and Steam return states", async t => {
  const {page} = await load(t, {linked:true, fail:["POST /api/library", "POST /api/steam"]});
  const guest = [{shelf:"claimed", game:games[0], recorded:+now}];
  await page.evaluate(items => localStorage.setItem("dropdeck.local.1.guest",JSON.stringify(items)), guest);
  await page.goto(origin + "/?steam=linked");
  const panel = dialog(page);
  const copy = button(panel, "Copy browser games");
  await copy.waitFor();
  assert.equal(page.url(), origin + "/");
  assert.match(await panel.innerText(), /Steam linked/);
  await follow(role(panel, "link", "76561190000000001"), "https://steamcommunity.com/profiles/76561190000000001");
  await copy.click();
  await page.getByText(/couldn’t be copied/).waitFor();
  await copy.click();
  await copy.waitFor({state:"detached"});
  await close(page);
  await button(page, "Owned · 1").waitFor();
  await press(page, "Accounts");
  await press(panel, "Sign out");
  await page.getByText(/Couldn’t sign out/).waitFor();
  await Promise.all([page.waitForEvent("load"), press(panel, "Sign out")]);
  await press(page, "Library");
  await button(page, "Owned · 1").waitFor();
  await page.goto(origin + "/?steam=cancelled");
  await panel.getByRole("alert").waitFor();
  assert.match(await panel.innerText(), /Steam sign-in was cancelled/);
  assert.equal(await role(panel,"link","Link Steam").getAttribute("target"), "_top");
});

test("keyboard search, content and edition dropdowns, all deal sorting choices and reset", async t => {
  const { page } = await load(t, {mobile:true});
  const search = role(page, "textbox", "Search games and prices");
  await press(page, "Accounts and settings");
  await select(dialog(page), "Shopping region", /^Canada\s*CA$/);
  await close(page);
  await page.keyboard.press("Control+k");
  assert.ok(await search.evaluate(input => input === document.activeElement));
  await search.fill("Orion");
  await search.press("Enter");
  const deals = page.locator(".priceSearch");
  await button(deals, "Orion Beta").waitFor();
  await deals.getByText("More filters & sorting").click();
  const gamesGroup = deals.locator(".comparisonGroup").filter({hasText:"Game price comparison"});
  const [beta, alpha] = products.map(g => g.title);
  for (const [filter, first] of [
    ["Price by currency", beta], ["Discount", alpha], ["Title", alpha], ["Popularity", alpha], ["Best match", alpha],
  ]) {
    await select(deals, "Sort by", filter);
    assert.equal((await cards(gamesGroup))[0], first);
  }
  await select(deals, "Content", "Soundtrack");
  assert.deepEqual(await cards(page), ["Orion Music"]);
  await select(deals, "Edition", "Deluxe");
  await press(deals, "Clear filters");
  await select(deals, "Edition", "Unspecified");
  assert.deepEqual(await cards(gamesGroup), [beta]);
  await select(deals, "Edition", "Deluxe");
  assert.deepEqual(await cards(gamesGroup), [alpha]);
  await press(deals, "Reset filters");
  assert.ok(await button(deals, "Reset filters").isDisabled());
  await press(deals, alpha);
  const panel = dialog(page);
  await press(panel, "Save " + alpha);
  await press(panel, "Unsave " + alpha);
  await select(panel, "Activation", "Rockstar");
  await press(panel, "Clear filters");
  await follow(role(panel, "link", "See in store"), products[1].offers[0].url);
  for (const name of ["G2A","Eneba","GG.deals"]) {
    const link = role(panel, "link", name);
    const destination = await link.getAttribute("href");
    assert.ok([...new URL(destination).searchParams.values()].includes(alpha), destination);
    await follow(link, destination);
  }
  await close(page);
  await search.focus();
  await press(page, "Clear search");
  assert.equal(await search.inputValue(), "");
  await page.getByText("Game deals", {exact:true}).waitFor();
  await search.fill("Unlisted");
  await deals.getByText("No prices found").waitFor();
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
});

test("empty feed, unavailable profile and recovery on reload", async t => {
  const {page} = await load(t, {offers: [], fail: ["GET /api/library"]});
  await page.getByText("No games match these filters").waitFor();
  await press(page, "Pick a random free game");
  await page.getByText("No other free games available.").waitFor();
  assert.equal(await dialog(page).count(), 0);
  await press(page, "Library");
  await page.getByText("Library unavailable. Reload to retry.").waitFor();
  await press(page, "Accounts");
  await dialog(page).getByText("Unable to load your profile. Reload to retry.").waitFor();
  await page.reload();
  await press(page, "Library");
  await page.getByText("No games in your library yet").waitFor();
});

test("all eight store sign-in destinations on the library import panel", async t => {
  const {page} = await load(t);
  const enabled = [...stores.slice(0,5), ...consoles];
  const names = ["steamcommunity.com", "accounts.epicgames.com", "www.gog.com", "luna.amazon.com",
    "www.indiegala.com", "account.microsoft.com", "library.playstation.com", "ec.nintendo.com"];
  await press(page, "Library");
  await page.evaluate(enabled => {
    const at = Date.now(), result = { status:"sign-in", count:0, added:0, at };
    document.documentElement.dataset.dropdeck = JSON.stringify({
      version: "2.0", enabled: enabled.slice(0,5), sync:true, hours:6,
      library:{enabled, lastRun:at, results:Object.fromEntries(enabled.map(store => [store, result]))},
    });
    window.dispatchEvent(new Event("dropdeck:status"));
  }, enabled);
  const sync = page.locator(".librarySync");
  await sync.getByText(/8 to review/).click();
  for (const [i, store] of enabled.entries()) {
    const link = role(sync, "link", "Sign in to " + store);
    const href = await link.getAttribute("href");
    assert.equal(new URL(href).hostname, names[i]);
    await follow(link, href);
  }
  await sync.locator("summary").click();
  assert.equal(await sync.getByRole("link").count(), 0);
});
