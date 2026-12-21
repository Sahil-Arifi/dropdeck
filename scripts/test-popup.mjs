// Local popup and mocked worker responses. No account, store network or actual permission grants.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { dashboard, stores } from "../companion/catalog.js";
import { sources } from "../companion/library.js";
import { consoleSources } from "../companion/consoles.js";

const libraries = [...sources, ...consoleSources];

const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 364, height: 564 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({stores, libraries}) => {
    const state = {
      stores: stores.map(store => ({ ...store, enabled: false, mode: store.name === "Steam" ? "review" : store.mode })),
      hours: 6, country: "US", results: [], steamConsent: false,
      library: { stores: libraries, enabled: [], results: {}, running: false },
    };
    // Feed snapshots through the popup's normal refresh path, as if the worker
    // had finished a claim or import while the setup tab was in the background.
    window.receive = (changes) => {
      if (changes.library) changes.library = { ...state.library, ...changes.library };
      Object.assign(state, changes);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    window.commands = [];
    window.chrome.tabs = { async getCurrent() { return undefined; } };
    window.chrome.runtime = {
      async sendMessage(message) {
        window.commands.push(message);
        if (message.type === "toggle") {
          if (window.decline) return { error: "Store access declined. The store remains off." };
          state.stores.find(s => s.name === message.store).enabled = message.enabled;
        }
        if (message.type === "schedule") state.hours = message.hours;
        if (message.type === "country") state.country = message.country;
        if (message.type.endsWith("Consent")) state[message.type] = message.enabled;
        if (message.type === "steamConsent") {
          const steam = state.stores.find(s => s.name === "Steam");
          if (message.enabled) state.steamAlerts = steam.enabled;
          steam.enabled = message.enabled || state.steamAlerts;
          steam.mode = message.enabled ? "auto" : "review";
        }
        if (message.type === "sync") state.sync = state.guest = message.enabled;
        if (message.type === "bindSteam") state.guest = false;
        if (message.type === "libraryToggle") {
          state.library.enabled = state.library.enabled.filter(name => name !== message.store);
          if (message.enabled) state.library.enabled.push(message.store);
        }
        if (message.type === "libraryAll") state.library.enabled = libraries.filter(s => !s.console).map(s => s.name);
        state.nextRun = state.hours ? Date.now() + state.hours * 3600000 : null;
        return structuredClone(state);
      },
    };
  }, { stores, libraries });
  await page.goto(new URL("../companion/popup.html", import.meta.url).href);
  const epic = page.getByRole("switch", { name: "Epic Games auto-claim" });
  const fit = async () => {
    const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight &&
      [...document.querySelectorAll("body, main")].every(el => el.scrollWidth <= innerWidth));
    assert.ok(fits, "Popup overflow");
  };
  assert.equal(await page.locator("#check").isDisabled(), true);
  assert.equal(await page.locator("#closeSetup").isVisible(), false);
  assert.equal(await page.locator(".claimRow a").count(), 5);
  assert.equal(await page.locator(".approval:visible").count(), 0);
  const tab = async id => {
    await page.locator("#" + id + "Tab").click();
    assert.equal(await page.locator("nav [aria-pressed=true]").getAttribute("aria-controls"), id);
    assert.equal(await page.locator("main > div:visible").getAttribute("id"), id);
  };
  const command = async (button, expected) => {
    const before = await page.evaluate(() => window.commands.length);
    await button.click();
    assert.deepEqual(await page.evaluate(n => window.commands.slice(n), before), [expected]);
  };
  const receive = changes => page.evaluate(data => window.receive(data), changes);
  const toggle = name => page.getByRole("switch", {name, exact:true});
  const linked = async (link, href) => {
    assert.deepEqual(await link.evaluate(a => [a.href, a.target, a.rel]), [href, "_blank", "noopener noreferrer"]);
  };
  await linked(page.getByRole("link", { name: "Dashboard" }), dashboard);
  await linked(page.locator("#steamInfo a"), "https://store.steampowered.com/subscriber_agreement/#4");
  await linked(page.locator("#epicInfo a"), "https://legal.epicgames.com/store/eula");
  for (const [store, href] of Object.entries({
    "Epic Games": "https://store.epicgames.com/en-US/",
    IndieGala: "https://www.indiegala.com/library",
    GOG: "https://www.gog.com/en/account",
    "Prime Gaming": "https://luna.amazon.com/claims",
    Steam: "https://store.steampowered.com/login/",
  })) await linked(page.getByRole("link", { name: "Sign in to " + store }), href);
  await fit();
  await page.evaluate(() => { window.decline = true; });
  await epic.click();
  await page.getByRole("alert").waitFor();
  assert.equal(await epic.getAttribute("aria-checked"), "false");
  assert.deepEqual(await page.evaluate(() => window.commands.at(-1)), { type: "toggle", store: "Epic Games", enabled: true });
  await fit();
  await page.locator("#retry").click();
  await page.evaluate(() => { window.decline = false; });
  await epic.click();
  assert.equal(await epic.getAttribute("aria-checked"), "true");
  const checkout = page.getByRole("button", { name: "Epic Games checkout options" });
  await checkout.click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "epicConsent");
  assert.equal(await page.locator("#epicConsent").getAttribute("aria-checked"), "false");
  await page.locator("#epicConsent").click();
  assert.equal(await page.locator("#epicConsent").getAttribute("aria-checked"), "true");
  await page.locator("#storesTab").click();
  await page.locator("#frequency").click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "schedule");
  await page.locator("#schedule").selectOption("0");
  await page.locator("#storesTab").click();
  assert.match(await page.locator("#next").textContent(), /Manual checks only/);
  assert.match(await page.locator("#setup").textContent(), /Automatic checks are off/);
  await page.locator("#frequency").click();
  await page.locator("#schedule").selectOption("1");
  await page.locator("#storesTab").click();
  assert.match(await page.locator("#next").textContent(), /Next check/);
  await epic.click();
  assert.equal(await checkout.isVisible(), false);
  await epic.click();
  assert.equal(await checkout.isVisible(), true);
  await fit();

  // Alerts, claims, and partner-code consent are distinct controls.
  for (const store of ["Steam", "itch.io", "STOVE"]) {
    await command(toggle(store + " alerts"), { type: "toggle", store, enabled: true });
  }
  for (const store of ["IndieGala", "Prime Gaming", "GOG"]) {
    await command(toggle(store + " auto-claim"), { type: "toggle", store, enabled: true });
    if (store === "Prime Gaming") assert.equal(await page.locator("#partnerSettings").getAttribute("hidden"), "");
  }
  for (const [label, type] of [["GOG marketing options", "gogConsent"], ["Prime Gaming codes options", "partnerConsent"]]) {
    await page.getByRole("button", { name: label }).click();
    assert.equal(await page.evaluate(() => document.activeElement.id), type);
    const button = page.locator("#" + type);
    for (const enabled of [true, false]) {
      await command(button, { type, enabled });
      assert.equal(await button.getAttribute("aria-checked"), String(enabled));
    }
    await tab("stores");
  }
  await command(page.locator("#check"), { type: "run" });
  await tab("activity");
  assert.equal(await page.locator("#empty").isVisible(), true);
  const at = Date.now();
  const steam = { title: "River City", store: "Steam", status: "review", at, url: "https://store.steampowered.com/app/5678/" };
  const verify = { title: "Orchard", store: "GOG", status: "review", at, attempted: true, url: "https://www.gog.com/en/game/orchard" };
  await receive({ lastAutoRun: at, results: [
    steam, verify,
    { ...verify, title: "Expired review", at: at - 25 * 3600000, url: "https://www.gog.com/en/game/expired" },
    { ...verify, title: "Collect", status: "claimed", automatic: true, dispatched: true, url: "https://www.gog.com/en/game/collect" },
    { ...verify, title: "Existing", status: "owned", url: "https://www.gog.com/en/game/existing" },
    { ...verify, title: "Unavailable", status: "failed", url: "" },
  ] });
  assert.equal(await page.locator("#empty").isVisible(), false);
  assert.equal(await page.locator("#activity li").count(), 6);
  assert.equal(await page.locator("#activity a").count(), 5);
  assert.equal(await page.locator("#activity button").count(), 1);
  assert.equal(await page.getByText(/Auto-claimed/).count(), 1);
  assert.match(await page.locator("#autoTime").innerText(), /Last automatic check · .* UTC/);
  await command(page.getByRole("button", { name: "Verify ownership of Orchard" }), { type: "run", retry: verify.url });

  // The enabled store count is unchanged when switching from Steam alerts
  // to auto-claim. Activity must still refresh which actions are available.
  const checkAgain = page.getByRole("button", { name: "Check River City again" });
  for (const enabled of [true, false]) {
    await tab("stores");
    await command(page.locator("#steamConsent"), { type: "steamConsent", enabled });
    assert.equal(await toggle("Steam alerts").isVisible(), !enabled);
    assert.equal(await page.locator("#steamCheck").isVisible(), enabled);
    if (enabled) {
      await command(page.locator("#steamCheck"), { type: "steamCheck" });
      await receive({ steamCheck: { message: "No qualifying giveaways", at } });
      assert.match(await page.locator("#steamResult").innerText(), /No qualifying giveaways/);
    }
    await tab("activity");
    assert.equal(await checkAgain.isVisible(), enabled);
    if (enabled) await command(checkAgain, { type: "run", retry: steam.url });
  }
  await fit();

  await tab("library");
  assert.equal(await page.locator("#libraryRun").isDisabled(), true);
  await page.locator("#librarySettings").click();
  assert.equal(await page.evaluate(() => document.activeElement.id), "sync");
  await command(page.locator("#sync"), { type: "sync", enabled: true });
  await tab("library");
  await command(page.locator("#bindLibrary"), { type: "bindSteam" });
  assert.equal(await page.locator("#bindLibrary").isVisible(), false);
  const daily = name => toggle("Daily import from " + name);
  for (const {name: store} of libraries) {
    for (const enabled of [true, false]) {
      await command(daily(store), { type: "libraryToggle", store, enabled });
      assert.equal(await daily(store).getAttribute("aria-checked"), String(enabled));
    }
  }
  const importButton = page.locator("#libraryRun");
  await command(importButton, { type: "libraryAll" });
  for (const {name, console: system} of libraries) {
    assert.equal(await daily(name).getAttribute("aria-checked"), String(!system));
  }
  await command(importButton, { type: "libraryRun" });
  await receive({library: { running: true, progress: "Checking libraries…" }});
  for (const button of [importButton, page.locator("#check"), daily("Steam"), page.locator("#sync")]) {
    assert.equal(await button.isDisabled(), true);
  }
  const signInResults = Object.fromEntries(libraries.map(({name}) => [name, {
    at, count: 0, added: 0, status: "sign-in",
  }]));
  await receive({ library: { running: false, lastRun: at, enabled: libraries.map(s => s.name), results: signInResults } });
  for (const {name, url} of libraries) {
    await linked(page.getByRole("link", { name: "Sign in to " + name, exact: true }), url);
  }
  const statuses = { GOG: "error", IndieGala: "review", Xbox: "partial", Nintendo: "partial" };
  const results = Object.fromEntries(libraries.map(({name}) => [name, {
    at, count: 0, added: 0, status: statuses[name] || "synced",
  }]));
  await receive({library: { results }});
  assert.equal(await page.locator(".libraryRow a:visible").count(), 0);
  assert.equal(await page.locator(".retryImport:visible").count(), 2);
  assert.match(await daily("Xbox").innerText(), /Past 7 years/);
  assert.match(await daily("Nintendo").innerText(), /Past 2 years/);
  await fit();
  for (const store of ["GOG", "IndieGala"]) {
    await command(page.getByRole("button", { name: "Retry " + store + " import" }), { type: "libraryRetry", store });
  }
  await receive({running: true, progress: "Checking stores…"});
  assert.equal(await importButton.isDisabled(), true);
  assert.equal(await page.locator("#check").getAttribute("aria-busy"), "true");
  await receive({running: false, issue: "Feed unavailable. Retrying in 5 min."});
  assert.equal(await page.locator("#status").innerText(), "Check incomplete");
  assert.equal(await page.locator("#check").isEnabled(), true);
  assert.deepEqual(errors, []);
  console.log("Offline popup passed. Store and alert switches, consents, activity actions, imports, retries and busy states.");
} finally {
  await browser.close();
}

