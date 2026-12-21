import { useEffect, useRef, useState } from "react";
import { CalendarPlus, ChevronDown, Clock3, ExternalLink, Info, RotateCcw, Search } from "lucide-react";
import { getMarketLinks } from "@/server/prices-links.mjs";
import { compareProducts, edition, popularity, productKey, relevance, sameProduct, searchTerm } from "@/server/products.mjs";
import { mergeOffer, offerKey, orderOffers } from "@/server/prices.mjs";
import { productType } from "./product";
import "./deal-filters.css";
import { sales, calendarFile } from "@/server/sales.mjs";
import {
  allOffers,
  json,
  popularFree,
  countries,
  date,
  left,
  regionLabel,
  types,
  visibleOffers,
  type Feed,
  type Game,
  type Offer,
} from "./catalog";
import { Cards, Mark, Price, type Controls } from "./ui";
import { Select } from "./select";

type Product = Game & { productType?: string; edition?: string; requiresBase?: boolean };
const category = (g: Product) => g.productType || productType(g.title, g.kind);
const version = (g: Product) => g.edition || edition(g.title);
const defaults = { content: "all", edition: "all", sort: "all" };
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));

export function Country({ cc, set }: { cc: string; set: (v: string) => void }) {
  return (
    <Select
      label="Shopping region"
      value={cc}
      onChange={set}
      options={countries.map((v) => [v, regionLabel(v)]).sort((a, b) => a[1].localeCompare(b[1]))}
    />
  );
}
type Filters = { f: typeof allOffers; set: (v: typeof allOffers) => void; cc: string };
export function OfferFilters({ f, set, cc, drms = [] }: Filters & { drms?: string[] }) {
  const areas = ["US", "CA"].includes(cc)
    ? ["North America"]
    : "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE"
          .split(" ")
          .includes(cc)
      ? ["Europe"]
      : [];
  const drm = [...new Set([
    "Steam", "Epic Games", "GOG", "DRM-free", "Ubisoft Connect", "Rockstar",
    ...unique([...drms, f.drm === "all" ? "" : f.drm]),
  ])];
  return (
    <>
      <Select
        label="Delivery"
        value={f.type}
        options={[
          ["all", "All formats"],
          ["key", "Keys"],
          ["direct", "Direct"],
          ["account", "Accounts"],
          ["gift", "Gifts"],
          ["unknown", "Unspecified"],
        ]}
        onChange={(type) => set({ ...f, type })}
      />
      <Select
        label="Activation"
        value={f.drm}
        options={[["all", "All platforms"], ...drm]}
        onChange={(drm) => set({ ...f, drm })}
      />
      <Select
        label="Offer region"
        value={f.region}
        options={[["all", "All available"], [cc, regionLabel(cc)], ["Global", "Global only"], ...areas]}
        onChange={(region) => set({ ...f, region })}
      />
    </>
  );
}
export const Attribution = () => (
  <a className="attribution" href="https://superduperbundle.com/" target="_blank" rel="noreferrer">
    Prices by SuperDuperBundle
  </a>
);
function Markets({ title, cc, f }: { title: string; cc: string; f: typeof allOffers }) {
  if (f.type === "direct" || !title) return null;
  return (
    <div className="market">
      <h3>Search marketplaces</h3>
      <div className="flex">
        {getMarketLinks(title, cc, f).map((link) => (
          <a key={link.store} className="soft" href={link.url} target="_blank" rel="noreferrer">
            {link.store}
            <ExternalLink size={14} />
          </a>
        ))}
      </div>
      <p>
        These links open separate searches. Check the listing type, activation region and fees at checkout.
      </p>
    </div>
  );
}
function Warning() {
  return (
    <p className="warning">
      <Info size={18} />
      Account listings transfer access to an account. Check the store’s transfer rules and recovery risks.
    </p>
  );
}
function Seller({ f, set, stores }: Omit<Filters, "cc"> & { stores: string[] }) {
  const names = unique([...stores, f.seller === "all" ? "" : f.seller]);
  return <Select label="Store" value={f.seller} options={[["all", "All stores"], ...names]}
    onChange={seller => set({ ...f, seller })} />;
}

// Use the same snapshot, eligibility checks and currency order on cards and in the dialog.
function prices(game: Game, f: typeof allOffers) {
  return visibleOffers(game, f).sort(orderOffers);
}

function extra(g: Product) {
  return !!g.requiresBase || category(g) !== "Game" || ["dlc", "trial", "perk"].includes(g.kind);
}

