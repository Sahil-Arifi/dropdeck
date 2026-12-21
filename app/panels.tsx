import { useStoreLink } from "./artwork";
import { useState } from "react";
import { ArrowUpRight, Dices, Bookmark, Check, Clock3, Gift, Monitor, RotateCcw } from "lucide-react";
import {
  active,
  allFree,
  claimable, contentType,
  date,
  money,
  stores,
  kindLabel,
  type Game,
  type Profile,
} from "./catalog";
import { Select, Mark, Art, Save, type Controls } from "./ui";
import { Country } from "./deals";
import { StoreAccounts, type CompanionStatus } from "./companion";
import { ConsoleAccounts } from "./consoles";
import { sales } from "@/server/sales.mjs";

export function FilterPanel({
  initial,
  apply,
}: {
  initial: typeof allFree;
  apply: (f: typeof allFree) => void;
}) {
  const [f, set] = useState(initial);
  return (
    <div className="pad">
      <h2>Filter games</h2>
      <div className="form">
        <Select
          label="Offer type"
          value={f.kind}
          options={[
            ["all", "All offers"],
            ["limited", "Limited-time games"],
            ["extras","DLC, packs & extras"],
            ...Object.entries(kindLabel).filter(([key]) => !["deal","dlc"].includes(key)),
          ]}
          onChange={(kind) => set({ ...f, kind })}
        />
        <Select
          label="Platform"
          value={f.platform}
          options={[["all", "Any platform"], "Windows", "macOS", "Linux"]}
          onChange={(platform) => set({ ...f, platform })}
        />
        <p>Platform filters use confirmed store details.</p>
        <Select
          label="Sort by"
          value={f.sort}
          options={["Featured", "Ending soon", "Title"]}
          onChange={(sort) => set({ ...f, sort })}
        />
        {f.store === "All stores" && (
          <label className="check">
            <input type="checkbox" checked={f.includeAll} onChange={e=>set({...f,includeAll:e.target.checked})}/>
            Include all itch.io titles
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={f.unclaimed}
            onChange={(e) => set({ ...f, unclaimed: e.target.checked })}
          />
          Hide games in my library
        </label>
      </div>
      <div className="actions apart">
        <button className="text" onClick={() => set(allFree)}>
          <RotateCcw size={16} />
          Reset
        </button>
        <button className="primary" onClick={() => apply(f)}>
          Apply filters
        </button>
      </div>
    </div>
  );
}

export function Settings({
  profile,
  linkError, ready, browserCount, copyGames, copying,
  companion,
  automation,
  unlink,
  cc,
  setCC,
  follow,
  setFollow,
  error,
}: {
  profile: Profile;
  linkError?: string;
  ready: boolean;
  browserCount: number;
  copying: boolean;
  copyGames: () => Promise<void>;
  companion?: CompanionStatus;
  automation: () => void;
  unlink: () => void;
  cc: string;
  setCC: (v: string) => void;
  follow: string[];
  setFollow: (s: string[]) => void;
  error: boolean;
}) {
  return (
    <div className="pad settings">
      <h2>Accounts & settings</h2>
      <Country cc={cc} set={setCC} />
      <section>
        <h3>Dropdeck library</h3>
        {linkError && <p className="warning" role="alert">{linkError}</p>}
        {!ready && !error ? <p>Checking your account…</p> : error ? (
          <p>Unable to load your profile. Reload to retry.</p>
        ) : (
          <div className="account">
            <Mark store="Steam" size={26} />
            <div>
              <b>{profile.steam ? "Steam linked" : "Steam"}</b>
              {profile.steam ? (
                <a
                  href={"https://steamcommunity.com/profiles/" + profile.steam}
                  target="_blank"
                  rel="noreferrer"
                >
                  {profile.steam}
                </a>
              ) : (
                <p>Guest library</p>
              )}
            </div>
            {profile.steam ? (
              <button className="soft" onClick={unlink}>
                Sign out
              </button>
            ) : !profile.login ? (
              <span>Unavailable</span>
            ) : (
              <a className="soft" href="/api/steam" target="_top">
                Link Steam
              </a>
            )}
          </div>
        )}
        {ready && !error && profile.steam && !profile.local && browserCount > 0 && (
          <div className="browserMerge">
            <p>Copy the {browserCount} remaining games and bookmarks from this browser to your Steam-linked Dropdeck library. The local copy stays here.</p>
            <button className="soft" disabled={copying} onClick={copyGames}>{copying ? "Copying…" : "Copy browser games"}</button>
          </div>
        )}
        {ready && !error && (
          <p className="profileHint">
            {profile.steam && !profile.local && profile.sync
              ? "Your Steam ID keeps this Dropdeck library in sync across devices."
              : profile.sync
                ? "Sign in to sync across devices. Guest games stay in this browser."
                : "Your games are saved in this browser."}{" "}
            Use Library in the extension to import games you own.
          </p>
        )}
      </section>
      <section>
        <div className="accountHeading">
          <h3>Store accounts</h3>
          <button className="text" onClick={automation}>
            {companion ? "Auto-claim settings" : "Set up auto-claim"}
          </button>
        </div>
        <StoreAccounts status={companion} />
        <p className="profileHint">
          {companion
            ? "Stay signed in at each store in this browser. Manage automatic checks in extension Settings. Status reflects past checks."
            : "Sign in at each store in this browser. Install the extension to check offers and see results here."}
        </p>
      </section>
      <ConsoleAccounts status={companion} />
      <section>
        <h3>Giveaway notifications</h3>
        <p>
          Choose the stores that appear in your notifications. Dropdeck checks every 15 minutes while open.
        </p>
        <div className="checks">
          {stores.map((store) => (
            <label key={store} className="check">
              <input
                type="checkbox"
                checked={follow.includes(store)}
                onChange={() =>
                  setFollow(follow.includes(store) ? follow.filter((x) => x !== store) : [...follow, store])
                }
              />
              {store}
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

export function Alerts({
  events,
  games,
  now,
  open,
  settings,
  calendar,
}: {
  games: Game[];
  events: typeof sales;
  now: number;
  open: (g: Game) => void;
  settings: () => void;
  calendar: () => void;
}) {
  return (
    <div className="pad alerts">
      <h2>Notifications</h2>
      <p>{new Date(now).toLocaleDateString("en-US",{month:"long",year:"numeric"})}</p>
      {events.map((s) => (
        <button className="alertRow" key={s.store + s.startsAt} onClick={calendar}>
          <Mark store={s.store} size={28} />
          <span>
            {s.store} {s.title}
            <small>Starts {date(s.startsAt, true)}</small>
          </span>
        </button>
      ))}
      {games.map((g) => (
        <button className="alertRow" key={g.id} onClick={() => open(g)}>
          <Art game={g} />
          <span>
            {g.title}
            <small>
              {g.store} · {g.kind === "upcoming" ? "Starts " + date(g.startsAt!) : "Ends " + date(g.endsAt!)}
            </small>
          </span>
        </button>
      ))}
      {!games.length && !events.length && <p>No more deadlines or new sales this month.</p>}
      <button className="soft" onClick={settings}>
        Manage notifications
      </button>
    </div>
  );
}

export function FreeDetails({
  g,
  controls,
  claim,
  record,
  pending,
  reroll,
  compare,
}: {
  g: Game;
  controls: Controls;
  claim: (g: Game) => void;
  record: () => void;
  pending: boolean;
  reroll?: () => void;
  compare: () => void;
}) {
  const { owns, saved, save, now } = controls;
  const storeLink = useStoreLink(g);
  const added = owns(g),
    upcoming = g.kind === "upcoming",
    valid = active(g, now);
  return (
    <>
      <div className="detailArt">
        <Art game={g} eager />
      </div>
      <div className="pad details">
        <div className="detailCopy" key={g.id}>
        <div className="eyebrow">
          <Mark store={g.store} size={20} />
          {g.store}
          <i />
          {g.kind === "deal" ? (added ? "Owned" : "Saved") : kindLabel[g.kind]}
        </div>
        <h2>{g.title}</h2>
        {added && <span className="ownedLine"><Check size={16}/> In your library</span>}
        {g.description && (
          <p>
            {g.description.slice(0, 460)}
            {g.description.length > 460 ? "…" : ""}
          </p>
        )}
        <div className="facts">
          <span>{contentType(g)}</span>
          {g.reviewCount && g.rating != null ? <span title={g.reviewCount.toLocaleString()+" Steam reviews"}>
            {g.rating}% positive · {g.reviewCount.toLocaleString()} reviews
          </span> : null}
          {g.originalPrice && <span>Normally {money(g.originalPrice, g.currency)}</span>}
          {g.platforms?.length ? (
            <span>
              <Monitor size={15} />
              {g.platforms.join(", ")}
            </span>
          ) : null}
          {upcoming && g.startsAt ? (
            <span>Starts {date(g.startsAt, true)}</span>
          ) : g.endsAt ? (
            <span>
              <Clock3 size={15} />
              {valid ? "Ends " : "Ended "}
              {date(g.endsAt, true)}
            </span>
          ) : null}
        </div>
        {contentType(g) === "DLC" && <p>Requires the base game.</p>}
        {["Pack","Mod"].includes(contentType(g)) && <p>Check the store for required games and compatibility.</p>}
        {g.kind === "perk" && <p>Requires an eligible Amazon Prime membership.</p>}
        {g.kind === "trial" && <p>Access ends when the trial expires.</p>}
        {pending && !added && (
          <div className="note">
            <Gift size={19} />
            <p>Finish checkout in the store tab. Confirm below once the game is in your library.</p>
          </div>
        )}
        </div>
        <div className="actions">
          <a className={pending ? "soft" : "primary"} href={storeLink} target="_blank" rel="noopener noreferrer">
            See in store <ArrowUpRight size={16}/>
          </a>
          {reroll && <button className="soft reroll" onClick={reroll}><Dices size={16}/> Pick another</button>}
          {pending && !added && (
            <button className="primary" onClick={record}>
              <Check size={18} />I claimed it
            </button>
          )}
          <Save g={g} saved={saved.has(g.id)} toggle={() => save(g)} />
        </div>
        <div className="detailLinks">
          {(claimable(g) || added) && (!pending || added) && (
            <button onClick={record} className="text">
              <Check size={16} />
              {added ? "Remove from library" : "Mark as claimed"}
            </button>
          )}
          {!upcoming && (
            <button className="text" onClick={compare}>
              Compare prices
            </button>
          )}
        </div>
      </div>
    </>
  );
}
export function EmptyLibrary({ saved, discover }: { saved: boolean; discover: () => void }) {
  return (
    <div className="empty">
      {saved ? <Bookmark size={30} /> : <Gift size={30} />}
      <h3>{saved ? "Save a game for later" : "No games in your library yet"}</h3>
      <p>
        {saved
          ? "Tap a bookmark on any game to find it here."
          : "Add games you own or sync verified claims from the companion."}
      </p>
      <button className="soft" onClick={discover}>
        Discover games
      </button>
    </div>
  );
}
