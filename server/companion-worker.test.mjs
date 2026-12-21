import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { candidate, dashboard, epicProductURL, queue, stores } from "../companion/catalog.js";

import { consoleSources } from "../companion/consoles.js";
import { sources, libraryLocation, ownedGame } from "../companion/library.js";

const now = Date.parse("2026-12-16T10:00:00Z");
const hour = 3600000;
const epic = {
  id: "epic-1",
  title: "Fixture",
  store: "Epic Games",
  kind: "keep",
  url: "https://store.epicgames.com/en-US/p/fixture",
  startsAt: new Date(now).toISOString(),
  endsAt: new Date(now + hour).toISOString(),
};
const steam = { ...epic, id: "steam-1", store: "Steam", url: "https://store.steampowered.com/app/1/" };
const steamKeep = { ...steam, source: "Steam", steamKeep: true };
const canonical = "https://store.epicgames.com/p/fixture?lang=en-US";
const prime = (partner) => ({
  ...epic,
  id: "prime-1",
  store: "Prime Gaming",
  kind: "perk",
  url: "https://luna.amazon.com/claims/fixture-" + partner + "/dp/amzn1.pg.item.12345678-abcd",
});

test("manifest keeps store access optional and limits automatic sites to the catalog", async () => {
  const manifest = JSON.parse(await readFile(new URL("../companion/manifest.json", import.meta.url)));
  assert.deepEqual(manifest.host_permissions, [dashboard + "*"]);
  assert.deepEqual(
    manifest.content_scripts.flatMap((s) => s.matches),
    [dashboard + "*"],
  );
  assert.deepEqual(manifest.optional_host_permissions.sort(), [...new Set([...stores, ...sources, ...consoleSources].flatMap((s) => s.origins))].sort());
  assert.ok(stores.filter((s) => s.mode === "review").every((s) => !s.origins.length));
  assert.ok(!manifest.permissions.includes("cookies"));
});

test("queue accepts only active, enabled giveaways with direct product links", () => {
  const invalid = [
    null,
    {},
    steam,
    { ...epic, id: "" },
    { ...epic, title: "Fixture DLC" },
    { ...epic, title: "Fixture Mod Pack" },
    { ...epic, productType: "Pack" },
    { ...epic, startsAt: epic.endsAt },
    { ...epic, endsAt: epic.startsAt },
    { ...epic, endsAt: undefined },
    { ...epic, startsAt: "invalid" },
    ...["play", "trial", "upcoming", "dlc", "perk"].map((kind) => ({ ...epic, kind })),
    ...[
      "https://store.epicgames.com.example.org/en-US/p/fixture",
      "https://store.epicgames.com/en-US/free-games",
      "http://store.epicgames.com/en-US/p/fixture",
      "https://store.epicgames.com:8443/en-US/p/fixture",
      epic.url + "?redirect=1",
      epic.url + "#offer",
      steam.url,
    ].map((url) => ({ ...epic, url })),
  ];
  const rows = queue(
    [...invalid, epic, { ...epic, id: "second-feed" }, { ...epic, url: epic.url + "/" }],
    [epic.store],
    [],
    false,
    now,
  );
  assert.deepEqual(
    rows.map((row) => row.game.id),
    [epic.id],
  );
  assert.ok(!rows[0].reason);
  assert.ok(candidate(steam, now).reason);
  assert.ok(candidate(prime("gog"), now).reason);
  assert.ok(!candidate(prime("aga"), now).reason);
  assert.deepEqual(queue([epic], [epic.store], [{ url: epic.url + "/", status: "claimed" }], true, now), []);
  assert.ok(!candidate(prime("epic"), now).reason);
});

test("Epic product aliases share one queue entry and cannot evade a previous submission", () => {
  const aliases = [
    canonical, canonical.split("?")[0], canonical.replace("?", "/?"), epic.url + "?lang=en-US", epic.url,
  ].map((url) => ({ ...epic, url }));
  for (const game of aliases) assert.equal(candidate(game, now).game.url, epic.url);
  assert.equal(queue(aliases, [epic.store], [], false, now).length, 1);
  const previous = [{ url: canonical, status: "review", attempted: true }];
  assert.deepEqual(queue(aliases, [epic.store], previous, true, now), []);
  for (const url of [
    canonical.replace("store.", "www."),
    canonical.replace("en-US", "fr-FR"),
    canonical + "&other=1",
    canonical + "&lang=en-US",
    canonical + "#fragment",
    canonical.replace("/p/", "/en-US/en-US/p/"),
    canonical.replace("fixture", "fixture/home"),
    canonical.replace("fixture", "other/../fixture"),
  ]) {
    assert.equal(epicProductURL(url), null);
    assert.equal(candidate({ ...epic, url }, now), undefined);
  }
});

test("manual and scheduled checks never repeat uncertain submissions or completed orders", () => {
  const scheduled = (row, manual = false) =>
    queue([epic], [epic.store], [{ url: epic.url, at: now - 25 * hour, ...row }], manual, now);
  for (const manual of [true, false]) {
    for (const row of [{ status: "owned" }, { status: "claimed" }, { status: "review", attempted: true }])
      assert.deepEqual(scheduled(row, manual), []);
  }
  const recent = { status: "review", at: now - hour, attempted: false };
  assert.deepEqual(scheduled(recent), []);
  assert.equal(scheduled(recent, true).length, 1);
  assert.equal(scheduled({ status: "review", attempted: false }).length, 1);
});

