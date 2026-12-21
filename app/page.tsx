"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import {
  active,
  allFree,
  allOffers,
  claimable,
  countries,
  freeResults,
  playable, sections, highlights, popularFree, thisMonth, contentType,
  fetchFeed,
  kindLabel,
  stores,
  type Feed,
  type Game,
} from "./catalog";
import { sales } from "@/server/sales.mjs";
import { relevance, searchTerm } from "@/server/products.mjs";
import { ImportGames } from "./import";
import { Library } from "./library";
import { Select, Art, Cards, Header, Hero, Mark, Modal, Save, Views, type Tab } from "./ui";
import { Calendar, Compare, Deals } from "./deals";
import { useCollection } from "./collection";
import { AutoClaim, hasScheduledClaims, useCompanion } from "./companion";
import { Alerts, FilterPanel, FreeDetails, Settings } from "./panels";

type Panel = "import" | "filters" | "profile" | "alerts" | "auto-claim" | Game | null;
function useFeed(path: string, delay = 0) {
  const [data, set] = useState<{ path: string; value?: Feed; failed?: boolean }>();
  const [rev, update] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const value = await fetchFeed(path, { signal: abort.signal, cache: rev ? "reload" : "default" });
        if (!abort.signal.aborted) set({ path, value });
      } catch {
        if (!abort.signal.aborted)
          set((prev) => ({ path, value: prev?.path === path ? prev.value : undefined, failed: true }));
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [path, delay, rev]);
  return {
    data: data?.path === path ? data.value : undefined,
    failed: !!(data?.path === path && data.failed),
    refresh: () => update((v) => v + 1),
  };
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem("dd." + key, value);
  } catch {}
}
function read(key: string) {
  try {
    return localStorage.getItem("dd." + key);
  } catch {
    return null;
  }
}

