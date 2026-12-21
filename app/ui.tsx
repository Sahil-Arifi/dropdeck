import { Artwork } from "./artwork";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Touch } from "react";
import {
  Bell,
  Bookmark,
  Check,
  Pause,
  Play,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Coffee,
  Gamepad2,
  Gift,
  Globe2,
  LayoutGrid,
  List,
  Search,
  Store,
  Zap,
  X,
} from "lucide-react";
import { Shuffle } from "./shuffle";
import { contentType, date, left, logos, money, kindLabel, types, type Game, type Offer } from "./catalog";

export function Mark({ store, size = 17 }: { store: string; size?: number }) {
  return logos[store] ? (
    <img className="storemark" src={"/stores/" + logos[store] + ".svg"} width={size} height={size} alt="" />
  ) : store === "IndieGala" ? (
    <b className="ig" aria-hidden="true">
      IG
    </b>
  ) : store === "Other" ? (
    <Globe2 size={size} />
  ) : (
    <Store size={size} />
  );
}
function TitleCover({ title }: { title: string }) {
  const name = title.replace(/[®™©]/g, "").trim();
  const monogram = name.split(/\s+/).slice(0, 3).map(word => Array.from(word)[0]).join("");
  let index = 0;
  for (const char of name) index = (index * 31 + char.charCodeAt(0)) % 6;
  return (
    <div className="titleCover" aria-hidden="true" data-ink={index}>
      <span className={name.length > 24 ? "long" : name.length <= 10 ? "short" : ""}>{name}</span>
      <b>{monogram}</b>
    </div>
  );
}

export function Art({ game, wide = false, eager = false }: { game: Game; wide?: boolean; eager?: boolean }) {
  return <Artwork game={game} wide={wide} eager={eager} fallback={<TitleCover title={game.title} />} />;
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  async function dismiss() {
    const d = dialog.current;
    if (!d || d.hasAttribute("data-closing")) return;
    d.dataset.closing = "";
    // The native focus trap stays in place until the exit finishes.
    await Promise.allSettled(d.getAnimations().map((a) => a.finished));
    if (d.open) close();
  }
  return (
    <dialog
      className={wide ? "wide" : ""}
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) dismiss();
      }}
    >
      <div className="modalInner">
        <button className="circle close" onClick={dismiss} aria-label="Close">
          <X size={19} />
        </button>
        {children}
      </div>
    </dialog>
  );
}
export { Select } from "./select";

