// Verify the real MV3 worker, background tabs, isolated DOM action and activity together.
// Only the feed, permissions grant, store document and OS notifications are fixtures.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const fixtures = {
  Steam: {
    id: "steam-5678", steamKeep: true, url: "https://store.steampowered.com/app/5678/",
    html: `<div id="global_actions"><span id="account_pulldown">Player</span></div>
      <div id="appHubAppName">River City</div><div id="game_area_purchase">
      <div class="game_area_purchase_game"><h2 class="title">Get River City</h2>
      <p class="game_purchase_discount_quantity">Free to keep when you get it before tomorrow.</p>
      <div class="game_purchase_action"><div class="discount_pct">-100%</div>
      <div class="discount_original_price">$9.99</div><div class="discount_final_price">$0.00</div>
      <div class="btn_addtocart"><a role="button" href="#">Add to Account</a></div></div></div></div>
      <script>document.querySelector("a").onclick = e => {
        e.preventDefault();
        document.querySelector("#game_area_purchase").innerHTML = '<div class="game_area_already_owned page_content"><div class="game_area_already_owned_ctn"><div class="ds_owned_flag ds_flag">IN LIBRARY&nbsp;&nbsp;</div><div class="already_in_library">River City is already in your Steam library</div></div></div>';
      };</script>`,
  },
  "Epic Games": {
    id: "epic-fixture", url: "https://store.epicgames.com/en-US/p/river-city",
    html: `<h1>River City</h1><aside><b>Free</b><button id="get">Get</button></aside>
      <script>
        document.querySelector('#get').onclick=()=>{
          document.body.innerHTML='<main><div data-testid="order-item">River City</div><div>Total</div><div>$0.00</div><button>Place Order</button></main>';
          document.querySelector('button').onclick=()=>{
            document.body.innerHTML='<h1>River City</h1><aside><b>Free</b><button>In Library</button></aside>';
          };
        };
      </script>`,
  },
  IndieGala: {
    id: "gala-fixture", url: "https://freebies.indiegala.com/river-city",
    html: `<h1>River City</h1><div class="developer-product-download">
      <div class="developer-product-download-button-cont"><button>Add to library</button></div></div>
      <script>document.querySelector("button").onclick = () => {
        document.querySelector(".developer-product-download-button-cont").innerHTML =
          '<a class="developer-product-download-button-login" href="https://www.indiegala.com/library"><i class="fa-download">↓</i></a><p>To download the game just go to your Library in the "Showcase" section.</p>';
      };</script>`,
  },
  GOG: {
    id: "gog-fixture", url: "https://www.gog.com/en/game/river-city",
    html: `<h1>River City</h1><div class="product-actions"><p>Free</p><button>Add to my library</button></div>
      <script>document.querySelector("button").onclick = e => {
        e.target.textContent = "In library";
      };</script>`,
  },
  "Prime Gaming": {
    id: "prime-fixture", kind: "perk", url: "https://luna.amazon.com/claims/river-city-aga/dp/amzn1.pg.item.000",
    html: `<main><h1>River City</h1><p>Game</p>
      <p>Claim games with Luna, included with Prime. Install and play your games with the Amazon Games app.</p>
      <button>Get game</button></main>
      <script>document.querySelector("button").onclick = () => {
        history.pushState(null, "", location.pathname + "/details");
        document.body.innerHTML = "<h1>Success, River City will be available to play from your Amazon Games library.</h1>";
      };</script>`,
  },
};

for (const [storefront, fixture] of Object.entries(fixtures)) await scheduledClaim(storefront, fixture);