// A fresh module registers a new worker for each test. No browser, network or real tabs.
let instance = 0;
async function worker(t, initial = {}, feed = { games: [] }) {
  const data = structuredClone(initial);
  const events = {};
  const on = (key) => ({
    addListener(fn) {
      events[key] = fn;
    },
  });
  const grants = new Set();
  const alarms = new Map();
  const requests = [],
    notifications = [],
    tabs = [],
    badges = [];
  const runtime = {
    id: "fixture",
    getURL: (file) => "chrome-extension://fixture/" + file,
    onMessage: on("message"),
    onStartup: on("startup"),
    onInstalled: on("installed"),
  };
  const popup = { id: runtime.id, url: runtime.getURL("popup.html") };
  const send = (message) =>
    new Promise((resolve) => {
      assert.equal(events.message(message, popup, resolve), true);
    });
  const previous = globalThis.chrome;
  t.after(() => {
    if (previous === undefined) delete globalThis.chrome;
    else globalThis.chrome = previous;
  });
  globalThis.chrome = {
    runtime,
    storage: {
      local: {
        async get(defaults) {
          return structuredClone({ ...defaults, ...data });
        },
        async remove(keys) {
          for (const key of keys) delete data[key];
        },
        async set(changes) {
          Object.assign(data, structuredClone(changes));
        },
      },
    },
    alarms: {
      onAlarm: on("alarm"),
      async create(name, info) {
        alarms.set(name, { ...info, scheduledTime: info.when ?? now + info.periodInMinutes * 60000 });
      },
      async get(name) {
        return alarms.get(name);
      },
      async clear(name) {
        return alarms.delete(name);
      },
    },
    permissions: {
      onRemoved: on("removed"),
      async contains({ origins }) {
        return origins.every((origin) => grants.has(origin));
      },
      async remove({ origins }) {
        for (const origin of origins) grants.delete(origin);
      },
    },
    action: {
      async setBadgeText({ text }) {
        badges.push(text);
      },
    },
    notifications: {
      async create(info) {
        notifications.push(info);
      },
    },
    tabs: {
      async create(info) {
        tabs.push(info);
        throw Error("Unexpected tab");
      },
    },
  };
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    return Response.json(await feed);
  });
  await import("../companion/worker.js?fixture=" + ++instance);
  return { data, events, requests, notifications, tabs, badges, alarms, grants, send, popup };
}

test("only the popup can enable a store and permission loss cancels the last alarm", async (t) => {
  const { events, alarms, send, grants, popup } = await worker(t);
  await events.installed();
  assert.equal(alarms.size, 0);
  const toggle = { type: "toggle", store: epic.store, enabled: true };
  for (const sender of [
    { ...popup, url: dashboard },
    { ...popup, id: "other" },
  ])
    assert.equal(events.message(toggle, sender, assert.fail), undefined);
  assert.ok((await send(toggle)).error);
  assert.equal(alarms.size, 0);
  const origins = stores.find((s) => s.name === epic.store).origins;
  for (const origin of origins) grants.add(origin);
  assert.equal((await send(toggle)).nextRun, now + 45000);
  for (const hours of [1, 12, 24]) {
    const state = await send({ type: "schedule", hours });
    assert.equal(state.nextRun, now + hours * hour);
    assert.equal(alarms.size, 1);
  }
  grants.clear();
  await events.removed({ origins });
  assert.ok((await send({ type: "state" })).stores.every((s) => !s.enabled));
  assert.equal(alarms.size, 0);
});

test("a store toggle survives closing the popup during permission approval", async t => {
  const { grants, events, popup, data, alarms, send } = await worker(t);
  const choice = { type:"toggle", store:"Epic Games", enabled:true };
  const permission = Promise.withResolvers();
  const expected = stores.find(s=>s.name===choice.store).origins;
  let prompted = false;
  chrome.permissions.request = ({origins}) => {
    assert.deepEqual(origins, expected);
    prompted = true;
    return permission.promise;
  };
  assert.equal(events.message(choice, popup, () => {}), true);
  assert.equal(prompted, true);
  assert.equal(data.enabled, undefined);
  for (const origin of expected) grants.add(origin);
  permission.resolve(true);
  await setImmediate();
  assert.deepEqual(data.enabled, [choice.store]);
  assert.equal(alarms.get("check-offers").scheduledTime, now + 45000);
  assert.equal(data.epicConsent, undefined);
  await send({...choice, enabled:false});
  chrome.permissions.request = async () => false;
  assert.match((await send(choice)).error, /declined/);
  assert.deepEqual(data.enabled, []);
  assert.equal(alarms.size, 0);
});

test("a failed feed gets one early retry after wake and then returns to normal frequency", async t => {
  const {events, requests, alarms, data, tabs} = await worker(t, {enabled:["Steam"], hours:6}, {});
  for (const delay of [300000, 6 * hour]) {
    events.alarm({name:"check-offers"});
    await setImmediate();
    assert.equal(alarms.get("check-offers").scheduledTime, now + delay);
  }
  assert.equal(requests.length, 2);
  assert.deepEqual(tabs, []);
  assert.equal(data.lastAutoRun, undefined);
});

test("only an outage affecting a selected store brings its next check forward", async t => {
  const sources = [{name:"Steam",ok:true},{name:"Epic Games",ok:false},{name:"Steam Free to Play",ok:false}];
  const {events, alarms, data} = await worker(t, {enabled:["Steam"], hours:6}, {games:[],sources});
  for (const [ok, minutes] of [[true,360],[false,5],[false,360],[true,360]]) {
    sources[0].ok = ok;
    events.alarm({name:"check-offers"});
    await setImmediate();
    assert.equal(alarms.get("check-offers").scheduledTime, now + minutes * 60000);
    assert.equal(!!data.issue, !ok);
  }
});

