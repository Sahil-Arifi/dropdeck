import { chromium } from "playwright";
import assert from "node:assert/strict";
import { inspectLibrary, ownedGame, sources } from "../companion/library.js";

const browser = await chromium.launch({channel:"chromium",args:["--host-resolver-rules=MAP * ~NOTFOUND"]});
try {
  const ctx = await browser.newContext({offline:true, serviceWorkers:"block"});
  let html = "";
  await ctx.route("**/*",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:html}));
  const p = await ctx.newPage();
  await p.addInitScript("window.inspect = " + inspectLibrary.toString());
  const page = async (name,body,extra=false) => {
    const {url,extra:second} = sources.find(x=>x.name===name);
    const start = extra ? second : url;
    html = "<!doctype html><body>"+body+"</body>";
    await p.goto(start);
    return p.evaluate(u=>window.inspect(u,"",true),start);
  };
  const epic = await page("Epic Games",'<div><div><div><table><thead><tr><th></th><th>Date</th><th>Description</th><th>Price</th><th>Marketplace</th></tr></thead><tbody>'+
    ["Purchased<br>Fixture","Refunded<br>Refund","Purchased<br>2800 V-Bucks","Purchased<br>Discord","Purchased<br>Cosmetic Pack","Purchased<br>10 items"].map(label=>
      '<tr><td><button onclick="window.order=1">View order</button></td><td>yesterday</td><td>'+label+'</td><td>omitted</td><td>Epic Games Store</td></tr>').join("")+
    '</tbody></table></div></div><div><button disabled></button><button onclick="window.next=1"><svg viewBox="0 0 24 24"><path d="M8.97 4.47"/></svg></button></div></div>');
  assert.equal(epic.status,"next");
  assert.equal(epic.incomplete,true);
  assert.deepEqual(await p.evaluate(()=>[!!window.next,!!window.order]),[true,false]);
  assert.deepEqual(epic.rows.map(row=>ownedGame("Epic Games",row)?.title).filter(Boolean),["Fixture"]);
  assert.equal(await p.evaluate(sig=>window.inspect(location.href,sig,true).status,epic.signature),"wait");
  const codes = await page("Epic Games",'<table><tr><th>Date</th><th>Redemption Code</th><th>Description</th></tr><tr><td>today</td><td>private</td><td>Game</td></tr></table>',true);
  assert(!JSON.stringify(codes).includes("private"));
  assert.equal(codes.rows[0].title,"Game");
  const gog = await page("GOG",'<a class=product-row__link><div class=product-row__picture><img alt="Owned"></div></a><img alt="Advertisement">');
  assert.equal(gog.rows[0].title,"Owned");
  assert.equal(gog.rows.length,1);
  const gala = await page("IndieGala",'<li class=active><div class=profile-private-page-library-menu-item-inner><a href="#">Showcase</a></div></li><li class=profile-private-page-library-item><figcaption class=profile-private-page-library-title-padding-showcase><div class=profile-private-page-library-title>Example</div></figcaption></li>');
  assert.equal(gala.rows[0].title,"Example");
  const prime = await page("Prime Gaming",'<h1>My Collection</h1><button class=tw-interactable--inverted>Games</button>'+
    ["Pending","Undeliverable","Delivered","Claim Code"].map((s,i)=>'<div role=tab><img alt="Image of Game '+i+'"><p>'+s+'</p></div>').join(""));
  assert.deepEqual(prime.rows.map(r=>r.title),["Game 2"]);
  const steam = await page("Steam",'<b>All Games (2)</b><div class=gameListRow id=game_1><div class=gameListRowItemName>One</div></div><div class=gameListRow id=game_2><div class=gameListRowItemName>Two</div></div>');
  assert.deepEqual(steam.rows.map(r=>ownedGame("Steam",r).id),["steam-1","steam-2"]);
  assert.equal(steam.incomplete,false);
  const unplayed = await page("Steam",'<button>All Games (2)</button>'+[1,2].map(n=>'<div><a href="https://store.steampowered.com/app/'+n+'/"><picture><img alt="Game '+n+'" width="90" height="40"></picture></a><div>Game '+n+'</div><div>My Game Content</div></div>').join(""));
  assert.deepEqual(unplayed.rows.map(x=>x.title),["Game 1","Game 2"]);
  assert.equal(unplayed.incomplete,false);
  const generated = await page("Steam",'<b>All Games (1)</b><section><a href="https://store.steampowered.com/app/42/"><img alt="" width="80" height="80"></a><div>Example Three</div><span>12 hrs on record</span></section>');
  assert.equal(generated.rows[0].app,"42");
  assert.equal(generated.rows[0].title,"Example Three");
  assert.equal((await page("Steam","<h1>Sign in</h1>")).status,"sign-in");
  console.log("Offline library pages passed for five stores, pagination, redactions, sign-in and exclusions.");
} finally { await browser.close(); }
