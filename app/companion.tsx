import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, Download, FolderDown, Puzzle, Zap } from "lucide-react";
import { version as latest } from "../companion/manifest.json";
import { Mark } from "./ui";
import { folderSupported, saveCompanion } from "./install";
import "./companion.css";

export const importStores = ["Steam", "Epic Games", "GOG", "Prime Gaming", "IndieGala", "Xbox", "PlayStation", "Nintendo"];
type ImportResult = {
  count: number;
  added: number;
  status: "synced" | "partial" | "sign-in" | "review" | "error";
  at: number;
};
type LibraryStatus = {
  enabled: string[];
  running: boolean;
  lastRun: number;
  results: Record<string, ImportResult>;
};

function readLibrary(state?: LibraryStatus): LibraryStatus | undefined {
  if (!Array.isArray(state?.enabled)) return;
  const results: LibraryStatus["results"] = {};
  for (const store of importStores) {
    const row = state?.results?.[store];
    if (!row || !["synced", "partial", "sign-in", "review", "error"].includes(row.status)) continue;
    const { count, added, status, at } = row;
    if ([count, added, at].every(n => Number.isSafeInteger(n) && n >= 0))
      results[store] = { count, added, status, at };
  }
  return {
    enabled: importStores.filter(store => state.enabled.includes(store)),
    running: state.running === true,
    lastRun: Number.isFinite(state.lastRun) && state.lastRun > 0 ? state.lastRun : 0,
    results,
  };
}

export type CompanionStatus = {
  version: string;
  enabled: string[];
  hours: number;
  lastRun: number;
  sync: boolean;
  library?: LibraryStatus;
  steamConsent?: boolean;
  storeStates?: Record<string, "sign-in" | "review" | "confirmed" | "empty">;
};

export function useCompanion() {
  const [status, set] = useState<CompanionStatus>();
  useEffect(() => {
    function update() {
      try {
        const value = document.documentElement.dataset.dropdeck;
        if (!value) return set(undefined);
        const info = JSON.parse(value);
        if (!Array.isArray(info.enabled) || typeof info.version !== "string" ||
            !/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(info.version)) return set(undefined);
        set({
          version: info.version,
          enabled: info.enabled.filter((s: unknown) => typeof s === "string"),
          hours: [1, 6, 12, 24].includes(info.hours) ? info.hours : 0,
          lastRun: Number.isFinite(info.lastRun) && info.lastRun > 0 ? info.lastRun : 0,
          sync: info.sync === true,
          library: readLibrary(info.library),
          steamConsent: info.steamConsent === true,
          storeStates: info.storeStates,
        });
      } catch {
        set(undefined);
      }
    }
    update();
    window.addEventListener("dropdeck:status", update);
    return () => window.removeEventListener("dropdeck:status", update);
  }, []);
  return status;
}

const modes = [
  {
    name: "Steam",
    detail: "Limited-time, free-to-keep base games",
    site: "https://store.steampowered.com/",
    login: "https://store.steampowered.com/login/",
  },
  {
    name: "Epic Games",
    detail: "Single games with a verified zero total",
    site: "https://store.epicgames.com/en-US/",
    login: "https://www.epicgames.com/id/login",
  },
  {
    name: "GOG",
    detail: "Direct giveaways and free library offers",
    site: "https://www.gog.com/account",
  },
  {
    name: "Prime Gaming",
    detail: "Included games on linked accounts",
    site: "https://luna.amazon.com/claims",
  },
  {
    name: "IndieGala",
    detail: "Games added directly to your library",
    site: "https://www.indiegala.com/library",
    login: "https://www.indiegala.com/login",
  },
];

const autoEnabled = (status: CompanionStatus | undefined, name: string) =>
  status?.enabled.includes(name) && (name !== "Steam" || status.steamConsent);

export const hasScheduledClaims = (status?: CompanionStatus) =>
  !!status?.hours && modes.some(({ name }) => autoEnabled(status, name));

