import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { authCookie } from "./auth.mjs";
import library from "../api/library.mjs";
import { loadShelf, storeShelf } from "./storage.mjs";

const origin = "https://dashboard.example";
const id = "00000000000000001";
const item = {
  id: "epic-1",
  kind: "keep",
  title: "Fixture",
  store: "Epic Games",
  url: "https://store.epicgames.com/en-US/free-games",
};
const action = { action: "update", game: item, active: true, shelf: "claimed" };
function fixture() {
  process.env.DROPDECK_SIGNING_KEY = randomBytes(32).toString("hex");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../cloudflare/schema.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return {
        bind(...params) {
          return {
            first: () => stmt.get(...params),
            run: () => ({ success: true, meta: stmt.run(...params) }),
          };
        },
      };
    },
  };
  async function request(owner, body, site = origin) {
    const cookie = owner ? authCookie(origin, "session", owner, 60).split(";")[0] : "";
    const req = {
      db,
      headers: { cookie, origin: site, host: "dashboard.example", "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body,
    };
    const res = {
      code: 200,
      setHeader() {},
      status(n) {
        this.code = n;
        return this;
      },
      end() {},
      json(data) {
        this.body = data;
      },
    };
    await library(req, res);
    return res;
  }
  return { request, db };
}
test("libraries persist and stay scoped to the Steam identity", async () => {
  const { request } = fixture();
  assert.equal((await request(null, action)).code, 403);
  assert.equal((await request(id, action, "https://elsewhere.example")).code, 403);
  assert.equal((await request(id, action)).code, 200);
  await request(id, action);
  assert.equal((await request(id)).body.entries.length, 1);
  assert.equal((await request("00000000000000002")).body.entries.length, 0);
  await request(id, { ...action, active: false });
  assert.equal((await request(id)).body.entries.length, 0);
});
test("stale writes cannot discard newer library edits", async () => {
  const { db } = fixture();
  await storeShelf(db, "a", { entries: [] }, 0);
  const { data, version } = await loadShelf(db, "a");
  await storeShelf(db, "a", data, version);
  await assert.rejects(storeShelf(db, "a", data, version));
});
test("retired receipt actions return 410 and claims only update the library", async (t) => {
  const { request } = fixture();
  const network = t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected network request"));
  assert.equal((await request(id, { action: "receipts", enabled: true })).code, 410);
  assert.deepEqual((await request(id, action)).body, { ok: true });
  for (const owner of [null, id]) {
    const { body } = await request(owner);
    assert.equal(Object.hasOwn(body, "receipts"), false);
    assert.equal(Object.hasOwn(body, "mailReady"), false);
  }
  assert.equal(network.mock.callCount(), 0);
});

test("companion updates stay bound to the chosen profile and supported game kinds", async () => {
  const { request } = fixture();
  const payload = { ...action, companion: true, expected: id };
  assert.equal((await request(id, { ...payload, expected: "00000000000000002" })).code, 403);
  assert.equal((await request(id, { ...payload, expected: undefined })).code, 403);
  assert.equal((await request(id, { ...payload, active: false })).code, 403);
  for (const kind of ["trial", "play", "deal"]) {
    const game = { ...item, kind, owned: true };
    assert.equal((await request(id, { ...payload, game })).code, 403);
  }
  const game = { ...item, owned: true };
  assert.deepEqual((await request(id, { ...payload, game })).body, { ok: true });
  assert.deepEqual((await request(id)).body.entries[0].game, game);
});

test("imported games keep their library flags without allowing trials or unowned deals as claims", async () => {
  const { request } = fixture();
  for (const kind of ["keep", "perk", "deal", "play"]) {
    const game = { ...item, id: kind, kind, imported: true, owned: true };
    assert.equal((await request(id, { ...action, game })).code, 200);
    assert.deepEqual((await request(id)).body.entries[0].game, game);
    await request(id, { ...action, game, active: false });
  }
  for (const overrides of [
    { kind: "deal", imported: true },
    { kind: "play", owned: false },
    { kind: "trial", owned: true },
    { kind: "upcoming", owned: true },
    { imported: "yes" },
    { owned: 1 },
    { url: "https://user@invalid.example/game" },
    { image: "javascript:invalid" },
  ]) {
    assert.equal((await request(id, { ...action, game: { ...item, ...overrides } })).code, 400);
  }
  assert.deepEqual((await request(id)).body.entries, []);
});