function freeEligible(game: Game, f: typeof allOffers, cc: string) {
  // Free listings do not carry international key or account availability.
  if (f.type !== "all" && f.type !== "direct") return false;
  if (f.seller !== "all" && f.seller !== game.store) return false;
  if (f.region !== "all" && f.region !== cc) return false;
  const activation = game.store === "GOG" ? "DRM-free" : game.store;
  if (f.drm !== "all" && f.drm !== activation) return false;
  if (f.type === "direct" || f.region === cc) {
    if (game.store === "Steam") return game.url.startsWith("https://store.steampowered.com/");
    if (game.store === "Epic Games") return game.url.startsWith("https://store.epicgames.com/");
    if (game.store === "GOG") return game.url.startsWith("https://www.gog.com/");
    if (f.region !== "all") return false;
    return game.url.startsWith("https://freebies.indiegala.com/") ||
      game.url.startsWith("https://store.onstove.com/") || /^https:\/\/[\w-]+\.itch\.io\//.test(game.url);
  }
  return true;
}

type DealPage = Feed & { hasMore: boolean };
type PageState = {
  first: Feed;
  games: Game[];
  pageById: Map<string, number>;
  page: number;
  hasMore: boolean;
  partial: boolean;
};

// Preserve the position of every existing game. If a later source lists it
// again, add its offers to the same comparison instead of adding another card.
function appendPage(previous: PageState, next: DealPage): PageState {
  const games = previous.games.slice();
  const pageById = new Map(previous.pageById);
  const titles = games.map(g => productKey(g.title));
  const page = previous.page + 1;
  for (const game of next.games) {
    const title = productKey(game.title);
    const index = games.findIndex((g, i) => g.id === game.id ||
      (titles[i] === title && sameProduct(g, game)));
    if (index < 0) {
      games.push(game);
      titles.push(title);
      pageById.set(game.id, page);
    } else if (sameProduct(games[index], game)) {
      const offers = [...(games[index].offers || [])];
      for (const offer of game.offers || []) mergeOffer(offers, offer);
      games[index] = { ...games[index], offers: offers.sort(orderOffers) };
    }
  }
  return { first: previous.first, games, pageById, page, hasMore: next.hasMore,
    partial: next.sources.some(source => !source.ok) };
}

function useDealPages(first: Feed | undefined, cc: string, term: string) {
  const [state, setState] = useState<PageState>();
  const [phase, setPhase] = useState<"ready" | "busy" | "failed">("ready");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setState(undefined);
    setPhase("ready");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [first, cc, term]);
  const current = state?.first === first ? state : undefined;
  async function more() {
    if (!first || term || request.current || current?.hasMore === false) return;
    const controller = new AbortController();
    request.current = controller;
    setPhase("busy");
    let pages = current || { first, games: first.games, pageById: new Map<string, number>(),
      page: 0, hasMore: true, partial: false };
    const size = pages.games.length;
    try {
      // The featured list can overlap a sale page. Skip one duplicate-only
      // batch, without scanning an entire store for a restrictive filter.
      for (let attempt = 0; attempt < 2; attempt++) {
        const params = new URLSearchParams({ cc, page: String(pages.page + 1) });
        const result = await json<DealPage>("/api/deals?" + params, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
        });
        if (controller.signal.aborted) return;
        if (!Array.isArray(result.games) || typeof result.hasMore !== "boolean") throw Error();
        pages = appendPage(pages, result);
        if (!pages.hasMore || pages.games.length > size) break;
      }
      setState(pages);
      setPhase("ready");
    } catch {
      if (!controller.signal.aborted) setPhase("failed");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return { current, more, phase };
}

