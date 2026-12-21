// Exercise real worker lifecycle listeners with an offline clock and fake Chrome APIs.
// Store pages and actual browser alarm delivery are covered in test-steam-extension.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { stores } from "../companion/catalog.js";

const hour = 3_600_000;
const start = Date.parse("2030-01-01T12:00:00Z");
const check = "check-offers";
const epic = stores.find(store => store.name === "Epic Games");
const game = {
  id: "epic-fixture", title: "River City", store: epic.name,
  kind: "keep", url: "https://store.epicgames.com/en-US/p/river-city",
  endsAt: new Date(start + 48 * hour).toISOString(),
};

let instance = 0;
async function profile(t, settings = {}, { signedIn = true, granted = true } = {}) {
  const data = { enabled: [epic.name], hours: 6, lastRun: start - 2 * hour, ...settings };
  const state = { now: start, requests: 0, opened: [], clicks: [], signedIn };
  const events = {};
  const listen = key => ({ addListener(fn) { events[key] = fn; } });
  const alarms = new Map();
  const runtime = {
    id: "fixture", getURL: path => "chrome-extension://fixture/" + path,
    onInstalled: listen("installed"), onStartup: listen("startup"), onMessage: listen("message"),
  };
  const previous = globalThis.chrome;
  t.after(() => {
    if (previous === undefined) delete globalThis.chrome;
    else globalThis.chrome = previous;
  });
  t.mock.method(Date, "now", () => state.now);
  t.mock.method(globalThis, "setTimeout", fn => queueMicrotask(fn));
  t.mock.method(globalThis, "fetch", async () => {
    state.requests++;
    return Response.json({ games: [
      game,
      { ...game, kind: "play", url: game.url + "-always-free" },
      { ...game, productType: "DLC", url: game.url + "-expansion" },
      { ...game, store: "GOG", url: "https://www.gog.com/en/game/another_game" },
    ] });
  });
  globalThis.chrome = {
    runtime,
    storage: { local: {
      async get(defaults) { return structuredClone({ ...defaults, ...data }); },
      async set(changes) { Object.assign(data, structuredClone(changes)); },
      async remove(keys) { for (const key of keys) delete data[key]; },
    } },
    permissions: {
      onRemoved: listen("removed"),
      async contains({ origins }) { return granted && origins.every(origin => epic.origins.includes(origin)); },
    },
    alarms: {
      onAlarm: listen("alarm"),
      async get(name) { return structuredClone(alarms.get(name)); },
      async clear(name) { return alarms.delete(name); },
      async create(name, { when, delayInMinutes, periodInMinutes }) {
        const scheduledTime = when ?? state.now + (delayInMinutes ?? periodInMinutes) * 60_000;
        alarms.set(name, { name, scheduledTime, periodInMinutes });
      },
    },
    tabs: {
      async create(tab) { return { id: state.opened.push(tab) }; },
      async get(id) { return { ...state.opened[id - 1], status: "complete" }; },
      async remove() {},
    },
    scripting: {
      async executeScript({ args: [, stage, verb] }) {
        if (verb) state.clicks.push(verb);
        const result = state.signedIn ? { start: "get", checkout: "submit", submitted: "owned" }[stage] : "login";
        return [{ documentId: "fixture", result }];
      },
    },
    action: { async setBadgeText() {} },
    notifications: { async create() {} },
  };
  async function load() {
    await import("../companion/worker.js?local-schedule=" + ++instance);
    await setImmediate();
  }
  // One browser alarm delivery after any number of missed periods during sleep.
  async function wake() {
    const due = alarms.get(check);
    assert.ok(due && due.scheduledTime <= state.now, "Expected a due offer alarm");
    if (due.periodInMinutes) alarms.set(check, { ...due, scheduledTime: state.now + due.periodInMinutes * 60_000 });
    else alarms.delete(check);
    await events.alarm(due);
    await setImmediate();
  }
  // A worker may check immediately or arm a short alarm to let the browser settle.
  async function catchUp() {
    await setImmediate();
    if (!state.requests) {
      const due = alarms.get(check)?.scheduledTime;
      assert.ok(due <= state.now + 60_000, "Overdue check postponed by more than a minute");
      state.now = Math.max(state.now, due);
      await wake();
    }
    assert.equal(state.requests, 1);
    assert.equal(data.lastAutoRun, state.now);
    assert.equal(alarms.get(check)?.scheduledTime, state.now + data.hours * hour);
  }
  await load();
  return { state, data, events, alarms, load, wake, catchUp };
}

