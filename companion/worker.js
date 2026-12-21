import { stores, dashboard, epicProductURL, steamProductURL, queue, candidate } from "./catalog.js";
import { inspectSteam } from "./steam.js";
import { inspectPage } from "./page.js";
import { ownedGogPartner, claimGogPartner } from "./partner.js";
import { dashboardSync } from "./sync.js";
import { sources as pcSources, scanLibrary, libraryLocation } from "./library.js";
import { consoleSources, scanConsole } from "./consoles.js";
const sources = [...pcSources, ...consoleSources];
const alarm = "check-offers";
const storage = chrome.storage.local;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const defaults = {
  enabled: [],
  steamConsent: false,
  steamAlerts: false,
  steamCheck: null,
  epicConsent: false,
  gogConsent: false,
  partnerConsent: false,
  country: "US",
  hours: 6,
  nextOfferAt: 0,
  offerRetry: false,
  lastRun: 0,
  lastAutoRun: 0,
  results: [],
  target: null,
  library: { enabled: [], results: {}, running: false, lastRun: 0 },
  pending: [],
  issue: "",
};
const prefs = () => storage.get(defaults);
let running = false;
let progress = "";
const importAlarm = "library-import";
const daily = 24 * 60;
let importing = false;
let importingStore = "";
let deferredCheck = false;

function scheduleImports(library, target) {
  if (!target || !library.enabled.length) return chrome.alarms.clear(importAlarm);
  // One alarm per browser, independent of the free-offer cadence.
  return chrome.alarms.create(importAlarm, {
    when: Math.max(Date.now() + 60000, library.lastRun + daily * 60000),
    periodInMinutes: daily,
  });
}

async function releaseUnused(origins) {
  const s = await prefs();
  const retained = [...stores.filter(x=>s.enabled.includes(x.name) && (x.name !== "Steam" || s.steamConsent)),
    ...sources.filter(x=>s.library.enabled.includes(x.name))].flatMap(x=>x.origins);
  const unused = origins.filter(origin=>!retained.includes(origin));
  if (unused.length) await chrome.permissions.remove({origins:unused});
}

const steamPage = sources.find(x=>x.name === "Steam");
async function watchSteamReturn(enabled) {
  const id = "steam-library-ready";
  const scripting = chrome.scripting;
  if (!scripting?.getRegisteredContentScripts) return;
  const [script] = await scripting.getRegisteredContentScripts({ids:[id]});
  if (enabled && !script) {
    await scripting.registerContentScripts([{
      id, js:["steam-ready.js"], runAt:"document_idle",
      matches:["https://steamcommunity.com/my/games*", "https://steamcommunity.com/id/*/games*",
               "https://steamcommunity.com/profiles/*/games*"],
    }]);
  } else if (!enabled && script) await scripting.unregisterContentScripts({ids:[id]});
}

async function updateSources(names, previous) {
  const enabled = [];
  for (const source of sources) {
    if (names.includes(source.name) && await chrome.permissions.contains({origins:source.origins}))
      enabled.push(source.name);
  }
  const library = {
    enabled,
    lastRun: enabled.length ? previous.lastRun : 0,
    results: Object.fromEntries(Object.entries(previous.results).filter(([name])=>enabled.includes(name))),
    running: importing && !!enabled.length,
  };
  await storage.set({library});
  await scheduleImports(library,(await prefs()).target);
  await watchSteamReturn(enabled.includes("Steam")).catch(()=>{});
  return library;
}

async function importLibraries(onlyStore = "") {
  if (importing) return;
  if (running) {
    if (!onlyStore) await chrome.alarms.create(importAlarm,{delayInMinutes:5,periodInMinutes:daily});
    return;
  }
  importing = true;
  let target;
  try {
    const initial = await prefs();
    target = initial.target;
    if (!target || !initial.library.enabled.length) return;
    await storage.set({library:{...initial.library,running:true}});
    for (const source of sources) {
      if (onlyStore && source.name !== onlyStore) continue;
      const allowed = async () => {
        const s = await prefs();
        return s.target === target && s.library.enabled.includes(source.name) &&
          await chrome.permissions.contains({origins:source.origins});
      };
      if (!initial.library.enabled.includes(source.name) || !await allowed()) continue;
      importingStore = "Checking " + source.name + "…";
      const record = {count:0,added:0,status:"error"};
      try {
        const {games,status} = await (source.console ? scanConsole : scanLibrary)(source, allowed);
        if (!await allowed()) continue;
        record.count = games.length;
        record.status = status;
        if (games.length) {
          importingStore = "Saving games from " + source.name + "…";
          const result = await syncLibrary(games, target, allowed);
          record.added = result.added || 0;
          if (!result.ok) record.status = record.added ? "partial" : "error";
        }
      } catch { record.status = "error"; }
      if (!await allowed()) continue;
      const {library} = await prefs();
      library.results[source.name] = {...record,at:Date.now()};
      await storage.set({library});
    }
  } finally {
    const s = await prefs();
    if (target && target === s.target && s.library.enabled.length) {
      const library = {...s.library,running:false,lastRun:onlyStore ? s.library.lastRun : Date.now()};
      await storage.set({library});
      await scheduleImports(library,target);
    }
    importingStore = "";
    importing = false;
    if (deferredCheck) {
      deferredCheck = false;
      run();
    }
  }
}

