// Verify the real MV3 worker, background tabs, isolated DOM action and activity together.
// Only the feed, permissions grant, store document and OS notifications are fixtures.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

for (const storefront of ["Steam", "Epic Games"]) await scheduledClaim(storefront);

async function scheduledClaim(storefront) {
  const epic = storefront === "Epic Games";
  const tmp = await mkdtemp(join(tmpdir(), "dropdeck-offline-"));
  const extension = join(tmp, "companion");
  const game = epic ? {
    id:"epic-fixture", title:"River City", store:storefront, source:storefront,
    kind:"keep", url:"https://store.epicgames.com/en-US/p/river-city",
    endsAt:new Date(Date.now()+3600000).toISOString(),
  } : {
    id: "steam-5678", title: "River City", store: "Steam", source: "Steam",
    kind: "keep", steamKeep: true, url: "https://store.steampowered.com/app/5678/",
    endsAt: new Date(Date.now() + 3600000).toISOString(),
  };
  let browser;
  try {
    await cp("companion", extension, { recursive: true, dereference: true });
    const manifest = JSON.parse(await readFile(join(extension, "manifest.json")));
    manifest.host_permissions.push(...(epic
      ? ["https://store.epicgames.com/*","https://www.epicgames.com/*"]
      : ["https://store.steampowered.com/*"]));
    manifest.optional_host_permissions = [];
    const original = manifest.background.service_worker;
    manifest.background.service_worker = "offline.js";
    await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
    const feed = {
      sources: [{name:storefront, ok:true}],
      games: [game, {...game, id:"steam-9999", kind:"dlc", url:game.url.replace("5678","9999")}],
    };
    await writeFile(join(extension, "offline.js"), [
      'import "./' + original + '";',
      'globalThis.fetch = async () => Response.json(' + JSON.stringify(feed) + ');',
      // Attach offline routing before the extension's background tab starts its first navigation.
      'const create=chrome.tabs.create.bind(chrome.tabs);',
      'chrome.tabs.create=async({url,...rest})=>{const t=await create({...rest,url:"about:blank"});',
      'await new Promise(resolve=>setTimeout(resolve,250));return chrome.tabs.update(t.id,{url});};',
      'chrome.notifications.create = async info => chrome.storage.local.set({notification:info.title});',
      'globalThis.fixtureReady = true;',
    ].join("\n"));
    browser = await chromium.launchPersistentContext(join(tmp, "profile"), {
      channel: "chromium", headless: true, offline: true,
      args: ["--host-resolver-rules=MAP * ~NOTFOUND", "--disable-extensions-except=" + extension, "--load-extension=" + extension],
    });
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent("serviceworker",{timeout:12000});
    // Chromium can surface an MV3 worker before its module imports have registered listeners.
    for (let i = 0; i < 60 && !(await worker.evaluate(() => globalThis.fixtureReady)); i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(await worker.evaluate(() => globalThis.fixtureReady), "Fixture worker failed to initialize");
    const popup = browser.pages()[0];
    let offers = 0;
    const html = epic ? `<!doctype html><meta charset="utf-8">
      <h1>River City</h1><aside><b>Free</b><button id="get">Get</button></aside>
      <script>
        document.querySelector('#get').onclick=()=>{
          document.body.innerHTML='<main><div data-testid="order-item">River City</div><div>Total</div><div>$0.00</div><button>Place Order</button></main>';
          document.querySelector('button').onclick=()=>{
            document.body.innerHTML='<h1>River City</h1><aside><b>Free</b><button>In Library</button></aside>';
          };
        };
      </script>` : '<!doctype html><meta charset="utf-8"><div id="global_actions"><span id="account_pulldown">Player</span></div>' +
      '<div id="appHubAppName">River City</div><div id="game_area_purchase">' +
      '<div class="game_area_purchase_game"><h2 class="title">Get River City</h2>' +
      '<p class="game_purchase_discount_quantity">Free to keep when you get it before tomorrow.</p>' +
      '<div class="game_purchase_action"><div class="discount_pct">-100%</div>' +
      '<div class="discount_original_price">$9.99</div><div class="discount_final_price">$0.00</div>' +
      '<div class="btn_addtocart"><a role="button" href="#">Add to Account</a></div></div></div></div>' +
      '<script>document.querySelector("a").onclick = e => { e.preventDefault(); ' +
      'document.querySelector("#game_area_purchase").innerHTML = \'<div class="game_area_already_owned page_content"><div class="game_area_already_owned_ctn"><div class="ds_owned_flag ds_flag">IN LIBRARY&nbsp;&nbsp;</div><div class="already_in_library">River City is already in your Steam library</div></div></div>\'; };</script>';
    await browser.route("https://**/*", async route => {
      if (route.request().url() !== game.url) return route.abort();
      offers++;
      await route.fulfill({ contentType: "text/html", body: html });
    });
    await popup.goto(new URL("popup.html", worker.url()).href);
    // Fire the same alarm as the normal repeating schedule, in this temporary profile only.
    const fire = () => worker.evaluate(async () => {
      await chrome.storage.local.set({ lastAutoRun:0 });
      await chrome.alarms.create("check-offers", {when:Date.now()+300});
    });
    const wait = () => worker.evaluate(() => new Promise((resolve, reject) => {
      const timer = setTimeout(()=>reject(Error("Scheduled check did not finish")),15000);
      const done = value => {
        if (!value) return;
        clearTimeout(timer);
        chrome.storage.onChanged.removeListener(listener);
        resolve(value);
      };
      const listener = changes => done(changes.lastAutoRun?.newValue);
      chrome.storage.onChanged.addListener(listener);
      chrome.storage.local.get("lastAutoRun").then(s=>done(s.lastAutoRun));
    }));
    // Exercise the real popup-to-worker gesture and saved opt-in. Only the
    // site grant is pre-approved in this isolated offline fixture.
    await popup.waitForSelector("#steamConsent:enabled", {timeout:5000});
    const optIn = popup.getByRole("switch", { name: storefront + " auto-claim", exact: true });
    assert.equal(await optIn.getAttribute("aria-checked"), "false");
    await optIn.click();
    await popup.getByText(/Next check · /).waitFor({timeout:5000});
    const saved = await worker.evaluate(async () => ({
      settings: await chrome.storage.local.get(["enabled","steamConsent","epicConsent"]),
      alarm: await chrome.alarms.get("check-offers"),
    }));
    assert.deepEqual(saved.settings.enabled, [storefront]);
    assert.equal(!!saved.settings.steamConsent, !epic);
    assert.equal(!!saved.settings.epicConsent, false);
    assert.equal(saved.alarm.periodInMinutes, 360);
    assert.ok(saved.alarm.scheduledTime <= Date.now() + 60000);
    // Close the popup and leave the dashboard closed throughout the claim.
    await popup.goto("about:blank");
    await fire();
    await wait();
    const state = await worker.evaluate(() => chrome.storage.local.get(["results","notification","issue"]));
    assert.equal(state.issue ?? "", "");
    assert.equal(state.results?.length, 1);
    assert.equal(state.results[0].status, "claimed", JSON.stringify(state.results));
    assert.equal(state.results[0].url, game.url);
    assert.equal(state.results[0].dispatched, true);
    assert.equal(state.results[0].automatic, true);
    await popup.goto(new URL("popup.html", worker.url()).href);
    await popup.locator("#activityTab").click();
    await popup.getByText("Auto-claimed · " + storefront + " confirmed ownership").waitFor({timeout:5000});
    await popup.getByText(/Last automatic check · .* UTC/).waitFor({timeout:5000});
    assert.equal(state.notification, "Claimed on " + storefront);
    await fire();
    const automatic = await wait();
    assert.equal(offers, 1);
    // A manual scan can't manufacture a newer automatic-check timestamp.
    await popup.evaluate(()=>chrome.runtime.sendMessage({type:"run"}));
    await popup.waitForFunction(async previous => {
      const s = await chrome.storage.local.get("lastRun");
      return s.lastRun > previous;
    }, automatic, {timeout:5000});
    assert.equal(await worker.evaluate(async ()=>(await chrome.storage.local.get("lastAutoRun")).lastAutoRun), automatic);
    assert.equal(offers, 1);
    console.log(storefront + " offline simulation passed. Two alarms, one simulated claim, no repeat.");
  } finally {
    await browser?.close();
    await rm(tmp, { recursive: true, force: true });
  }
}