type DealProps = Filters & {
  setCC: (c: string) => void;
  data?: Feed;
  controls: Controls;
  term: string;
  matches: Game[];
  list: boolean;
  failed: boolean;
  retry: () => void;
};
export function Deals({ cc, setCC, f, set, data, controls, term, matches, list, failed, retry }: DealProps) {
  const [refine, change] = useState(defaults);
  useEffect(() => change(defaults), [term, cc]);
  const { query, dlc } = searchTerm(term);
  const { current, more, phase } = useDealPages(data, cc, term);
  const products = current?.games || data?.games || [];
  const all = products.flatMap(g => g.offers || []);
  const missing = data?.sources.filter(s => !s.ok).map(s => s.name) || [];
  const external = f.type === "account" || f.type === "gift";
  const active = [...Object.values(refine), f.seller].filter(value => value !== "all").length;
  const reset = () => {
    change(defaults);
    set(allOffers);
  };
  const changed = active > 0 || Object.values(f).some(v => v !== "all");
  const relevant = matches.filter(g =>
    (!dlc || g.kind === "dlc" || g.productType === "DLC" || g.productType === "Pack") &&
    (Number.isFinite(relevance(g.title, query)) || g.id === "steam-" + query));
  const pool = [...products, ...relevant];
  const fits = (g: Game) => (refine.content === "all" || category(g) === refine.content) &&
    (refine.edition === "all" || (version(g) || "unmarked") === refine.edition);
  const sort = (a: Game, b: Game) => {
    const left = a.offers?.[0], right = b.offers?.[0];
    if (refine.sort === "title") return a.title.localeCompare(b.title);
    if (refine.sort === "popularity") return popularity(b) - popularity(a) || compareProducts(a, b, query);
    if (left && right && refine.sort === "lowest") return orderOffers(left, right);
    if (left && right && refine.sort === "savings") return (right.discount || 0) - (left.discount || 0);
    if (current && refine.sort === "all") {
      const batch = (current.pageById.get(a.id) || 0) - (current.pageById.get(b.id) || 0);
      if (batch) return batch;
    }
    return compareProducts(a, b, query);
  };
  const free = relevant.filter(g => fits(g) && freeEligible(g, f, cc)).sort(sort);
  const paid = products.filter(fits).flatMap(game => {
    const offers = prices(game, f);
    return offers.length ? [{ ...game, kind: "deal" as const, offers, url: offers[0].url }] : [];
  }).sort(sort);
  const games = paid.filter(g => !extra(g));
  const extras = paid.filter(extra);
  const freeGames = free.filter(g => !extra(g));
  const prominent = (g: Game) => g.kind !== "play" || relevance(g.title,query) === 0 ||
    g.id === "steam-" + query || (popularFree(g) && relevance(g.title,query) < 3);
  const freebies = freeGames.filter(prominent);
  const otherFree = freeGames.filter(g => !prominent(g));
  const freeExtras = free.filter(extra);
  const pricedControls = {
    ...controls,
    open: (item: Game) => {
      const full = products.find(g => g.id === item.id && g.title === item.title);
      controls.open(full ? { ...item, offers: full.offers } : item);
    },
  };
  const unavailable = !data && failed || !!data?.sources.length && missing.length === data.sources.length;
  const loading = !data && !failed;
  const attribution = paid.some(g => g.offers.some(o => o.source === "SuperDuperBundle"));
  return (
    <div className="priceSearch">
      <div className="filterbar">
        <Country cc={cc} set={setCC} />
        <OfferFilters cc={cc} f={f} set={set} drms={all.map(o => o.drm)} />
      </div>
      <div className="refineTools">
        <details className="dealRefine">
          <summary>
            More filters & sorting {active > 0 && <b>{active}</b>}
            <ChevronDown size={15} />
          </summary>
          <div className="filterbar">
            <Select label="Content" value={refine.content}
              options={[["all", "All content"], ...unique(pool.map(category))]}
              onChange={content => change({ ...refine, content })} />
            <Select label="Edition" value={refine.edition} options={[
              ["all", "All editions"], ...unique(pool.map(version)),
              ...(pool.some(g => !version(g)) ? [["unmarked", "Unspecified"]] : []),
            ]} onChange={edition => change({ ...refine, edition })} />
            <Seller f={f} set={set} stores={[...all.map(o => o.store), ...relevant.map(g => g.store)]} />
            <Select label="Sort by" value={refine.sort} options={[
              ["all", term ? "Best match" : "Featured"], ["popularity", "Popularity"],
              ["lowest", "Price by currency"], ["savings", "Discount"], ["title", "Title"],
            ]} onChange={sort => change({ ...refine, sort })} />
          </div>
        </details>
        <button className="text resetPrices" disabled={!changed} onClick={reset}>
          <RotateCcw size={14} /> Reset filters
        </button>
      </div>
      {(f.type === "account" || paid.some(g => g.offers[0]?.type === "account")) && <Warning />}
      {freeGames.length > 0 && (
        <section className="comparisonGroup">
          <h2>Free games</h2>
          {!!freebies.length && <Cards games={freebies} list={list} controls={controls} />}
          {!!otherFree.length && (
            <details className="dealRefine relatedFree" key={query}>
              <summary>
                {freebies.length ? "More free matches" : "Related free games"} ({otherFree.length}) <ChevronDown size={15} />
              </summary>
              <Cards games={otherFree} list={list} controls={controls} />
            </details>
          )}
        </section>
      )}
      {games.length > 0 && (
        <section className="comparisonGroup">
          <div className="dealHeading">
            <h2>Game price comparison</h2>
            {attribution && <Attribution />}
          </div>
          <Cards games={games} list={list} controls={pricedControls} />
        </section>
      )}
      {(freeExtras.length > 0 || extras.length > 0) && (
        <section className="comparisonGroup">
          <div className="dealHeading">
            <h2>DLC & extra pack prices</h2>
            {!games.length && attribution && <Attribution />}
          </div>
          {!!freeExtras.length && <Cards games={freeExtras} list={list} controls={controls} />}
          {!!extras.length && <Cards games={extras} list={list} controls={pricedControls} />}
        </section>
      )}
      {loading ? (
        <div className="loader">Checking store prices…</div>
      ) : unavailable ? (
        <div className="empty">
          Price feeds are unavailable.
          <button className="soft" onClick={retry}>Retry</button>
        </div>
      ) : external && !paid.length ? (
        <div className="marketPrompt">
          {term ? "No matching " + f.type + " prices. Check individual listings below."
            : "Search for a game to find " + f.type + " listings on marketplaces."}
        </div>
      ) : !paid.length && !free.length ? (
        <div className="empty">
          <Search size={26} />
          <h3>{changed ? "No matching prices" : "No prices found"}</h3>
          {changed ? <button className="soft" onClick={reset}>Clear filters</button> :
            <p>Try a shorter title or a different region.</p>}
        </div>
      ) : !!missing.length && (
        <p className="coverage">{missing.join(", ")} unavailable. Prices may be incomplete.</p>
      )}
      {!term && data && !unavailable && (
        <div className="more moreDeals">
          <span role="status">
            {phase === "failed" ? "Couldn’t load more deals. Your results are still here."
              : phase === "busy" ? ""
              : current && !current.hasMore ? "You’ve reached the end of these deals."
              : current && !paid.some(g => current.pageById.get(g.id) === current.page)
                ? "No new matches on this page. Try another page or reset your filters."
              : current?.partial ? "Some stores are unavailable. Prices may be incomplete." : ""}
          </span>
          {current?.hasMore !== false &&
            <button className="soft" disabled={phase === "busy"} onClick={more}>
              {phase === "failed" ? <>Retry <RotateCcw size={16}/></>
                : phase === "busy" ? "Loading deals…" : <>Show more <ChevronDown size={16}/></>}
            </button>}
        </div>
      )}
      {term && <Markets title={term} f={f} cc={cc} />}
    </div>
  );
}

