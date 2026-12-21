import { popularity } from "@/server/products.mjs";
import { productType } from "./product";
import { addUSOffers } from "@/server/prices.mjs";
export type Kind = "play" | "keep" | "perk" | "trial" | "dlc" | "upcoming" | "deal";
export type Offer = {
  store: string;
  url: string;
  type: string;
  drm: string;
  region: string;
  price: number;
  currency: string;
  originalPrice?: number;
  discount?: number;
  source: string;
  checkedAt?: string;
  endsAt?: string;
};
export type Game = {
  id: string;
  title: string;
  image: string;
  hero?: string;
  store: string;
  kind: Kind;
  url: string;
  description?: string;
  startsAt?: string;
  endsAt?: string;
  originalPrice?: number;
  currency?: string;
  platforms?: string[];
  genre?: string;
  source?: string;
  offers?: Offer[];
  owned?: boolean;
  imported?: boolean;
  productType?: string;
  reviewCount?: number;
  rating?: number;
  edition?: string;
  requiresBase?: boolean;
};
export type Feed = {
  matches?: Game[];
  games: Game[];
  sources: { name: string; ok: boolean; count: number }[];
  updated: number;
};
export type Shelf = "saved" | "claimed";
export type Profile = {
  entries: { game: Game; shelf: Shelf; recorded: number }[];
  steam?: string;
  local?: boolean;
  login?: boolean;
  sync?: boolean;
};
export const stores = [
  "Steam",
  "Epic Games",
  "GOG",
  "Prime Gaming",
  "IndieGala",
  "itch.io",
  "STOVE",
  "Other",
];
export const logos: Record<string, string> = {
  Steam: "steam",
  "Epic Games": "epicgames",
  GOG: "gogdotcom",
  "Prime Gaming": "prime",
  "itch.io": "itchdotio",
  Ubisoft: "ubisoft",
  EA: "ea",
};
export const kindLabel: Record<Kind, string> = {
  play: "Free to play",
  keep: "Free to keep",
  trial: "Free trial",
  perk: "With Prime",
  dlc: "Free DLC",
  upcoming: "Coming soon",
  deal: "Deal",
};
export const types: Record<string, string> = {
  unknown: "Unspecified",
  key: "Key",
  direct: "Store",
  gift: "Gift",
  account: "Account",
};
export const countries =
  "US GB CA AU DE FR ES IT NL IN BR MX AR JP KR TR PL PT SE NO DK FI IE NZ ZA CH BE AT CZ GR HU RO UA SA AE ID MY PH SG TH VN TW HK CL CO PE IL PK".split(
    " ",
  );
export function regionLabel(cc: string) {
  return /^[A-Z]{2}$/.test(cc) ? new Intl.DisplayNames("en", { type: "region" }).of(cc) || cc : cc;
}
export function money(n: number, c = "USD") {
  try {
    return Intl.NumberFormat("en-US", { style: "currency", currency: c }).format(n);
  } catch {
    return c + " " + n;
  }
}
export function date(time: string, full = false) {
  return new Date(time).toLocaleString(
    "en-US",
    full
      ? {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        }
      : { month: "short", day: "numeric" },
  );
}
export function left(time: string, now: number, precise = false) {
  const remaining = Math.ceil((Date.parse(time) - now) / 60000);
  if (remaining <= 0) return "Ended";
  const days = Math.floor(remaining / 1440),
    hours = Math.floor(remaining / 60) % 24,
    minutes = remaining % 60;
  if (days >= 7 && !precise) return date(time);
  return [days ? days + "d" : "", days || hours ? hours + "h" : "", !days || precise ? minutes + "m" : ""]
    .filter(Boolean)
    .join(" ");
}
export const active = (g: Game, now: number) =>
  (!g.endsAt || Date.parse(g.endsAt) > now) &&
  (g.kind === "upcoming" ? !!g.startsAt && Date.parse(g.startsAt) > now :
      !g.startsAt || Date.parse(g.startsAt) <= now);
export function contentType(g: Game) {
  const type = g.productType || productType(g.title, g.kind);
  return g.requiresBase && type === "Game" ? "DLC" : type;
}
export const isLimitedGame = (g: Game) => g.kind === "keep" && !!g.endsAt && contentType(g) === "Game";
export const playable = (g: Game) =>
  (g.kind === "play" || g.kind === "keep") && contentType(g) === "Game";
