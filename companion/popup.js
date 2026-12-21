const $ = (selector) => document.querySelector(selector);
const schedule = $("#schedule");
const region = $("#country");
const run = $("#check");
const sync = $("#sync");
let surface = "popup";
// Only a full tab has a current tab ID. The toolbar keeps its compact layout.
chrome.tabs.getCurrent().then(tab => {
  if (tab?.id == null) return;
  surface = "tab";
  document.documentElement.classList.add("setupTab");
  document.title = "Set up Dropdeck";
}).catch(() => {});
$("#closeSetup").addEventListener("click", () => window.close());
const countries =
  "US GB CA AU DE FR ES IT NL IN BR MX AR JP KR TR PL PT SE NO DK FI IE NZ ZA CH BE AT CZ GR HU RO UA SA AE ID MY PH SG TH VN TW HK CL CO PE IL PK";
const names = new Intl.DisplayNames("en", { type: "region" });
for (const cc of countries.split(" ").sort((a, b) => names.of(a).localeCompare(names.of(b)))) {
  region.add(new Option(names.of(cc), cc));
}

for (const tab of ["stores", "library", "activity", "settings"]) {
  $("#" + tab + "Tab").addEventListener("click", () => {
    for (const button of document.querySelectorAll("nav button")) {
      const id = button.getAttribute("aria-controls");
      button.setAttribute("aria-pressed", String(id === tab));
      $("#" + id).hidden = id !== tab;
    }
    $("main").scrollTop = 0;
  });
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function time(ms) {
  const date = new Date(ms);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString([], {
    ...(!today && { month: "short", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

const labels = { claimed: "Claimed", owned: "Already owned", review: "Review", failed: "Failed" };
function resultRow(result) {
  const { title, store, status, url, at, reason } = result;
  const li = el("li");
  const link = URL.canParse(url) ? new URL(url) : null;
  const safe = link?.protocol === "https:" && !link.username && !link.password;
  const entry = el(safe ? "a" : "div", "", "entry");
  if (safe) {
    entry.href = link.href;
    entry.target = "_blank";
    entry.rel = "noopener noreferrer";
  }
  const top = el("div", "", "line");
  top.append(el("strong", title), el("span", labels[status], status));
  entry.append(top, el("small", store + " · " + time(at)));
  if (result.automatic && result.dispatched && status === "claimed")
    entry.append(el("p", "Auto-claimed · " + store + " confirmed ownership"));
  if (reason) entry.append(el("p", reason));
  li.append(entry);
  const verify = result.attempted && (store === "Epic Games" ? Date.now() - at < 30 * 60000 &&
    (result.dispatched || reason === "Review the store’s terms or checkout options.") :
    Date.now() - at < 24 * 3600000 && (["GOG", "IndieGala", "Prime Gaming"].includes(store) || (store === "Steam" && result.dispatched)));
  if (result.status === "review" && (verify || !result.attempted) && state.stores.some(s=>s.enabled && s.mode==="auto" && s.name===store)) {
    const retry = el("button", verify ? "Verify ownership" : "Check again", "checkOne");
    retry.setAttribute("aria-label",verify ? "Verify ownership of "+title : "Check " + title + " again");
    retry.addEventListener("click",()=>update({type:"run",retry:url}));
    retry.disabled = saving || state.running || Boolean(state.library?.running);
    li.append(retry);
  }
  return li;
}

let state;
let saving = false;
let poll;
let historyKey;
const switches = new Map();
const signIn = {
  "Epic Games": "https://store.epicgames.com/en-US/",
  "GOG": "https://www.gog.com/en/account",
  "IndieGala": "https://www.indiegala.com/library",
  "Prime Gaming": "https://luna.amazon.com/claims",
  "Steam": "https://store.steampowered.com/login/",
};
const approvals = {
  "Epic Games": ["Checkout", "epicConsent"],
  "GOG": ["Marketing", "gogConsent"],
  "Prime Gaming": ["Codes", "partnerConsent"],
};

function openSetting(control) {
  $("#settingsTab").click();
  control.focus();
  control.scrollIntoView({ block: "center" });
}

function addStoreLinks(row, name) {
  if (approvals[name]) {
    const [label, id] = approvals[name];
    const action = el("button", label, "approval");
    action.setAttribute("aria-label", name + " " + label.toLowerCase() + " options");
    action.setAttribute("aria-controls", "settings");
    action.addEventListener("click", () => openSetting($("#" + id)));
    row.append(action);
  }
  const link = el("a", "Sign in ↗");
  link.href = signIn[name];
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  link.setAttribute("aria-label", "Sign in to " + name);
  row.append(link);
}
addStoreLinks($("#steamConsent").parentElement, "Steam");
$("#frequency").addEventListener("click", () => openSetting(schedule));

const libraryRows = new Map();
const libraryNames = {
  "Epic Games": "Epic order history",
  IndieGala: "IndieGala",
  "Prime Gaming": "Prime delivered games",
};
const importLabels = {
  synced: "Synced", partial: "Partial", "sign-in": "Sign in required",
  review: "Review needed", error: "Import failed",
};

function libraryRow(store) {
  const row = el("div", "", "libraryRow");
  const button = el("button", "", "store");
  const label = el("span", libraryNames[store.name] || store.name);
  const detail = el("small");
  label.append(detail);
  button.setAttribute("role", "switch");
  button.setAttribute("aria-label", "Daily import from " + store.name);
  button.append(label, el("i"));
  button.addEventListener("click", () => {
    const enabled = !state.library.enabled.includes(store.name);
    update({ type: "libraryToggle", store: store.name, enabled });
  });
  row.append(button);
  const link = el("a", "Sign in ↗");
  const url = URL.canParse(store.url) ? new URL(store.url) : null;
  if (url?.protocol === "https:" && !url.username && !url.password) {
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", "Sign in to " + store.name);
    row.append(link);
  }
  const retry = el("button", "Retry", "retryImport");
  retry.setAttribute("aria-label", "Retry " + store.name + " import");
  retry.addEventListener("click", () => update({type:"libraryRetry",store:store.name}));
  row.append(retry);
  $("#libraryStores").append(row);
  return { button, detail, link, retry };
}

function renderLibrary() {
  const { library } = state;
  $("#libraryTab").hidden = !library;
  if (!library) return;
  const disabled = saving || !state.sync || state.running || library.running;
  $("#librarySettings").hidden = Boolean(state.sync);
  $("#bindLibrary").hidden = !state.guest;
  $("#bindLibrary").disabled = disabled;
  $("#lastImport").textContent = library.lastRun ? "Last import · " + time(library.lastRun) : "";
  for (const store of library.stores) {
    const row = libraryRows.get(store.name) || libraryRow(store);
    libraryRows.set(store.name, row);
    const { button, detail, link, retry } = row;
    const enabled = library.enabled.includes(store.name);
    button.disabled = disabled;
    button.setAttribute("aria-checked", String(enabled));
    const result = library.results[store.name];
    link.hidden = result?.status !== "sign-in";
    retry.hidden = !enabled || !["review","error"].includes(result?.status);
    retry.disabled = disabled;
    detail.hidden = !result;
    if (result) {
      detail.dataset.status = result.status;
      detail.title = time(result.at);
      const counts = result.count || ["synced", "partial"].includes(result.status)
        ? " · " + result.count + " found · " + result.added + " added" : "";
      const period = store.name === "Xbox" ? "Past 7 years" : store.name === "Nintendo" ? "Past 2 years" : "";
      detail.textContent = (period && result.status === "partial" ? period : importLabels[result.status]) + counts;
    }
  }
  const button = $("#libraryRun");
  button.disabled = disabled || !library.stores.length;
  button.setAttribute("aria-busy", String(library.running));
  button.textContent = library.running ? "Importing…" :
    library.enabled.length ? "Import libraries" : "Enable PC stores and import";
  $("#libraryProgress").textContent = library.running ? library.progress || "Checking libraries…" : "";
}

function render() {
  const { stores, hours, country, running, lastRun, nextRun, results } = state;
  const enabled = stores.filter((s) => s.enabled).length;
  $("#status").textContent = running
    ? "Checking stores…"
    : !enabled
      ? "Choose your stores"
      : state.issue
        ? "Check incomplete"
        : lastRun
          ? "Checked " + time(lastRun)
          : "Ready to check";
  $("#next").textContent = !enabled
    ? "All checks are off"
    : running
      ? state.progress || "You can close this " + surface
      : state.issue ||
        (!hours
          ? "Manual checks only"
          : nextRun
            ? "Next check · " + time(nextRun)
            : "Browser must be running");
  const importing = Boolean(state.library?.running);
  renderLibrary();
  if (importing) {
    $("#status").textContent = "Importing libraries…";
    $("#next").textContent = state.library.progress || "You can close this " + surface;
  }
  run.disabled = saving || running || importing || !enabled;
  $("#retry").disabled = importing;
  run.setAttribute("aria-busy", String(running));
  $("#check span").textContent = running ? "Checking…" : "Check now";
  schedule.value = String(hours);
  const frequency = $("#frequency");
  frequency.disabled = saving;
  frequency.textContent = schedule.selectedOptions[0].text + " ›";
  frequency.setAttribute("aria-label", "Change check frequency, " + schedule.selectedOptions[0].text);
  $("#setup").textContent = !hours
    ? "Automatic checks are off. Choose a frequency above or use Check now for your selected stores."
    : stores.some(s => s.enabled && s.mode === "auto")
      ? "Keep this browser running and your stores signed in. You can close this " + surface + " and the dashboard."
      : "Sign in to a store, turn it on here and allow site access. Keep this browser running for automatic checks.";
  $("#scheduleInfo").textContent = hours
    ? "Keep this browser running and your stores signed in. Missed checks resume when you reopen it."
    : "Manual only pauses automatic claims and alerts. Choose an interval to resume them.";
  $("#next").title = $("#next").textContent;
  region.value = country;
  sync.setAttribute("aria-checked", String(Boolean(state.sync)));
  $("#epicSettings").hidden = !stores.some((s) => s.name === "Epic Games" && s.enabled);
  $("#epicConsent").setAttribute("aria-checked", String(state.epicConsent === true));
  $("#epicConsent").disabled = saving;
  $("#gogSettings").hidden = !stores.some((s) => s.name === "GOG" && s.enabled);
  $("#gogConsent").setAttribute("aria-checked", String(state.gogConsent === true));
  $("#gogConsent").disabled = saving;
  $("#partnerSettings").hidden = !["GOG","Prime Gaming"].every(name =>
    stores.some(store => store.name === name && store.enabled));
  $("#partnerConsent").setAttribute("aria-checked", String(state.partnerConsent === true));
  $("#partnerConsent").disabled = saving;
  schedule.disabled = region.disabled = saving;
  sync.disabled = saving || importing;

  $("#steamConsent").setAttribute("aria-checked", String(state.steamConsent));
  $("#steamConsent").disabled = saving;
  $("#steamStatus").hidden = !state.steamConsent;
  $("#steamCheck").disabled = saving || running || importing;
  $("#steamResult").textContent = running ? "Checking…" : state.steamCheck
    ? state.steamCheck.message + " · " + time(state.steamCheck.at)
    : "Ready for the next giveaway";
  for (const store of stores) {
    if (store.name === "Steam" && state.steamConsent) {
      switches.get(store.name)?.remove();
      switches.delete(store.name);
      continue;
    }
    let button = switches.get(store.name);
    if (!button) {
      button = el("button", store.name, "store");
      button.setAttribute("role", "switch");
      button.setAttribute("aria-label", store.name + (store.mode === "auto" ? " auto-claim" : " alerts"));
      button.append(el("i"));
      button.addEventListener("click", () => toggle(store.name));
      switches.set(store.name, button);
      const group = store.mode === "auto" ? $("#auto") : $("#review");
      group.hidden = false;
      if (store.mode === "auto" && signIn[store.name]) {
        const row = el("div", "", "claimRow");
        const label = el("label", store.name);
        button.id = "claim-" + store.name.replaceAll(" ", "-");
        button.replaceChildren(el("i"));
        label.htmlFor = button.id;
        row.append(label, button);
        addStoreLinks(row, store.name);
        group.querySelector(".rows").append(row);
      } else group.querySelector(".rows").append(button);
    }
    button.setAttribute("aria-checked", String(store.enabled));
    button.disabled = saving;
    const approval = button.parentElement.querySelector(".approval");
    if (approval) {
      approval.hidden = !store.enabled || (store.name === "Prime Gaming" && $("#partnerSettings").hidden);
      approval.disabled = saving;
    }
  }

  $("#autoTime").hidden = !state.lastAutoRun;
  if (state.lastAutoRun) {
    const when = new Date(state.lastAutoRun).toISOString();
    $("#autoTime").textContent = "Last automatic check · " + when.slice(0, 10) + " " + when.slice(11, 16) + " UTC";
  }
  // Activity actions depend on the stores that can claim. Switching Steam
  // between alerts and auto-claim can leave the enabled count unchanged.
  const autoStores = stores.filter(s => s.enabled && s.mode === "auto").map(s => s.name);
  const key = JSON.stringify([results, running, importing, autoStores, saving]);
  if (key !== historyKey) {
    $("#empty").hidden = Boolean(results.length);
    $("#activity ul").replaceChildren(...results.map(resultRow));
    historyKey = key;
  }
  $("#empty").textContent = running
    ? "Checking for games…"
    : lastRun
      ? "No results to show yet."
      : "Your checks will appear here.";
  clearTimeout(poll);
  if (!document.hidden && (running || importing)) poll = setTimeout(refresh, 1600);
}

function error(message) {
  $(".error span").textContent = message;
  $(".error").hidden = !message;
  if (!state) $("#status").textContent = "Unable to load stores";
}

let request = 0;
async function send(message) {
  const id = ++request;
  try {
    const reply = await chrome.runtime.sendMessage(message);
    if (id !== request) return;
    if (reply?.error) return error(reply.error);
    if (!reply?.stores) throw new Error();
    state = reply;
  } catch {
    if (id === request) error("Couldn’t reach the companion. Try refreshing.");
  }
}

async function refresh() {
  if (saving) return;
  await send({ type: "state" });
  if (state) render();
}

async function update(message) {
  if (saving) return;
  saving = true;
  error("");
  clearTimeout(poll);
  renderLibrary();
  if (message.type.startsWith("library")) run.disabled = true;
  if (message.type === "run") {
    run.disabled = true;
    run.setAttribute("aria-busy", "true");
    $("#check span").textContent = "Checking…";
  }
  try {
    // Send during the click. The worker can finish a permission grant even if Brave closes this popup.
    await send(message);
  } finally {
    saving = false;
    render();
  }
}

function toggle(name) {
  const store = state.stores.find((s) => s.name === name);
  const enabled = !store.enabled;
  update({ type: "toggle", store: name, enabled });
}

schedule.addEventListener("change", () => update({ type: "schedule", hours: Number(schedule.value) }));
region.addEventListener("change", () => update({ type: "country", country: region.value }));
sync.addEventListener("click", () => update({ type: "sync", enabled: !state.sync }));
$("#librarySettings").addEventListener("click", () => {
  $("#settingsTab").click();
  sync.focus();
});
$("#bindLibrary").addEventListener("click", () => update({ type:"bindSteam" }));
$("#libraryRun").addEventListener("click", () => {
  const { library } = state;
  if (library.enabled.length) return update({ type: "libraryRun" });
  update({ type: "libraryAll" });
});
$("#steamConsent").addEventListener("click", () => update({ type: "steamConsent", enabled: !state.steamConsent }));
$("#steamCheck").addEventListener("click", () => update({type:"steamCheck"}));
$("#epicConsent").addEventListener("click", () => update({ type: "epicConsent", enabled: !state.epicConsent }));
$("#gogConsent").addEventListener("click", () => update({ type: "gogConsent", enabled: !state.gogConsent }));
$("#partnerConsent").addEventListener("click", () => update({type:"partnerConsent",enabled:!state.partnerConsent}));
run.addEventListener("click", () => update({ type: "run" }));
$("#retry").addEventListener("click", () => {
  error("");
  refresh();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(poll);
  else refresh();
});
refresh();