test("manual mode chosen while the feed is loading prevents a scheduled claim", async t => {
  const feed = Promise.withResolvers();
  const {events, send, grants, tabs, alarms} = await worker(t, {enabled:[epic.store]}, feed.promise);
  for (const o of stores.find(s=>s.name===epic.store).origins) grants.add(o);
  events.alarm({name:"check-offers"});
  await setImmediate();
  await send({type:"schedule", hours:0});
  feed.resolve({games:[epic]});
  await setImmediate();
  assert.deepEqual(tabs, []);
  assert.equal(alarms.size, 0);
});

test("manual-only mode suppresses alarms, checks the chosen region once and never opens review offers", async (t) => {
  const { events, requests, notifications, send, tabs, data } = await worker(
    t,
    { enabled: [steam.store] },
    { games: [steam, steam, epic] },
  );
  await send({ type: "country", country: "CA" });
  assert.equal((await send({ type: "schedule", hours: 0 })).nextRun, null);
  await events.startup();
  events.alarm({ name: "check-offers" });
  await setImmediate();
  assert.equal(requests.length, 0);
  await send({ type: "run" });
  await setImmediate();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, dashboard + "api/free?cc=CA");
  assert.equal(requests[0].options.credentials, "omit");
  assert.equal(requests[0].options.redirect, "error");
  assert.deepEqual(
    data.results.map((r) => [r.url, r.status]),
    [[steam.url, "review"]],
  );
  assert.equal(notifications.length, 1);
  assert.deepEqual(tabs, []);
});

test("Steam auto-claim requires a verified current base game and a matching Steam app ID", () => {
  for (const patch of [
    { kind: "dlc" }, { kind: "trial" }, { kind: "play" }, { productType: "Pack" },
    { source: "GamerPower" }, { steamKeep: false }, { steamKeep: "true" },
    { endsAt: undefined }, { endsAt: steam.startsAt }, { startsAt: steam.endsAt },
    { id: "steam-11" }, { url: steam.url.replace("/1/", "/11/") },
    { url: steam.url + "?redirect=1" }, { url: steam.url.replace("/app/", "/sub/") },
  ]) {
    const row = candidate({ ...steamKeep, ...patch }, now);
    assert.ok(!row || row.reason, JSON.stringify(patch));
  }
  const eligible = candidate(steamKeep, now);
  assert.ok(!eligible.reason);
  assert.equal(eligible.game.steamKeep, true);
  const alias = { ...steamKeep, url: steam.url + "Fixture/" };
  assert.equal(queue([alias, steamKeep], ["Steam"], [], false, now).length, 1);
  const prior = [{ url: alias.url, status: "review", attempted: true }];
  assert.deepEqual(queue([steamKeep], ["Steam"], prior, true, now), []);
});

async function steamFixture(t, settings = {}, games = [steamKeep]) {
  const state = await worker(t, { enabled: ["Steam"], steamConsent: true, ...settings },
    { games, sources: [{ name: "Steam", ok: true }] });
  state.grants.add("https://store.steampowered.com/*");
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  const fixture = { ...state, scripts: [], clicks: [], url: steam.url + "Fixture/", before: "submit", after: "owned" };
  globalThis.chrome.tabs = {
    async create(info) { return { id: state.tabs.push(info) }; },
    async get() { return { url: fixture.url, active: false, status: "complete" }; },
    async remove() {},
  };
  globalThis.chrome.scripting = {
    async executeScript({ func, args: [game, stage, verb], target }) {
      fixture.scripts.push([func.name, game.id, stage]);
      if (verb) fixture.clicks.push([verb, target.documentIds, state.data.results?.[0]?.attempted]);
      const result = stage === "submitted" ? fixture.after : fixture.before;
      return [{ result, documentId: "steam-document" }];
    },
  };
  fixture.check = async (type = "run") => {
    if (type === "alarm") state.events.alarm({ name: "check-offers" });
    else assert.equal((await state.send({ type })).error, undefined);
    await setImmediate();
  };
  return fixture;
}

test("upgrading Steam alerts never opts a user into claims, even with store access", async (t) => {
  const f = await steamFixture(t, { steamConsent: undefined });
  await f.events.installed();
  await f.check("alarm");
  assert.deepEqual(f.tabs, []);
  assert.equal(f.data.results[0].status, "review");
  assert.deepEqual(f.notifications.map(n => n.title), ["Free games to review"]);
});

test("Steam Community library permission alone never allows store checks", async (t) => {
  const f = await steamFixture(t);
  f.grants.clear();
  f.grants.add("https://steamcommunity.com/*");
  await f.check("alarm");
  assert.deepEqual(f.tabs, []);
});

test("Steam auto-claim needs its own opt-in and restores prior alerts on opt-out", async (t) => {
  const { send, grants } = await worker(t, { enabled: ["Steam"] });
  const optIn = { type: "steamConsent", enabled: true };
  assert.ok((await send(optIn)).error);
  assert.ok((await send({ type: "steamCheck" })).error);
  grants.add("https://store.steampowered.com/*");
  assert.equal((await send(optIn)).steamConsent, true);
  const state = await send({ ...optIn, enabled: false });
  const row = state.stores.find(s => s.name === "Steam");
  assert.equal(state.steamConsent, false);
  assert.equal(row.enabled, true);
  assert.equal(row.mode, "review");
  assert.equal(grants.size, 0);
});