export const tabs = ["Discover", "Deals", "Sales calendar", "Library"] as const;
export type Tab = (typeof tabs)[number];
export function Header({
  tab,
  navigate,
  query,
  onQuery,
  onSubmit,
  alerts,
  automation,
  shuffle,
  armed,
  profile,
  unread,
}: {
  tab: Tab;
  navigate: (v: Tab) => void;
  query: string;
  onQuery: (s: string) => void;
  onSubmit: () => void;
  alerts: () => void;
  automation: () => void;
  shuffle: () => void;
  armed: boolean;
  profile: () => void;
  unread: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const row = nav.current!;
    const active = row.querySelector<HTMLElement>("[aria-current]")!;
    const measure = () => {
      row.style.setProperty("--tab-left", active.offsetLeft + "px");
      row.style.setProperty("--tab-width", active.offsetWidth + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const button of row.children) observer.observe(button);
    return () => observer.disconnect();
  }, [tab]);
  useEffect(() => {
    function hotkey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    }
    document.addEventListener("keydown", hotkey);
    return () => document.removeEventListener("keydown", hotkey);
  }, []);
  const [search, setSearch] = useState(false);
  useEffect(() => {
    if (tab !== "Deals" && document.activeElement !== ref.current) setSearch(false);
  }, [tab]);
  return (
    <header>
      <div className={"container top " + (search ? "searching" : "")}>
        <button className="brand" aria-label="Dropdeck" onClick={() => navigate("Discover")}>
          <img width="34" height="31" alt="" src="/favicon.svg?v=2" />
          <span>Dropdeck</span>
        </button>
        <nav ref={nav} aria-label="Main">
          {tabs.map((t) => (
            <button key={t} onClick={() => navigate(t)} aria-current={tab === t ? "page" : undefined}>
              {t}
            </button>
          ))}
          <Shuffle onPick={shuffle} />
        </nav>
        <form
          className="search"
          onClick={e=>{if (!(e.target as Element).closest("button")) ref.current?.focus();}}
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
            ref.current?.blur();
          }}
          role="search"
        >
          <Search size={19} />
          <input
            ref={ref}
            type="text"
            value={query}
            onFocus={() => setSearch(true)}
            onBlur={(e) => {
              if (!e.currentTarget.form?.contains(e.relatedTarget as Node)) setSearch(false);
            }}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search games…"
            maxLength={80}
            aria-label="Search games and prices"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onQuery("");
                setSearch(false);
                ref.current?.blur();
              }
            }}
          />
          {query || search ? (
            <button
              className="icon"
              type="button"
              onClick={() => {
                onQuery("");
                setSearch(false);
              }}
              aria-label="Clear search"
            >
              <X size={17} />
            </button>
          ) : (
            <kbd>⌘ K</kbd>
          )}
        </form>
        <div className="profile">
          <button
            className={"autoButton" + (armed ? " live" : "")}
            aria-label="Auto-claim"
            title="Auto-claim"
            onClick={automation}
          >
            <Zap size={19} />
            <span>Auto-claim</span>
          </button>
          <button className="icon alertBtn" aria-label="Notifications" onClick={alerts}>
            <Bell size={22} />
            {unread && <i />}
          </button>
          <a className="coffeeLink" href="https://buymeacoffee.com/sahilszn"
            target="_blank" rel="noopener noreferrer" aria-label="Buy me a coffee" title="Buy me a coffee">
            <Coffee size={17} aria-hidden="true"/><span>Buy me a coffee</span>
          </a>
          <a className="sourceLink icon" href="https://github.com/Sahil-Arifi/dropdeck"
            target="_blank" rel="noopener noreferrer" aria-label="Dropdeck on GitHub" title="View source on GitHub">
            <img width="20" height="20" src="/github.svg" alt=""/>
          </a>
          <button onClick={profile} aria-label="Accounts and settings" className="avatar">
            <img width="36" height="36" alt="" src="/avatar.svg?v=2" />
          </button>
        </div>
      </div>
    </header>
  );
}
export function Save({ g, saved, toggle }: { g: Game; saved: boolean; toggle: () => void }) {
  const label = (saved ? "Unsave " : "Save ") + g.title;
  return (
    <button
      type="button"
      className={"save circle " + (saved ? "selected" : "")}
      onClick={toggle}
      title={label}
      aria-label={label}
      aria-pressed={saved}
    >
      <Bookmark size={18} fill="currentColor" fillOpacity={saved ? 1 : 0} />
    </button>
  );
}
export function Views({ list, set }: { list: boolean; set: (b: boolean) => void }) {
  return (
    <div className="views">
      <button className="icon" aria-label="Grid view" aria-pressed={!list} onClick={() => set(false)}>
        <LayoutGrid size={19} />
      </button>
      <button className="icon" aria-label="List view" aria-pressed={list} onClick={() => set(true)}>
        <List size={21} />
      </button>
    </div>
  );
}