test("only first install opens the extension's own setup tab with all stores off", async t => {
  const { state, data, events, alarms, load } = await profile(t, { enabled: [], lastRun: 0 }, { granted: false });
  await events.installed({ reason: "install" });
  const setup = { url: chrome.runtime.getURL("popup.html"), active: true };
  assert.deepEqual(state.opened, [setup]);
  assert.deepEqual(data.enabled, []);
  assert.equal(data.steamConsent, false);
  assert.ok(!data.epicConsent && !data.gogConsent && !data.partnerConsent && !data.target);
  assert.equal(alarms.size, 0);
  for (const reason of ["update", "chrome_update", "shared_module_update"]) {
    await events.installed({ reason });
  }
  await events.startup();
  await load();
  assert.deepEqual(state.opened, [setup]);
  assert.equal(state.requests, 0);
});

test("startup and reload restore the original deadline without delaying every restart", async t => {
  const { events, state, alarms, load } = await profile(t);
  const due = start + 4 * hour;
  await events.startup();
  assert.equal(alarms.get(check)?.scheduledTime, due);
  state.now += hour;
  await events.startup();
  assert.equal(alarms.get(check)?.scheduledTime, due);
  alarms.clear();
  state.now += hour;
  await load();
  await events.installed({ reason: "update" });
  assert.equal(alarms.get(check)?.scheduledTime, due);
  assert.equal(state.requests, 0);
});

for (const [label, event] of [["Browser startup", "startup"], ["Extension update", "installed"]]) {
  test(label + " catches up a missed check once and skips ineligible offers", async t => {
    const { state, data, events, catchUp, wake } = await profile(t, { lastRun: start - 18 * hour });
    await events[event]({ reason: "update" });
    await catchUp();
    assert.deepEqual(state.opened, [{ url: game.url, active: false }]);
    assert.deepEqual(state.clicks, ["get", "submit"]);
    assert.equal(data.results[0].status, "claimed");
    assert.equal(data.results[0].automatic, true);
    state.now += 6 * hour;
    await wake();
    assert.equal(state.requests, 2);
    assert.equal(state.opened.length, 1);
  });
}

test("a re-enabled extension can restore a missing alarm without a browser restart", async t => {
  const { state, events, alarms, load, catchUp } = await profile(t);
  await events.startup();
  alarms.clear();
  state.now += 7 * hour;
  await load();
  // Simulate the first popup read after re-enabling, with no startup or install event.
  const { id, getURL } = chrome.runtime;
  await new Promise(resolve => {
    const accepted = events.message({ type: "state" }, { id, url: getURL("popup.html") }, resolve);
    assert.equal(accepted, true);
  });
  await catchUp();
  assert.deepEqual(state.clicks, ["get", "submit"]);
});

test("startup and a missed alarm arriving together do not start two checks", async t => {
  const { state, events, wake, catchUp } = await profile(t);
  await events.startup();
  state.now += 8 * hour;
  await Promise.all([events.startup(), wake()]);
  await catchUp();
  assert.deepEqual(state.clicks, ["get", "submit"]);
});

test("wake from sleep processes a single alarm and retries a signed-out offer after sign-in", async t => {
  const { state, data, events, alarms, wake } = await profile(t, {}, { signedIn: false });
  await events.startup();
  state.now += 19 * hour;
  await wake();
  assert.equal(state.requests, 1);
  assert.equal(data.results[0].status, "review");
  assert.equal(data.results[0].attempted, false);
  assert.deepEqual(state.clicks, []);
  assert.equal(alarms.get(check)?.scheduledTime, state.now + 6 * hour);
  state.signedIn = true;
  state.now += 6 * hour;
  await wake();
  assert.equal(state.requests, 2);
  assert.equal(data.results[0].status, "claimed");
  assert.deepEqual(state.clicks, ["get", "submit"]);
});

for (const [label, settings, granted] of [
  ["manual only", { hours: 0 }, true],
  ["all stores disabled", { enabled: [] }, true],
  ["revoked site permission", {}, false],
]) {
  test(label + " blocks startup, reload and a stale alarm", async t => {
    const { state, events, alarms } = await profile(t, { lastRun: start - 12 * hour, ...settings }, { granted });
    await events.installed({ reason: "update" });
    await events.startup();
    await events.alarm({ name: check, scheduledTime: start - hour });
    await setImmediate();
    assert.equal(alarms.has(check), false);
    assert.equal(state.requests, 0);
    assert.deepEqual(state.opened, []);
  });
}
