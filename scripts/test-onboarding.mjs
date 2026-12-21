// Run after npm run bundle. All requests use the packaged site and local fixtures.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { unzipSync, strFromU8 } from "fflate";
import bundle from "../dist/worker-assets.json" with { type: "json" };
import manifest from "../companion/manifest.json" with { type: "json" };
import headers from "../cloudflare/headers.json" with { type: "json" };

const origin = "https://setup.invalid";
const zip = "/dropdeck-companion.zip";
const listing = "https://chromewebstore.google.com/detail/nbjmggkglanmfdkbadebglpcpodcclkp";
const installed = { version: manifest.version, enabled: [], hours: 6, sync: false };
const errors = [];
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const heading = (scope, name) => scope.getByRole("heading", { name, exact: true }).waitFor();
const download = (scope) => scope.locator('a[download][href="/dropdeck-companion.zip"]');

async function setup(mobile, connected = false, folderPicker = false, { open = true, extension } = {}) {
  const context = await browser.newContext({
    offline: true, serviceWorkers: "block", reducedMotion: mobile ? "reduce" : "no-preference",
    viewport: mobile ? { width: 360, height: 740 } : { width: 1366, height: 768 },
    isMobile: mobile, hasTouch: mobile,
  });
  await context.addCookies([{ name: "fixture", value: "private", url: origin }]);
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && route.request().method() === "GET") {
      if (url.pathname === "/api/extension") {
        if (await route.request().headerValue("cookie")) errors.push("Availability check sent cookies");
        return extension ? extension(route) : route.fulfill({ json: { available: false } });
      }
      if (url.pathname === "/api/library") return route.fulfill({ json: {
        local: true, login: true, sync: true, steam: null, entries: [],
      } });
      if (["/api/free", "/api/deals"].includes(url.pathname))
        return route.fulfill({ json: { games: [], updated: Date.now(), sources: [] } });
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const entry = bundle.manifest[path];
      if (entry) {
        const asset = bundle.assets[entry.hash];
        return route.fulfill({ headers, contentType: asset.type, body: Buffer.from(asset.base64, "base64") });
      }
    }
    errors.push("Unexpected request " + url.href);
    await route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(useFolder => {
    // Avoid the system clipboard and native filesystem entirely. Each context
    // owns a new origin-private folder which is discarded when it closes.
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) { window.copiedAddress = text; } },
    });
    if (!useFolder) {
      delete window.showDirectoryPicker;
      return;
    }
    window.pickerCalls = [];
    window.showDirectoryPicker = async options => {
      window.pickerCalls.push(options);
      return window.testFolder;
    };
  }, folderPicker);
  if (connected) await page.addInitScript(state => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.dropdeck = JSON.stringify(state);
      window.dispatchEvent(new Event("dropdeck:status"));
    });
  }, installed);
  await page.goto(origin + (open ? "/#auto-claim" : "/"));
  if (open) await page.getByRole("dialog").waitFor();
  return page;
}

async function publish(page, state) {
  await page.evaluate(data => {
    const root = document.documentElement;
    if (data === null) delete root.dataset.dropdeck;
    else root.dataset.dropdeck = typeof data === "string" ? data : JSON.stringify(data);
    window.dispatchEvent(new Event("dropdeck:status"));
  }, state);
}

async function checkFit(dialog) {
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  assert.equal(await dialog.count(), 1);
}

