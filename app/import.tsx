import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { popularity, productKey, rankProducts, relevance, searchTerm } from "@/server/products.mjs";
import { json, type Feed, type Game } from "./catalog";
import { Select } from "./select";
import { Art, Mark } from "./ui";
import "./companion.css";

// Price searches supply titles and cover art. The user chooses where they own
// the game, so never save another store's offer or a key seller's checkout URL.
const sources: Record<string, string> = {
  Steam: "https://store.steampowered.com/search/?term=",
  "Epic Games": "https://store.epicgames.com/en-US/browse?q=",
  GOG: "https://www.gog.com/en/games?query=",
  "Prime Gaming": "https://luna.amazon.com/claims",
  IndieGala: "https://freebies.indiegala.com/",
  Xbox: "https://www.xbox.com/en-US/play",
  PlayStation: "https://library.playstation.com/",
  Nintendo: "https://accounts.nintendo.com/portal/vgcs",
  "itch.io": "https://itch.io/search?q=",
  STOVE: "https://store.onstove.com/en",
};

type Props = {
  cc: string;
  catalog?: Game[];
  owns: (game: Game) => boolean;
  record: (game: Game) => Promise<unknown> | void;
};
type Search = { path: string; games: Game[]; failed: boolean };

function manualId(store: string, title: string) {
  return "import:" + store + ":" + productKey(title).slice(0, 270);
}

function libraryGame(title: string, store: string, result?: Game): Game {
  const ownOffer = result?.store === store && ["play", "keep", "perk", "dlc"].includes(result.kind);
  const steam = store === "Steam" && result?.id.match(/^steam-(\d+)$/);
  const base = sources[store];
  const fallback = base.endsWith("=") ? base + encodeURIComponent(title) : base;
  const id = ownOffer || steam ? result!.id : manualId(store, title);
  const url = ownOffer ? result!.url : steam ? "https://store.steampowered.com/app/" + steam[1] + "/" : fallback;
  return {
    id, title, store, url,
    kind: ownOffer ? result!.kind : "deal",
    productType: result?.productType,
    image: result?.image || "",
    owned: true,
    imported: true,
  };
}

export function ImportGames({ cc, catalog = [], owns, record }: Props) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [store, setStore] = useState("Steam");
  const [text, setText] = useState("");
  const [result, setResult] = useState<Search>();
  const [saving, setSaving] = useState("");
  const term = text.trim();
  const query = productKey(term);
  const { query: search, dlc } = searchTerm(term);
  const path = "/api/deals?" + new URLSearchParams({ cc, q: term, browser: "1" });
  const current = result?.path === path ? result : undefined;
  const searching = !!query && term.length >= 2;
  const waiting = searching && !current;

  useEffect(() => {
    if (!searching) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await json<Feed>(path, { credentials: "omit", signal: abort.signal });
        if (!abort.signal.aborted)
          setResult({
            path,
            games: [...(data.matches || []), ...data.games],
            failed: !data.sources.some((s) => s.ok) && !data.matches?.length,
          });
      } catch {
        if (!abort.signal.aborted) setResult({ path, games: [], failed: true });
      }
    }, 320);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [path, searching]);

  const matches = useMemo<Game[]>(() => {
    if (!query) return [];
    const found = new Map<string, Game>();
    for (const item of [...catalog, ...(current?.games || [])]) {
      if (item.kind === "trial" || item.kind === "upcoming" || item.title.length > 320) continue;
      if (dlc && item.kind !== "dlc" && !["DLC", "Pack"].includes(item.productType || "")) continue;
      if (!Number.isFinite(relevance(item.title, search)) && item.id !== "steam-" + search) continue;
      const key = productKey(item.title);
      const prior = found.get(key);
      if (!prior) {
        found.set(key, item);
        continue;
      }
      // Keep the selected store's product link even when a second feed has
      // better review coverage for the same title.
      const selected = prior.store === store || item.store !== store ? prior : item;
      const votes = popularity(item) > popularity(prior) ? item : prior;
      found.set(key, { ...selected, rating: votes.rating, reviewCount: votes.reviewCount });
    }
    return rankProducts([...found.values()], search).slice(0, 12)
      .map((game: Game) => libraryGame(game.title, store, game));
  }, [catalog, current, query, search, dlc, store]);

  async function add(game: Game) {
    if (saving || owns(game)) return;
    setSaving(game.id);
    try {
      await record(game);
    } finally {
      setSaving("");
    }
  }

  function row(game: Game, typed = false) {
    const added = owns(game);
    return (
      <li key={game.id} className="importRow">
        <div className="importCover"><Art game={game} /></div>
        <div>
          <strong>{game.title}</strong>
          <small><Mark store={store} size={13} /> {store}{typed && " · As typed"}</small>
        </div>
        <button type="button" className="soft" disabled={!!saving || added}
          aria-label={(added ? "Added " : "Add ") + game.title + " on " + store}
          onClick={() => add(game)}>
          {added ? <Check size={15} /> : <Plus size={15} />}
          {added ? "Added" : saving === game.id ? "Adding…" : "Add"}
        </button>
      </li>
    );
  }

  return (
    <div className="pad importGames">
      <h2>Add a game</h2>
      <p>Choose where you own it. Adding a title only updates your Dropdeck library.</p>
      <div className="importFields">
        <div className="field importTitle">
          <label htmlFor={inputId}>Game title</label>
          <span>
            <Search size={17} aria-hidden="true" />
            <input id={inputId} ref={input} autoFocus placeholder="Search by title" value={text} maxLength={80}
              onChange={(event) => setText(event.target.value)} />
            <button type="button" disabled={!text} aria-label="Clear title" onClick={() => {
              setText("");
              input.current?.focus();
            }}>
              <X size={16} />
            </button>
          </span>
        </div>
        <Select label="Store" options={Object.keys(sources)} value={store} onChange={setStore} />
      </div>
      <p className="importStatus" role="status">
        {waiting ? "Searching…" : current?.failed ? "Search unavailable. You can still add a title manually."
          : query && !matches.length ? "No matching titles. Check the spelling or add it as typed." : ""}
      </p>
      {query && (
        <ul className="importResults" key={path + store}>
          {matches.map((game) => row(game))}
          {!waiting && !matches.some((game) => productKey(game.title) === query) && row(libraryGame(term, store), true)}
        </ul>
      )}
    </div>
  );
}