test("revoking Steam access between inspection and submission stops the click", async (t) => {
  const f = await steamFixture(t);
  const inspect = globalThis.chrome.scripting.executeScript;
  globalThis.chrome.scripting.executeScript = async (args) => {
    const result = await inspect(args);
    f.grants.clear();
    return result;
  };
  await f.check();
  assert.equal(f.scripts.length, 1);
  assert.deepEqual(f.clicks, []);
  assert.equal(f.data.results[0].status, "review");
});

test("a verified Steam offer supersedes partner alerts without replaying a claim", () => {
  const alert = { ...steam, id:"gp-4", source:"GamerPower" };
  const prev = {url:steam.url, status:"review", reason:candidate(alert,now).reason, at:now-1000};
  assert.deepEqual(queue([alert,steamKeep], ["Steam"], [], false, now).map(x=>x.game.id), [steam.id]);
  assert.equal(queue([steamKeep], ["Steam"], [prev], false, now).length, 1);
  assert.equal(queue([steamKeep], ["Steam"], [{...prev,attempted:true}], false, now).length, 0);
});

test("Steam appearing as already owned at the last check is never recorded as a claim", async t=>{
  const f = await steamFixture(t);
  const inspect = globalThis.chrome.scripting.executeScript;
  globalThis.chrome.scripting.executeScript = async args => args.args[2] ?
    [{result:"owned",documentId:"steam-document"}] : inspect(args);
  await f.check("alarm");
  assert.equal(f.data.results[0].status, "owned");
  assert.equal(f.notifications.length, 0);
});

test("a Steam sign-out before dispatch does not block a later scheduled check", async t=>{
  const f = await steamFixture(t);
  const inspect = globalThis.chrome.scripting.executeScript;
  globalThis.chrome.scripting.executeScript = async args => args.args[2] ?
    [{result:"login",documentId:"steam-document"}] : inspect(args);
  await f.check("alarm");
  assert.equal(f.data.results[0].attempted, false);
  assert.equal(f.data.results[0].login, true);
  globalThis.chrome.scripting.executeScript = inspect;
  await f.check("alarm");
  assert.equal(f.data.results[0].automatic, true);
  assert.equal(f.data.results[0].status, "claimed");
});

test("a scheduled Steam claim records the attempt first, verifies ownership and runs once", async (t) => {
  const f = await steamFixture(t, {}, [steamKeep, steamKeep]);
  await f.check("alarm");
  await f.check();
  assert.deepEqual(f.tabs, [{ url: steam.url, active: false }]);
  assert.deepEqual(f.clicks, [["submit", ["steam-document"], true]]);
  assert.ok(f.scripts.every(([name, id]) => name === "inspectSteam" && id === steam.id));
  assert.equal(f.scripts.at(-1)[2], "submitted");
  assert.equal(f.data.results[0].status, "claimed");
  assert.match(f.data.steamCheck.message, /^1 eligible game /);
  assert.deepEqual(f.notifications.map(n => n.title), ["Claimed on Steam"]);
});

test("a Steam-only check leaves other enabled stores alone and never submits an owned game", async (t) => {
  const f = await steamFixture(t, { enabled: ["Steam", epic.store] }, [epic, steamKeep]);
  for (const origin of stores.find(s => s.name === epic.store).origins) f.grants.add(origin);
  f.before = "owned";
  await f.check("steamCheck");
  assert.deepEqual(f.tabs, [{ url: steam.url, active: false }]);
  assert.deepEqual(f.clicks, []);
  assert.deepEqual(f.data.results.map(r => [r.store, r.status]), [["Steam", "owned"]]);
  assert.deepEqual(f.notifications, []);
});

test("an unrelated Steam app redirect stops before inspection", async (t) => {
  const f = await steamFixture(t);
  f.url = steam.url.replace("/1/", "/11/");
  await f.check();
  assert.deepEqual(f.scripts, []);
  assert.equal(f.data.results[0].status, "review");
  assert.equal(f.data.results[0].attempted, false);
});

test("uncertain Steam submissions wait for ownership proof without a second submission", async (t) => {
  const f = await steamFixture(t);
  f.after = "challenge";
  await f.check("alarm");
  await f.check();
  await f.check("alarm");
  assert.deepEqual(f.clicks, [["submit", ["steam-document"], true]]);
  assert.equal(f.data.results[0].status, "review");
  assert.equal(f.data.results[0].attempted, true);
  assert.ok(!f.notifications.some(n => n.title === "Claimed on Steam"));
  f.before = f.after = "owned";
  await f.check();
  assert.equal(f.clicks.length, 1);
  assert.equal(f.data.results[0].status, "claimed");
  assert.equal(f.data.results[0].automatic, true);
  assert.equal(f.notifications.filter(n => n.title === "Claimed on Steam").length, 1);
});

test("turning off a store while the feed loads stops the queued check and releases access", async (t) => {
  const feed = Promise.withResolvers();
  const { events, requests, notifications, send, tabs, grants, alarms, data } = await worker(
    t,
    { enabled: [epic.store] },
    feed.promise,
  );
  for (const origin of stores.find((s) => s.name === epic.store).origins) grants.add(origin);
  await events.installed();
  events.alarm({ name: "check-offers" });
  await setImmediate();
  assert.equal(requests.length, 1);
  await send({ type: "toggle", store: epic.store, enabled: false });
  feed.resolve({ games: [epic] });
  await setImmediate();
  assert.equal(grants.size, 0);
  assert.equal(alarms.size, 0);
  assert.deepEqual(tabs, []);
  assert.deepEqual(notifications, []);
  assert.deepEqual(data.results ?? [], []);
});