// The companion reports past store results. It cannot attest to a current session.
export function StoreAccounts({ status }: { status?: CompanionStatus }) {
  return (
    <div className="storeAccounts">
      {modes.map(({ name, site, login, detail }) => {
        const enabled = autoEnabled(status, name);
        const state = enabled && status?.storeStates?.[name];
        const needsLogin = state === "sign-in";
        const label = !status ? detail
          : name === "Steam" && !enabled && status.enabled.includes(name) ? "Alerts only"
          : !enabled ? "Auto-claim off"
          : needsLogin ? (name === "Prime Gaming" ? "Check sign-in or membership" : "Sign-in needed")
          : !status.hours ? "Manual checks only"
          : state === "empty" ? "Auto-claim on · No current giveaways"
          : state === "confirmed" ? "Game ownership confirmed"
          : state === "review" ? "Review in extension Activity"
          : "Auto-claim on · No result yet";
        return (
          <a key={name} className="storeAccount" data-state={state || undefined}
            href={needsLogin && login ? login : site} target="_blank" rel="noopener noreferrer">
            <Mark store={name} size={23} />
            <span>
              <strong>{name}</strong>
              <small>{label}</small>
            </span>
            <span className="storeAction">
              {needsLogin && login ? "Sign in" : "Open"} <ArrowUpRight size={15} aria-hidden="true" />
            </span>
          </a>
        );
      })}
    </div>
  );
}

const walkthrough = [
  ["Install the companion", "Add Dropdeck to Brave or Chrome on your computer. The extension checks for free games while your browser is running. You can close the dashboard."],
  ["Choose your stores", "Sign in on the store’s own site. In the extension, enable only the stores you want. Steam auto-claim requires separate permission. Valve can restrict accounts for automation."],
  ["Set your schedule", "Choose how often to check in extension Settings. If a check is overdue when you reopen your browser, Dropdeck runs it then. See results in Activity."],
] as const;

function FirstRun({done}:{done:()=>void}) {
  const [step,move] = useState(0);
  const [heading,description] = walkthrough[step];
  return <div className="pad walkthrough">
    <div className="eyebrow"><Zap size={16}/>Auto-claim · {step+1} of {walkthrough.length}</div>
    <div className="steps" aria-hidden="true">{walkthrough.map(([label],i)=><span key={label} data-filled={i<=step}/>)}</div>
    <div aria-live="polite"><h2>{heading}</h2><p>{description}</p></div>
    <div className="actions apart">
      <button className="text" onClick={step===0 ? done : ()=>move(step-1)}>{step===0 ? "Skip guide" : "Back"}</button>
      <button className="primary" onClick={step===walkthrough.length-1 ? done : ()=>move(step+1)}>{step===walkthrough.length-1 ? "Get started" : "Next"}</button>
    </div>
  </div>;
}