function Listing({ offer, lowest }: { offer: Offer; lowest: boolean }) {
  const aggregator = offer.source === "SuperDuperBundle";
  const label = aggregator ? "See offers" : "See in store";
  return (
    <div className="offerRow">
      <div className="offerInfo">
        <span className="offerName">{offer.store}{lowest && <b>Lowest</b>}</span>
        <p title={offer.checkedAt ? "Checked " + date(offer.checkedAt, true) : undefined}>
          {[offer.type === "direct" ? "Direct" : types[offer.type] || "Unspecified",
            offer.drm !== "Unknown" ? offer.drm : "Activation unknown",
            regionLabel(offer.region)].filter(Boolean).join(" · ")}
        </p>
        {aggregator && <small>Via SuperDuperBundle</small>}
      </div>
      <Price offer={offer} region={offer.currency === "USD" && offer.region !== "US"} />
      <a className="soft listingLink" href={offer.url} target="_blank" rel="noreferrer"
        title={label + " · " + offer.store}>
        {label} <ExternalLink size={13} />
      </a>
    </div>
  );
}

export function Compare({ g, cc, initial }: { g: Product; cc: string; initial: typeof allOffers }) {
  const [f, set] = useState(initial);
  const offers = g.offers || [];
  const rows = prices(g, f);
  const currencies = [...new Set(rows.map(o => o.currency))];
  const changed = Object.values(f).some(v => v !== "all");
  const details = [version(g), g.requiresBase && "Requires the base game"].filter(Boolean).join(" · ");
  return (
    <>
      {details && <p className="productSummary">{details}</p>}
      <div className="filterbar priceFilters">
        <OfferFilters f={f} cc={cc} set={set} drms={offers.map(o => o.drm)} />
        <Seller f={f} set={set} stores={offers.map(o => o.store)} />
      </div>
      <div className="priceTools">
        <span role="status">
          {rows.length} {rows.length === 1 ? "offer" : "offers"}
          {rows.length > 1 && (currencies.length > 1 ? " · Lowest by currency" : " · Lowest first")}
        </span>
        <button className="text resetPrices" disabled={!changed} onClick={() => set(allOffers)}>
          <RotateCcw size={14} /> Reset filters
        </button>
      </div>
      <div className="offerViewport" tabIndex={0} role="region" aria-label="Store offers"
        key={[f.type, f.drm, f.region, f.seller].join("|")}>
        {(f.type === "account" || rows.some(o => o.type === "account")) && <Warning />}
        {!rows.length ? (
          <div className="empty">
            <p>No matching prices</p>
            {changed && <button className="soft" onClick={() => set(allOffers)}>Clear filters</button>}
          </div>
        ) : (
          <>
            {currencies.map(currency => (
              <div key={currency} className="offers">
                {currencies.length > 1 && <h4>{currency}</h4>}
                {rows.filter(o => o.currency === currency).map((o, i) =>
                  <Listing key={offerKey(o)} offer={o} lowest={i === 0 && rows.some(r =>
                    r.currency === currency && r.price > o.price)} />)}
              </div>
            ))}
            <p className="hint">Confirm the edition, activation region and final price at checkout.</p>
            {rows.some(o => o.source === "SuperDuperBundle") && <Attribution />}
          </>
        )}
        <Markets title={g.title} cc={cc} f={f} />
      </div>
    </>
  );
}