test("Epic only inspects and closes a matching background product tab, stopping at sign-in", async (t) => {
  const { send, data, grants } = await worker(t, { enabled: [epic.store] }, { games: [epic] });
  for (const origin of stores.find((s) => s.name === epic.store).origins) grants.add(origin);
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  for (const [url, active, eligible] of [
    [canonical, false, true],
    [canonical.replace("fixture", "other-product"), false, false],
    [canonical + "&redirect=1", false, false],
    [canonical, true, false],
  ]) {
    const closed = [], inspections = [];
    globalThis.chrome.tabs = {
      async create() { return { id: 17 }; },
      async get() { return { url, active, status: "complete" }; },
      async remove(id) { closed.push(id); },
    };
    globalThis.chrome.scripting = {
      async executeScript({ args }) {
        inspections.push(args.slice(1));
        return [{ documentId: "fixture", result: "login" }];
      },
    };
    await send({ type: "run" });
    await setImmediate();
    assert.deepEqual(inspections, eligible ? Array(3).fill(["start", "", false]) : []);
    assert.deepEqual(closed, eligible ? [17] : []);
    assert.equal(data.results[0].status, "review");
    assert.equal(data.results[0].attempted, false);
    if (eligible) assert.match(data.results[0].reason, /sign in/i);
  }
});

test("startup catches up only overdue checks and overlapping triggers share a single run", async (t) => {
  const feed = Promise.withResolvers();
  const { events, send, requests, data, tabs } = await worker(
    t,
    {
      enabled: [steam.store],
      lastRun: now - hour,
      hours: 6,
    },
    feed.promise,
  );
  await events.startup();
  events.alarm({ name: "different-alarm" });
  await setImmediate();
  assert.equal(requests.length, 0);
  data.lastRun = now - 7 * hour;
  await events.startup();
  await setImmediate();
  assert.equal(requests.length, 1);
  events.alarm({ name: "check-offers" });
  await send({ type: "run" });
  feed.resolve({ games: [], sources: [{ ok: false }] });
  await setImmediate();
  assert.equal(requests.length, 1);
  assert.equal(data.lastRun, now);
  assert.match(data.issue, /unavailable/i);
  assert.deepEqual(tabs, []);
});

test("feed errors leave the existing activity intact and report a failed check", async (t) => {
  const prior = [{ url: steam.url, status: "review", at: now - hour }];
  const { events, data, badges, tabs } = await worker(t, { enabled: [steam.store], results: prior }, {});
  events.alarm({ name: "check-offers" });
  await setImmediate();
  assert.deepEqual(data.results, prior);
  assert.ok(data.issue);
  assert.equal(badges.at(-1), "!");
  assert.deepEqual(tabs, []);
});

test("Epic sign-in redirects close only our untouched login tab and avoid repeating the sign-in per game",async t=>{
  const nextGame={...epic,id:"epic-2",title:"Other",url:epic.url+"2"};
  const {send,data,grants}=await worker(t,{enabled:[epic.store]},{games:[epic,nextGame]});
  for (const origin of stores.find(s=>s.name===epic.store).origins) grants.add(origin);
  t.mock.method(globalThis,"setTimeout",fn=>queueMicrotask(fn));
  const opened=[],closed=[];
  globalThis.chrome.tabs={
    async create({url}) {opened.push(url);return {id:25}},
    async get() {return {url:"https://www.epicgames.com/id/login?lang=en-US",active:false,status:"complete"}},
    async remove(id){closed.push(id)}
  };
  await send({type:"run"});
  await setImmediate();
  assert.deepEqual(opened,[epic.url]);
  assert.deepEqual(closed,[25]);
  assert.equal(data.results.length,2);
  assert.ok(data.results.every(r=>r.login && r.status==="review" && !r.attempted));
  assert.equal(queue([epic,nextGame],[epic.store],data.results,false,now+hour/2).length,2);
});

test("an Epic submission that ends on a consent screen is confirmed in a new read-only tab", async t=>{
  const {send, data, grants, notifications} = await worker(t, {enabled:[epic.store], epicConsent:true}, {games:[epic]});
  for (const origin of stores.find(s=>s.name===epic.store).origins) grants.add(origin);
  t.mock.method(globalThis, "setTimeout", fn=>queueMicrotask(fn));
  let id = 0;
  const clicks=[];
  globalThis.chrome.tabs = {
    async create(info){ assert.deepEqual(info,{url:epic.url,active:false}); return {id:++id}; },
    async get(){return {url:canonical,active:false,status:"complete"};},
    async remove(){},
  };
  globalThis.chrome.scripting = {async executeScript({args,target}){
    if (args[2]) clicks.push([target.tabId,args[2]]);
    const outcome=target.tabId===2?"owned":({start:"get",checkout:"submit",submitted:"consent"})[args[1]];
    return [{documentId:"fixture",result:outcome}];
  }};
  await send({type:"run"});
  await setImmediate();
  assert.equal(data.results[0].status,"claimed");
  assert.equal(notifications.length,1);
  assert.deepEqual(clicks,[[1,"get"],[1,"submit"]]);
  assert.equal(id,2);
  await send({type:"run"});
  await setImmediate();
  assert.equal(id,2);
});

