import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { dashboardSync } from "../companion/sync.js";

const guest = { steam: null, local: true, entries: [] };
const member = { steam: "00000000000000001", local: false, entries: [] };
const game = {
  id: "epic-1",
  title: "Fixture",
  store: "Epic Games",
  kind: "keep",
  image: "",
  url: "https://store.epicgames.com/en-US/free-games",
};

function fixture(profile, local = "[]") {
  const requests = [];
  const state = { target: profile.steam || "guest" };
  const changes = [];
  const location = { href: "https://games.dropdeck-app.workers.dev/#sync-claims" };
  const sync = runInNewContext("(" + dashboardSync.toString() + ")", {
    location,
    chrome: { storage: { local: { get: async () => state } } },
    AbortSignal,
    TextEncoder,
    URL,
    localStorage: {
      getItem(key) {
        assert.equal(key, "dropdeck.local.1.guest");
        return local;
      },
      setItem(key, data) {
        if (state.full) throw Error("Quota exceeded");
        assert.equal(key, "dropdeck.local.1.guest");
        changes.push(JSON.parse(data));
        local = data;
      },
    },
    async fetch(path, options) {
      requests.push({ path, options });
      assert.equal(path, "/api/library");
      assert.equal(options.mode, "same-origin");
      assert.equal(options.redirect, "error");
      if (options.body && state.onPost) return state.onPost(JSON.parse(options.body));
      return Response.json(options.body ? { ok: true } : profile);
    },
  });
  return { sync, requests, changes, location, state };
}

test("companion binding reads only the active profile and never saves a claim", async () => {
  for (const profile of [guest, member]) {
    const { sync, changes, requests } = fixture(profile);
    assert.equal((await sync(null)).target, profile.steam || "guest");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].options.body, undefined);
    assert.equal(changes.length, 0);
  }
});

test("guest companion sync keeps saved items, strips extra fields and records each game once", async () => {
  const saved = { shelf: "saved", game, recorded: 1 };
  const { sync, changes, requests } = fixture(guest, JSON.stringify([saved]));
  assert.ok((await sync({ ...game, extra: "ignore" }, "guest")).ok);
  assert.ok((await sync(game, "guest")).ok);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].length, 2);
  assert.deepEqual(changes[0][1], saved);
  assert.deepEqual(changes[0][0].game, game);
  assert.equal(changes[0][0].shelf, "claimed");
  assert.ok(changes[0][0].recorded > 0);
  assert.ok(requests.every((r) => !r.options.body));
});

test("signed-in sync binds the write to the current profile and skips claimed games", async () => {
  const perk = { ...game, kind: "perk" };
  const { sync, changes, requests } = fixture(member);
  const result = await sync(perk, member.steam);
  assert.ok(result.ok);
  assert.equal(changes.length, 0);
  assert.equal(requests[1].options.method, "POST");
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    action: "update",
    shelf: "claimed",
    active: true,
    game: perk,
    companion: true,
    expected: member.steam,
  });
  const duplicate = fixture({ ...member, entries: [{ shelf: "claimed", game: perk }] });
  assert.ok((await duplicate.sync(perk, member.steam)).ok);
  assert.equal(duplicate.requests.length, 1);
});

test("companion refuses unexpected profiles, malformed libraries, other pages and ineligible games", async () => {
  for (const [profile, item, expected, local] of [
    [member, game, "guest"],
    [guest, game, member.steam],
    [member, game, "00000000000000002"],
    [guest, game, "guest", "broken"],
    [guest, game, "guest", "[null]"],
    [member, { ...game, kind: "trial" }, member.steam],
    [guest, { ...game, url: "data:,invalid" }, "guest"],
    [{}, null],
  ]) {
    const { sync, changes, requests } = fixture(profile, local);
    assert.ok((await sync(item, expected)).error);
    assert.equal(changes.length, 0);
    assert.ok(requests.every((r) => !r.options.body));
  }
  const elsewhere = fixture(member);
  elsewhere.location.href = "https://example.org/#sync-claims";
  assert.ok((await elsewhere.sync(null)).error);
  assert.equal(elsewhere.requests.length, 0);
});

test("verified ownership stays distinct from a new claim for both guest and signed-in libraries", async () => {
  const owned = { ...game, owned: true };
  const local = fixture(guest);
  assert.ok((await local.sync(owned, "guest")).ok);
  assert.deepEqual(local.changes[0][0].game, owned);
  assert.ok((await local.sync(game, "guest")).ok);
  assert.equal(local.changes.length, 1);
  const cloud = fixture(member);
  assert.ok((await cloud.sync(owned, member.steam)).ok);
  const payload = JSON.parse(cloud.requests[1].options.body);
  assert.equal(payload.shelf, "claimed");
  assert.deepEqual(payload.game, owned);
  assert.equal(payload.expected, member.steam);
});