const imported = (n) => ({
  id: "steam-" + n, title: "Title " + n, store: "Steam", kind: "deal", image: "",
  url: "https://store.steampowered.com/app/" + n + "/", owned: true, imported: true, productType: "Game",
});
const batch = (...games) => ({ action: "import", companion: true, expected: id, games });
const copy = (...entries) => ({ action: "copyBrowser", expected: id, entries });

test("browser copies require the exact signed-in profile and dashboard origin", async () => {
  const { request } = fixture();
  const other = "00000000000000002";
  const entry = { shelf: "claimed", recorded: 1700000000000, game: imported(42) };
  const payload = copy(entry);
  assert.equal((await request(null, payload)).code, 403);
  assert.equal((await request(other, payload)).code, 403);
  assert.equal((await request(id, { ...payload, expected: undefined })).code, 403);
  assert.equal((await request(id, payload, "https://other.example")).code, 403);
  assert.deepEqual((await request(id)).body.entries, []);
  assert.deepEqual((await request(other)).body.entries, []);
  assert.deepEqual((await request(id, payload)).body, { ok: true, added: 1 });
  assert.deepEqual((await request(id)).body.entries, [entry]);
  assert.deepEqual((await request(other)).body.entries, []);
});

test("browser copies preserve cloud entries and deduplicate each shelf within batches and retries", async () => {
  const { request } = fixture();
  await request(id, action);
  const original = (await request(id)).body.entries[0];
  const conflict = { ...original, game: { ...item, title: "Stale browser title" } };
  const saved = { shelf: "saved", recorded: 1700000000000, game: item };
  const owned = { shelf: "claimed", recorded: 1700000000100, game: imported(23) };
  const payload = copy(conflict, saved, owned, { ...owned, recorded: 1700000000200 });
  assert.deepEqual((await request(id, payload)).body, { ok: true, added: 2 });
  assert.deepEqual((await request(id, payload)).body, { ok: true, added: 0 });
  assert.deepEqual((await request(id)).body.entries, [saved, owned, original]);
});

test("browser copies reject invalid and oversized batches without writing any entries", async () => {
  const { request } = fixture();
  const valid = { shelf: "saved", recorded: 1700000000000, game: item };
  const invalid = { ...valid, shelf: "claimed", game: { ...imported(3), owned: false } };
  assert.equal((await request(id, copy(valid, invalid))).code, 400);
  for (const kind of ["trial","upcoming"]) {
    assert.equal((await request(id, copy({...invalid, game: {...imported(5), kind}}))).code, 400);
  }
  assert.equal((await request(id, copy(valid, { ...valid, recorded: -1 }))).code, 400);
  assert.equal((await request(id, copy(...Array(51).fill(valid)))).code, 400);
  const large = { ...valid, game: { ...item, title: "x".repeat(320) } };
  assert.equal((await request(id, copy(...Array(50).fill(large)))).code, 413);
  assert.deepEqual((await request(id)).body.entries, []);
});

test("console imports keep each platform separate and accept only its public game destination", async () => {
  const { request } = fixture();
  const consoles = [
    ["Xbox", "https://www.xbox.com/en-US/play", "https://account.microsoft.com/billing/orders"],
    ["PlayStation", "https://library.playstation.com/", "https://library.playstation.com/recently-played"],
    ["Nintendo", "https://accounts.nintendo.com/portal/vgcs", "https://ec.nintendo.com/my/transactions/"],
  ];
  const games = consoles.map(([store, url]) => ({
    ...imported(12), id: "import:" + store.toLowerCase() + ":title-12", store, url,
  }));
  for (const [index, game] of games.entries()) {
    for (const url of [
      consoles[index][2], games[(index + 1) % games.length].url,
      game.url + "?profile=mock", game.url + "#account", "https://unrelated.example/",
    ]) {
      assert.equal((await request(id, batch(imported(7), { ...game, url }))).code, 400);
    }
  }
  assert.deepEqual((await request(id)).body.entries, []);
  assert.deepEqual((await request(id, batch(...games))).body, { ok: true, added: 3 });
  assert.deepEqual((await request(id, batch(...games))).body, { ok: true, added: 0 });
  const entries = (await request(id)).body.entries;
  assert.deepEqual(entries.map(e => e.game), [...games].reverse());
  assert.ok(entries.every(e => e.shelf === "claimed"));
});

