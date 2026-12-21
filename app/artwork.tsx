import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Game } from "./catalog";
import { coverKey } from "./cover-key.mjs";
import "./artwork.css";

type Props = { game: Game; wide?: boolean; eager?: boolean; fallback: ReactNode };
type Covers = { titles: Record<string, number>; assets: Record<string, string[]> };

type EpicIndex = Record<string, string[]>;
let epicData: Promise<EpicIndex> | undefined;
let epicCache: EpicIndex | undefined;

// Resolve only exact title matches against the public catalog. Slugs are
// restricted to product pages. No account title is sent to a search service.
function useEpicListing(game: Game) {
  const eligible = game.store === "Epic Games" && !!game.imported;
  const [data, setData] = useState(() => epicCache);
  useEffect(() => {
    if (!eligible || data) return;
    let current = true;
    epicData ??= import("./epic-art.json").then(m => m.default)
      .catch(() => ({})).then(index => (epicCache = index));
    epicData.then(index => { if (current) setData(index); });
    return () => { current = false; };
  },[eligible, data]);
  const key = eligible && data && coverKey(game.title);
  return key && data && Object.hasOwn(data, key) ? data[key] : [];
}

export function useStoreLink(game: Game) {
  const [,slug] = useEpicListing(game);
  if (!slug || !game.url.startsWith("https://store.epicgames.com/en-US/browse?")) return game.url;
  if (/^bundles\/[\w-]+$/.test(slug)) return "https://store.epicgames.com/" + slug;
  return /^[\w-]+$/.test(slug) ? "https://store.epicgames.com/en-US/p/" + slug : game.url;
}

// One local asset chunk for the whole library. No titles, IDs or store
// accounts are submitted to a lookup service when the library opens.
let pending: Promise<Covers> | undefined;
let cached: Covers | undefined;
function loadCovers() {
  pending ??= import("./cover-index.json")
    .then(({ default: covers }) => covers)
    .catch(() => ({ titles: {}, assets: {} }))
    .then((covers) => (cached = covers));
  return pending;
}

function steamId(game: Game, covers?: Covers) {
  // A known Steam ID always wins, even if a different game has the same name.
  const id = game.id.match(/^steam-(\d{1,10})$/)?.[1] ||
    game.url?.match(/^https:\/\/store\.steampowered\.com\/app\/(\d{1,10})(?:[/?]|$)/)?.[1] ||
    game.image?.match(/^https:\/\/[\w.-]+\.steamstatic\.com\/(?:store_item_assets\/)?steam\/apps\/(\d{1,10})\//)?.[1];
  if (id) return Number(id);
  if (!covers) return;
  const name = coverKey(game.title);
  const base = name.replace(/ (?:standard|premium|digital deluxe|deluxe|complete|ultimate|definitive|game of the year) edition$/, "");
  const match = covers.titles[name] || covers.titles[base];
  return Number.isSafeInteger(match) && match > 0 ? match : undefined;
}

function steamImages(game: Game, covers: Covers, wide: boolean, id = steamId(game, covers)) {
  if (!id) return [];
  const root = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/" + id + "/";
  const [main, header, hero] = covers.assets[id] || ["capsule_616x353.jpg", "header.jpg"];
  const cover = header?.includes("_2x.") && !main?.includes("_2x.") ? [header, main] : [main, header];
  return (wide ? [hero, ...cover] : cover).filter(Boolean).map((path) => root + path);
}

export function Artwork(props: Props) {
  return <Picture key={props.game.id} {...props} />;
}

function Picture({ game, wide = false, eager = false, fallback }: Props) {
  const backdrop = useRef<HTMLCanvasElement>(null);
  const [path] = useEpicListing(game);
  const epicArt = path?.startsWith("https://cdn2.unrealengine.com/") ? path :
    path && path.startsWith("/") && "https://cdn1.epicgames.com" + path +
    (wide ? "?h=900&w=1600&quality=high&resize=1" : "?h=540&w=960&quality=high&resize=1");
  const [failed, setFailed] = useState<string[]>([]);
  const [covers, setCovers] = useState(() => cached);
  const imported = game.imported && (game.store === "Steam" || game.store === "Epic Games");
  const needCovers = imported || !game.image || failed.length > 0;
  useEffect(() => {
    if (!needCovers || covers) return;
    let active = true;
    loadCovers().then((index) => {
      if (active) setCovers(index);
    });
    return () => { active = false; };
  }, [needCovers, covers]);

  // Wait for the shared lookup before requesting a low-resolution imported
  // Steam header. Feed artwork can render immediately, even on a cold cache.
  const fromIndex = needCovers && covers ? steamImages(game, covers, wide) : [];
  // Removed demos and old betas may no longer have their own capsule.
  // Use a matching base game's illustration last, keeping the original label.
  const demoKey = coverKey(game.title).replace(/ (?:open beta|closed beta|beta test|demo|playtest)$/, "");
  const demoId = covers && demoKey !== coverKey(game.title) && covers.titles[demoKey];
  const demoArt = covers && typeof demoId === "number" ? steamImages(game,covers,wide,demoId) : [];
  const preferIndex = imported && (!game.image || /\/(?:header|capsule_\d+x\d+)\.jpg(?:\?|$)/.test(game.image));
  const candidates = [
    wide && game.hero,
    !preferIndex && game.image,
    ...fromIndex,
    epicArt,
    preferIndex && covers && game.image,
    !wide && game.hero,
    ...demoArt,
  ];
  const url = candidates.find((src): src is string => !!src && !failed.includes(src));
  if (!url) return fallback;
  return <>
    <img
      key={url}
      alt=""
      className={wide ? "art" : "art fittedArt"}
      src={url}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={wide ? "high" : "auto"}
      onLoad={({ currentTarget: image }) => {
        image.dataset.loaded = "";
        // A tiny color wash fills unused space around square and portrait covers.
        // Reuse the decoded image without another download or reading its pixels.
        const canvas = backdrop.current;
        if (canvas) canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      }}
      onError={() => setFailed((old) => [...old, url])}
      referrerPolicy="no-referrer"
    />
    {!wide && <canvas key={"backdrop-" + url} ref={backdrop} className="artBackdrop" width={4} height={3} aria-hidden="true" />}
  </>;
}