async function snapshot() {
  const s = await prefs();
  const next = await chrome.alarms.get(alarm);
  return {
    steamConsent: s.steamConsent === true && s.enabled.includes("Steam"),
    steamCheck: s.steamCheck,
    epicConsent: s.epicConsent === true,
    gogConsent: s.gogConsent === true,
    partnerConsent: s.partnerConsent === true,
    country: s.country,
    hours: s.hours,
    lastRun: s.lastRun,
    lastAutoRun: s.lastAutoRun,
    results: s.results,
    issue: s.issue,
    sync: !!s.target,
    guest: s.target === "guest",
    library: { ...s.library, stores:sources, running:importing, progress:importingStore },
    running,
    progress,
    nextRun: next?.scheduledTime || null,
    stores: stores.map(store => ({
      ...store, enabled: s.enabled.includes(store.name),
      ...(store.name === "Steam" && !s.steamConsent && {mode:"review", origins:[]}),
    })),
  };
}
// A worker may be recreated between every two events. Never push a pending
// check back by a full interval just because the user reopened the browser.
let scheduling = Promise.resolve();
function schedule(mode = "restore") {
  const task = scheduling.then(async () => {
    const { hours, enabled, lastRun, nextOfferAt } = await storage.get({
      hours: defaults.hours, enabled: [], lastRun: 0, nextOfferAt: 0
    });
    const current = await chrome.alarms.get(alarm);
    if (!hours || !enabled.length) {
      if (current) await chrome.alarms.clear(alarm);
      if (nextOfferAt) await storage.set({ nextOfferAt: 0 });
      return;
    }
    const now = Date.now();
    const period = hours * 3600000;
    const pending = nextOfferAt || (lastRun ? lastRun + period : current?.scheduledTime);
    const due = mode === "reset" ? now + period
      : mode === "first" ? Math.min(pending || Infinity, now + 45000)
      : mode === "offline" ? now + 5 * 60000
      : pending || now + 45000;
    // Allow network and store permissions to settle on a fresh install.
    const when = due <= now ? now + 30000 : due;
    if (current?.periodInMinutes !== hours * 60 || current.scheduledTime !== when)
      await chrome.alarms.create(alarm, { when, periodInMinutes: hours * 60 });
    if (mode !== "restore" && nextOfferAt !== when) await storage.set({ nextOfferAt: when });
  });
  scheduling = task.catch(() => {});
  return task;
}
async function enabled(store, automatic = false) {
  const s = await prefs();
  return (
    (!automatic || !!s.hours) && (store.name !== "Steam" || s.steamConsent === true) && s.enabled.includes(store.name) &&
    (!store.origins.length || (await chrome.permissions.contains({ origins: store.origins })))
  );
}
async function reconcile() {
  const active = [];
  const state = await prefs();
  const steamAllowed = state.steamConsent === true && await enabled(stores.find(s=>s.name==="Steam"));
  for (const s of stores) {
    if (s.name === "Steam" && !steamAllowed) {
      if (state.enabled.includes("Steam") && (!state.steamConsent || state.steamAlerts)) active.push(s.name);
    } else if (await enabled(s)) active.push(s.name);
  }
  await storage.set({ enabled: active, steamConsent: steamAllowed });
  const {library,target} = await prefs();
  await updateSources(target ? library.enabled : [], library);

  await schedule();
}
async function syncLibrary(games, expected, allowed) {
  const url = dashboard + "#sync-claims";
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    for (let i = 0; i < 36; i++) {
      await pause(300);
      const current = await chrome.tabs.get(tab.id);
      if (current.active) break;
      if (current.url !== url || current.status !== "complete") continue;
      if (expected && (await prefs()).target !== expected) break;
      if (allowed && !await allowed()) break;
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: dashboardSync,
        args: [games, expected],
      });
      if (r?.result) return r.result;
      break;
    }
  } finally {
    await closeBackground(tab.id, url);
  }
  return { error: "Couldn’t reach the Dropdeck library." };
}
async function command(m) {
  const state = await prefs();
  if (["libraryAll","libraryToggle","libraryRun","libraryRetry"].includes(m.type)) {
    if (!state.target) return {error:"Turn on Sync games to Dropdeck first."};
    if (running || importing) return {error:"Wait for the current check to finish."};
    if (m.type === "libraryRetry") {
      if (!state.library.enabled.includes(m.store) || !sources.some(s=>s.name===m.store))
        return {error:"Enable this library before importing."};
      importLibraries(m.store);
    } else if (m.type === "libraryToggle") {
      const source = sources.find(x=>x.name === m.store);
      if (!source || typeof m.enabled !== "boolean") throw Error();
      const names = state.library.enabled.filter(n=>n!==m.store);
      if (m.enabled) {
        if (!await chrome.permissions.contains({origins:source.origins})) return {error:"Allow store access to import."};
        names.push(m.store);
      }
      await updateSources(names,state.library);
      if (!m.enabled) await releaseUnused(source.origins);
    } else {
      if (m.type === "libraryAll") {
        const origins = pcSources.flatMap(x=>x.origins);
        if (!await chrome.permissions.contains({origins})) return {error:"Allow store access to import."};
        await updateSources([...state.library.enabled, ...pcSources.map(x=>x.name)],state.library);
      } else if (!state.library.enabled.length) return {error:"Choose a library to import."};
      importLibraries();
    }
  } else if (m.type === "steamConsent" && typeof m.enabled === "boolean") {
    const {origins} = stores.find(s=>s.name==="Steam");
    if (m.enabled && !await chrome.permissions.contains({origins}))
      return {error:"Allow Steam Store access to enable auto-claim."};
    // Keep a previous alerts-only choice independent of permission to act.
    const steamAlerts = state.steamConsent ? state.steamAlerts : state.enabled.includes("Steam");
    const next = state.enabled.filter(name=>name!=="Steam");
    if (m.enabled || steamAlerts) next.push("Steam");
    await storage.set({steamConsent:m.enabled, steamAlerts, enabled:next, steamCheck:null});
    if (!m.enabled) await releaseUnused(origins);
    await schedule(m.enabled ? "first" : "restore");
  } else if (m.type === "steamCheck") {
    if (running || importing) return {error:"Wait for the current check to finish."};
    if (!await enabled(stores.find(s=>s.name==="Steam"))) return {error:"Enable Steam auto-claim first."};
    run(true, "", true);
  } else if (m.type === "toggle") {
    const store = stores.find((s) => s.name === m.store);
    if (!store || typeof m.enabled !== "boolean") throw Error();
    if (m.store === "Steam" && state.steamConsent) return {error:"Turn off Steam auto-claim first."};
    const origins = m.store === "Steam" ? [] : store.origins;
    const next = state.enabled.filter((n) => n !== store.name);
    if (m.enabled) {
      if (origins.length && !(await chrome.permissions.contains({ origins })))
        return { error: "Allow access to the store to enable auto-claim." };
      next.push(store.name);
    }
    const reset = !m.enabled && ["GOG","Prime Gaming"].includes(m.store);
    await storage.set({ enabled: next, ...(reset && {partnerConsent:false}) });
    if (!m.enabled && origins.length) await releaseUnused(origins);
    await schedule(m.enabled ? "first" : "restore");
  } else if (m.type === "epicConsent" && typeof m.enabled === "boolean") {
    await storage.set({ epicConsent:m.enabled });
  } else if (m.type === "gogConsent" && typeof m.enabled === "boolean") {
    await storage.set({ gogConsent: m.enabled });
  } else if (m.type === "partnerConsent" && typeof m.enabled === "boolean") {
    await storage.set({partnerConsent:m.enabled});
  } else if (m.type === "country" && /^[A-Z]{2}$/.test(m.country)) {
    await storage.set({ country: m.country });
  } else if (m.type === "schedule" && [0, 1, 6, 12, 24].includes(m.hours)) {
    await storage.set({ hours: m.hours });
    await schedule(state.hours ? "reset" : "first");
  } else if (m.type === "bindSteam") {
    if (running || importing || state.target !== "guest" || state.pending.length)
      return {error:"Finish pending syncs before changing the library."};
    const r = await syncLibrary(null,null);
    if (!/^\d{17}$/.test(r.target)) return {error:"Link Steam in Dropdeck’s account settings first."};
    const current = await prefs();
    if (current.target !== state.target || current.pending.length || running || importing)
      return {error:"Settings changed. Try again."};
    await storage.set({target:r.target,library:{...current.library,results:{},lastRun:0}});
    if (current.library.enabled.length) importLibraries();
  } else if (m.type === "sync") {
    const r = m.enabled ? await syncLibrary(null, null) : { target: null };
    if (r.error) return r;
    await storage.set({ target: r.target, pending: [] });
    if (state.target !== r.target) {
      await updateSources([],state.library);
      await releaseUnused(sources.filter(x=>state.library.enabled.includes(x.name)).flatMap(x=>x.origins));
    }
  } else if (m.type === "run") {
    if (m.retry) {
      if (!state.results.some(r=>r.url===m.retry && r.status==="review" && (!r.attempted || verifiable(r)))) return {error:"This offer is no longer eligible for a retry."};
      run(true, m.retry);
    } else run(true);
  }
  return snapshot();
}
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  // A Steam page may wake up a previously blocked read-only import. Always
  // request /my/games in a fresh background tab. Never use the sender's profile.
  if (m?.type === "steamLibraryReady" && sender.id === chrome.runtime.id &&
      sender.tab?.active && sender.frameId === 0 && libraryLocation(steamPage.url,sender.url) === "ok") {
    prefs().then(s=>{
      if (s.target && s.library.enabled.includes("Steam") && s.library.results.Steam?.status === "sign-in" &&
          !running && !importing) importLibraries("Steam");
    });
    return;
  }
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return;
  // The browser may close the popup while prompting for a host permission.
  // Keep that request and the corresponding action together in the worker.
  let request;
  if (m.type === "libraryAll" || (m.type === "libraryToggle" && m.enabled === true)) {
    const origins = (m.type === "libraryAll" ? pcSources : sources.filter(x=>x.name===m.store)).flatMap(x=>x.origins);
    if (origins.length && chrome.permissions.request) request = chrome.permissions.request({ origins });
  }
  if (m.type === "steamConsent" && m.enabled === true && chrome.permissions.request)
    request = chrome.permissions.request({origins:stores.find(s=>s.name==="Steam").origins});
  if (m.type === "toggle" && m.enabled === true && m.store !== "Steam" && chrome.permissions.request) {
    const origins = stores.find(s => s.name === m.store)?.origins;
    if (origins?.length) request = chrome.permissions.request({ origins });
  }
  Promise.resolve(request ?? true)
    .then(granted=>granted ? command(m) : {error:m.type === "steamConsent" ? "Steam access declined. Auto-claim remains off."
      : m.type === "toggle" ? "Site access declined. The store remains off." : "Site access declined. The library remains off."})
    .then(respond, () => respond({ error: "Couldn’t save this change. Try again." }));
  return true;
});