export type Controls = {
  saved: ReadonlyMap<string, Game>;
  owns: (game: Game) => boolean;
  save: (g: Game) => void;
  open: (g: Game) => void;
  now: number;
};
export function Hero({
  games,
  controls,
  claim,
  suspended,
}: {
  suspended: boolean;
  games: Game[];
  controls: Controls;
  claim: (g: Game) => void;
}) {
  const [{ index, previous, step }, select] = useState<{ index: number; previous?: Game; step: number }>({
    index: 0,
    step: 1,
  });
  const [paused, pause] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [outOfView, hide] = useState(false);
  const banner = useRef<HTMLElement>(null);
  const indicators = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = indicators.current;
    const active = list?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!list || !active) return;
    // A busy giveaway week can outgrow a phone. Follow the active indicator
    // as its progress bar expands, without scrolling the dashboard itself.
    const reveal = () => {
      const item = active.getBoundingClientRect();
      const frame = list.getBoundingClientRect();
      if (item.left < frame.left) list.scrollLeft -= frame.left - item.left;
      else if (item.right > frame.right) list.scrollLeft += item.right - frame.right;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(active);
    observer.observe(list);
    return () => observer.disconnect();
  }, [index, games.length]);
  useEffect(() => {
    if (!games.length || !banner.current) return;
    let inView = true;
    const update = () => hide(document.hidden || !inView);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(banner.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [games.length]);
  const stopped = paused || suspended || outOfView;
  const touch = useRef<Touch | undefined>(undefined);
  const { now, save, open, owns, saved } = controls;
  const current = index % games.length,
    g = games[current];
  const next = games[(current + 1) % games.length];
  const preload = games.length > 1 && !stopped && (next.hero || next.image);
  useEffect(() => {
    if (!preload || (navigator as Navigator & {connection?: {saveData?:boolean}}).connection?.saveData) return;
    // Warm only the next slide, after the first image has had priority.
    const image = new Image();
    const timer = window.setTimeout(() => {
      image.fetchPriority = "low";
      image.referrerPolicy = "no-referrer";
      image.src = preload;
      image.decode().catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [preload]);
  if (!g) return null;
  function move(by: number) {
    if (!by || games.length < 2) return;
    select({ index: (current + by + games.length) % games.length, previous: g, step: Math.sign(by) });
  }
  function billboard(g: Game, leaving = false) {
    const edition = g.title.match(/(Deluxe|Ultimate|Complete|Gold|Standard) Edition$/i)?.[0];
    const title = edition
      ? g.title
          .slice(0, -edition.length)
          .trim()
          .replace(/[-–:]$/, "")
      : g.title;
    const recorded = owns(g);
    return (
      <div className={leaving ? "billboard leaving" : "billboard"}
        key={"title-" + g.id} aria-hidden={leaving || undefined} inert={leaving}>
        <div className="eyebrow">
          <Mark store={g.store} size={22} />
          {g.store === "Epic Games" ? "Epic Games Store" : g.store}
          <i />
          {edition || kindLabel[g.kind]}
        </div>
        <h1 className={title.length > 30 ? "small" : title.length > 18 ? "mid" : ""}>
          <button onClick={() => open(g)}>{title}</button>
        </h1>
        <div className="offerline">
          <strong>{g.kind === "perk" ? "With Prime" : "Free"}</strong>
          {g.originalPrice ? <s>{money(g.originalPrice, g.currency)}</s> : null}
          {g.endsAt && (
            <>
              <i />
              <span title={date(g.endsAt, true)}>
                <Clock3 size={17} />
                Ends in {left(g.endsAt, now, true)}
              </span>
            </>
          )}
          {!g.endsAt && g.genre && (
            <>
              <i />
              {g.genre}
            </>
          )}
        </div>
        <div className="actions">
          {recorded ? (
            <button className="primary" onClick={() => open(g)}>
              <Check size={19} />
              In your library
            </button>
          ) : (
            <a
              className="primary"
              href={g.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => claim(g)}
            >
              {g.kind === "play" ? <Gamepad2 size={20} /> : <Gift size={19} />}
              {g.kind === "play" ? "Play for free" : g.kind === "perk" ? "Get with Prime" : "Claim for free"}
            </a>
          )}
          <Save g={g} saved={saved.has(g.id)} toggle={() => save(g)} />
        </div>
      </div>
    );
  }
  return (
    <section
      ref={banner}
      className="spotlight"
      data-paused={stopped || undefined}
      data-changing={previous && previous.id !== g.id || undefined}
      aria-label="Featured limited-time games"
      aria-roledescription="carousel"
      data-direction={step < 0 ? "back" : "forward"}
      onTouchStart={(e) => {
        touch.current =
          e.touches.length === 1 && !(e.target as Element).closest("a,button") ? e.touches[0] : undefined;
      }}
      onTouchCancel={() => {
        touch.current = undefined;
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = undefined;
        if (!start || e.touches.length) return;
        const dx = e.changedTouches[0].clientX - start.clientX;
        const dy = e.changedTouches[0].clientY - start.clientY;
        if (Math.abs(dx) > Math.max(45, Math.abs(dy) * 1.5)) move(dx < 0 ? 1 : -1);
      }}
    >
      <div className={"panorama" + (!g.hero ? " compactArt" : "")} key={g.id}>
        <Art game={g} wide eager />
      </div>
      {previous && previous.id !== g.id && (
        <div className={"panorama leaving" + (!previous.hero ? " compactArt" : "")} key={previous.id} aria-hidden="true">
          <Art game={previous} wide eager />
        </div>
      )}
      <span className="slideStatus" aria-live={paused ? "polite" : "off"} aria-atomic="true">
        {g.title}, {current + 1} of {games.length}
      </span>
      {billboard(g)}
      {previous && previous.id !== g.id && billboard(previous, true)}
      {games.length > 1 && (
        <div
          className="slideControl"
          onKeyDown={(e) => {
            if (e.altKey || e.metaKey || e.ctrlKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
            e.preventDefault();
            const by = e.key === "ArrowLeft" ? -1 : 1;
            move(by);
            const dots = (e.target as Element).closest(".dots");
            dots?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[(current + by + games.length) % games.length]?.focus();
          }}
        >
          <div className="dots" ref={indicators}>
            <button className="pauseSlides" onClick={() => pause(!paused)}
              aria-label={paused ? "Play slideshow" : "Pause slideshow"}>
              {paused ? <Play size={13} fill="currentColor"/> : <Pause size={13} fill="currentColor"/>}
            </button>
            {games.map((item, i) => (
              <button
                key={item.id}
                onClick={() => move(i - current)}
                aria-label={"Show " + item.title}
                aria-pressed={current === i}
              >
                <span>{current === i && <i key={item.id} onAnimationEnd={() => { if (!stopped) move(1); }} />}</span>
              </button>
            ))}
          </div>
          <button className="circle" onClick={() => move(-1)} aria-label="Previous game">
            <ChevronLeft size={20} />
          </button>
          <button className="circle" onClick={() => move(1)} aria-label="Next game">
            <ChevronRight size={20} />
          </button>
        </div>
      )}
    </section>
  );
}

export function Price({ offer: o, region = false }: { offer: Offer; region?: boolean }) {
  return (
    <a className="price" href={o.url} target="_blank" rel="noopener noreferrer">
      {o.originalPrice && <s>{money(o.originalPrice, o.currency)}</s>}{" "}
      <b>
        {o.price === 0 ? "Free" : money(o.price, o.currency)}
        {region && " " + o.currency}
      </b>
    </a>
  );
}
export function Cards({
  games,
  list,
  controls,
  recorded,
}: {
  games: Game[];
  list: boolean;
  controls: Controls;
  recorded?: Map<string, number>;
}) {
  const { saved, owns, open, save, now } = controls;
  return (
    <div className={list ? "games list" : "games grid"}>
      {games.map((g, i) => {
        const offer = g.offers?.[0],
          store = offer?.store || g.store;
        const product = contentType(g);
        const owned = owns(g);
        const isDeal = g.kind === "deal",
          time = g.kind === "upcoming" ? g.startsAt : g.endsAt;
        const old = time && Date.parse(time) <= now;
        const stamp = recorded?.get(g.id);
        return (
          <article className="game" key={g.id}>
            <div className="cover">
              <Art game={g} eager={i < 4 && !recorded && g.kind === "keep"} />
              {!list && !recorded && (isDeal || product !== "Game") && <span className="productBadge">{product}</span>}
            </div>
            <div className="info">
              <h3>
                <button title={g.title} onClick={() => open(g)}>
                  {g.title}
                </button>
              </h3>
              <div className="meta">
                {store ? (
                  <span>
                    <Mark store={store} size={16} />
                    {store}
                  </span>
                ) : (
                  <span>Compare prices</span>
                )}
                {list && (isDeal && !recorded || product !== "Game") && <span>{product}</span>}
                {offer && (
                  <span className="delivery" title={[types[offer.type] || "Unspecified",offer.drm,offer.region].join(" · ")}>
                    {offer.type === "direct" ? "Direct" :
                      offer.type === "key" && offer.drm && !["Unknown","Other"].includes(offer.drm)
                        ? offer.drm+" key" : types[offer.type] || "Unspecified"}
                  </span>
                )}
                {recorded && !list && product !== "Game" && <span>{product}</span>}
                {stamp && product === "Game" && (
                  <span className="libraryDate">Added {date(new Date(stamp).toISOString())}</span>
                )}
                {!isDeal && !recorded &&
                  (old ? (
                    <span>Ended</span>
                  ) : time ? (
                    <span title={date(time, true)}>
                      <Clock3 size={14} />
                      {g.kind === "upcoming" ? "Starts " : ""}
                      {left(time, now)}
                    </span>
                  ) : null)}
              </div>
            </div>
            {!recorded && (!isDeal || owned) && (
              <span className={"tag " + (owned ? "recorded" : g.kind)}>
                {owned ? (
                  <>
                    <Check size={13} />
                    In your library
                  </>
                ) : (
                  g.kind === "dlc" && product !== "DLC" ? "Free" : kindLabel[g.kind]
                )}
              </span>
            )}
            {offer?.discount && !owned ? <span className="tag keep">−{offer.discount}%</span> : null}
            {offer && <span className="cardPrice">
              <b>{offer.price === 0 ? "Free" : money(offer.price, offer.currency)}</b>
              {offer.currency === "USD" && offer.region !== "US" ? " USD" : ""}
              {g.offers && g.offers.length>1 && <small>{g.offers.length} offers</small>}
            </span>}
            <Save g={g} saved={saved.has(g.id)} toggle={() => save(g)} />
          </article>
        );
      })}
    </div>
  );
}