test("dashboard receives aggregate store status only, with latest ownership and login evidence", async () => {
  const { readFile } = await import("node:fs/promises");
  const script = await readFile(new URL("../companion/status.js", import.meta.url), "utf8");
  const data = {
    target: member.steam,
    enabled: ["Epic Games", "GOG", "Steam", "Prime Gaming"],
    results: [
      { store: "Epic Games", status: "review", url: game.url },
      { store: "Epic Games", status: "owned", title: game.title },
      { store: "Epic Games", status: "review", login: true },
      { store: "GOG", status: "review", login: true },
      { store: "GOG", status: "claimed" },
      { store: "Steam", status: "review" },
      { store: "Prime Gaming", status: "claimed" },
      { store: "IndieGala", status: "claimed" },
    ],
  };
  const dataset = {};
  let changed;
  const context = {
    chrome: {
      runtime: { getManifest: () => ({ version: "fixture" }) },
      storage: {
        local: { async get() { return data; } },
        onChanged: { addListener(listener) { changed = listener; } },
      },
    },
    Event,
    window: { dispatchEvent() {} },
    document: { documentElement: { dataset } },
  };
  await runInNewContext(script, context);
  assert.deepEqual(JSON.parse(dataset.dropdeck), {
    enabled: data.enabled, sync: true, hours: 6, lastRun: 0, version: "fixture",
    storeStates: { "Epic Games": "confirmed", GOG: "sign-in", Steam: "review", "Prime Gaming": "confirmed" },
  });
  data.results.unshift({ store: "Epic Games", status: "review", login: true });
  changed({ results: {} }, "local");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(dataset.dropdeck).storeStates["Epic Games"], "sign-in");
  data.steamConsent = true;
  data.steamCheck = { empty:true, message:"private", at:12345 };
  changed({ steamCheck: {} }, "local");
  await new Promise((resolve) => setImmediate(resolve));
  const status = JSON.parse(dataset.dropdeck);
  assert.equal(status.steamConsent, true);
  assert.equal(status.storeStates.Steam, "empty");
  assert.equal(status.steamCheck, undefined);
});

test("guest batches deduplicate, sanitize and preserve bookmarks with a single read and write", async () => {
  const saved = { shelf: "saved", game, recorded: 1 };
  const f = fixture(guest, JSON.stringify([saved]));
  const other = { ...game, id: "other", owned: true };
  const items = [game, { ...other, hidden: "discard" }, game];
  assert.ok((await f.sync(items, "guest")).ok);
  assert.equal(f.requests.length, 1);
  assert.equal(f.changes.length, 1);
  assert.deepEqual(f.changes[0].map((entry) => entry.game), [other, game, game]);
  assert.deepEqual(f.changes[0][2], saved);
  await f.sync(items, "guest");
  assert.equal(f.changes.length, 1);
});

test("invalid batch items cannot be saved and a full guest shelf leaves every item pending", async () => {
  const f = fixture(guest);
  const items = [{ ...game, kind: "trial" }, game, { ...game, url: "https://name:pw@example.org/" }];
  const partial = await f.sync(items, "guest");
  assert.ok(partial.error);
  assert.deepEqual([...partial.completed], [1]);
  assert.equal(f.changes[0].length, 1);
  f.state.full = true;
  const blocked = await f.sync([{ ...game, id: "new" }, { ...game, id: "more" }], "guest");
  assert.ok(blocked.error);
  assert.equal(blocked.completed.length, 0);
  assert.equal(f.changes.length, 1);
});

test("Steam batches use a single GET and individual identity-bound writes, stopping on opt-out", async () => {
  const f = fixture(member);
  const rows = [game, game, { ...game, id: "second" }, { ...game, id: "third" }];
  f.state.onPost = (body) => {
    if (body.game.id === "second") f.state.target = null;
    return Response.json({ ok: true });
  };
  const result = await f.sync(rows, member.steam);
  assert.ok(result.error);
  assert.deepEqual([...result.completed], [0, 1, 2]);
  assert.equal(f.requests.length, 3);
  assert.deepEqual(f.requests.slice(1).map((r) => JSON.parse(r.options.body).expected), [member.steam, member.steam]);
  assert.deepEqual(f.requests.slice(1).map((r) => JSON.parse(r.options.body).game.id), [game.id, "second"]);
  assert.equal(f.changes.length, 0);
});