export function thisMonth(date: string | undefined, now: number) {
  const today = new Date(now);
  const time = Date.parse(date || "");
  return time >= now && time < new Date(today.getFullYear(), today.getMonth()+1, 1).getTime();
}
export const claimable = (g: Game) => ["keep", "perk", "dlc"].includes(g.kind);
export const visibleOffers = (game: Game, filters: typeof allOffers) => {
  const { type, drm, region, seller } = filters;
  return (game.offers || []).filter(
    (o) =>
      (seller === "all" || o.store === seller) &&
      (type === "all" || o.type === type) &&
      (drm === "all" || drm === o.drm) &&
      (region === "all" || region === o.region),
  );
};
export const allOffers = { seller: "all", type: "all", drm: "all", region: "all" };
export const allFree = {
  kind: "all",
  store: "All stores",
  sort: "Featured",
  platform: "all",
  unclaimed: false,
  includeAll: false,
};
export const popularFree = (g: Game) => (g.reviewCount || 0) >= 100 && (g.rating || 0) >= 70;
const standardListing = (g: Game) => g.store !== "itch.io" || popularFree(g);

// A missing review match affects position, never the availability of other stores' offers.
export function rankedFree(games: Game[]) {
  return [...games].sort((a, b) =>
    Number(popularFree(b)) - Number(popularFree(a)) || popularity(b) - popularity(a),
  );
}
export function highlights(games: Game[], now = Date.now()) {
  return rankedFree(games.filter(g =>
    isLimitedGame(g) && active(g, now) && standardListing(g) && (g.hero || g.image),
  ));
}

export function freeResults(games: Game[], filter: typeof allFree, owns: (game: Game) => boolean) {
  const result = games.filter(
    (g) =>
      (g.kind === filter.kind ||
        filter.kind === "all" ||
        (filter.kind === "limited" && isLimitedGame(g)) ||
        (filter.kind === "extras" && contentType(g) !== "Game")) &&
      (filter.store === "All stores" ? filter.includeAll || standardListing(g) : g.store === filter.store) &&
      (filter.platform === "all" || g.platforms?.includes(filter.platform)) &&
      !(filter.unclaimed && owns(g)),
  );
  if (filter.sort === "Ending soon")
    return result.sort(
      (a, b) => (Date.parse(a.endsAt || "") || Infinity) - (Date.parse(b.endsAt || "") || Infinity),
    );
  if (filter.sort === "Title") return result.sort((a, b) => a.title.localeCompare(b.title));
  return result;
}

const groups = [
  ["limited", "All limited-time free games"],
  ["play", "Top free games"],
  ["keep", "Giveaways with no end date"],
  ["perk", "Included with Prime"],
  ["extras", "DLC, packs & extras"],
  ["trial", "Free trials"],
  ["upcoming", "Coming soon"],
] as const;
export function sections(games: Game[], featured: boolean) {
  const byKind = new Map<string, Game[]>();
  for (const game of games) {
    const name = game.kind === "upcoming" ? "upcoming" : contentType(game) !== "Game"
      ? "extras" : isLimitedGame(game) ? "limited" : game.kind;
    if (!byKind.has(name)) byKind.set(name, []);
    byKind.get(name)!.push(game);
  }
  if (featured) {
    for (const [name, rows] of byKind) byKind.set(name, rankedFree(rows));
  }
  return groups.map(([id,title]) => ({ id, title, games: byKind.get(id) || [] })).filter(s => s.games.length);
}

export async function json<T>(path: string, options: RequestInit = {}) {
  const response = await fetch(path, options);
  if (!response.ok) throw new Error("Request failed");
  return (await response.json()) as T;
}

export async function fetchFeed(path: string, options: RequestInit): Promise<Feed> {
  const params = new URL(path, window.location.origin).searchParams;
  if (path.startsWith("/api/deals?") && params.get("cc") === "US") {
    return addUSOffers(json<Feed>(path + "&browser=1", options), params.get("q") || "");
  }
  return json<Feed>(path, options);
}