// Start a clean, offline MV3 profile. The worker must open its own setup page
// without any manual navigation, site permissions or requests to a store.
const extension = fileURLToPath(new URL("../companion", import.meta.url));
const profile = await chromium.launchPersistentContext("", {
  channel: "chromium", offline: true, headless: true,
  args: ["--host-resolver-rules=MAP * ~NOTFOUND", "--disable-extensions-except=" + extension,
    "--load-extension=" + extension],
});
try {
  const url = /^chrome-extension:\/\/[a-p]{32}\/popup\.html$/;
  const page = profile.pages().find(tab => url.test(tab.url())) ||
    await profile.waitForEvent("page", { predicate: tab => url.test(tab.url()), timeout: 10000 });
  page.setDefaultTimeout(5000);
  const close = page.getByRole("button", { name: "Close setup" });
  await close.waitFor();
  await page.getByText("Choose your stores").waitFor();
  assert.equal(await page.locator('[role="switch"][aria-checked=true]').count(), 0);
  assert.equal(await page.locator(".claimRow a").count(), 5);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 364, height: 564 }]) {
    await page.setViewportSize(viewport);
    const box = await page.locator("body").boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) <= 1);
    assert.ok(Math.abs(box.y + box.height / 2 - viewport.height / 2) <= 1);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll("html, body, main")]
      .every(el => el.scrollWidth <= el.clientWidth && (el.tagName === "MAIN" || el.scrollHeight <= el.clientHeight))));
  }
  // Local preferences can exercise the actual MV3 message and persistence
  // path with every optional permission and store left off.
  await page.locator("#settingsTab").click();
  const country = page.getByRole("combobox", { name: "Store region" });
  const schedule = page.getByRole("combobox", { name: "Check frequency" });
  const codes = await country.locator("option").evaluateAll(options => options.map(o => o.value));
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.length >= 48 && codes.every(code => /^[A-Z]{2}$/.test(code)));
  for (const [select, key, choices] of [[schedule, "hours", [0, 1, 12, 24, 6]], [country, "country", codes]]) {
    const initial = await select.inputValue();
    await select.click();
    await page.keyboard.press("Escape");
    assert.equal(await select.inputValue(), initial);
    for (const value of choices) {
      await select.selectOption(String(value));
      await page.waitForFunction(async ([key, value]) => (await chrome.storage.local.get(key))[key] === value, [key, value]);
      assert.equal(await select.inputValue(), String(value));
    }
  }
  await page.reload();
  await page.getByText("Choose your stores").waitFor();
  await page.locator("#settingsTab").click();
  assert.equal(await country.inputValue(), codes.at(-1));
  assert.equal(await schedule.inputValue(), "6");
  assert.equal(await page.locator('[role="switch"][aria-checked=true]').count(), 0);
  assert.deepEqual(await page.evaluate(() => chrome.alarms.getAll()), []);
  await Promise.all([page.waitForEvent("close"), close.click()]);
  console.log(`Offline install passed. All ${codes.length} regions and 5 schedules persisted with stores off, no alarms and a clean setup close.`);
} finally {
  await profile.close();
}