export function Calendar({ now }: { now: number }) {
  const [store, choose] = useState("All stores");
  const events = sales.filter(
    (s) => (store === "All stores" || s.store === store) && Date.parse(s.endsAt) > now,
  );
  function download(s: (typeof sales)[number]) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([calendarFile(s)], { type: "text/calendar;charset=utf-8" }));
    a.download = s.store + " " + s.title + ".ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  return (
    <section className="calendar">
      <div className="sectionTitle">
        <h1>Sales calendar</h1>
        <Select
          label="Store"
          value={store}
          options={["All stores", ...new Set(sales.map((s) => s.store))]}
          onChange={choose}
        />
      </div>
      {["Happening now", "Coming up"].map((name, i) => {
        const group = events.filter((s) => Date.parse(s.startsAt) > now === !!i);
        if (!group.length) return null;
        return (
          <section className="block" key={name}>
            <h2>{name}</h2>
            {group.map((s) => (
              <div className="saleRow" key={s.store + s.startsAt}>
                <div className="logoBg">
                  <Mark store={s.store} size={27} />
                </div>
                <div className="eventName">
                  <span>
                    {s.store}
                    {s.kind === "Demos" ? " · Demos" : ""}
                  </span>
                  <h3>
                    <a href={i ? s.source : s.url} target="_blank" rel="noreferrer">
                      {s.title}
                    </a>
                  </h3>
                </div>
                <div className="schedule">
                  <span title={date(s.startsAt, true) + " – " + date(s.endsAt, true)}>
                    {date(s.startsAt)}
                    {new Date(s.startsAt).getFullYear() !== new Date(s.endsAt).getFullYear()
                      ? ", " + new Date(s.startsAt).getFullYear()
                      : ""}{" "}
                    – {date(s.endsAt)}, {new Date(s.endsAt).getFullYear()}
                  </span>
                  <a href={s.source} target="_blank" rel="noreferrer">
                    Official dates
                  </a>
                </div>
                <div className={"timing " + (i ? "" : "live")}>
                  <Clock3 size={15} />
                  {i ? "Starts " : "Ends "}
                  {Math.abs(Date.parse(i ? s.startsAt : s.endsAt) - now) < 604800000 ? "in " : ""}
                  {left(i ? s.startsAt : s.endsAt, now)}
                </div>
                <button
                  aria-label={"Add " + s.store + " " + s.title + " to calendar"}
                  title="Download calendar reminder"
                  className="soft"
                  onClick={() => download(s)}
                >
                  <CalendarPlus size={18} />
                  <span>Add to calendar</span>
                </button>
              </div>
            ))}
          </section>
        );
      })}
      {!events.length && <div className="empty">No more announced sales for this store.</div>}
      <p className="hint">
        Dates follow your device’s time zone. Steam festivals use 10 a.m. Pacific where no time was announced.
        GOG’s start uses the announcement time.
      </p>
    </section>
  );
}