test("PlayStation product imports only retain public store links and game art", async () => {
  const { request } = fixture();
  const url = "https://store.playstation.com/en-us/product/UP1000-PPSA99999_00-ABCDEFGH00000001";
  const image = "https://image.api.playstation.com/sgst/prod/00/cover.jpg";
  const game = { ...imported(12), id:"import:playstation:title-12", store:"PlayStation", url, image };
  for (const invalid of [url+"?purchase=true",url.replace("en-us","profile"),url.replace("store.","")])
    assert.equal((await request(id,batch({...game,url:invalid}))).code,400);
  assert.equal((await request(id,batch(game))).body.added,1);
  assert.deepEqual((await request(id)).body.entries[0].game,game);
});

test("imports require the signed-in expected profile, public links and bounded request size", async () => {
  const { request } = fixture();
  const title = imported(42);
  assert.equal((await request(id, batch(title), "https://example.org")).code, 403);
  assert.equal((await request(null, batch(title))).code, 403);
  assert.equal((await request("00000000000000002", batch(title))).code, 403);
  assert.equal((await request(id, { ...batch(title), expected: undefined })).code, 403);
  for (const overrides of [
    { owned: false }, { imported: false }, { kind: "trial" }, { id: "steam-123" },
    { url: "https://steamcommunity.com/profiles/123/" }, { url: title.url + "?token=mock" },
    { url: "https://user:secret@store.steampowered.com/app/42/" }, { url: "invalid" },
  ]) {
    const reply = await request(id, batch(imported(7), { ...title, ...overrides }));
    assert.equal(reply.code, 400);
  }
  assert.equal((await request(id, batch(...Array(100).fill(title)))).code, 413);
  assert.equal((await request(id)).body.entries.length, 0);
});

test("cloud import preserves other shelves, strips unknown metadata and deduplicates Prime partners", async () => {
  const { request } = fixture();
  const original = {
    ...item, title: "Fixture®: First", store: "Prime Gaming", kind: "perk",
    url: "https://luna.amazon.com/claims/fixture-epic/dp/amzn1.pg.item.abcd",
  };
  await request(id, { ...action, game: original });
  await request(id, { ...action, shelf: "saved", game: imported(4) });
  const alias = {
    ...imported(1), store: "Epic Games", id: "import:epic-games:fixture-first",
    title: "Fixture - First", url: "https://store.epicgames.com/en-US/browse?q=Fixture%20-%20First",
  };
  const cover = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4/header.jpg";
  const generic = {
    ...alias, store: "Prime Gaming", id: "import:prime-gaming:fixture-first", url: "https://luna.amazon.com/claims",
  };
  const data = batch(alias, generic, { ...imported(4), image: cover + "?t=4", email: "mock@example.org" }, imported(4),
    { ...imported(5), image: "https://example.org/private" });
  assert.deepEqual((await request(id, data)).body, { ok: true, added: 2 });
  assert.deepEqual((await request(id, data)).body, { ok: true, added: 0 });
  const entries = (await request(id)).body.entries;
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0].game, imported(5));
  assert.deepEqual(entries[1].game, { ...imported(4), image: cover });
  assert.equal(entries[2].shelf, "saved");
  assert.deepEqual(entries[3].game, original);
});

test("large library compression preserves every entry and an additional normal write beyond 1,000 games", async () => {
  const { request, db } = fixture();
  const { createHash } = await import("node:crypto");
  const key = createHash("sha256").update("dropdeck/v1/" + id).digest("hex");
  const entries = Array.from({ length: 8500 }, (_, i) =>
    ({ shelf: "claimed", recorded: i, game: imported(i + 1) }));
  assert.ok(Buffer.byteLength(JSON.stringify(entries)) > 1500000);
  await storeShelf(db, key, { entries }, 0);
  assert.equal((await request(id, action)).code, 200);
  const response = await request(id);
  assert.equal(response.body.entries.length, 8501);
  assert.deepEqual(response.body.entries.slice(1), entries);
});
