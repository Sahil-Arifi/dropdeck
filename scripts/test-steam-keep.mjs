import assert from "node:assert/strict";
import { chromium } from "playwright";
import { inspectSteam } from "../companion/steam.js";

// Synthetic store pages only. No account, cookies, network or real orders.
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  const context = await browser.newContext({
    offline: true, serviceWorkers: "block", timezoneId: "America/Los_Angeles",
  });
  const game = {
    store: "Steam", id: "steam-5678", kind: "keep", title: "River City",
    url: "https://store.steampowered.com/app/5678/",
    endsAt: "2035-12-25T18:00:00.000Z", steamKeep: true,
  };
  const signedIn = '<div id="global_actions"><span id="account_pulldown">Player</span></div>';
  const name = '<div class="apphub_AppName" id="appHubAppName">River City</div>';
  const notice = '<p class="game_purchase_discount_quantity">Free to keep when you get it before Dec 25 @ 10:00am. Some limitations apply.</p>';
  const action = '<div class="btn_addtocart"><a id="claim" role="button" href="#"><span>Add to Account</span></a></div>';
  const discount = '<div class="game_purchase_discount discount_block">' +
    '<div class="discount_pct">-100%</div><div class="discount_original_price">$14.99</div>' +
    '<div class="discount_final_price">$0.00</div></div>';
  const offer = '<div class="game_area_purchase_game"><h2 class="title">Get River City</h2>' +
    notice + '<div class="game_purchase_action">' + discount + action + "</div></div>";
  const paidEdition = '<div class="game_area_purchase_game"><h2 class="title">Buy River City Deluxe</h2>' +
    '<div class="game_purchase_action"><div class="game_purchase_price">$24.99</div>' +
    '<div class="btn_addtocart"><button id="buy">Add to Cart</button></div></div></div>';
  const owned = '<div class="game_area_already_owned"><div class="already_in_library">In Library</div></div>';
  const product = body => signedIn + name + '<div id="game_area_purchase">' + body + "</div>";
  const eligible = product(offer);
  const inLibrary = product(owned);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2035-12-23T12:00:00Z"));
  await page.addInitScript("window.inspectSteam = " + inspectSteam.toString());
  let html, count = 0;
  await context.route("**/*", route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
    : route.abort());
  async function check(label, body, { expect, overrides, url, stage = "start", changed } = {}) {
    html = "<!doctype html><body>" + body + "</body>";
    await page.goto(url || game.url);
    const { preview, result, clicks } = await page.evaluate(([candidate, state, replacement]) => {
      const clicks = [];
      document.addEventListener("click", event => {
        event.preventDefault();
        clicks.push(event.target.closest("a,button")?.id || "unexpected");
      });
      const preview = window.inspectSteam(candidate, state);
      if (clicks.length) throw Error("Preview clicked a store control");
      window.inspectSteam(candidate, state, "get");
      if (clicks.length) throw Error("Unexpected action clicked a store control");
      if (replacement) document.body.innerHTML = replacement;
      const result = window.inspectSteam(candidate, state, "submit");
      return { preview, result, clicks };
    }, [{ ...game, ...overrides }, stage, changed]);
    assert.deepEqual(clicks, expect === "submit" ? ["claim"] : [], label);
    assert.equal(typeof preview, "string", label);
    assert.equal(typeof result, "string", label);
    if (changed) assert.equal(preview, "submit", label);
    else if (expect) assert.equal(preview, expect, label);
    else assert.ok(!["submit", "owned", "confirmed"].includes(preview), label + " preview " + preview);
    if (expect === "submit") assert.equal(result, "submit", label);
    else {
      assert.notEqual(result, "submit", label);
      if (!expect) assert.ok(!["owned", "confirmed"].includes(result), label + " result " + result);
    }
    count++;
  }

  await check("zero price", eligible, { expect: "submit" });
  await check("free label", eligible.replace("$0.00", "Free"), { expect: "submit" });
  await check("game slug and separate paid edition", product(paidEdition + offer),
    { expect: "submit", url: game.url + "River_City/" });
  await check("already owned", inLibrary, { expect: "owned" });
  await check("ownership after submission", inLibrary, { stage: "submitted", expect: "owned" });
  await check("alternative library badge", inLibrary.replace("already_in_library", "ds_flag ds_owned")
    .replace("In Library", "In your library"), { stage: "submitted", expect: "owned" });
  const currentSteam = product('<div class="game_area_already_owned page_content">' +
    '<div class="game_area_already_owned_ctn"><div class="ds_owned_flag ds_flag">IN LIBRARY&nbsp;&nbsp;</div>' +
    '<div class="already_in_library">River City is already in your Steam library</div></div></div>');
  await check("live Steam layout before submission", currentSteam, { expect: "owned" });
  await check("live Steam layout after submission", currentSteam, { stage:"submitted", expect: "owned" });
  await check("different title in Steam banner", currentSteam.replace("River City is", "River City II is"), { stage:"submitted" });
  await check("same library copy in the description", currentSteam.replace("game_area_already_owned page_content", "game_description"));
  await check("hidden live Steam banner", currentSteam.replace('class="game_area_already_owned page_content"', 'hidden class="game_area_already_owned page_content"'));
  await check("submission pending, never submit twice", eligible, { stage: "submitted" });
  await check("unrelated ownership banner", inLibrary.replace("River City", "River Station"), { stage: "submitted" });
  await check("hidden ownership banner", inLibrary.replace("class=\"already_in_library\"", 'hidden class="already_in_library"'),
    { stage: "submitted" });
  await check("unrelated success text", product("<p>Success! In Library</p>"), { stage: "submitted" });
  for (const [label, url] of [
    ["different game", game.url.replace("5678", "56789")],
    ["unrelated host", "https://example.invalid/app/5678/"],
    ["checkout", "https://store.steampowered.com/cart/"],
  ]) await check(label, eligible, { url });
  for (const [label, overrides] of [
    ["future offer", { startsAt: "2035-12-24T18:00:00Z" }],
    ["expired", { endsAt: "2035-12-22T12:00:00Z" }], ["undated", { endsAt: undefined }],
    ["not a verified Steam promotion", { steamKeep: false }], ["different ID", { id: "steam-1234" }],
    ["different store", { store: "Epic Games" }], ["different app URL", { url: game.url.replace("5678", "6543") }],
    ["free to play", { kind: "play" }], ["trial", { kind: "trial" }], ["DLC", { kind: "dlc" }],
  ]) await check(label, eligible, { overrides });
  for (const [label, body] of [
    ["no signed-in account", eligible.replace(signedIn, "")],
    ["signed out", eligible.replace(signedIn, '<a href="/login/">login</a>')],
    ["wrong game", eligible.replace("River City", "River Station")],
    ["different edition", eligible.replace("Get River City", "Get River City Deluxe")],
    ["missing free-to-keep notice", eligible.replace(notice, "")],
    ["unrelated notice", eligible.replace(notice, "") + notice],
    ["temporary weekend", eligible.replace(notice, "<p>Play for free this weekend</p>")],
    ["gift", eligible.replace("Add to Account", "Purchase as a Gift")],
    ["cart", eligible.replace("Add to Account", "Add to Cart")],
    ["positive remaining cost", eligible.replace("$0.00", "$0.01")],
    ["unverified currency", eligible.replace("$14.99", "£14.99")],
    ["mixed final price", eligible.replace("$0.00", "Free with $4.99 purchase")],
    ["partial discount", eligible.replace("-100%", "-90%")],
    ["missing original price", eligible.replace("$14.99", "")],
    ["missing final price", eligible.replace("$0.00", "")],
    ["free-to-play pricing", eligible.replace("$14.99", "$0.00")],
    ["CTA outside purchase", eligible.replace(action, "") + action],
    ["two eligible offers", product(offer + offer)],
    ["ambiguous buttons", eligible.replace(action, action + action)],
    ["hidden CTA", eligible.replace('id="claim"', 'id="claim" hidden')],
    ["disabled CTA", eligible.replace('id="claim"', 'id="claim" aria-disabled="true"')],
    ["noninteractive CTA", eligible.replace('id="claim"', 'id="claim" style="pointer-events:none"')],
    ["third-party license", product(offer.replace(notice, notice + "<p>Requires agreement to a 3rd-party EULA</p>"))],
    ["license in details", eligible + '<div class="game_details">Requires agreement to a 3rd-party EULA</div>'],
    ["checkbox", eligible.replace(notice, notice + '<input type="checkbox">')],
    ["subscription", eligible.replace(notice, notice + "<p>Subscription required</p>")],
    ["bundle", eligible.replace(notice, notice + "<p>Included in this bundle</p>")],
    ["password prompt", eligible + '<input type="password">'],
    ["verification prompt", eligible + '<div role="dialog">Verify you are human</div>'],
    ["captcha", eligible + '<div id="captcha">Please complete the CAPTCHA</div>'],
    ["age gate", eligible + '<div id="agegate_box">Please enter your date of birth to continue</div>'],
    ["DLC page", '<div class="game_area_dlc_bubble">Downloadable Content</div>' + eligible],
  ]) await check(label, body);
  for (const [label, changed] of [
    ["price changed before dispatch", eligible.replace("$0.00", "$9.99")],
    ["title changed before dispatch", eligible.replace("River City", "River Station")],
    ["sign-out before dispatch", eligible.replace(signedIn, "")],
  ]) await check(label, eligible, { changed });
  console.log(count + " offline Steam free-to-keep checks passed.");
} finally {
  await browser.close();
}