test("only a recent dispatched Epic order can be rechecked and no action is performed",async t=>{
  const row={url:epic.url,title:epic.title,store:epic.store,status:"review",attempted:true,at:now,reason:"Review the store’s terms or checkout options."};
  const {send,data,grants}=await worker(t,{enabled:[epic.store],results:[row]},{games:[epic]});
  for (const origin of stores.find(s=>s.name===epic.store).origins) grants.add(origin);
  t.mock.method(globalThis,"setTimeout",fn=>queueMicrotask(fn));
  globalThis.chrome.tabs={async create(){return {id:1};},async get(){return {url:canonical,active:false,status:"complete"};},async remove(){}};
  const inspections=[];
  globalThis.chrome.scripting={async executeScript({args}){inspections.push(args.slice(1));return [{result:"owned"}];}};
  data.results[0].at=now-hour;
  assert.ok((await send({type:"run",retry:epic.url})).error);
  data.results[0].at=now;
  await send({type:"run",retry:epic.url});
  await setImmediate();
  assert.deepEqual(inspections,[["start"]]);
  assert.equal(data.results[0].status,"claimed");
  assert.ok((await send({type:"run",retry:epic.url})).error);
});

test("upgrading removes retired delivery settings without losing store choices or verified claims", async (t) => {
  const retired = ["mailDevice", "mailEnabled", "receiptPaired", "receiptTestSentAt", "testAt", "unsent"];
  const { data, events, requests } = await worker(t, {
    ...Object.fromEntries(retired.map((field) => [field, "obsolete"])),
    enabled: [steam.store],
    epicConsent: true,
    target: "guest",
    results: [{ status: "claimed", title: "Fixture", reason: "Synced · Receipt sent" }],
  });
  await events.installed();
  for (const key of retired) assert.ok(!(key in data));
  assert.deepEqual(data.enabled, [steam.store]);
  assert.equal(data.epicConsent, true);
  assert.equal(data.target, "guest");
  assert.equal(data.results[0].reason, "Saved to your library");
  assert.equal(data.results[0].status, "claimed");
  assert.equal(requests.length, 0);
});

async function ownershipFixture(t, initial) {
  const workerState = await worker(t, { enabled: [epic.store], target: "guest", ...initial }, { games: [epic] });
  for (const origin of stores.find((s) => s.name === epic.store).origins) workerState.grants.add(origin);
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  const opened = [], syncs = [], inspections = [];
  const fixture = { ...workerState, opened, syncs, inspections, syncOK: true };
  globalThis.chrome.tabs = {
    async create({ url }) { return { id: opened.push(url) - 1 }; },
    async get(id) { return { url: opened[id], active: false, status: "complete" }; },
    async remove() {},
  };
  globalThis.chrome.scripting = {
    async executeScript({ target, args }) {
      if (opened[target.tabId] === dashboard + "#sync-claims") {
        syncs.push(args);
        return [{ result: { ok: fixture.syncOK } }];
      }
      inspections.push(args);
      return [{ result: "owned" }];
    },
  };
  fixture.check = async () => {
    await workerState.send({ type: "run" });
    await setImmediate();
    assert.equal(workerState.data.issue, "");
  };
  return fixture;
}

test("already-owned games retry sync without a second purchase attempt or a new-claim notification", async (t) => {
  const f = await ownershipFixture(t, {});
  f.syncOK = false;
  await f.check();
  assert.equal(f.data.results[0].status, "owned");
  assert.equal(f.data.pending[0].owned, true);
  f.syncOK = true;
  await f.check();
  await f.check();
  assert.equal(f.inspections.length, 1);
  assert.equal(f.inspections[0][2], "");
  assert.equal(f.data.pending.length, 0);
  assert.equal(f.data.results[0].status, "owned");
  assert.equal(f.data.results[0].synced, true);
  assert.equal(f.syncs.length, 2);
  for (const [item, profile] of f.syncs) {
    assert.equal(profile, "guest");
    assert.equal(item.owned, true);
    assert.equal(item.id, epic.id);
  }
  assert.deepEqual(f.notifications, []);
});

test("a prior ownership result only syncs with an exact current offer and opt-in", async (t) => {
  const row = { title: epic.title, url: canonical, store: epic.store, status: "owned", at: now - hour };
  const f = await ownershipFixture(t, { results: [row], target: null });
  await f.check();
  assert.deepEqual(f.opened, []);
  f.data.target = "guest";
  f.data.results[0].title = "Changed";
  await f.check();
  assert.deepEqual(f.opened, []);
  f.data.results[0].title = epic.title;
  await f.check();
  await f.check();
  assert.deepEqual(f.opened, [dashboard + "#sync-claims"]);
  assert.equal(f.syncs[0][0].owned, true);
  assert.equal(f.data.results[0].at, row.at);
  assert.equal(f.data.results[0].status, "owned");
  assert.equal(f.data.results[0].synced, true);
  assert.deepEqual(f.notifications, []);
});

test("GOG uses its own opt-in, then follows just the approved giveaway and confirms ownership", async (t) => {
  const game = { ...epic, store: "GOG", url: "https://www.gog.com/en/game/fixture" };
  const f = await worker(t, { enabled: ["GOG"], epicConsent: true }, { games: [game] });
  for (const origin of stores.find((s) => s.name === "GOG").origins) f.grants.add(origin);
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  const clicks = [];
  const closed = [];
  const thanks = "https://www.gog.com/giveaway/thank-you";
  let url;
  globalThis.chrome.tabs = {
    async create(tab) { url = tab.url; return { id: 40 }; },
    async get() { return { url, active: false, status: "complete" }; },
    async remove() { closed.push(url); },
  };
  globalThis.chrome.scripting = {
    async executeScript({ args: [, stage, verb, consent] }) {
      if (verb) clicks.push(verb);
      if (verb === "get") url = "https://www.gog.com/en/#giveaway";
      if (verb === "submit") url = thanks;
      const result = consent ? { start: "get", checkout: "submit", submitted: "confirmed" }[stage] : "consent";
      return [{ documentId: "gog", result }];
    },
  };
  assert.equal((await f.send({ type: "state" })).gogConsent, false);
  await f.send({ type: "run" });
  await setImmediate();
  assert.deepEqual(clicks, []);
  assert.equal(f.data.results[0].status, "review");
  await f.send({ type: "gogConsent", enabled: true });
  await f.send({ type: "run" });
  await setImmediate();
  assert.deepEqual(clicks, ["get", "submit"]);
  assert.deepEqual(closed, [game.url, thanks]);
  assert.equal(f.data.results[0].status, "claimed");
});

