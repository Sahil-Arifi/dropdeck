import { z } from "zod";
import { createHash } from "node:crypto";
import { authReady, readSession, sameOrigin } from "../server/auth.mjs";
import { loadShelf, storeShelf } from "../server/storage.mjs";

const text = (limit) => z.string().trim().min(1).max(limit).regex(/^[^\x00-\x1f\x7f]+$/);
const url = text(2048).refine((value) => {
  if (!value.startsWith("https://") || !URL.canParse(value)) return false;
  const target = new URL(value);
  return !target.username && !target.password;
});

// Keep this normalization in step with the isolated companion and the library API.
// Never drop edition words, numbers, "+" signs, or distinguishable product types.
function titleKey(game) {
  let store = game.store;
  if (store === "Prime Gaming") {
    const partner = /^https:\/\/luna\.amazon\.com\/claims\/[\w-]+-(gog|epic)\/dp\//i.exec(game.url)?.[1];
    if (partner) store = partner.toLowerCase() === "epic" ? "Epic Games" : "GOG";
  }
  const name = String(game.title || "").replace(/[®™©]/g, "").normalize("NFKC").toLowerCase()
    .replace(/[’‘]/g, "'").replace(/[:\p{Pd}\s]+/gu, " ").trim();
  const type = game.productType || (game.kind === "dlc" ? "DLC" : "Game");
  return JSON.stringify([store, name, type]);
}

// A Luna partner claim may also appear in Prime's generic My Collection feed.
function rememberTitle(titles, game) {
  titles.add(titleKey(game));
  if (game.store === "Prime Gaming") titles.add(titleKey({ ...game, url: "" }));
}

// Imports accept only public product links or fixed account-independent store landing pages.
function validImport(game) {
  const { id, store, title, productType } = game;
  if (!game.owned || !game.imported || game.kind !== "deal" ||
      (productType && !/^(?:Game|DLC|Bundle|Pack|Mod|Soundtrack|Demo|Extra|Software|Expansion|Add-on)$/.test(productType)))
    return false;
  if (!URL.canParse(game.url)) return false;
  const link = new URL(game.url);
  if (link.hash || link.port || link.username || link.password || link.protocol !== "https:") return false;
  const { hostname, pathname, search, searchParams } = link;
  if (store === "Steam") {
    const app = /^\/app\/(\d{1,10})\/?$/.exec(pathname);
    return hostname === "store.steampowered.com" && !search && !!app && id === "steam-" + app[1];
  }
  const label = /^import:([a-z-]+):([\p{L}\p{N}-]+)$/u.exec(id);
  if (!label || !store || label[1].replace(/[\s_-]/g, "").toLowerCase() !== store.replace(/\s/g, "").toLowerCase() ||
      /@|https?:\/\/|\b\d{15,}\b/i.test(id + " " + title)) return false;
  if (store === "Epic Games" && hostname === "store.epicgames.com") {
    if (/^\/(?:en-US\/)?p\/[\w-]+\/?$/.test(pathname)) return !search;
    return /^\/en-US\/browse\/?$/.test(pathname) && searchParams.size === 1 && searchParams.get("q") === title;
  }
  if (search) return false;
  if (store === "GOG") return hostname === "www.gog.com" && /^\/en\/(?:account|game\/[\w-]+)\/?$/.test(pathname);
  if (store === "Prime Gaming") return hostname === "luna.amazon.com" &&
    /^\/claims(?:\/home|\/[\w-]+\/dp\/amzn1\.pg\.item\.[0-9a-f-]+)?\/?$/i.test(pathname);
  if (store === "Xbox") return game.url === "https://www.xbox.com/en-US/play" ||
      (hostname === "www.microsoft.com" && /^\/en-us\/store\/p\/[\w%-]+\/[a-z0-9]{12}\/[a-z0-9]{4}\/?$/i.test(pathname));
  if (store === "PlayStation") return game.url === "https://library.playstation.com/" ||
      (hostname === "store.playstation.com" && /^\/en-us\/product\/[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/.test(pathname));
  if (store === "Nintendo") return game.url === "https://accounts.nintendo.com/portal/vgcs";
  if (store === "IndieGala") return (hostname === "www.indiegala.com" && /^\/library\/?$/.test(pathname)) ||
    (hostname === "freebies.indiegala.com" && /^\/[\w-]+\/?$/.test(pathname));
  return false;
}

function publicImage(value) {
  if (!value || !URL.canParse(value)) return "";
  const link = new URL(value);
  if (link.protocol !== "https:" || link.username || link.password || link.port ||
      !(link.hostname === "store-images.s-microsoft.com" && /^\/image\/apps\.[a-zA-Z0-9.-]{20,220}$/.test(link.pathname)) &&
      !(link.hostname === "image.api.playstation.com" && /^\/(?:sgst\/prod|gs2-sec\/appkgo)\/[a-zA-Z0-9_./-]+$/.test(link.pathname)) &&
      !/(^|\.)(steamstatic\.com|steamcdn-a\.akamaihd\.net|gog-statics\.com|gog\.com|epicgames\.com|epicgamescdn\.com|media-amazon\.com|ssl-images-amazon\.com|indiegala\.com|indiegala-cdn\.com|indiegalacdn\.com)$/i.test(link.hostname) ||
      /\/(?:account|avatars?|profiles?|users?|orders?|transactions?|redeem|login)\//i.test(link.pathname) ||
      /(?:signature|token|credential|x-amz-|expires|[?&]sig=)/i.test(link.search)) return "";
  return link.origin + link.pathname;
}

const gameSchema = z.object({
  id: text(300),
  title: text(320),
  store: z.union([text(72), z.literal("")]).optional(),
  image: z.union([url, z.literal("")]).optional(),
  url,
  kind: z.enum(["play", "keep", "upcoming", "trial", "perk", "dlc", "deal"]),
  startsAt: z.string().max(50).optional(),
  endsAt: z.string().max(50).optional(),
  owned: z.boolean().optional(),
  imported: z.boolean().optional(),
  productType: text(48).optional(),
});
const expected = z.string().regex(/^\d{17}$/);
const change = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("copyBrowser"),
    expected,
    entries: z.array(z.object({
      game: gameSchema, shelf: z.enum(["claimed", "saved"]), recorded: z.number().int().positive(),
    })).min(1).max(50),
  }),
  z.object({
    action: z.literal("update"),
    shelf: z.enum(["claimed", "saved"]),
    active: z.boolean(),
    game: gameSchema,
    companion: z.boolean().optional(),
    expected: expected.optional(),
  }),
  z.object({
    action: z.literal("import"),
    companion: z.literal(true),
    expected,
    games: z.array(gameSchema.omit({ startsAt: true, endsAt: true }).refine(validImport)).min(1).max(100),
  }),
]);