export default function Home() {
  const [tab, setTab] = useState<Tab>("Discover"),
    [query, setQuery] = useState("");
  const [filter, setFilter] = useState(allFree),
    [offers, setOffers] = useState(allOffers);
  const [limits, setLimits] = useState<Record<string,number>>({});
  const [random, setRandom] = useState(false);
  const [cc, country] = useState("US"),
    [list, layout] = useState(false);
  const [panel, show] = useState<Panel>(null),
    [pending, waiting] = useState("");
  const [now, tick] = useState(Date.now),
    [follow, following] = useState(stores),
    [seen, mark] = useState("");
  const [toast, notify] = useState("");
  const [linkResult] = useState(() => new URL(location.href).searchParams.get("steam"));
  const linkErrors: Record<string, string> = {
    cancelled: "Steam sign-in was cancelled.",
    expired: "Your sign-in expired. Start again in this tab.",
    invalid: "Steam couldn’t confirm the sign-in. Try linking again.",
    blocked: "Steam declined the verification request. Try again later.",
    unavailable: "Steam verification is unavailable. Try again later.",
    provider: "Steam’s verification service returned an error. Try again later.",
    connection: "Dropdeck couldn’t reach Steam’s verification service.",
    redirect: "Steam redirected the verification request. Your library is still saved here.",
    limited: "Steam is limiting sign-ins. Try again in a few minutes.",
    timeout: "Steam took too long to respond. Try linking again.",
    method: "Steam didn’t accept the sign-in method.",
    malformed: "Steam couldn’t read the verification request.",
    linked: "Sign-in didn’t persist. Allow cookies for Dropdeck and retry.",
  };
  const library = useCollection(notify);
  const companion = useCompanion();
  const { profile, save, owns, saved, record } = library;
  const free = useFeed("/api/free?cc=" + cc),
    term = query.trim();
  const deals = useFeed(
    tab === "Deals" ? "/api/deals?cc=" + cc + "&q=" + encodeURIComponent(term) : "",
    term ? 430 : 0,
  );
  const catalog = useMemo(() => free.data?.games.filter((g) => active(g, now)) || [], [free.data, now]);
  const groups = sections(freeResults(catalog, filter, owns), filter.sort === "Featured");
  const featured = useMemo(() => highlights(catalog, now), [catalog, now]);
  const deadline = (g: Game) => g.kind === "upcoming" ? g.startsAt : g.endsAt;
  const alerts = catalog
    .filter(g => follow.includes(g.store) && !owns(g) && thisMonth(deadline(g), now))
    .sort((a, b) => Date.parse(deadline(a)!) - Date.parse(deadline(b)!));
  const events = sales.filter(s => follow.includes(s.store) && thisMonth(s.startsAt, now));
  const alertKey = [...alerts.map(g => g.id + deadline(g)), ...events.map(s => s.store + s.startsAt)].join("|");
  const search = searchTerm(term);
  const matches = term
    ? catalog.filter(g => g.kind !== "upcoming" && Number.isFinite(relevance(g.title,search.query)))
    : [];
  for (const g of deals.data?.matches || []) if (!matches.some((item) => item.id === g.id)) matches.push(g);
  const filtering =
    filter.kind !== "all" || filter.platform !== "all" || filter.sort !== "Featured" || filter.unclaimed ||
    (filter.includeAll && filter.store === "All stores");
  const source = tab === "Deals" ? deals : free;

  useEffect(() => {
    tick(Date.now());
    const code = read("country");
    if (code && countries.includes(code)) country(code);
    if (read("list") === "1") layout(true);
    const watched = read("follow");
    if (watched !== null) following(watched.split("|").filter(Boolean));
    mark(read("seen") || "");
    if (location.hash === "#auto-claim") show("auto-claim");
    const steam = new URL(location.href).searchParams.get("steam");
    if (steam) {
      show("profile");
      setTab("Library");
      history.replaceState(null, "", "/");
    }
    let refreshed = Date.now();
    function check() {
      if (document.hidden) return;
      tick(Date.now());
      if (Date.now() - refreshed >= 900000) {
        refreshed = Date.now();
        free.refresh();
        deals.refresh();
      }
    }
    const timer = setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => notify(""), 3200);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    setLimits({});
  }, [filter, cc]);
  function setCC(v: string) {
    country(v);
    remember("country", v);
    setOffers(allOffers);
  }
  function go(t: Tab, q = "") {
    setRandom(false);
    setTab(t);
    setQuery(q);
    show(null);
    waiting("");
    window.scrollTo(0, 0);
    setFilter(allFree);
    setOffers(allOffers);
  }
  function pick() {
    const candidates = freeResults(catalog, allFree, owns).filter(g =>
      playable(g) && active(g, Date.now()) && (typeof panel !== "object" || g.id !== panel?.id));
    const top = candidates.filter(popularFree);
    const pool = top.length ? top : candidates;
    if (!pool.length) return notify(free.data ? "No other free games available." : "Loading free games…");
    waiting("");
    setRandom(true);
    show(pool[Math.floor(Math.random() * pool.length)]);
  }
  function open(g: Game) {
    setRandom(false);
    if (g.kind === "deal" && !g.offers && !g.owned) return go("Deals", g.title.replace(/[®™©]/g, ""));
    waiting("");
    show(g);
  }
  function claim(g: Game) {
    if (claimable(g) && !owns(g)) {
      waiting(g.id);
      show(g);
    }
  }
  function close() {
    setRandom(false);
    if (location.hash === "#auto-claim") history.replaceState(null, "", "/");
    show(null);
    waiting("");
  }
  const controls = { saved, owns, save, open, now };
  const views = (
    <Views
      list={list}
      set={(v) => {
        layout(v);
        remember("list", v ? "1" : "0");
      }}
    />
  );
  const unavailable = source.data?.sources.filter((s) => !s.ok).map((s) => s.name);
  function shelfCards({games,id}: (typeof groups)[number]) {
    const limit = limits[id] ?? 12;
    return <>
      <Cards games={games.slice(0,limit)} list={list} controls={controls}/>
      {limit < games.length && <div className="more">
        <button className="soft" onClick={() => setLimits({...limits,[id]:limit+24})}>
          Show more games <ChevronDown size={16}/>
        </button>
      </div>}
    </>;
  }
  return (
    <>
      <Header
        tab={tab}
        navigate={go}
        shuffle={pick}
        query={query}
        onQuery={(q) => {
          setQuery(q);
          if (q.trim() && tab !== "Deals") go("Deals", q);
          else if (q.trim()) window.scrollTo(0, 0);
        }}
        onSubmit={() => {
          if (tab !== "Deals") go("Deals", query);
          else deals.refresh();
        }}
        profile={() => show("profile")}
        automation={() => show("auto-claim")}
        armed={hasScheduledClaims(companion)}
        alerts={() => {
          show("alerts");
          mark(alertKey);
          remember("seen", alertKey);
        }}
        unread={!!alertKey && alertKey !== seen}
      />
      <main className="container">
        {tab === "Discover" && (
          <>
            {free.data ? (
              <Hero games={featured} controls={controls} claim={claim} suspended={!!panel} />
            ) : (
              !free.failed && <div className="spotlight loading" />
            )}
            <section className="browse">
              <div className="sectionTitle">
                <h2>{groups[0]?.title || (free.data ? "Free games" : "All limited-time free games")}</h2>
                {filtering && (
                  <button
                    className="text reset"
                    onClick={() => setFilter({ ...allFree, store: filter.store })}
                  >
                    {filter.kind !== "all"
                      ? filter.kind === "limited"
                        ? "Limited time"
                        : filter.kind === "extras" ? "Extras" : kindLabel[filter.kind as Game["kind"]]
                      : "Filtered"}
                    <X size={15} />
                  </button>
                )}
              </div>
              <div className="toolbar">
                <div className="storeTabs">
                  {["All stores", ...stores.slice(0, 5)].map((s) => (
                    <button
                      key={s}
                      className="chip"
                      onClick={() => setFilter({ ...filter, store: s })}
                      aria-pressed={filter.store === s}
                    >
                      {s !== "All stores" && <Mark store={s} size={17} />}
                      {s}
                    </button>
                  ))}
                  <Select compact label="More stores" options={stores.slice(5)} value={filter.store}
                    onChange={store => setFilter({...filter,store})}/>
                </div>
                <div className="tools">
                  <button className={"soft " + (filtering ? "selected" : "")} onClick={() => show("filters")}>
                    <SlidersHorizontal size={17} />
                    Filters
                  </button>
                  {views}
                </div>
              </div>
              {free.failed && !free.data ? (
                <div className="empty">
                  The stores didn’t respond.
                  <button className="soft" onClick={free.refresh}>
                    Try again
                  </button>
                </div>
              ) : !free.data ? (
                <div className="games grid">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="loading cover" />
                  ))}
                </div>
              ) : groups.length ? shelfCards(groups[0]) : (
                <div className="empty">
                  <h3>No games match these filters</h3>
                  <button className="soft" onClick={() => setFilter(allFree)}>
                    Show all games
                  </button>
                </div>
              )}
            </section>
            {groups.slice(1).map((group) => (
              <section className="block" key={group.id}>
                <h2>{group.title}</h2>
                {shelfCards(group)}
              </section>
            ))}
          </>
        )}
        {tab === "Deals" && (
          <section className="sub">
            <div className="sectionTitle">
              <h1>{term ? "Results for “" + term + "”" : "Game deals"}</h1>
              {views}
            </div>
            <Deals
              {...deals}
              retry={deals.refresh}
              term={term}
              matches={matches}
              cc={cc}
              setCC={setCC}
              f={offers}
              set={setOffers}
              controls={controls}
              list={list}
            />
          </section>
        )}
        {tab === "Sales calendar" && <Calendar now={now} />}
        {tab === "Library" && (
          <Library
            profile={profile} ready={library.ready} error={library.error}
            catalog={catalog} controls={controls} views={views} list={list}
            companion={companion} setup={() => show("auto-claim")}
            add={() => show("import")} accounts={() => show("profile")}
            discover={() => go("Discover")}
          />
        )}
        {source.failed && source.data && (
          <p className="warning">Couldn’t refresh. Showing the last available listings.</p>
        )}
        <footer>
          <div className="credits">
            <a href="https://www.gamerpower.com/" target="_blank" rel="noreferrer">
              GamerPower
            </a>
            <a href="https://www.freetogame.com/" target="_blank" rel="noreferrer">
              FreeToGame
            </a>
            <a href="https://eikowagenknecht.com/lootscraper/" target="_blank" rel="noreferrer">
              LootScraper
            </a>
            <a href="https://www.cheapshark.com/" target="_blank" rel="noreferrer">
              CheapShark
            </a>
          </div>
          {source.data && (
            <button className="text" onClick={source.refresh} title="Refresh listings">
              <RefreshCw size={14} />
              Checked{" "}
              {new Date(source.data.updated).toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              · {cc}
            </button>
          )}
          {!!unavailable?.length && <p>Temporarily unavailable · {unavailable.join(", ")}</p>}
        </footer>
      </main>
      {panel && (
        <Modal
          key={random ? "random" : typeof panel === "string" ? panel : panel.id}
          title={typeof panel === "string" ? panel : panel.title}
          close={close}
          wide={typeof panel !== "string" && panel.kind === "deal" && !panel.owned}
        >
          {panel === "import" ? (
            <ImportGames cc={cc} catalog={catalog} owns={owns} record={record}/>
          ) : panel === "auto-claim" ? (
            <AutoClaim status={companion} settings={() => show("profile")} />
          ) : panel === "filters" ? (
            <FilterPanel
              initial={filter}
              apply={(f) => {
                setFilter(f);
                close();
              }}
            />
          ) : panel === "alerts" ? (
            <Alerts
              games={alerts}
              events={events}
              now={now}
              open={open}
              calendar={() => go("Sales calendar")}
              settings={() => show("profile")}
            />
          ) : panel === "profile" ? (
            <Settings
              {...library}
              linkError={linkResult && library.ready && !profile.steam ? linkErrors[linkResult] : undefined}
              companion={companion}
              automation={() => show("auto-claim")}
              cc={cc}
              setCC={setCC}
              follow={follow}
              setFollow={(s) => {
                following(s);
                remember("follow", s.join("|"));
              }}
            />
          ) : panel.kind === "deal" && !panel.owned ? (
            <div className="pad">
              <div className="compareTitle">
                <Art game={panel} eager />
                <h2><small className="compareType">{contentType(panel)}</small>{panel.title}</h2>
                <Save g={panel} saved={saved.has(panel.id)} toggle={() => save(panel)} />
              </div>
              <Compare g={panel} cc={cc} initial={offers} />
            </div>
          ) : (
            <FreeDetails
              g={panel}
              controls={controls}
              claim={claim}
              record={async () => {
                await record(panel);
                close();
              }}
              reroll={random ? pick : undefined}
              pending={pending === panel.id}
              compare={() => go("Deals", panel.title)}
            />
          )}
        </Modal>
      )}
      {toast && (
        <div role="status" className="toast" key={toast}>
          {toast}
        </div>
      )}
    </>
  );
}