test("GOG row inspection returns only an exact visible match on the account page", async () => {
  const { runInNewContext } = await import("node:vm");
  const { matchGogLibraryTitle } = await import("../companion/partner.js");
  const account = "https://www.gog.com/en/account";
  const window = {};
  window.top = window;
  const row = (alt, hidden = false) => ({
    alt, closest() { return this; }, getClientRects: () => hidden ? [] : [{}],
  });
  const images = [row("Another game"), row("Warbreeds Deluxe"), row("Warbreeds", true)];
  const location = { href: account };
  const document = {
    querySelectorAll(selector) {
      assert.equal(selector, ".product-row__link .product-row__picture img[alt]");
      return images;
    },
  };
  const inspect = runInNewContext("(" + matchGogLibraryTitle.toString() + ")", { window, document, location });
  assert.equal(inspect("WarBreeds"), null);
  images.push(row("Warbreeds"));
  assert.equal(inspect("WarBreeds"), "Warbreeds");
  location.href = account + "/other";
  assert.equal(inspect("WarBreeds"), null);
  location.href = account;
  window.top = {};
  assert.equal(inspect("WarBreeds"), null);
});

test("Check now verifies a Prime GOG partner offer only with both stores enabled and syncs as owned", async (t) => {
  const game = { ...prime("gog"), title: "WarBreeds" };
  const account = "https://www.gog.com/en/account";
  const f = await worker(t, {
    enabled: [game.store], target: "guest",
    results: [{ url: game.url, status: "review", attempted: false, at: now }],
  }, { games: [game] });
  for (const store of stores.filter((s) => ["GOG", "Prime Gaming"].includes(s.name))) {
    for (const origin of store.origins) f.grants.add(origin);
  }
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  const opened = [], closed = [], syncs = [], checks = [];
  globalThis.chrome.tabs = {
    async create({ url, active }) {
      assert.equal(active, false);
      return { id: opened.push(url) - 1 };
    },
    async get(id) { return { url: opened[id], active: false, status: "complete" }; },
    async remove(id) { closed.push(opened[id]); },
  };
  globalThis.chrome.scripting = {
    async executeScript({ target, args, world }) {
      if (opened[target.tabId] === account) {
        checks.push({ args, world });
        return [{ result: "Warbreeds" }];
      }
      syncs.push(args);
      return [{ result: { ok: true } }];
    },
  };
  const check = async () => {
    await f.send({ type: "run" });
    await setImmediate();
  };
  await check();
  assert.deepEqual(opened, []);
  assert.equal(f.data.results[0].status, "review");
  f.data.enabled.push("GOG");
  await check();
  await check();
  assert.deepEqual(opened, [account, dashboard + "#sync-claims"]);
  assert.deepEqual(closed, opened);
  assert.deepEqual(checks, [{ args: [game.title], world: "ISOLATED" }]);
  assert.equal(f.data.results[0].status, "owned");
  assert.equal(f.data.results[0].title, "Warbreeds");
  assert.equal(syncs.length, 1);
  assert.equal(syncs[0][0].owned, true);
  assert.equal(syncs[0][0].id, game.id);
  assert.equal(syncs[0][0].title, "Warbreeds");
  assert.equal(syncs[0][1], "guest");
  assert.deepEqual(f.notifications, []);
});

test("several new ownership results sync through one background tab in a single batch", async (t) => {
  const games = [epic, { ...epic, url: epic.url + "2", id: "epic-2", title: "Second" }];
  const f = await worker(t, { enabled: [epic.store], target: "guest" }, { games });
  for (const origin of stores.find((s) => s.name === epic.store).origins) f.grants.add(origin);
  t.mock.method(globalThis, "setTimeout", (fn) => queueMicrotask(fn));
  const opened = [], syncs = [];
  globalThis.chrome.tabs = {
    async create({ url }) { return { id: opened.push(url) - 1 }; },
    async get(id) { return { url: opened[id], active: false, status: "complete" }; },
    async remove() {},
  };
  globalThis.chrome.scripting = {
    async executeScript({ target, args }) {
      if (opened[target.tabId] !== dashboard + "#sync-claims") return [{ result: "owned" }];
      syncs.push(args);
      return [{ result: { completed: [0], error: "Second unavailable" } }];
    },
  };
  await f.send({ type: "run" });
  await setImmediate();
  assert.deepEqual(opened, [games[0].url, games[1].url, dashboard + "#sync-claims"]);
  assert.equal(syncs.length, 1);
  assert.deepEqual(syncs[0][0].map((g) => g.id), games.map((g) => g.id));
  assert.equal(syncs[0][1], "guest");
  assert.deepEqual(f.data.pending.map((g) => g.id), ["epic-2"]);
  assert.deepEqual(f.data.results.map((r) => r.synced), [false, true]);
});