async function scheduledClaim(storefront, { html, ...offer }) {
  const tmp = await mkdtemp(join(tmpdir(), "dropdeck-offline-"));
  const extension = join(tmp, "companion");
  const game = {
    title: "River City", store: storefront, source: storefront, kind: "keep", ...offer,
    endsAt: new Date(Date.now() + 3600000).toISOString(),
  };
  let browser;
  try {
    await cp("companion", extension, { recursive: true, dereference: true });
    const manifest = JSON.parse(await readFile(join(extension, "manifest.json")));
    manifest.host_permissions.push(new URL(game.url).origin + "/*");
    if (storefront === "Epic Games") manifest.host_permissions.push("https://www.epicgames.com/*");
    manifest.optional_host_permissions = [];
    const original = manifest.background.service_worker;
    manifest.background.service_worker = "offline.js";
    await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
    const feed = {
      sources: [{name:storefront, ok:true}],
      games: [game, {...game, id:game.id + "-extra", kind:"dlc", url:game.url.replace("5678","9999").replace("river-city","extras")}],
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
    // The installed extension opens its own setup tab. Reuse it so that a
    // second copy of the companion cannot accidentally stay open during the test.
    const popupURL = new URL("popup.html", worker.url()).href;
    const setupTab = () => browser.pages().find(page => page.url() === popupURL);
    for (let i = 0; i < 60 && !setupTab(); i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    const setup = setupTab();
    assert.ok(setup, "First install did not open setup");
    const visits = [];
    await browser.route("https://**/*", async route => {
      if (route.request().isNavigationRequest()) visits.push(route.request().url());
      if (route.request().url() !== game.url) return route.abort();
      await route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8">' + html });
    });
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
    await setup.waitForSelector("#steamConsent:enabled", {timeout:5000});
    const optIn = setup.getByRole("switch", { name: storefront + " auto-claim", exact: true });
    assert.equal(await optIn.getAttribute("aria-checked"), "false");
    await optIn.click();
    await setup.getByText(/Next check · /).waitFor({timeout:5000});
    const saved = await worker.evaluate(async () => ({
      settings: await chrome.storage.local.get(["enabled","steamConsent","epicConsent"]),
      alarm: await chrome.alarms.get("check-offers"),
    }));
    assert.deepEqual(saved.settings.enabled, [storefront]);
    assert.equal(!!saved.settings.steamConsent, storefront === "Steam");
    assert.equal(!!saved.settings.epicConsent, false);
    assert.equal(saved.alarm.periodInMinutes, 360);
    assert.ok(saved.alarm.scheduledTime <= Date.now() + 60000);
    // Stay on an unrelated tab for both alarms. Check even short-lived navigations:
    // with library sync off the only page opened should be the first store offer.
    await setup.close();
    const backgroundCheck = async () => {
      assert.deepEqual(browser.pages().map(p => p.url()), ["about:blank"]);
      await fire();
      const finished = await wait();
      assert.deepEqual(visits, [game.url]);
      assert.deepEqual(browser.pages().map(p => p.url()), ["about:blank"]);
      return finished;
    };
    const first = await backgroundCheck();
    const state = await worker.evaluate(() => chrome.storage.local.get(["results","notification","issue"]));
    assert.equal(state.issue ?? "", "");
    assert.equal(state.results?.length, 1);
    assert.equal(state.results[0].status, "claimed", JSON.stringify(state.results));
    assert.equal(state.results[0].store, storefront);
    assert.equal(state.results[0].url, game.url);
    assert.equal(state.results[0].dispatched, true);
    assert.equal(state.results[0].automatic, true);
    assert.equal(state.notification, "Claimed on " + storefront);
    const automatic = await backgroundCheck();
    assert.ok(automatic > first);
    assert.deepEqual(await worker.evaluate(async () => (await chrome.storage.local.get("results")).results), state.results);
    const popup = browser.pages()[0];
    await popup.goto(popupURL);
    await popup.locator("#activityTab").click();
    await popup.getByText("Auto-claimed · " + storefront + " confirmed ownership").waitFor({timeout:5000});
    await popup.getByText(/Last automatic check · .* UTC/).waitFor({timeout:5000});
    // A manual scan can't manufacture a newer automatic-check timestamp.
    await popup.evaluate(()=>chrome.runtime.sendMessage({type:"run"}));
    await popup.waitForFunction(async previous => {
      const s = await chrome.storage.local.get("lastRun");
      return s.lastRun > previous;
    }, automatic, {timeout:5000});
    assert.equal(await worker.evaluate(async ()=>(await chrome.storage.local.get("lastAutoRun")).lastAutoRun), automatic);
    assert.deepEqual(visits, [game.url]);
    console.log(storefront + " offline simulation passed. Two alarms, one simulated claim, no repeat.");
  } finally {
    await browser?.close();
    await rm(tmp, { recursive: true, force: true });
  }
}