test("a failed Steam POST only acknowledges earlier writes", async () => {
  const f = fixture(member);
  f.state.onPost = (body) => new Response('{"ok":true}', { status: body.game.id === "second" ? 503 : 200 });
  const result = await f.sync([game, { ...game, id: "second" }, { ...game, id: "third" }], member.steam);
  assert.ok(result.error);
  assert.deepEqual([...result.completed], [0]);
  assert.equal(f.requests.length, 3);
});

function historical(store, title, url, props = {}) {
  const slug = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return { id: "import:" + slug(store) + ":" + slug(title), store, title, url,
    owned: true, imported: true, kind: "deal", productType: "Game", ...props };
}

test("historical guest import preserves the 21 existing rows, matches Luna partners and keeps editions distinct", async () => {
  const old = Array.from({ length: 21 }, (_, i) => ({
    shelf: "claimed", recorded: i, game: { ...game, id: "old-" + i, title: "Original " + i },
  }));
  for (const [i, partner, title] of [[0, "gog", "WarBreeds"], [1, "epic", "Mutant®: Year Zero"]]) {
    Object.assign(old[i].game, {
      store: "Prime Gaming", kind: "perk", title,
      url: "https://luna.amazon.com/claims/fixture-" + partner + "/dp/amzn1.pg.item.abcd",
    });
  }
  const f = fixture(guest, JSON.stringify(old));
  const gog = "https://www.gog.com/en/account";
  const lookup = (title) => historical("Epic Games", title, "https://store.epicgames.com/en-US/browse?q=" + encodeURIComponent(title));
  const extra = historical("GOG", "Warbreeds: Sound Pack", gog, { productType: "DLC", private: "never persisted" });
  const items = [historical("GOG", "Warbreeds", gog), lookup("Mutant — Year Zero"),
    historical("Prime Gaming", "WarBreeds", "https://luna.amazon.com/claims/home"),
    lookup("Warbreeds"), historical("GOG", "Warbreeds Deluxe Edition", gog), extra, extra];
  const result = await f.sync(items, "guest");
  assert.ok(result.ok);
  assert.equal(result.added, 3);
  assert.equal(f.changes[0].length, 24);
  assert.deepEqual(f.changes[0].slice(3), old);
  assert.equal(f.changes[0][0].game.productType, "DLC");
  assert.equal(f.changes[0][0].game.private, undefined);
  assert.equal((await f.sync(items, "guest")).added, 0);
  assert.equal(f.changes.length, 1);
});

test("historical imports persist only public links and product fields", async () => {
  const f = fixture(guest);
  const gog = historical("GOG", "Example", "https://www.gog.com/en/game/example", {
    image: "https://images.gog-statics.com/cover.jpg?X-Amz-Signature=mock", accountName: "mock",
  });
  for (const change of [
    { owned: false }, { imported: false }, { id: "not-a-product" },
    { url: "https://www.gog.com/en/account?token=private" }, { url: "https://example.org/game" },
    { url: "https://www.gog.com/en/account/123" }, { url: "https://www.gog.com/en/account#private" },
  ]) assert.ok((await f.sync({ ...gog, ...change }, "guest")).error);
  assert.equal(f.changes.length, 0);
  assert.equal((await f.sync(gog, "guest")).added, 1);
  assert.equal(f.changes[0][0].game.image, "");
  assert.equal(f.changes[0][0].game.accountName, undefined);
});

test("linked import batches count UTF-8 bytes and report only acknowledged additions on a failed chunk", async () => {
  const f = fixture(member);
  const games = Array.from({ length: 220 }, (_, i) =>
    historical("GOG", "大冒険".repeat(20) + i, "https://www.gog.com/en/account"));
  let requests = 0;
  f.state.onPost = (body) => ++requests === 2 ? new Response(null, { status: 503 }) :
    Response.json({ ok: true, added: body.games.length });
  const outcome = await f.sync(games, member.steam);
  assert.ok(outcome.error);
  assert.equal(requests, 2);
  assert.ok(outcome.added > 1 && outcome.added < games.length);
  assert.equal(outcome.completed.length, outcome.added);
  for (const { options } of f.requests.slice(1)) {
    const payload = JSON.parse(options.body);
    assert.equal(payload.action, "import");
    assert.equal(payload.expected, member.steam);
    assert.equal(payload.companion, true);
    assert.ok(Buffer.byteLength(options.body) <= 16000);
  }
});
