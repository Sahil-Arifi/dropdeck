import { chromium } from "playwright";
import assert from "node:assert/strict";
import { consoleSources, inspectConsole, scanConsole } from "../companion/consoles.js";
import { xboxGames } from "../companion/console-games.js";

const [xbox, ps, nintendo] = consoleSources;
for (const source of consoleSources) {
  assert.deepEqual(source.origins, [new URL(source.url).origin + "/*"]);
  assert.equal(source.console, true);
}

const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  let html;
  await context.route("**/*", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  const page = await context.newPage();
  await page.addInitScript("window.inspect = " + inspectConsole.toString());
  async function read(source, body, url = source.url, scan = source === xbox ? { known: ["racing plus rally"] } : {}) {
    html = "<!doctype html><body>" + body + "</body>";
    await page.goto(url);
    return page.evaluate(args => window.inspect(...args), [source, scan]);
  }
  const xboxRow = (title, status, extra = "") =>
    '<article><span class="status">' + status + '</span><span>Order 123456789</span>' +
    '<a href="https://www.xbox.com/en-us/games/store/example/9TEST123">' + title + '</a>' +
    '<span>$9.99</span><button onclick="window.touched=true">View order</button>' + extra + '</article>';
  const ms = await read(xbox,
    xboxRow("Racing™ + Rally", "Completed") + xboxRow("Racing™ + Rally", "Completed") +
    xboxRow("Cancelled title", "Cancelled") + xboxRow("Refund", "Refunded") +
    xboxRow("Currency pack", "Completed") + xboxRow("Subscription", "Completed") +
    xboxRow("Other", "Completed", '<span class="badge">Gift</span>') +
    xboxRow("ABCD-EFGH-IJKL-MNOP", "Completed") + xboxRow("name@example.test", "Completed") +
    xboxRow("Unrelated", "Completed").replace("www.xbox.com", "example.test") +
    '<div hidden>' + xboxRow("Hidden", "Redeemed") + '</div>');
  assert.deepEqual(ms, { status: "partial", titles: ["Racing™ + Rally"] });
  assert.equal(await page.evaluate(() => !!window.touched), false);
  assert.deepEqual(await read(xbox, "<h2>No purchases made in the past 3 months.</h2>"),
    { status: "partial", titles: [] });
  assert.equal((await read(xbox, "<h1>Sign in</h1>")).status, "sign-in");
  assert.equal((await read(xbox, "", "https://account.microsoft.com/billing/other")).status, "review");
  const orders = (title, state, id = "9AAA11112222") => {
    const link = "https://www.microsoft.com/en-us/store/p/example/" + id + "/1234?private=omitted";
    return '<div><div><span>' + state + '</span></div><div><a href="' + link + '"><img alt=""></a>' +
      '<div><a href="' + link + '">' + title + '</a></div></div><div>not returned</div></div>';
  };
  const range = '<div role="combobox" aria-label="Ordered within" onclick="window.opened=true">Past 3 months</div>' +
    '<div role="option" onclick="window.wrong=true">Past 1 year</div>' +
    '<div role="option" onclick="window.selected=true">Past 7 years<br>\ue70d</div>';
  const known = ["fixture title", "example 25", "racing plus rally", "example robux", "game pass", "title pack", "credits"];
  const first = { advance: true, known };
  assert.equal((await read(xbox, range, xbox.url, first)).status, "opening");
  assert.ok(await page.evaluate(() => window.opened && !window.selected && !window.wrong));
  assert.equal((await read(xbox, range, xbox.url, { ...first, range: "opening" })).status, "selecting");
  assert.ok(await page.evaluate(() => !window.opened && window.selected && !window.wrong));
  const selected = '<div role="combobox" aria-label="Ordered within">Past 7 years<br>\ue70d</div>';
  const filtered = { ...first, range: "selecting" };
  assert.equal((await read(xbox, selected + "<div>No purchases made in the past 3 months.</div>", xbox.url, filtered)).status, "wait");
  assert.deepEqual(await read(xbox, selected + "<div>No orders in the past 7 years.</div>", xbox.url, filtered),
    { status: "partial", titles: [] });
  const gameOrders = selected + orders("Fixture Title (PC)", "Completed") +
    orders("Example 25 Champions Edition Xbox One &amp; Xbox Series X|S", "Redeemed") +
    orders("Racing™ + Rally Standard Edition", "Completed") + orders("Unknown product", "Completed") +
    orders("Example Robux", "Completed") + orders("Game Pass", "Completed") + orders("Credits", "Completed") +
    orders("Title Pack", "Completed") + orders("Example 25", "Cancelled") + orders("Fixture Title", "Declined") +
    orders("Racing + Rally", "Completed", "wrong") + orders("Example 25", "Completed").replaceAll("www.microsoft.com", "example.test");
  const checked = await read(xbox, gameOrders, xbox.url, filtered);
  assert.equal(checked.status, "partial");
  const loading = await read(xbox, gameOrders + '<div role="progressbar">Loading content</div>', xbox.url, filtered);
  assert.equal(loading.status, "loading");
  assert.deepEqual(loading.titles, checked.titles);
  assert.deepEqual(checked.titles, ["Fixture Title (PC)", "Example 25 Champions Edition Xbox One & Xbox Series X|S", "Racing™ + Rally Standard Edition"]);
  assert.equal(checked.products.length, 3);
  assert.ok(checked.products.every(([,product]) => product.url === "https://www.microsoft.com/en-us/store/p/example/9AAA11112222/1234"));
  assert.equal((await read(xbox, gameOrders, xbox.url, { ...filtered, known: [] })).status, "wait");
  const sonyCard = title => '<span data-qa="collection-game-list-product#title">' + title + '</span>';
  const bought = "<h1>Purchased (1)</h1><li>" + sonyCard("Console Game") + "</li>";
  assert.deepEqual(await read(ps, bought, ps.url + "recently-purchased"),
    { status: "synced", titles: ["Console Game"] });
  assert.equal((await read(ps, bought, ps.url + "recently-played")).status, "review");
  assert.deepEqual(await read(ps, "<h2>Purchased (3)</h2><li>" + sonyCard("Base Title") +
    '</li><li><span class="badge">PS Plus</span>' + sonyCard("Subscription title") +
    "</li><li>" + sonyCard("A game demo") + "</li>"),
    { status: "partial", titles: ["Base Title"] });
  const store = "https://store.playstation.com/en-us/product/EP0001-PPSA12345_00-AAAA1234BBBB5678";
  const art = "https://image.api.playstation.com/sgst/prod/example/image.png";
  const psRow = (title, url = "", image = "") => '<div data-qa="collection-game-list-product">' +
    '<div data-qa="collection-game-list-product#title">' + title + '</div>' +
    '<a data-qa="collection-game-list-product#store-link" href="' + url + '?ignored=1" onclick="window.wrong=true">Store</a>' +
    '<img data-qa="collection-game-list-product#game-art#image#image" src="' + image + '?ignored=1" /></div>';
  const next = '<nav><button data-qa="pagination#next" aria-label="Go to next page" onclick="window.next=(window.next||0)+1">Next</button></nav>';
  const firstPage = '<h1>Purchased (1 - 24 of 25)</h1>' + psRow("Example 0", store, art) +
    Array.from({ length: 23 }, (_, i) => psRow("Example " + ((i + 1) % 18))).join("") + next;
  const secondPage = '<h1>Purchased (25 - 25 of 25)</h1>' + psRow("EXAMPLE", store.replace("playstation.com", "example.test"),
    art.replace("sgst/prod", "private")) + next;
  const path = ps.url + "recently-purchased/";
  const start = { advance: true, page: 1, offset: 0, total: 0 };
  const follow = { advance: true, page: 2, offset: 24, total: 25 };
  const firstResult = await read(ps, firstPage, path + 1, start);
  assert.equal(firstResult.status, "next");
  assert.deepEqual(firstResult.products, [["Example 0", { url: store, image: art }]]);
  assert.equal(firstResult.titles.length, 18);
  assert.ok(await page.evaluate(() => window.next === 1 && !window.wrong));
  assert.equal((await read(ps, firstPage, path + 1, follow)).status, "wait");
  assert.equal((await read(ps, firstPage.replace("Go to next page", "View purchase"), path + 1, start)).status, "partial");
  assert.equal(await page.evaluate(() => !!window.next), false);
  assert.equal((await read(ps, secondPage.replace("of 25", "of 26"), path + 2, follow)).status, "review");
  assert.equal((await read(ps, secondPage.replace("25 -", "24 -"), path + 2, follow)).status, "review");
  const finalResult = await read(ps, secondPage, path + 2, follow);
  assert.deepEqual(finalResult, { status: "synced", titles: ["EXAMPLE"] });
  assert.equal(await page.evaluate(() => !!window.next), false);
  const switchRow = (title, type, status) =>
    '<li><b class="transaction__title">' + title + '</b><span class="category">' + type +
    '</span><span class="transaction__type">' + status + '</span><div>private information</div></li>';
  assert.deepEqual(await read(nintendo,
    switchRow("Game Two", "Nintendo Switch Software", "Purchase") +
    switchRow("Extra level", "Downloadable Content", "Purchase") +
    switchRow("Money", "Funds", "Purchase") + switchRow("Cancelled game", "Game", "Refunded") +
    switchRow("Another game", "Game", "Pending"), nintendo.url + "1"),
    { status: "partial", titles: ["Game Two"] });
  assert.equal((await read(nintendo, "<p>Unrecognized markup</p>")).status, "wait");
  assert.deepEqual(await read(nintendo, "<h1>Purchase History</h1><div>There is no account activity available.</div>", nintendo.url + "1"),
    { status: "partial", titles: [] });
  assert.equal((await read(nintendo, bought, "https://example.test/my/transactions/1")).status, "review");

  // An in-memory tab model tests the worker boundary without an installed extension.
  let created = 0, closed = 0, reads = 0, active = false, url = xbox.url;
  globalThis.chrome = {
    tabs: {
      async create(args) {
        assert.deepEqual(args, { active: false, url: xbox.url });
        created++;
        return { id: 31 };
      },
      async get(id) { assert.equal(id, 31); return { url, active, status: "complete" }; },
      async remove(id) { assert.equal(id, 31); closed++; },
    },
    scripting: {
      async executeScript({ target, func, args }) {
        assert.deepEqual(target, { tabId: 31 });
        assert.equal(func, inspectConsole);
        assert.deepEqual(args, [xbox, { advance: true, known: xboxGames }]);
        reads++;
        return [{ result: ms }];
      },
    },
  };
  const allowed = async () => true;
  try {
    assert.equal((await scanConsole(xbox, async () => false)).status, "review");
    assert.equal((await scanConsole({ ...xbox, url: "https://example.test/" }, allowed)).status, "review");
    assert.equal(created, 0);
    assert.deepEqual(await scanConsole(xbox, allowed), {
      status: "partial",
      games: [{ id: "import:xbox:racing-plus-rally", title: "Racing™ + Rally", store: "Xbox",
        url: "https://www.xbox.com/en-US/play", kind: "deal", image: "", owned: true, imported: true, productType: "Game" }],
    });
    assert.equal(closed, 1);
    active = true;
    assert.deepEqual(await scanConsole(xbox, allowed), { status: "review", games: [] });
    assert.equal(closed, 1);
    assert.equal(reads, 1);
    active = false;
    let checks = 0;
    assert.deepEqual(await scanConsole(xbox, async () => ++checks < 3), { status: "review", games: [] });
    assert.equal(closed, 2);
    assert.equal(reads, 2);
    url = path + 1;
    chrome.tabs.create = async args => {
      assert.deepEqual(args, { active: false, url: ps.url });
      return { id: 31 };
    };
    chrome.scripting.executeScript = async ({ args }) => {
      if (url === path + 1) {
        assert.deepEqual(args, [ps, start]);
        url = path + 2;
        return [{ result: firstResult }];
      }
      assert.deepEqual(args, [ps, follow]);
      return [{ result: finalResult }];
    };
    const sony = await scanConsole(ps, allowed);
    assert.equal(sony.status, "synced");
    assert.equal(sony.games.length, 19);
    assert.equal(sony.games[0].url, store);
    assert.equal(sony.games[0].image, art);
    assert.equal(sony.games[18].url, ps.url);
    assert.equal(closed, 3);
    url = "https://example.test/";
    assert.deepEqual(await scanConsole(ps, allowed), { status: "review", games: [] });
    assert.equal(closed, 3);
    assert.equal(reads, 2);
  } finally {
    delete globalThis.chrome;
  }
  console.log("Offline Xbox, PlayStation and Nintendo fixtures passed, including scoped tab handling.");
} finally {
  await browser.close();
}