function InstallSteps() {
  const supported = folderSupported();
  const [stage, setStage] = useState<"idle" | "saving" | "saved" | "zip">("idle");
  const [error, setError] = useState("");
  const [copy, setCopy] = useState("Copy address");
  const address = "brave" in navigator ? "brave://extensions" : "chrome://extensions";
  const useFolder = supported && stage !== "zip";
  async function save() {
    if (stage === "saving") return;
    setStage("saving");
    setError("");
    try {
      const result = await saveCompanion();
      if (result === "saved") return setStage("saved");
      setError(result === "occupied" ? "Choose a new empty folder. Existing files are left alone."
        : "This download changed. Refresh Dropdeck to get the latest version.");
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError"))
        setError("Couldn’t save the files. Choose an empty folder you can write to or download the ZIP.");
    }
    setStage("idle");
  }
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopy("Copied");
    } catch { setCopy("Select the address to copy it"); }
  }
  return <div className="installSteps">
    <div className="installer">
      {useFolder && <button className="primary getCompanion" onClick={save}
        disabled={stage === "saving" || stage === "saved"}>
        {stage === "saved" ? <Check size={17}/> : <FolderDown size={17}/>}
        {stage === "saved" ? "Folder saved" : stage === "saving" ? "Preparing folder…" : "Save extension folder"}
      </button>}
      <a className={useFolder ? "downloadAlt" : "primary getCompanion"} href="/dropdeck-companion.zip"
        download onClick={() => { if (stage !== "saving") {setStage("zip");setError("");} }}>
        <Download size={16}/> {useFolder ? "Download ZIP instead" : "Download extension ZIP"}
      </a>
    </div>
    <div role="status" className="setupError">{error}</div>
    <ol className="setupList">
      <li>{useFolder
        ? stage === "saved" ? "Keep the saved folder on this computer."
          : "Create and select an empty folder called Dropdeck. Keep it on this computer."
        : "Save the ZIP. You can drag it straight onto the Extensions page."}</li>
      <li>
        Paste this address in a new tab and turn on <b>Developer mode</b>.
        <div className="copyLocation">
          <code>{address}</code>
          <button onClick={copyAddress}>
            {copy === "Copied" ? <Check size={14}/> : <Copy size={14}/>} {copy}
          </button>
        </div>
      </li>
      <li>{useFolder
        ? <>Choose <b>Load unpacked</b> and select your Dropdeck folder.</>
        : <>Drag the ZIP onto Extensions. If that fails, unzip it, click <b>Load unpacked</b> and select the folder.</>}
        {" "}Choose your stores in the tab that opens.</li>
    </ol>
    <p className="verifyCompanion">Already installed? Enable Dropdeck in Extensions and{" "}
      <button onClick={() => location.reload()}>refresh this tab</button>.</p>
    <a className="setupDocs" href="https://github.com/Sahil-Arifi/dropdeck/blob/main/SETUP.md" target="_blank"
      rel="noopener noreferrer">Setup guide & source <ArrowUpRight size={14}/></a>
  </div>;
}

const storeListing = "https://chromewebstore.google.com/detail/nbjmggkglanmfdkbadebglpcpodcclkp";

function InstallOptions({ version }: { version?: string }) {
  const [available, setAvailable] = useState(false);
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/extension", { credentials: "omit", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        if (!controller.signal.aborted && result?.available === true) setAvailable(true);
      })
      .catch(() => { /* Keep the local installer available offline. */ });
    return () => controller.abort();
  }, []);
  const manual = version ? <>
    <p>
      Installed version {version}. Unzip the download into the original folder and replace its files.
      Open <code>brave://extensions</code> or <code>chrome://extensions</code> and click Reload on Dropdeck.
      Refresh this tab. Keep your existing extension to preserve your settings.
    </p>
    <a className="text" download href="/dropdeck-companion.zip">
      Download latest version <Download size={14} />
    </a>
  </> : <InstallSteps/>;
  // A slow availability check must not interrupt a folder save or take focus away.
  if (!available || started) return <div onFocusCapture={() => setStarted(true)}>
    {!version && <p>Set up free game claims on your computer in Brave or Chrome. This free install requires Developer mode.</p>}
    {manual}
  </div>;
  return <div className="storeInstall">
    <p>{version
      ? "The Chrome Web Store updates store installs automatically. If you installed from a folder or ZIP, use the manual update below."
      : "Add Dropdeck to Brave or Chrome on your computer. Confirm the installation in your browser, then choose your stores."}</p>
    <a className="primary getCompanion" href={storeListing} target="_blank" rel="noopener noreferrer">
      {version ? "View in Chrome Web Store" : "Install from Chrome Web Store"} <ArrowUpRight size={16}/>
    </a>
    <details>
      <summary>{version ? "Update manually" : "Install manually"}</summary>
      {manual}
    </details>
  </div>;
}

function VersionDetails({ version }: { version: string }) {
  const needsUpdate = latest.localeCompare(version, "en", { numeric: true }) > 0;
  const [open, setOpen] = useState(needsUpdate);
  return <details className="installSteps" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{needsUpdate ? "Update to " + latest : "Extension version " + version}</summary>
    {open && <InstallOptions version={version}/>}
  </details>;
}