test("Prime to GOG requires both permissions and opt-in, verifies each click, never repeats a submission", async t => {
  const game={...prime("gog"), title:"Fixture"};
  const f=await worker(t,{enabled:["Prime Gaming","GOG"]},{games:[game]});
  for(const store of stores.filter(s=>f.data.enabled.includes(s.name)))
    for(const origin of store.origins) f.grants.add(origin);
  t.mock.method(globalThis,"setTimeout",fn=>queueMicrotask(fn));
  const tabs=[],actions=[];
  globalThis.chrome.tabs={
    async create({url,active}) { assert.equal(active,false);return {id:tabs.push(url)-1}; },
    async get(id) {return {active:false,url:tabs[id],status:"complete"};},
    async remove(){},
  };
  globalThis.chrome.scripting={
    async executeScript({target,args,func}) {
      if(func.name==="matchGogLibraryTitle")return [{result:null}];
      const [,step,verb]=args;
      const result={offer:"collect",details:"open",preview:"preview",review:"redeem",receipt:"confirmed"}[step];
      if(verb){
        assert.equal(result,verb);
        assert.equal(f.data.results[0].attempted,true);
        assert.deepEqual(target.documentIds,["test"]);
        actions.push(verb);
      }
      return [{result,documentId:"test"}];
    }
  };
  const run=async()=>{await f.send({type:"run"});await setImmediate();};
  await run();
  assert.deepEqual(actions,[]);
  await f.send({type:"partnerConsent",enabled:true});
  await run();
  await run();
  assert.deepEqual(actions,["collect","open","preview","redeem"]);
  assert.equal(f.data.results[0].status,"claimed");
  await f.send({type:"toggle",store:"GOG",enabled:false});
  assert.equal(f.data.partnerConsent,false);
});

test("library imports require binding, independent consent, and no giveaway activation", async t => {
  const {send,grants,data,alarms,events,tabs,requests} = await worker(t);
  const on = {type:"libraryToggle",store:"Steam",enabled:true};
  assert.ok((await send(on)).error);
  data.target = "guest";
  assert.ok((await send(on)).error);
  const [origin] = sources.find(s=>s.name==="Steam").origins;
  grants.add(origin);
  const state = await send(on);
  assert.deepEqual(state.library.enabled,["Steam"]);
  assert.ok(!state.stores.some(x=>x.enabled));
  assert.equal(alarms.get("library-import").periodInMinutes,1440);
  assert.equal(alarms.has("check-offers"),false);
  await events.alarm({name:"library-import"});
  await setImmediate();
  assert.deepEqual(tabs,[{url:"https://steamcommunity.com/my/games/?tab=all",active:false}]);
  assert.equal(requests.length,0);
  assert.equal(data.library.results.Steam.status,"error");
  await send({type:"sync",enabled:false});
  assert.equal(grants.size,0);
  assert.equal(alarms.size,0);
  assert.deepEqual(data.library.enabled,[]);
});

test("removing claim access retains separately authorized library permissions, and vice versa", async t=>{
  const {send,grants,events,data} = await worker(t,{target:"guest"});
  const origins = stores.find(s=>s.name==="GOG").origins;
  for (const o of origins) grants.add(o);
  for (const type of ["toggle","libraryToggle"]) await send({type,store:"GOG",enabled:true});
  await send({type:"toggle",store:"GOG",enabled:false});
  assert.deepEqual([...grants],["https://www.gog.com/*"]);
  assert.deepEqual(data.library.enabled,["GOG"]);
  grants.clear();
  await events.removed({});
  assert.deepEqual(data.library.enabled,[]);
});

test("library routes exclude arbitrary profile paths and non-game orders",()=>{
  const [steam,epic] = sources;
  assert.equal(libraryLocation(steam.url,"https://steamcommunity.com/profiles/123/games/?tab=all"),"ok");
  assert.equal(libraryLocation(steam.url,"https://steamcommunity.com/id/example/wishlist"),"unknown");
  assert.equal(libraryLocation(steam.url,"https://steamcommunity.com/login/home"),"sign-in");
  assert.equal(libraryLocation(epic.url,"https://www.epicgames.com/account/payment"),"unknown");
  assert.equal(libraryLocation(epic.url,"https://www.epicgames.com.invalid/account/transactions/purchases"),"unknown");
  for (const title of ["Discord Nitro","1,000 V-Bucks","Friend’s Pass","Battle Pass Gift Token","Event Emote","Cosmetic Pack"])
    assert.equal(ownedGame("Epic Games",{title}),undefined);
  assert.equal(ownedGame("Epic Games",{title:"The Jackbox Party Pack 4"}).productType,"Game");
  assert.equal(ownedGame("Epic Games",{title:"Héro™ 2+"}).id,"import:epic-games:hero-2-plus");
});

test("Steam sign-in retry reads only /my/games, never a supplied profile or another store", async t=>{
  const {events,grants,tabs,requests,data,popup} = await worker(t,{target:"guest",
    library:{enabled:["Steam","GOG"],lastRun:now,results:{Steam:{status:"sign-in"},GOG:{count:7,status:"synced"}}}});
  const [steam] = sources;
  grants.add(steam.origins[0]);
  const ready = {type:"steamLibraryReady"};
  const page = {...popup,url:"https://steamcommunity.com/id/sample/games/?tab=all",frameId:0,tab:{active:true}};
  for (const fake of [{...page,tab:{active:false}}, {...page,url:dashboard}, {...page,frameId:1}, {...page,id:"other"}])
    events.message(ready,fake,assert.fail);
  await setImmediate();
  assert.equal(tabs.length,0);
  events.message(ready,page,assert.fail);
  await setImmediate();
  assert.deepEqual(tabs,[{url:steam.url,active:false}]);
  assert.equal(requests.length,0);
  assert.equal(data.library.results.GOG.count,7);
  events.message(ready,page,assert.fail);
  await setImmediate();
  assert.equal(tabs.length,1);
});
