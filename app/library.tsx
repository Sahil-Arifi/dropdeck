import { useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Plus, RefreshCw, Search, X } from "lucide-react";
import { type Game, type Profile, type Shelf } from "./catalog";
import { importStores, type CompanionStatus } from "./companion";
import { titleKey } from "./collection";
import { EmptyLibrary } from "./panels";
import { Cards, Mark, Select, type Controls } from "./ui";
import "./library.css";

const storeLibraries: Record<string, string> = {
  Xbox: "https://account.microsoft.com/billing/orders",
  PlayStation: "https://library.playstation.com/",
  Nintendo: "https://ec.nintendo.com/my/transactions/",
  Steam: "https://steamcommunity.com/my/games/?tab=all",
  "Epic Games": "https://accounts.epicgames.com/account/transactions/purchases",
  GOG: "https://www.gog.com/en/account",
  IndieGala: "https://www.indiegala.com/library",
  "Prime Gaming": "https://luna.amazon.com/claims/my-collection",
};
const statuses = {
  synced: "Synced",
  partial: "Partial import",
  "sign-in": "Sign in at store",
  review: "Check extension",
  error: "Import failed",
};
const timestamp = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const formatted = (time: number) => time > 0 && time < 8640000000000000 ? timestamp.format(time) : "";
const pageSize = 24;
const searchText = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function ImportStatus({ companion, setup }: { companion?: CompanionStatus; setup: () => void }) {
  const state = companion?.library;
  const enabled = state?.enabled || [];
  const last = formatted(state?.lastRun || 0);
  const attention = enabled.filter(store => {
    const result = state?.results[store];
    return result && result.status !== "synced" && !(result.status === "partial" && ["Xbox","Nintendo"].includes(store));
  }).length;
  return (
    <details className="librarySync">
      <summary>
        <RefreshCw size={16} aria-hidden="true" className={state?.running ? "syncing" : ""} />
        <span aria-live="polite">
          {state?.running ? "Importing libraries…" : last ? "Last import · " + last : "Import store libraries"}
          {!state?.running && attention > 0 && <small> · {attention} to review</small>}
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      {state ? (
        <>
          <p>
            {!companion.sync && <>Turn on <b>Sync games to Dropdeck</b> in extension Settings. </>}
            Open <b>Library</b> in the extension to choose stores for daily imports or run one now.
            Stay signed in at each store. Epic uses order and redemption history, Prime uses delivered games
            and IndieGala checks Showcase and the purchase lists. Xbox and Nintendo can only show games from available purchase history.
          </p>
          <ul>
            {importStores.map(store => {
              const result = state.results[store];
              const on = enabled.includes(store);
              const range = store === "Xbox" ? "Past 7 years" : store === "Nintendo" ? "Past 2 years" : "";
              const label = !on ? "Off" : result?.status === "partial" && range ? range :
                result ? statuses[result.status] : state.running ? "Checking…" : "Ready";
              const totals = result && (result.count || ["synced", "partial"].includes(result.status));
              return (
                <li key={store}>
                  <Mark store={store} size={19} />
                  <span>{store}</span>
                  <div data-state={on ? result?.status : undefined}>
                    {on && result?.status === "sign-in"
                      ? <a href={storeLibraries[store]} target="_blank" rel="noopener noreferrer"
                          aria-label={"Sign in to " + store}>{label} ↗</a> : label}
                    {on && result && <small>
                      {totals ? result.count + " found · " + result.added + " added" : ""}
                      {formatted(result.at) && (
                        <time className={totals ? "withCount" : undefined} dateTime={new Date(result.at).toISOString()}>
                          {formatted(result.at)}
                        </time>
                      )}
                    </small>}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>
          {companion ? "Enable library sync in the latest extension" : "Install the browser extension"} to import games you own
          on Steam, Epic Games, GOG, Prime Gaming, IndieGala, Xbox, PlayStation and Nintendo.{" "}
          <button className="text" onClick={setup}>{companion ? "Update instructions" : "Set up extension"}</button>
        </p>
      )}
    </details>
  );
}

type LibraryProps = {
  profile: Profile;
  ready: boolean;
  error: boolean;
  companion?: CompanionStatus;
  controls: Controls;
  catalog: Game[];
  views: ReactNode;
  list: boolean;
  add: () => void;
  accounts: () => void;
  setup: () => void;
  discover: () => void;
};

export function Library({
  profile, ready, error, companion, controls, catalog, views, list, add, accounts, setup, discover,
}: LibraryProps) {
  const [shelf, setShelf] = useState<Shelf>("claimed");
  const [query, setQuery] = useState("");
  const [store, setStore] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const input = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => profile.entries.filter(e => e.shelf === shelf), [profile.entries, shelf]);
  const stores = useMemo(() => {
    const names = new Set(entries.map(({ game }) => game.store || "Other"));
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [entries]);
  const selected = stores.includes(store) ? store : "";
  const term = searchText(query.trim());
  const matches = useMemo(() =>
    entries.filter(({ game }) => (!selected || (game.store || "Other") === selected) &&
      (!term || searchText(game.title).includes(term))), [entries, selected, term]);
  const live = useMemo(() => ({
    ids: new Map(catalog.map(game => [game.id, game])),
    titles: new Map(catalog.map(game => [titleKey(game), game])),
  }), [catalog]);
  const visible = matches.slice(0, limit);
  const games = visible.map(({ game }) => {
    const listing = live.ids.get(game.id);
    if (game.imported) {
      const art = live.titles.get(titleKey(game));
      if (game.image) return game;
      if (art?.image) return { ...game, image: art.image };
      return game;
    }
    return listing ? { ...listing, owned: game.owned } : game;
  });
  const owned = profile.entries.length - controls.saved.size;
  function search(value: string) {
    setQuery(value);
    setLimit(pageSize);
  }
  function switchShelf(next: Shelf) {
    setShelf(next);
    setStore("");
    search("");
  }
  return (
    <section className="sub library">
      <div className="sectionTitle">
        <h1>Library</h1>
        <div className="libraryActions">
          <button className="text" onClick={accounts}>Accounts</button>
          <button className="soft" onClick={() => { switchShelf("claimed"); add(); }}>
            <Plus size={16} /> Add game
          </button>
          {views}
        </div>
      </div>
      <ImportStatus companion={companion} setup={setup} />
      <div className="libraryBar">
        <div className="storeTabs">
          <button className="chip" aria-pressed={shelf === "claimed"} onClick={() => switchShelf("claimed")}>
            Owned · {owned}
          </button>
          <button className="chip" aria-pressed={shelf === "saved"} onClick={() => switchShelf("saved")}>
            Saved · {controls.saved.size}
          </button>
        </div>
        {entries.length > 0 && (
          <div className="libraryFilters">
            <div className="librarySearch">
              <Search size={16} aria-hidden="true" />
              <input ref={input} value={query} aria-label="Search library" placeholder="Search library"
                onChange={e => search(e.target.value)}
                onKeyDown={e => { if (e.key === "Escape") search(""); }} />
              {query && <button aria-label="Clear library search" onClick={() => { search(""); input.current?.focus(); }}>
                <X size={16} />
              </button>}
            </div>
            <Select label="Library store" options={[[ "", "All stores" ], ...stores]} value={selected}
              onChange={value => { setStore(value); setLimit(pageSize); }} />
          </div>
        )}
      </div>
      {error ? <p>Library unavailable. Reload to retry.</p> :
        !ready ? <div className="loader">Loading…</div> :
        !entries.length ? <EmptyLibrary saved={shelf === "saved"} discover={discover} /> :
        !games.length ? (
          <div className="empty">
            <h3>No matching games</h3>
            <button className="soft" onClick={() => switchShelf(shelf)}>Clear filters</button>
          </div>
        ) : (
          <>
            {(term || selected) && <p role="status" className="libraryCount">
              {matches.length} {matches.length === 1 ? "game" : "games"}
            </p>}
            <Cards games={games} list={list} controls={controls}
              recorded={shelf === "claimed" ? new Map(visible.map(e => [e.game.id, e.recorded])) : undefined} />
            {limit < matches.length && (
              <div className="more libraryMore">
                <span>{visible.length} of {matches.length}</span>
                <button className="soft" onClick={() => setLimit(value => value + pageSize)}>
                  Show more games <ChevronDown size={16} />
                </button>
              </div>
            )}
          </>
        )}
    </section>
  );
}
