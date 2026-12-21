import { chromium } from "playwright";
import { inspectPartner } from "../companion/partner.js";
import { inspectPage } from "../companion/page.js";
import assert from "node:assert/strict";

// Empty browser profile, offline network and only synthetic store documents.
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
});
let count = 0;
try {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: "block" });
  let html = "";
  await ctx.route("**/*", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  const page = await ctx.newPage();
  await page.addInitScript("window.inspect = " + inspectPage.toString());
  const epic = { title: "Fixture", store: "Epic Games", url: "https://store.epicgames.com/en-US/p/fixture" };
  const checkout = "https://www.epicgames.com/purchase/fixture";
  async function check(game, markup, stage, expected, url = game.url, consent = false, verb = "") {
    html = "<!DOCTYPE html><body>" + markup + "</body>";
    // Fragment navigation reuses the previous document, so reset between giveaway fixtures.
    if (url.includes("#")) await page.goto("about:blank");
    await page.goto(url);
    const outcome = await page.evaluate(
      ([g, s, opt, requested]) => {
        let clicks = 0;
        document.addEventListener("click", (e) => {
          e.preventDefault();
          clicks++;
        });
        const preview = window.inspect(g, s, "", opt);
        if (clicks) throw Error("Read-only inspection clicked an element");
        window.inspect(g, s, requested || (s === "start" && g.store === "Epic Games" ? "get" : "submit"), opt);
        return { preview, clicks };
      },
      [game, stage, consent, verb],
    );
    assert.deepEqual(
      outcome,
      { preview: expected, clicks: ["submit", "get", "compatibility"].includes(expected) ? 1 : 0 },
      markup,
    );
    count++;
  }
  const cta = "<h1>Fixture</h1><aside><b>Free</b><button>Get</button></aside>";
  await check(epic, cta, "start", "get");
  await check(epic, cta.replace("Free", "$9.99"), "start", "unclear");
  await check(epic, cta.replace("Fixture", "Other"), "start", "wait");
  await check(epic, cta + '<input type="password">', "start", "challenge");
  await check(epic, cta + "<p>Verify you are human</p>", "start", "challenge");
  await check(epic, cta + "<button>In library</button>", "start", "get");
  await check(epic, cta.replace(">Get<", ">In library<"), "submitted", "owned");
  await check(epic, cta, "submitted", "wait");
  await check(epic, cta, "start", "ignore", "https://example.invalid/wrong-host");
  await check({ ...epic, endsAt: "2001-01-01T00:00:00Z" }, cta, "start", "expired");
  const canonical = "https://store.epicgames.com/p/fixture?lang=en-US";
  const section =
    "<h1>Fixture</h1><section><div>Everyone</div><div>Base Game</div><div>-100%</div>" +
    "<div>$4.99*</div><div>Free</div><div>Sale ends December 31</div>" +
    "<button>Get</button><button>Wishlist</button></section>";
  for (const url of [canonical, canonical.split("?")[0], canonical.replace("?", "/?"), epic.url + "?lang=en-US"])
    await check(epic, section, "start", "get", url);
  const firstRun = section.replace("<div>-100%", "<div>First Run</div><div>-100%");
  await check(epic, firstRun, "start", "get", canonical);
  for (const invalid of [firstRun.replace("First Run", "Trial"), firstRun.replace("Free","$0.10"),
    firstRun.replace("-100%", "-90%"), firstRun.replace("First Run","Other Edition")])
    await check(epic, invalid, "start", "unclear", canonical);
  const library = section.replace(">Get<", ">In Library<");
  for (const stage of ["start", "submitted"])
    await check(epic, library, stage, "owned", canonical);
  await check(epic, library.replace("Base Game", "Add-On"), "submitted", "wait", canonical);
  await check(epic, library.replace("Fixture", "Other"), "submitted", "wait", canonical);
  await check(epic, library + "<section>Base Game</section>", "submitted", "wait", canonical);
  await check(epic, library + "<button>Get</button>", "submitted", "wait", canonical);
  await check(epic, library + "<button>Get</button>", "start", "unclear", canonical);
  const sidebar = "<aside>Another game<button>In Library</button></aside>";
  await check(epic, section + sidebar, "start", "get", canonical);
  await check(epic, section + sidebar, "submitted", "wait", canonical);
  await check(epic, "<h1>Fixture</h1>" + sidebar, "start", "wait", canonical);
  const purchaseBlock = '<h1>Fixture</h1><div data-testid="purchase-block"><button>In Library</button></div>';
  await check(epic, purchaseBlock, "start", "owned");
  await check(epic, purchaseBlock.replace("In Library", "Get") + sidebar, "submitted", "wait");
  for (const url of [
    canonical.replace("fixture", "another-game"),
    canonical.replace("store.", "www."),
    canonical.replace("en-US", "de-DE"),
    canonical + "&other=1",
    canonical + "&lang=en-US",
    canonical + "#fragment",
    epic.url + "?redirect=1",
  ])
    await check(epic, section, "start", "ignore", url);
  for (const markup of [
    section.replace("Free", "$1.99"),
    section.replace("-100%", "-50%"),
    section.replace("Base Game", "Add-On"),
    section.replace("Free", "Free trial"),
    section.replace("<div>Free</div>", "") + '<div data-testid="price">Free</div>',
    section.replace("Sale ends December 31", "$3.49"),
    section.replace("Sale ends December 31", "Subscription"),
    section.replace("Free", "Free</div><div>Free"),
  ])
    await check(epic, markup, "start", "unclear", canonical);
  const login = '<header><a href="/login?state=fixture&amp;lang=en-US">Sign in</a></header>';
  await check(epic, login + section, "start", "login", canonical);
  await check(epic, login.replace("Sign in", "Account") + section, "start", "login", canonical);
  await check(epic, "<header>Sign in</header>" + section, "start", "login", canonical);
  await check(epic, section + "<h2>Enter your date of birth to continue</h2>", "start", "challenge", canonical);
  await check(epic, login + "<h1>Enter your date of birth to continue</h1>", "start", "challenge", canonical);
  const deviceDialog = section + '<div role="dialog"><h4>Device not supported</h4><p>This product is not compatible with your current device</p><button>Cancel</button><button>Continue</button></div>';
  await check(epic,deviceDialog,"checkout","compatibility",canonical,true,"compatibility");
  for (const other of [deviceDialog.replace("your current device","your subscription"),deviceDialog.replace("Cancel","Pay"),
    deviceDialog.replace("<p>","<input type=checkbox><p>"),deviceDialog.replace("</p>","</p>By continuing, you agree.")])
    await check(epic,other,"checkout","consent",canonical,true,"compatibility");
  await check(epic,deviceDialog,"submitted","wait",canonical,true,"compatibility");
  const compactURL = "https://store.epicgames.com/checkout";
  const compactOrder = `<h6>Checkout</h6><span>Player1</span><img alt="Fixture" width="30" height="30"><div>Fixture $0.00</div>
    <h5>This is free. Add it to your library to get started.</h5><button>Add to library</button>
    <p>By selecting ‘Add to library’, you certify that you are over 18, are authorized to use this payment method, and agree to the
    <a href="https://www.epicgames.com/store/eula?lang=en-US">End User License Agreement</a>.</p>`;
  await check(epic, compactOrder, "checkout", "consent", compactURL);
  await check(epic, compactOrder, "checkout", "submit", compactURL, true);
  for (const changed of ["$0.01", "$0.00 $0.00", "$0.00 today", "$0", "$0.00 recurring"])
    await check(epic, compactOrder.replace("$0.00", changed), "checkout", "unclear", compactURL, true);
  for (const altered of [compactOrder.replace("Fixture $", "Other $"), compactOrder.replace("Player1", "Player1 Bonus $0.00"), compactOrder.replace('alt="Fixture"', 'alt="Other"')])
    await check(epic, altered, "checkout", "unclear", compactURL, true);
  for (const altered of [compactOrder.replace("over 18", "over 21"), compactOrder.replace("www.epicgames.com", "example.com"), compactOrder + "<input type=checkbox>"])
    await check(epic, altered, "checkout", "consent", compactURL, true);
  const order = (amount, extra = "") =>
    '<main><div data-testid="order-item">Fixture</div><div>Total</div><div>' +
    amount +
    "</div>" +
    extra +
    "<button>Place Order</button></main>";
  for (const amount of ["$0.00", "0,00 €", "Free"])
    await check(epic, order(amount), "checkout", "submit", checkout);
  await check(epic, login + order("$0.00"), "checkout", "login", canonical);
  for (const amount of ["$0.01", "$0.00 today", "€1,00", "-$1.00", "", "$0.00 $7.50"])
    await check(epic, order(amount), "checkout", "unclear", checkout);
  for (const extra of [
    "<input type=checkbox>",
    "<p>Wallet balance</p>",
    "<p>I agree to these terms</p>",
    "<p>Recurring payment</p>",
  ])
    await check(epic, order("$0.00", extra), "checkout", "consent", checkout);
  for (const extra of [
    "<div data-testid=order-item>Another product</div>",
    "<p>Total $9.00</p>",
    "<button>Place order</button>",
  ])
    await check(epic, order("$0.00", extra), "checkout", "unclear", checkout);
  await check(epic, "<h1>Fixture</h1><p>Order confirmed</p>", "submitted", "confirmed", checkout);
  const launcher = '<div role="dialog"><h4>Is Epic Games Launcher installed?</h4><button>Launch</button></div>';
  await check(epic,library+launcher,"submitted","verifyLibrary",canonical);
  await check(epic,section+launcher,"submitted","verifyLibrary",canonical);
  await check(epic,library.replace("Fixture","Other")+launcher,"submitted","wait",canonical);
  const receipt = '<dialog open><h2>Thank you for your purchase!</h2><p>Fixture</p></dialog>';
  await check(epic, section + receipt, "submitted", "confirmed", canonical);
  await check(epic, section + receipt.replace("Fixture", "Other"), "submitted", "wait", canonical);
  await check(epic, section + receipt.replace("<p>Fixture</p>", ""), "submitted", "wait", canonical);
  for (const extra of ["<p>Order confirmed</p>", "<blockquote>Order confirmed</blockquote>"])
    await check(epic, section + extra, "submitted", "wait", canonical);
  await check(epic, "<h1>Other</h1><p>Order confirmed</p>", "submitted", "wait", checkout);
  await check(epic, order("$0.00", "<p>Order confirmed</p>"), "submitted", "wait", checkout);
  await check(epic, "<h1>Fixture</h1><blockquote><p>Order confirmed</p></blockquote>", "submitted", "wait", checkout);
  await check(epic, order("$0.00").replace("Fixture", "Other"), "checkout", "unclear", checkout);
  const gala = { title: "Fixture", store: "IndieGala", url: "https://freebies.indiegala.com/fixture" };
  const add =
    '<h1>Fixture</h1><div class="developer-product-download"><div class="developer-product-download-button-cont"><a href="#">ADD TO LIBRARY</a></div></div>';
  await check(gala, add, "start", "submit");
  await check(gala, add.replace("</div></div>", "</div><p>Then go to your Library in Showcase</p></div>"), "start", "submit");
  await check(
    gala,
    add.replace("<a ", '<a class="developer-product-download-button-login" '),
    "start",
    "login",
  );
  await check(gala, add.replace('href="#"', 'href="/giveaway"'), "start", "wait");
  const indieOwned = add.replace('<a href="#">ADD TO LIBRARY</a>',
    '<a class="developer-product-download-button-login" href="https://www.indiegala.com/library"><i class="fa-download">↓</i></a>') +
    "";
  const indieProof = indieOwned.replace("</div></div>", '</div><p>To download the game just go to your Library in the "Showcase" section.</p></div>');
  await check(gala, indieProof, "start", "owned");
  await check(gala, indieProof.replace("/library","/login"), "start", "login");
  const gog = { title: "Fixture", store: "GOG", url: "https://www.gog.com/en/game/fixture" };
  const gogOffer = "<h1>Fixture</h1><aside><p>Free</p><button>Add to my library</button></aside>";
  await check(gog, gogOffer, "start", "submit");
  await check(
    gog,
    gogOffer.replace("</aside>", "<p>Subscribe to our newsletter</p></aside>"),
    "start",
    "consent",
  );
  const route = "https://www.gog.com/en/#giveaway";
  const product = '<h1>Fixture</h1><div class="product-actions-body"><div>Now on giveaway</div>' +
    '<a class="cart-button__state-giveaway" href="/#giveaway">Go to giveaway</a></div>';
  await check(gog, product, "start", "consent", gog.url, false, "get");
  await check(gog, product, "start", "get", gog.url, true, "get");
  await check(gog, product.replace("/#giveaway", "/checkout"), "start", "unclear", gog.url, true, "get");
  const giveaway = `<div class="giveaway"><img alt="Fixture giveaway" width="40" height="20">
    <div class="giveaway__content"><h2>Giveaway: Claim Fixture and don't miss the best GOG offers!</h2>
    <p>By clicking the ‘Add to library’ button, I agree to receive marketing communications from GOG on my email address and through GOG services and GOG’s Trusted Partners’ services, to get Fixture. See our <a href="https://support.gog.com/hc/en-us/articles/212632109-Privacy-Policy">Privacy policy</a>.</p>
    <div>23 : 19 : 42 left</div><button class="button-primary giveaway__button">Add to library</button></div></div>`;
  await check(gog, giveaway, "checkout", "consent", route);
  await check(gog, giveaway, "checkout", "submit", route, true);
  await check(gog, giveaway, "submitted", "wait", route, true);
  await check(gog, giveaway, "checkout", "ignore", "https://www.gog.com/en/cart/#giveaway", true);
  await check(gog, giveaway.replace("23 : 19 : 42", "00 : 00 : 00"), "checkout", "expired", route, true);
  await check(gog, giveaway.replace("Fixture giveaway", "Other giveaway"), "checkout", "unclear", route, true);
  await check(gog, giveaway.replace("to get Fixture", "to get Other"), "checkout", "consent", route, true);
  await check(gog, giveaway.replace("marketing", "extra marketing"), "checkout", "consent", route, true);
  await check(gog, giveaway.replace("support.gog.com", "example.org"), "checkout", "consent", route, true);
  await check(gog, giveaway.replace("left", "left $9.99"), "checkout", "unclear", route, true);
  await check(gog, giveaway.replace("<button", "<button>Buy</button><button"), "checkout", "consent", route, true);
  await check(gog, giveaway.replace(">Add to library<", ">In library<"), "submitted", "owned", route, true);
  const claimedGog = '<div class="giveaway__content giveaway__content--claimed">' +
    '<div class="giveaway__content-header">Success! Fixture was added to your library.</div></div>';
  await check(gog, claimedGog, "submitted", "confirmed", route);
  await check(gog, claimedGog, "checkout", "owned", route);
  await check(gog, claimedGog.replace("Fixture", "Other"), "submitted", "unclear", route);
  await check(gog, claimedGog + giveaway, "submitted", "unclear", route);
  await check(gog, claimedGog, "start", "ignore", route);
  const receiptUrl = "https://www.gog.com/giveaway/thank-you";
  const receiptLine = '<a class="product-row__link" href="/en/account">' +
    '<img width="40" height="20" alt="Fixture"><span>Fixture</span></a>';
  const receiptGog = '<h1 class="order__title--success">And it’s yours! Thank you Player for claiming the giveaway.</h1>' + receiptLine;
  await check(gog, receiptGog, "submitted", "confirmed", receiptUrl);
  await check(gog, receiptGog, "checkout", "ignore", receiptUrl);
  await check(gog, receiptGog, "submitted", "ignore", receiptUrl + "?item=other");
  await check(gog, receiptGog + receiptLine, "submitted", "unclear", receiptUrl);
  await check(gog, receiptGog.replace("Fixture", "Other"), "submitted", "unclear", receiptUrl);
  await check(gog, receiptGog.replace(">Fixture<", ">Other<"), "submitted", "unclear", receiptUrl);
  await check(gog, receiptGog.replace("/en/account", "/en/game"), "submitted", "unclear", receiptUrl);
  await check(gog, receiptGog.replace("claiming", "viewing"), "submitted", "unclear", receiptUrl);
  const prime = {
    title: "Fixture",
    store: "Prime Gaming",
    url: "https://luna.amazon.com/claims/fixture-epic/dp/amzn1.pg.item.000",
  };
  const included = "<main><h1>Fixture</h1><p>Included with Prime</p><button>Claim game</button></main>";
  await check(prime, included, "start", "submit");
  const luna = included.replace("Included with Prime","Game</p><p>Claim games with Luna, included with Prime. Link your Epic Games Store account to get this game.");
  await check(prime, luna, "start", "login");
  await check(prime, luna+"<p>Send to your Epic Games Store library: Fixture</p>", "start", "submit");
  await check({...prime,url:prime.url.replace("-epic","-aga")}, luna.replace("Link your Epic Games Store account to get this game.","Install and play your games with the Amazon Games app."),"start","submit");
  await check(prime, included + "<p>Join Prime</p>", "start", "login");
  await check(prime, included + "<p>Link your Epic account</p>", "start", "login");
  await check({ ...prime, url: prime.url.replace("-epic", "-gog") }, included, "start", "wait");
  const success = "<h1>Success, Fixture will be available to play from your Epic Games Store library.</h1>";
  await check(prime, success, "submitted", "confirmed", prime.url+"/details");
  await check(prime, success, "start", "ignore", prime.url+"/details");
  await check(prime, success.replace("Fixture","Other"), "submitted", "wait", prime.url+"/details");
  await check(prime, success.replace("Epic Games Store","Amazon Games"), "submitted", "wait", prime.url+"/details");
  const collected = '<h1>Fixture - Part II</h1><p>You collected this on Dec 20, 2026.</p><p>Sent to your Epic Games Store library: Test</p><button disabled>Get game</button>';
  await check({...prime,title:"Fixture: Part II"},collected,"start","owned");
  await check(prime,collected,"start","wait");
  const partner = { ...prime, url:prime.url.replace("-epic","-gog"), endsAt:"2099-01-01T00:00:00.000Z" };
  const redeem = "https://www.gog.com/redeem/TESTLICENSE0000000";
  const collect = "<h1>Fixture</h1><p>Game</p><p>Fixture for PC on GOG.com.</p><p>Claim games with Luna, included with Prime. Get your unique code to redeem your game.</p><button>Get game</button>";
  const details = '<h1>Success, you received a code to redeem Fixture.</h1><a href="'+redeem+'" target="_blank">Claim Code</a>';
  const preview = '<p>Enter your code below to redeem your game or discount. It will be added to Tester account.</p><button class="primary">Continue</button>';
  const review = '<p>You are about to redeem 1 item. It will be added to Tester account and appear in your library. You can only use this code once. Code expires on Feb 7, 2027, 1:59 PM.</p><p>Fixture - Amazon Luna</p><button class="primary">Redeem</button>';
  const complete = '<h2>Code redeemed successfully!</h2><p>Fixture - Amazon Luna</p>';
  await page.addInitScript("window.partner = " + inspectPartner.toString());
  for (const [step, url, document, expect] of [
    ["offer",partner.url,collect,"collect"],
    ["offer",partner.url,collect.replace("GOG.com","Other"),"wait"],
    ["offer",partner.url,collect+"<p>Join Prime</p>","stop"],
    ["details",partner.url+"/details",details,"open"],
    ["details",partner.url+"/details",details.replace("www.gog.com","example.org"),"stop"],
    ["preview",redeem,preview,"preview"],
    ["review",redeem,review,"redeem"],
    ["review",redeem,review.replace("Fixture","Other"),"stop"],
    ["review",redeem,review.replace("1 item","2 items"),"stop"],
    ["review",redeem,review+"<p>By clicking you accept new terms</p>","stop"],
    ["review",redeem,review+'<input type="checkbox">',"stop"],
    ["receipt",redeem,complete,"confirmed"],
    ["receipt",redeem,complete.replace("Fixture","Other"),"wait"],
  ]) {
    html="<!DOCTYPE html><body>"+document+"</body>";
    await page.goto(url);
    const outcome=await page.evaluate(([game,step,verb])=>{
      let clicks=0;
      document.addEventListener("click",e=>{e.preventDefault();clicks++;});
      const value=window.partner(game,step);
      if(clicks)throw Error("Preview submitted");
      window.partner(game,step,verb);
      return {value,clicks};
    },[partner,step,expect]);
    assert.deepEqual(outcome,{value:expect,clicks:["collect","open","preview","redeem"].includes(expect)?1:0});
    count++;
  }
  console.log(count + " offline store page checks passed.");
} finally {
  await browser.close();
}