function appendImports(entries, games) {
  const claimed = entries.filter((e) => e.shelf === "claimed");
  const ids = new Set(claimed.map((e) => e.game.id));
  const titles = new Set();
  for (const entry of claimed) rememberTitle(titles, entry.game);
  const additions = [];
  for (const game of games) {
    const key = titleKey(game);
    if (ids.has(game.id) || titles.has(key)) continue;
    ids.add(game.id);
    rememberTitle(titles, game);
    additions.push({ shelf: "claimed", game: { ...game, image: publicImage(game.image) }, recorded: Date.now() });
  }
  entries.unshift(...additions.reverse());
  return additions.length;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["POST", "GET"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  const steam = readSession(req);
  const sync = !!req.db;
  let update;
  if (req.method === "POST") {
    if (!sameOrigin(req)) return res.status(403).end();
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) return res.status(415).end();
    if (req.body?.action === "receipts") return res.status(410).end();
    if (!steam || !sync) return res.status(403).end();
    if (["import","copyBrowser"].includes(req.body?.action)) {
      if (req.body.expected !== steam) return res.status(403).end();
      if (new TextEncoder().encode(JSON.stringify(req.body)).length > 16000) return res.status(413).end();
    }
    const input = change.safeParse(req.body);
    if (!input.success) return res.status(400).end();
    update = input.data;
    if (update.action === "update") {
      const { shelf, game, active } = update;
      if (
        update.companion &&
        (update.expected !== steam || !active || shelf !== "claimed" || !["keep", "perk"].includes(game.kind))
      )
        return res.status(403).end();
      // Ownership and import flags are library metadata only, never proof of a purchase.
      const claimable = ["keep", "dlc", "perk"].includes(game.kind);
      const existing = game.owned && ["play", "deal"].includes(game.kind);
      if (shelf === "claimed" && (!game.store || (!claimable && !existing))) return res.status(400).end();
    }
  }
  if (!steam || !sync) return res.json({ local: true, login: authReady(), sync, steam, entries: [] });

  const id = createHash("sha256").update("dropdeck/v1/" + steam).digest("hex");
  try {
    const { data: { entries }, version } = await loadShelf(req.db, id);
    if (!update) return res.json({ local: false, login: true, sync, steam, entries });
    if (update.action === "copyBrowser") {
      const keys = new Set(entries.map(e=>e.shelf+"/"+e.game.id));
      const added = [];
      for (const entry of update.entries) {
        const key = entry.shelf+"/"+entry.game.id;
        if (keys.has(key)) continue;
        if (entry.shelf === "claimed" && (!entry.game.store ||
          (!["keep","dlc","perk"].includes(entry.game.kind) && !(entry.game.owned && ["play","deal"].includes(entry.game.kind))))) return res.status(400).end();
        keys.add(key);
        added.push({...entry,recorded:Math.min(Date.now(),entry.recorded)});
      }
      if (added.length) await storeShelf(req.db,id,{entries:[...added,...entries]},version);
      return res.json({ok:true,added:added.length});
    }
    if (update.action === "import") {
      const added = appendImports(entries, update.games);
      if (added) await storeShelf(req.db, id, { entries }, version);
      return res.json({ ok: true, added });
    }
    const { shelf, game, active } = update;
    const prev = entries.findIndex((e) => e.shelf === shelf && e.game.id === game.id);
    if (active === (prev !== -1)) return res.json({ ok: true });
    if (active) {
      entries.unshift({ game, shelf, recorded: Date.now() });
    } else entries.splice(prev, 1);
    await storeShelf(req.db, id, { entries }, version);
    return res.json({ ok: true });
  } catch {
    return res.status(503).json({ error: "Could not sync library" });
  }
}