async function firstVisit(mobile) {
  const page = await setup(mobile);
  const panel = page.getByRole("dialog");
  await heading(panel, "Auto-claim");
  await checkFit(panel);
  assert.equal(await panel.locator(".walkthrough").count(), 0);
  assert.equal(await panel.locator('a[href*="chromewebstore.google.com"]').count(), 0);
  assert.equal(await button(panel, "Save extension folder").count(), 0);
  assert.equal(await download(panel).count(), 1);
  const box = await download(panel).boundingBox();
  assert.ok(box.y + box.height <= page.viewportSize().height);
  assert.equal(await panel.locator("div.installSteps li").count(), 3);
  const address = panel.locator(".installSteps code").filter({ hasText: /:\/\/extensions/ });
  assert.deepEqual(await address.allTextContents(), ["chrome://extensions"]);
  for (const text of ["Developer mode", "Load unpacked", "Already installed?"])
    assert.ok((await panel.innerText()).includes(text), text);
  await button(panel, "Copy address").click();
  assert.equal(await page.evaluate(() => window.copiedAddress), "chrome://extensions");
  await button(panel, "Show quick guide").click();
  await heading(panel, "Install the companion");
  assert.match(await panel.innerText(), /computer.*browser is running.*close the dashboard/s);
  await panel.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  const next = button(panel, "Next");
  const anchor = await next.boundingBox();
  await next.click();
  await heading(panel, "Choose your stores");
  assert.match(await panel.innerText(), /Valve can restrict accounts/);
  assert.deepEqual(await next.boundingBox(), anchor);
  await button(panel, "Back").click();
  await heading(panel, "Install the companion");
  await next.click();
  await next.click();
  await heading(panel, "Set your schedule");
  assert.match(await panel.innerText(), /overdue.*reopen your browser/);
  assert.deepEqual(await button(panel, "Get started").boundingBox(), anchor);
  await button(panel, "Get started").click();
  await heading(panel, "Auto-claim");
  await checkFit(panel);
  assert.equal(await download(panel).count(), 1);
  // Chromium's download manager bypasses the offline route. Fetch the visible
  // download's exact URL through the page to validate the packaged ZIP instead.
  const data = await download(panel).evaluate(async link => {
    const response = await fetch(link.href);
    if (!response.ok || response.headers.get("content-type") !== "application/zip") throw Error("Invalid ZIP");
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  });
  const files = unzipSync(Uint8Array.from(data));
  assert.equal(Object.keys(files).length, 20);
  assert.match(strFromU8(files["LICENSE.txt"]), /MIT License/);
  assert.deepEqual(JSON.parse(strFromU8(files["manifest.json"])), manifest);
  assert.ok(files[manifest.background.service_worker] && files[manifest.action.default_popup]);
  await button(panel, "Close").click();
  await button(page, "Auto-claim").click();
  await heading(panel, "Auto-claim");
  await button(panel, "Show quick guide").click();
  await button(panel, "Skip guide").click();
  await heading(panel, "Auto-claim");
  assert.equal(await download(panel).count(), 1);
  await page.context().close();
  return files;
}

async function storeInstall(mobile) {
  let checks = 0;
  const page = await setup(mobile, false, false, {
    open: false,
    extension(route) {
      checks++;
      return route.fulfill({ json: { available: true, url: "https://ignored.invalid" } });
    },
  });
  const panel = page.getByRole("dialog");
  await button(page, "Auto-claim").waitFor();
  assert.equal(checks, 0, "The dashboard should not probe for a store listing");
  await button(page, "Auto-claim").click();
  const install = panel.getByRole("link", { name: "Install from Chrome Web Store" });
  await install.waitFor();
  assert.equal(await install.getAttribute("href"), listing);
  assert.equal(await install.getAttribute("target"), "_blank");
  assert.match(await install.getAttribute("rel"), /noopener/);
  assert.equal(await download(panel).isVisible(), false);
  assert.doesNotMatch(await panel.innerText(), /Developer mode/);
  await checkFit(panel);
  await panel.getByText("Install manually", { exact: true }).click();
  assert.ok(await download(panel).isVisible());
  await checkFit(panel);
  await publish(page, installed);
  const summary = panel.getByText("Extension version " + manifest.version);
  await summary.waitFor();
  assert.equal(checks, 1, "The current version does not require an update check");
  await summary.click();
  const update = panel.getByRole("link", { name: "View in Chrome Web Store" });
  await update.waitFor();
  assert.equal(await update.getAttribute("href"), listing);
  assert.equal(checks, 2);
  await publish(page, { ...installed, version: "1.5.0" });
  await panel.getByText("Update to " + manifest.version).waitFor();
  await update.waitFor();
  assert.equal(checks, 3);
  assert.equal(await download(panel).isVisible(), false);
  await panel.getByText("Update manually", { exact: true }).click();
  assert.ok(await download(panel).isVisible());
  await checkFit(panel);
  await page.context().close();
}

async function storeFallback() {
  for (const reply of [{ status: 503, json: { available: true } }, { json: { available: "true" } }, { body: "offline" }]) {
    const page = await setup(false, false, false, { open: false, extension: route => route.fulfill(reply) });
    const fetched = page.waitForResponse(origin + "/api/extension");
    await button(page, "Auto-claim").click();
    await (await fetched).finished();
    const panel = page.getByRole("dialog");
    await button(panel, "Copy address").click();
    assert.equal(await panel.locator('a[href*="chromewebstore.google.com"]').count(), 0);
    assert.ok(await download(panel).isVisible());
    await page.context().close();
  }
}

