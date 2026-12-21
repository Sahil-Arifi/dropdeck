// Only registered when Steam import is enabled. A successful login can land on
// All Games. Signal readiness only. Never send this page's profile or titles.
if (new URL(location.href).searchParams.get("tab") === "all" && document.visibilityState === "visible") {
  chrome.runtime.sendMessage({ type: "steamLibraryReady" }).catch(() => {});
}
