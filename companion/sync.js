// Chrome serializes this function into an isolated world on the Dropdeck tab.
export async function dashboardSync(input, expected) {
  const page = "https://games.dropdeck-app.workers.dev/#sync-claims";
  const completed = [];
  let added = 0;
  const unavailable = { error: "Couldn’t sync with Dropdeck. Check the dashboard and try again.", completed };
  const changed = {
    error: "Your Dropdeck profile changed. Turn sync off and on to choose the current library.",
    completed,
  };
  if (location.href !== page) return unavailable;

  async function library(body) {
    const response = await fetch("/api/library", {
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  async function stillBound() {
    const { target } = await chrome.storage.local.get("target");
    return target === expected && location.href === page;
  }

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

  function sanitize(game) {
    if (!game || typeof game !== "object") return null;
    const { id, title, store, url, image, kind, startsAt, endsAt } = game;
    const text = (s, max) => typeof s === "string" && s.trim() && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);
    const https = (s) => {
      if (!text(s, 2048) || !s.startsWith("https://") || !URL.canParse(s)) return false;
      const link = new URL(s);
      return !link.username && !link.password;
    };
    if (!text(id, 300) || !text(title, 320) ||
        !text(store, 72) || !https(url)) return null;
    const item = { id, title, store, url, image: https(image) ? image : "", kind };
    if (kind === "deal" && game.imported === true && game.owned === true && validImport(game)) {
      item.imported = true;
      item.owned = true;
      item.image = publicImage(item.image);
      if (game.productType) item.productType = game.productType;
      return item;
    }
    if (!["keep", "perk"].includes(kind)) return null;
    if (game.owned === true) item.owned = true;
    if (text(startsAt, 50)) item.startsAt = startsAt;
    if (text(endsAt, 50)) item.endsAt = endsAt;
    return item;
  }

  try {
    const profile = await library();
    if (location.href !== page || !Array.isArray(profile.entries)) return unavailable;
    const guest = profile.steam == null && profile.local === true;
    if (
      !guest &&
      (profile.local !== false || typeof profile.steam !== "string" || !/^\d{17}$/.test(profile.steam))
    )
      return unavailable;
    const target = guest ? "guest" : profile.steam;
    if (input === null) return { target };
    if (expected !== target || !await stillBound()) return changed;

    const games = Array.isArray(input) ? input : [input];
    const key = "dropdeck.local.1.guest";
    const entries = guest ? JSON.parse(localStorage.getItem(key) ?? "[]") : profile.entries;
    if (!Array.isArray(entries) || entries.some((e) => !e?.game?.id || !["saved", "claimed"].includes(e.shelf)))
      return unavailable;
    const claimed = entries.filter((e) => e.shelf === "claimed");
    const ids = new Set(claimed.map((e) => e.game.id));
    const titles = new Set();
    for (const entry of claimed) rememberTitle(titles, entry.game);
    const additions = [];
    const imports = [];
    const indices = [];
    const envelope = { action: "import", expected, companion: true, games: imports };
    let bytes = 0;

    async function flush() {
      if (!await stillBound()) return changed;
      const result = await library(envelope);
      if (result.ok !== true || !Number.isInteger(result.added) ||
          result.added < 0 || result.added > imports.length) return unavailable;
      added += result.added;
      completed.push(...indices);
      imports.length = indices.length = bytes = 0;
    }

    for (const [index, raw] of games.entries()) {
      const item = sanitize(raw);
      if (!item) continue;
      const identity = titleKey(item);
      if (!ids.has(item.id) && !(item.imported && titles.has(identity))) {
        if (guest) {
          additions.push({ shelf: "claimed", game: item, recorded: Date.now() });
        } else if (item.imported) {
          // Count UTF-8 bytes, leaving room for the envelope under the Worker's 16 KB limit.
          const size = new TextEncoder().encode(JSON.stringify(item)).length + 1;
          if (size > 15500) continue;
          if (bytes + size > 15500 || imports.length === 100) {
            const error = await flush();
            if (error) return { ...error, added };
          }
          imports.push(item);
          bytes += size;
        } else {
          if (!await stillBound()) return { ...changed, added };
          const result = await library({
            action: "update", shelf: "claimed", active: true, game: item, companion: true, expected,
          });
          if (result.ok !== true) return { ...unavailable, added };
          added++;
        }
        ids.add(item.id);
        rememberTitle(titles, item);
      }
      // A duplicate of a pending item is acknowledged only once that batch succeeds.
      if (imports.length && item.imported) indices.push(index);
      else completed.push(index);
    }
    if (imports.length) {
      const error = await flush();
      if (error) return { ...error, added };
    }
    // No await between reading the guest shelf and its single write.
    if (additions.length) {
      localStorage.setItem(key, JSON.stringify([...additions.reverse(), ...entries]));
      added = additions.length;
    }
    if (completed.length !== games.length)
      return { error: "Some games couldn’t be added to your library.", completed, added };
    return { ok: true, added };
  } catch {
    if (expected === "guest") completed.length = 0;
    return { ...unavailable, added };
  }
}