async function saveFolder(files, occupied) {
  const page = await setup(false, false, true);
  const panel = page.getByRole("dialog");
  await heading(panel, "Auto-claim");
  await checkFit(panel);
  assert.ok(await download(panel).isVisible(), "The ZIP fallback remains available");
  await page.evaluate(async occupied => {
    const root = await navigator.storage.getDirectory();
    window.testFolder = await root.getDirectoryHandle("Dropdeck", { create: true });
    if (occupied) {
      const existing = await window.testFolder.getFileHandle("keep.txt", { create: true });
      const stream = await existing.createWritable();
      await stream.write("Keep this file.");
      await stream.close();
    }
  }, occupied);
  let downloads = 0;
  page.on("request", request => {
    if (request.url() === origin + zip) downloads++;
  });
  await button(panel, "Save extension folder").click();
  if (occupied) {
    await panel.getByRole("status").filter({ hasText: /empty folder/i }).waitFor();
    assert.equal(downloads, 0);
    assert.ok(await button(panel, "Save extension folder").isEnabled());
  } else {
    await button(panel, "Folder saved").waitFor();
    assert.equal(downloads, 1);
    assert.ok(await button(panel, "Folder saved").isDisabled());
  }
  assert.deepEqual(await page.evaluate(() => window.pickerCalls), [{ mode: "readwrite" }]);
  const expected = occupied ? { "keep.txt": Buffer.from("Keep this file.") } : files;
  const contents = await page.evaluate(async () => {
    const entries = {};
    for await (const [name, handle] of window.testFolder.entries()) {
      const file = await handle.getFile();
      entries[name] = new Uint8Array(await file.arrayBuffer()).toBase64();
    }
    return entries;
  });
  assert.deepEqual(Object.keys(contents).sort(), Object.keys(expected).sort());
  for (const [name, bytes] of Object.entries(expected))
    assert.ok(Buffer.from(contents[name], "base64").equals(bytes), name + " contents changed");
  await checkFit(panel);
  await page.context().close();
}

async function returning(mobile) {
  const page = await setup(mobile, true);
  const panel = page.getByRole("dialog");
  const status = panel.locator(".companionStatus");
  const live = page.locator(".autoButton.live");
  await status.getByText("Auto-claim is off").waitFor();
  assert.equal(await panel.locator(".walkthrough").count(), 0);
  assert.equal(await download(panel).isVisible(), false);
  assert.match(await panel.innerText(), /Extensions menu/);
  await publish(page, { ...installed, version: "1.5.0" });
  await panel.getByText("Update to " + manifest.version).waitFor();
  assert.ok(await download(panel).isVisible());
  assert.match(await panel.innerText(), /original folder.*Reload.*Refresh this tab/s);
  assert.equal(await download(panel).count(), 1);
  await checkFit(panel);
  await publish(page, { ...installed, enabled: ["Steam"] });
  await panel.getByText("Alerts", { exact: true }).waitFor();
  assert.equal(await live.count(), 0);
  assert.equal(await download(panel).isVisible(), false);
  await publish(page, { ...installed, enabled: ["Steam"], steamConsent: true });
  await live.waitFor();
  await status.getByText("1 store enabled").waitFor();
  await publish(page, { ...installed, enabled: ["Epic Games"], hours: 0 });
  await status.getByText("Auto-claim paused").waitFor();
  assert.equal(await live.count(), 0);
  assert.match(await panel.innerText(), /Check frequency.*Manual only/);
  assert.equal(await panel.getByLabel("Enabled").count(), 0);
  await publish(page, { ...installed, enabled: ["Epic Games"], hours: 1, storeStates: { "Epic Games": "sign-in" } });
  await status.getByText(/Epic Games needs attention/).waitFor();
  assert.match(await status.innerText(), /Every hour/);
  assert.equal(await panel.getByLabel("Enabled").count(), 0);
  await button(panel, "Open store accounts").click();
  await heading(panel, "Store accounts");
  const epic = panel.locator(".storeAccount").filter({ hasText: "Epic Games" });
  assert.equal(await epic.getAttribute("href"), "https://www.epicgames.com/id/login");
  await button(panel, "Auto-claim settings").click();
  await status.waitFor();
  await publish(page, null);
  await panel.getByText(/Already installed/).waitFor();
  assert.equal(await download(panel).count(), 1);
  assert.equal(await panel.locator(".walkthrough").count(), 0);
  await publish(page, installed);
  await status.waitFor();
  await publish(page, "{malformed");
  await status.waitFor({state:"detached"});
  assert.equal(await live.count(), 0);
  await publish(page, { ...installed, enabled: ["Epic Games"], version: "invalid" });
  assert.equal(await live.count(), 0);
  await publish(page, { ...installed, version: "1.99.0", enabled: ["GOG", "Epic Games"] });
  await status.getByText("2 stores enabled").waitFor();
  assert.equal(await download(panel).isVisible(), false);
  await checkFit(panel);
  await page.context().close();
}

try {
  await storeFallback();
  for (const mobile of [false, true]) {
    await storeInstall(mobile);
    const files = await firstVisit(mobile);
    if (!mobile) {
      await saveFolder(files, true);
      await saveFolder(files, false);
      console.log("Folder save matched all ZIP files and preserved the occupied folder.");
    }
    await returning(mobile);
    console.log((mobile ? "Mobile" : "Desktop") + " store install, guide, ZIP, re-enable, status, update and error recovery passed.");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
