// One-way status only. Never expose profile identifiers, game titles or store URLs to the page.
const fields = ["enabled", "hours", "lastRun", "target", "results", "library", "steamConsent", "steamCheck"];
async function publish() {
  const { enabled = [], hours = 6, lastRun = 0, target, results = [], library, steamConsent, steamCheck } = await chrome.storage.local.get(fields);
  const storeStates = {};
  // Results are newest first. A neutral review does not undo an explicit sign-in or ownership signal.
  for (const store of enabled) {
    if (store === "Steam" && steamConsent === true && steamCheck?.empty === true) {
      // A historical alert on an expired game should not send the user to Activity.
      storeStates[store] = "empty";
      continue;
    }
    const rows = results.filter((row) => row.store === store);
    if (!rows.length) continue;
    const signal = rows.find((row) => row.login || row.status === "claimed" || row.status === "owned");
    storeStates[store] = !signal ? "review" : signal.login ? "sign-in" : "confirmed";
  }
  const summaries = {};
  for (const store of library?.enabled || []) {
    const report = library.results?.[store];
    if (!report) continue;
    const { count, added, status, at } = report;
    summaries[store] = { count, added, status, at };
  }
  document.documentElement.dataset.dropdeck = JSON.stringify({
    version: chrome.runtime.getManifest().version,
    enabled,
    hours,
    lastRun,
    sync: !!target,
    storeStates,
    ...(steamConsent === true && enabled.includes("Steam") && { steamConsent: true }),
    ...(library && {library:{
      enabled:library.enabled, running:!!library.running, lastRun:library.lastRun, results:summaries
    }}),
  });
  window.dispatchEvent(new Event("dropdeck:status"));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && fields.some((field) => field in changes)) publish();
});
publish();