export function AutoClaim({ status, settings }: { status?: CompanionStatus; settings: () => void }) {
  const [guide,showGuide] = useState(false);
  if (guide) return <FirstRun done={()=>showGuide(false)}/>;
  const active = modes.filter(({ name }) => autoEnabled(status, name)).length;
  const needsLogin = modes.find(({name}) => autoEnabled(status, name) && status?.storeStates?.[name] === "sign-in");
  return (
    <div className="pad automation">
      <div className="eyebrow">
        <Puzzle size={16} /> Browser companion
      </div>
      <h2>Auto-claim</h2>
      <button className="text replayGuide" onClick={()=>showGuide(true)}>Show quick guide</button>
      {status && <p>
        {!active ? "Open Dropdeck from your browser’s Extensions menu. Under Stores, turn on auto-claim for the stores you use and allow access."
          : !status.hours ? "Open Dropdeck in your toolbar. In Settings, change Check frequency from Manual only to a schedule."
          : "The extension claims eligible games while Brave or Chrome is running, even with the dashboard closed. It catches up on overdue checks when you reopen the browser."}
      </p>}
      {status && (
        <div className="companionStatus">
          <Zap size={19} />
          <div>
            <b>{active && !status.hours ? "Auto-claim paused" : active ? active + (active === 1 ? " store enabled" : " stores enabled") : "Auto-claim is off"}</b>
            <p>
              {!status.enabled.length
                ? "No stores selected"
                : (status.hours
                    ? "Every " + (status.hours === 1 ? "hour" : status.hours + " hours")
                    : "Manual checks only") +
                  (status.lastRun
                    ? " · Last check " +
                      new Date(status.lastRun).toLocaleString([], {
                        month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
                      })
                    : "")}
            </p>
            <p>Library sync {status.sync ? "on" : "off"}</p>
            {needsLogin && <p>{needsLogin.name} needs attention. Open store accounts to check your sign-in.</p>}
          </div>
        </div>
      )}
      {status ? <VersionDetails key={status.version} version={status.version}/> : <InstallOptions/>}
      <div className="capabilities">
        {modes.map(({ name, detail }) => (
          <div key={name}>
            <Mark store={name} size={21} />
            <span>
              <b>{name}</b>
              <small>{detail}</small>
            </span>
            {status && (!autoEnabled(status, name)
              ? <small>{name === "Steam" && status.enabled.includes(name) ? "Alerts" : "Off"}</small>
              : status.storeStates?.[name] === "sign-in" ? <small>Sign in</small>
              : !status.hours ? <small>Manual</small>
              : <Check size={16} aria-label="Enabled" />)}
          </div>
        ))}
      </div>
      <button className="text" onClick={settings}>
        Open store accounts <ArrowUpRight size={14} />
      </button>
      <details>
        <summary>Store permissions and checkout</summary>
        <p>
          In extension Settings, <b>Epic $0.00 checkout</b> requires your age and license confirmation.
          Enable <b>GOG giveaway marketing</b> only if you agree to marketing from GOG by email and
          through GOG and its partners. Manage existing consent on GOG.
        </p>
        <p>
          The optional <b>Prime to GOG</b> switch uses eligible one-time game codes on your signed-in GOG account.
          Sign-in, verification and other partner codes require your input. itch.io and STOVE get alerts only.
        </p>
        <p>
          In the extension’s Stores tab, <b>Steam · Free to keep</b> checks single base games with a 100% discount and an end date.
          Valve prohibits automation and may restrict or terminate your account.{" "}
          <a href="https://store.steampowered.com/subscriber_agreement/#4" target="_blank" rel="noreferrer">
            Steam’s automation rules <ArrowUpRight size={13} />
          </a>
        </p>
      </details>
      <details>
        <summary>Library sync and privacy</summary>
        <p>
          Enable <b>Sync games to Dropdeck</b> in extension Settings. In the extension’s Library tab,
          choose your stores and select <b>Import libraries</b> for games you already own.
          View results or add missing titles in your Dropdeck library.
        </p>
        <p>
          The companion uses visible store controls in temporary tabs. Your passwords stay with the stores.
          Activity stays on this device. You can inspect the source in the ZIP.
        </p>
      </details>
    </div>
  );
}