function epicLogin(url) {
  return /^https:\/\/(?:www\.epicgames\.com\/id\/login|store\.epicgames\.com\/login)\/?(?:\?|$)/.test(url);
}
const gogGiveaway = (url) =>
  url === "https://www.gog.com/#giveaway" || url === "https://www.gog.com/en/#giveaway";
const gogThanks = "https://www.gog.com/giveaway/thank-you";
async function storeConsent(store) {
  if (store === "Epic Games") return (await prefs()).epicConsent === true;
  if (store === "GOG") return (await prefs()).gogConsent === true;
  return false;
}
async function closeBackground(tabId, url) {
  try {
    const t = await chrome.tabs.get(tabId);
    if (
      !t.active &&
      (t.url === url ||
        (steamProductURL(url) && steamProductURL(t.url) === url) ||
        (url.startsWith("https://luna.amazon.com/claims/") && t.url === url + "/details") ||
        (url.startsWith("https://www.gog.com/") && (gogGiveaway(t.url) || t.url === gogThanks)) ||
        (epicProductURL(url) &&
          (epicProductURL(t.url) === url || epicLogin(t.url) ||
            /^https:\/\/(?:store|www)\.epicgames\.com\/(?:purchase|checkout)\//.test(t.url))))
    )
      await chrome.tabs.remove(tabId);
  } catch {
    /* User closed it. */
  }
}
const reasons = {
  login: "Sign in or check your membership on the store.",
  challenge: "The store needs a verification step.",
  consent: "Review the store’s terms or checkout options.",
  unclear: "Couldn’t verify one free game. Review the store page.",
  expired: "This offer ended during the check.",
  waiting: "The store didn’t confirm ownership. Check your library.",
};
function review(reason, attempted = false) {
  return { status: "review", reason, attempted };
}

async function save(game, outcome, target) {
  const current = await prefs();
  const row = { title: game.title, url: game.url, store: game.store, at: Date.now(), ...outcome };
  const changes = { results: [row, ...current.results.filter((item) => item.url !== row.url)].slice(0, 300) };
  if (target && target === current.target && ["owned", "claimed"].includes(outcome.status)) {
    const item = outcome.status === "owned" ? { ...game, owned: true } : game;
    changes.pending = [...current.pending.filter((g) => g.url !== game.url), item];
  }
  await storage.set(changes);
}
// In 1.2.1 "consent" after an attempted order means the post-submit screen
// appeared. Older entries without an actual click must never count as a claim.
function verifiable(row) {
  if (row?.store === "Steam")
    return row.status === "review" && row.attempted === true && row.dispatched === true &&
      Date.now() - row.at < 24 * 3600000;
  if (["IndieGala", "Prime Gaming", "GOG"].includes(row?.store))
    return row.status === "review" && row.attempted === true && Date.now() - row.at < 24 * 3600000;
  return row?.store === "Epic Games" && row.status === "review" && row.attempted === true &&
    (row.dispatched === true || (row.dispatched == null && row.reason === reasons.consent)) &&
    Date.now() - row.at < 30 * 60000;
}

// A fresh product view can show In Library before the checkout frame updates.
// No click argument is passed, and no store action is ever dispatched in this tab.
async function confirmOwnership(game, store, previous) {
  progress = "Verifying library · " + game.title;
  if (!await enabled(store)) return previous;
  const epic = game.store === "Epic Games";
  const gog = game.store === "GOG";
  const url = gog ? "https://www.gog.com/en/#giveaway" : game.url;
  const tab = await chrome.tabs.create({url, active:false});
  try {
    for (let poll=0; poll<28; poll++) {
      await pause(1100);
      const current=await chrome.tabs.get(tab.id);
      if (current.active || !await enabled(store)) return previous;
      if (!current.url || current.url === "about:blank") continue;
      if ((epic ? epicProductURL(current.url) : game.store === "Steam" ? steamProductURL(current.url) : current.url) !== url) return previous;
      const [proof]=await chrome.scripting.executeScript({
        target:{tabId:tab.id}, func:game.store === "Steam" ? inspectSteam : inspectPage, args:[game,gog ? "submitted" : "start"], injectImmediately:true,
      });
      if (proof?.result==="owned" || proof?.result==="confirmed") return {status:"claimed",attempted:true,dispatched:true};
      if (["challenge", "consent", "expired"].includes(proof?.result)) break;
      if (poll>=8 && (!epic || ["login","get"].includes(proof?.result))) break;
    }
  } catch {
    // Preserve the original uncertain order and never replay it.
  } finally {
    await closeBackground(tab.id,url);
  }
  return previous;
}

async function claim(game, store, automatic) {
  let dispatched = false;
  const outcome = await attemptClaim(game, store, () => { dispatched = true; }, automatic);
  if (outcome.status === "review" && dispatched) {
    return confirmOwnership(game, store, {...outcome,dispatched:true});
  }
  return outcome;
}
async function attemptClaim(game, store, onSubmit, automatic) {
  if (!(await enabled(store, automatic))) return review("Store access is off.");
  const { id: tabId } = await chrome.tabs.create({ url: game.url, active: false });
  let stage = "start",
    attempted = false;
  const epic = game.store === "Epic Games";
  const steam = game.store === "Steam";
  const inspect = steam ? inspectSteam : inspectPage;
  let deadline = Date.now() + (epic ? 65000 : 22000);
  let detail = "The store page didn’t finish loading.";
  let unclearCount = 0;
  let continued = false;
  progress = "Opening " + game.title;
  let loginPolls = 0;
  try {
    while (Date.now() < deadline) {
      await pause(850);
      const tab = await chrome.tabs.get(tabId);
      if (tab.active) return review("You took over the store tab.", attempted);
      if (!tab.url || tab.url === "about:blank" || (tab.status === "loading" && !epic)) continue;
      const here = new URL(tab.url);
      if (game.store === "Epic Games" && epicLogin(tab.url)) return review(reasons.login, attempted);
      const sameProduct =
        steam ? steamProductURL(tab.url) === game.url
          : epic ? epicProductURL(tab.url) === game.url
          : (here.origin + here.pathname).replace(/\/$/, "") === game.url.replace(/\/$/, "");
      const checkout =
        game.store === "Epic Games" &&
        stage !== "start" &&
        /^https:\/\/(?:store|www)\.epicgames\.com\/(?:[a-zA-Z-]+\/)?(?:purchase|checkout)(?:\/|$)/.test(
          tab.url,
        );
      const giveaway = game.store === "GOG" && stage !== "start" &&
        (gogGiveaway(tab.url) || (stage === "submitted" && tab.url === gogThanks));
      const primeReceipt = game.store === "Prime Gaming" && stage === "submitted" && tab.url === game.url + "/details";
      if (!sameProduct && !checkout && !giveaway && !primeReceipt)
        return review("The store redirected to another page. Check your sign-in.", attempted);
      const frames = await chrome.scripting.executeScript({
        injectImmediately: true,
        target: { tabId, allFrames: game.store === "Epic Games" && stage !== "start" },
        func: inspect,
        args: [game, stage, "", await storeConsent(game.store)],
      });
      const signals = frames.map((f) => f.result);
      if (!attempted) {
        detail = stage === "checkout" && game.store === "GOG" ? "GOG didn’t show the matching giveaway." : stage === "checkout"
          ? signals.includes("checkoutWaiting") ? "Checkout opened without a recognized free order." : "Epic didn’t finish opening checkout."
          : "The store didn’t show an eligible claim button.";
        if (signals.includes("ignore") && signals.length === 1) detail = "The product page changed.";
        if (signals.includes("unclear")) detail = reasons.unclear;
        progress = (stage === "checkout" ? "Checking checkout · " : "Checking offer · ") + game.title;
      }
      if (stage === "submitted" && (signals.includes("confirmed") || signals.includes("owned")))
        return { status: "claimed", attempted: true };
      if ((steam || game.store === "IndieGala") && stage === "submitted" && Date.now() + 18000 > deadline)
        return review(reasons.waiting, true);
      if (epic && stage === "submitted" && signals.includes("verifyLibrary"))
        return review(reasons.waiting,true);
      if (signals.includes("owned")) return { status: "owned" };
      const hold = signals.find((s) => Object.hasOwn(reasons, s));
      if ((epic || steam) && hold === "login" && stage === "start") {
        if (++loginPolls < 3) continue;
      } else loginPolls = 0;
      unclearCount = hold === "unclear" ? unclearCount + 1 : 0;
      if (hold && (hold !== "unclear" || unclearCount >= 4 || Date.now() + 3500 >= deadline))
        return review(reasons[hold], attempted);
      if (hold || stage === "submitted") continue;
      const actions = frames.filter((f) => ["get", "submit", "compatibility"].includes(f.result));
      if (!actions.length) continue;
      if (actions.length !== 1) return review(reasons.unclear, attempted);
      const { documentId, result: verb } = actions[0];
      if (verb === "compatibility" && (continued || !epic || stage !== "checkout")) continue;
      if (!documentId || !(await enabled(store, automatic))) return review("Check stopped.", attempted);
      // Persist the attempt before dispatch so a worker restart cannot repeat an uncertain order.
      attempted = verb === "submit";
      if (attempted) await save(game, review(reasons.waiting, true));
      const current = await chrome.tabs.get(tabId);
      if (current.active || ((epic || steam || game.store === "GOG") && current.url !== tab.url) || !(await enabled(store, automatic)))
        return review("Check stopped before submitting.");
      const [result] = await chrome.scripting.executeScript({
        target: { tabId, documentIds: [documentId] },
        func: inspect,
        args: [game, stage, verb, await storeConsent(game.store)],
      });
      // A second inspection may explicitly decline to click. Missing responses are
      // still uncertain submissions and must never be replayed.
      if (steam && result?.result === "owned") return {status:"owned"};
      if (steam && ["login", "challenge", "consent", "expired", "unclear", "ignore", "wait"].includes(result?.result))
        return review(reasons[result.result] || reasons.unclear);
      if (result?.result !== verb) return review("The offer changed. Check the store.", attempted);
      if (verb === "compatibility") {
        continued = true;
        deadline = Date.now() + 65000;
        continue;
      }
      if (verb === "submit") {
        onSubmit();
        if (steam) await save(game, {...review(reasons.waiting, true), dispatched:true, automatic});
      }
      stage = verb === "get" ? "checkout" : "submitted";
      progress = (attempted ? "Confirming · " : "Opening checkout · ") + game.title;
      deadline = Date.now() + (epic && !attempted ? 65000 : 24000);
    }
    return review(attempted ? reasons.waiting : detail, attempted);
  } catch {
    return review(
      attempted ? reasons.waiting : "Couldn't check this tab. Try the store directly.",
      attempted,
    );
  } finally {
    await closeBackground(tabId, game.url);
  }
}

async function notify(title, message) {
  try {
    await chrome.notifications.create({ type: "basic", iconUrl: "icon128.png", title, message });
  } catch {}
}
// Older versions stored only title, URL and store for games already in the library.
// Restore metadata from an exact validated match, without revisiting or claiming that game.
async function includePrevious(games, target) {
  const { target: current, enabled, results, pending } = await prefs();
  if (!target || current !== target) return;
  const previous = results.filter((row) =>
    ["owned", "claimed"].includes(row.status) && !row.synced && enabled.includes(row.store));
  if (!previous.length) return;
  const products = new Map();
  for (const raw of games) {
    const item = candidate(raw);
    if (item && !item.reason) products.set(item.game.url, item.game);
  }
  const added = [];
  for (const row of previous) {
    const item = products.get(epicProductURL(row.url) || row.url);
    if (!item || item.store !== row.store || item.title !== row.title ||
        pending.some((g) => g.url === item.url)) continue;
    added.push(row.status === "owned" ? { ...item, owned: true } : item);
    products.delete(item.url);
  }
  if (added.length) await storage.set({ pending: [...pending, ...added] });
}
async function syncPending() {
  const { pending, target } = await prefs();
  if (!target || !pending.length) return;
  const sync = await syncLibrary(pending.length === 1 ? pending[0] : pending, target).catch(() => ({
    error: "Sync will retry on the next check.",
  }));
  const latest = await prefs();
  if (latest.target !== target) return;
  // Only drop acknowledged titles. A failed Steam POST can leave earlier writes committed.
  const done = new Set(sync.completed || []);
  const batch = new Map(pending.map((game, index) =>
    [game.url, { game, synced: sync.ok === true || done.has(index) }]));
  const results = latest.results.map((row) => {
    const entry = batch.get(epicProductURL(row.url) || row.url);
    if (!entry || row.store !== entry.game.store ||
        row.status !== (entry.game.owned ? "owned" : "claimed")) return row;
    const reason = entry.synced ? "Saved to your library" : sync.error || "Check library sync.";
    return { ...row, synced: entry.synced, reason };
  });
  await storage.set({
    results,
    pending: latest.pending.filter((game) => {
      const entry = batch.get(game.url);
      return !entry?.synced || entry.game.id !== game.id;
    }),
  });
}
async function partnerAllowed() {
  if (!(await prefs()).partnerConsent) return false;
  for (const name of ["Prime Gaming","GOG"])
    if (!await enabled(stores.find(store => store.name === name))) return false;
  return true;
}
async function run(manual = false, retry = "", steamOnly = false) {
  if (importing) {
    if (!manual) deferredCheck = true;
    return;
  }
  if (running) return;
  running = true;
  let fetching = false;
  let attention = 0,
    fresh = 0;
  try {
    const s = await prefs();
    if (!manual && !s.hours) return;
    if (!s.enabled.length) return;
    if (!steamOnly) await storage.set({ issue: "" });
    await chrome.action.setBadgeText({ text: "…" });
    if (!steamOnly) await syncPending();
    fetching = true;
    const feed = await fetch(dashboard + "api/free?cc=" + s.country, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(24000),
      cache: "no-store",
    });
    if (!feed.ok) throw Error();
    const { games, sources } = await feed.json();
    if (!Array.isArray(games)) throw Error();
    fetching = false;
    const selected = steamOnly ? s.enabled.filter(name=>name==="Steam") : s.enabled;
    if (!steamOnly && !retry && s.target) await includePrevious(games, s.target);
    const list = queue(games, selected, s.results, manual).filter(item => !retry || item.game.url === retry);
    // Reconcile recent uncertain submissions without clicking or submitting again.
    if (manual || (s.steamConsent && selected.includes("Steam"))) {
      const pending = s.results.filter(r => (manual || r.store === "Steam") &&
        selected.includes(r.store) && (!retry || r.url === retry) && verifiable(r));
      if (pending.length) {
        const valid = games.map(g => candidate(g)).filter(c => c && (!c.reason || c.game.url.includes("-gog/dp/")));
        for (const row of pending) {
          const match = valid.find(c => c.game.url === row.url && c.game.title === row.title &&
            c.game.store === row.store && s.enabled.includes(row.store));
          if (match) list.push({ ...match, verifyOnly:row });
        }
      }
    }
    if (retry && !list.length) {
      await storage.set({issue:"Offer no longer listed. Check the store."});
      await chrome.action.setBadgeText({text:"!"});
      return;
    }
    const signedOut = new Set();
    const partnerAccess = async () => (manual || !!(await prefs()).hours) && await partnerAllowed();
    for (const { game, reason: initialReason, verifyOnly } of list) {
      if (!manual && !(await prefs()).hours) break;
      const store = stores.find((s) => s.name === game.store);
      const steamAlert = game.store === "Steam" && !s.steamConsent;
      if (steamAlert) {
        if (verifyOnly || !(await prefs()).enabled.includes("Steam")) continue;
      } else if (!await enabled(store)) continue;
      const reason = steamAlert ? "Open Steam to claim this game." : initialReason;
      const gogTitle = reason && await ownedGogPartner(game, enabled);
      if (gogTitle) game.title = gogTitle;
      const partner = game.store === "Prime Gaming" && game.url.includes("-gog/dp/");
      let partnerResult;
      if (partner && !verifyOnly && !gogTitle && await partnerAccess()) {
        progress = "Checking GOG delivery · " + game.title;
        partnerResult = await claimGogPartner(game, partnerAccess, outcome => save(game, outcome));
      }
      const result = gogTitle ? { status: "owned", reason: "Already in your GOG library." } :
        partner ? partnerResult || review(reason) :
        verifyOnly ? await confirmOwnership(game,store,verifyOnly) :
        reason ? review(reason) : signedOut.has(game.store) ? review(reasons.login) : await claim(game, store, !manual);
      if (verifyOnly && result.status === "review") continue;
      // A later ownership check must preserve how the original submission started.
      if (result.attempted && (result.status === "claimed" || result.dispatched)) {
        result.dispatched = true;
        result.automatic = verifyOnly ? verifyOnly.automatic === true : !manual;
      }
      if (result.status === "review" && result.reason === reasons.login && !result.attempted &&
          ["Epic Games","IndieGala","Steam"].includes(game.store)) signedOut.add(game.store);
      if (result.status === "review" && result.reason === reasons.login) result.login = true;
      await save(game, result, s.target);
      if (result.status === "claimed") {
        await notify("Claimed on " + game.store, game.title + " is in your library.");
      } else if (result.status === "review") {
        attention++;
        if (!s.results.some((r) => r.url === game.url)) fresh++;
      }
    }
    if (!steamOnly || list.length) await syncPending();
    if (fresh)
      await notify(
        "Free games to review",
        fresh +
          (fresh === 1 ? " new game needs" : " new games need") +
          " your input. Open Dropdeck → Activity.",
      );
    // A free-to-play or unrelated storefront outage must not mark a successful
    // giveaway check incomplete. Prime and alerts use aggregate feeds.
    const missing = sources?.find(x => !x.ok && (!x.name || selected.includes(x.name) ||
      (x.name === "LootScraper" && selected.includes("Prime Gaming")) ||
      (x.name === "GamerPower" && selected.some(name => ["itch.io", "STOVE"].includes(name)))));
    const retryFeed = !!missing && !manual && !s.offerRetry;
    const issue = missing ? "Feed unavailable" + (retryFeed ? ". Retrying in 5 min." : ". See Activity.") : "";
    if (!retry && selected.includes("Steam") && s.steamConsent && (await prefs()).steamConsent) {
      const available = sources?.some(x=>x.name==="Steam" && x.ok);
      const found = new Set(games.filter(g=>g?.store === "Steam" && g.steamKeep === true)
        .map(g=>candidate(g)?.game).filter(g=>g?.steamKeep).map(g=>g.url)).size;
      const message = found ? found + (found === 1 ? " eligible game" : " eligible games") + " · See Activity"
        : available ? "No qualifying giveaways" : "Steam feed unavailable";
      await storage.set({steamCheck:{at:Date.now(), message, empty:available === true && found === 0}});
    }
    if (!steamOnly) {
      const finished = Date.now();
      await storage.set({ ...(!retry && {lastRun:finished}), ...(!manual && {lastAutoRun:finished, offerRetry:retryFeed}), issue });
      if (!manual) await schedule(retryFeed ? "offline" : "reset");
    }
    const activeURLs = new Set(games.map(g => candidate(g)?.game.url).filter(Boolean));
    attention = (await prefs()).results.filter(r => r.status === "review" &&
      activeURLs.has(r.url) && s.enabled.includes(r.store)).length;
    await chrome.action.setBadgeText({ text: attention ? String(attention) : "" });
  } catch {
    if (steamOnly) await storage.set({steamCheck:{at:Date.now(), message:"Steam check interrupted"}});
    else {
      // A wake-up can beat Wi-Fi reconnecting. Allow one early retry of the
      // public feed, then return to the chosen interval if it is still down.
      const retryFeed = !manual && fetching && !(await storage.get({offerRetry:false})).offerRetry;
      await storage.set({
        issue: retryFeed ? "Feed unavailable. Retrying in 5 min." : "Check interrupted. Try again from the companion.",
        ...(!manual && {offerRetry:retryFeed}),
      });
      if (!manual) await schedule(retryFeed ? "offline" : "reset");
    }
    await chrome.action.setBadgeText({ text: "!" });
  } finally {
    progress = "";
    running = false;
  }
}
chrome.runtime.onInstalled.addListener(async details => {
  // Drop obsolete preferences and any queued delivery data from older installations.
  await storage.remove(["mailDevice", "mailEnabled", "receiptPaired", "receiptTestSentAt", "testAt", "unsent"]);
  const { results } = await prefs();
  const saved = (r) => r.status === "claimed" &&
    (r.reason === "Saved to your library" || r.reason?.startsWith("Synced · "));
  if (results.some(saved)) {
    await storage.set({ results: results.map((r) =>
      saved(r) ? { ...r, reason: "Saved to your library", synced: true } : r) });
  }
  await reconcile();
  // Reuse the trusted settings page so a first-time user can switch to a
  // store sign-in tab and come back without having to find the toolbar icon.
  if (details?.reason === "install") {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("popup.html"), active: true });
    } catch {
      // If the browser can't open a tab, the toolbar action is still available.
    }
  }
});
chrome.permissions.onRemoved.addListener(reconcile);
chrome.runtime.onStartup.addListener(async () => {
  await reconcile();
  const s = await prefs();
  if (s.hours && s.enabled.length && Date.now() >= (s.nextOfferAt || s.lastRun + s.hours * 3600000)) run();
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === alarm) run();
  if (a.name === importAlarm) importLibraries();
});
// Re-enabling an extension may clear its alarms without a startup event.
// Check once per worker wake, including a first visit to the popup.
schedule().catch(() => {});
