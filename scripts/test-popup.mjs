// Local popup and mocked worker responses. No account, store network or actual permission grants.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { stores } from "../companion/catalog.js";

const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 364, height: 564 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(stores => {
    const state = {
      stores: stores.map(store => ({ ...store, enabled: false, mode: store.name === "Steam" ? "review" : store.mode })),
      hours: 6, country: "US", results: [], steamConsent: false, library: { stores: [], enabled: [] },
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
        if (message.type === "epicConsent") state.epicConsent = message.enabled;
        state.nextRun = state.hours ? Date.now() + state.hours * 3600000 : null;
        return structuredClone(state);
      },
    };
  }, stores);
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
  assert.ok(await page.getByRole("link", { name: "Sign in to Epic Games" }).getAttribute("href") === "https://store.epicgames.com/en-US/");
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
  assert.deepEqual(errors, []);
  console.log("Offline popup passed. Setup, permission decline, retry, checkout consent, manual mode and re-enabling.");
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
  await Promise.all([page.waitForEvent("close"), close.click()]);
  console.log("First install opened a centered setup tab with all stores off. The tab closed cleanly.");
} finally {
  await profile.close();
}
