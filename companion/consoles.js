import { xboxGames } from "./console-games.js";

// Only these account list pages can be inspected in a newly created tab.
export const consoleSources = [
  ["Xbox", "https://account.microsoft.com/billing/orders?period=SevenYears&type=All", "^/billing/orders/?$"],
  ["PlayStation", "https://library.playstation.com/", "^/(?:recently-purchased(?:/[1-9][0-9]{0,3})?/?|purchased/?)?$"],
  ["Nintendo", "https://ec.nintendo.com/my/transactions/", "^/my/transactions(?:/1)?/?$"],
].map(([name, url, path]) => ({
  name, url, path, origins: [new URL(url).origin + "/*"], console: true,
}));

// Serialized into the top frame's isolated world. The worker permits only
// Microsoft’s date filter and Sony’s next-page button in its own inactive tab.
export function inspectConsole(source, scan = {}) {
  if (location.origin !== new URL(source.url).origin || !new RegExp(source.path).test(location.pathname))
    return { status: "review" };
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === "visible" &&
    !el.closest('[hidden], [aria-hidden="true"], [inert], dialog, aside, footer, form, [role="dialog"]') &&
    (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
  const list = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const text = el => el.innerText.trim();
  const wait = { status: "wait" };
  const partial = { status: "partial", titles: [] };
  if (list('h1, h2, [role="heading"], [data-qa*="sign-in"], a[href*="/login"], a[href*="/signin"], button[type="submit"]').some(el =>
    /^(sign in|log in|sign in to (your account|playstation network|nintendo account))$/i.test(text(el))))
    return { status: "sign-in" };

  const titles = new Set();
  const xboxProducts = [];
  function add(el) {
    const title = text(el);
    if (title.length > 180 || !/\p{L}/u.test(title) ||
        /[\x00-\x1f\x7f@]|https?:\/\/|[$£€¥]|\d{8,}|\b(?:[A-Z0-9]{4,6}[- ]){2,}[A-Z0-9]{4,6}\b|\b[A-Z0-9]{12,}\b/.test(title) ||
        /\b(?:[a-z0-9]{4,6}-){2,}[a-z0-9]{4,6}\b/i.test(title) ||
        /\b(?:trial|demo|soundtrack|dlc|add[- ]?on|expansion|season pass|subscription|membership|premium currency|coins?|v[- ]?bucks|points|pack|skins?|upgrade|bundle|gift|code|pre-?order|xbox game pass|nintendo switch online|playstation plus|order details|receipt)\b/i.test(title)) return;
    const name = title.replace(/\s+/g, " ");
    titles.add(name);
    return name;
  }
  // Restrict metadata checks to individual badges. Do not read a row's whole
  // text, which can also contain an order number, amount or redemption code.
  const labels = row => list(
    '[class*="status" i], [class*="badge" i], [class*="category" i], [class*="product-type" i], ' +
    '[data-testid*="status" i], [data-qa*="badge" i], [data-qa*="service" i], [data-qa*="type" i], [role="status"], ' +
    '[class*="transaction-type" i], [class*="transaction__type" i], [class*="transactionType"]', row
  );
  const excluded = row => labels(row).some(el =>
    /\b(refund\w*|cancel\w*|pending|pre-?order\w*|declined|gift\w*|expired|trial|demo|add[- ]?on|dlc|downloadable content|subscription|game pass|playstation plus|ps plus)\b/i.test(text(el))) ||
    list('img[alt*="PlayStation Plus" i], [aria-label*="PlayStation Plus" i], [data-qa*="ps-plus" i]', row).length;

  if (source.name === "PlayStation") {
    const headings = list("h1").map(text);
    const range = headings.map(value => /^Purchased \((\d+) - (\d+) of (\d+)\)$/.exec(value)).find(Boolean);
    const page = Number(location.pathname.match(/\/recently-purchased\/(\d+)\/?$/)?.[1] || 1);
    if (page < (scan.page || 1)) return wait;
    if (page !== (scan.page || 1)) return { status: "review" };
    const [first, last, total] = range ? range.slice(1).map(Number) : [];
    if (range) {
      if (last <= (scan.offset || 0)) return wait;
      if (first !== (scan.offset || 0) + 1 || last < first || last > total || total > 100000 ||
          (scan.total && scan.total !== total)) return { status: "review" };
    } else if (scan.offset || page !== 1) return wait;
    const purchased = list('h1, h2, [aria-selected="true"], [aria-current="page"]').find(el =>
      /^(?:recently )?purchased(?: games)?(?:\s*\(\d+\))?$/i.test(text(el)));
    if (!purchased && !range && location.pathname === "/") return wait;
    const games = list('[data-qa="collection-game-list-product#title"], [data-qa="collection-game-grid-product#title"]');
    if (range && games.length !== last - first + 1) return wait;
    const products = [];
    let covered = 0;
    for (const el of games) {
      const row = el.closest('li, article, [role="listitem"], [data-qa="collection-game-list-product"], [data-qa="collection-game-grid-product"]') || el.parentElement;
      if (excluded(row)) continue;
      const title = add(el);
      if (!title) continue;
      covered++;
      if (!row.matches('div[data-qa="collection-game-list-product"]')) continue;
      const link = row.querySelector('a[data-qa="collection-game-list-product#store-link"]');
      const img = row.querySelector('img[data-qa="collection-game-list-product#game-art#image#image"]');
      const art = img?.currentSrc || img?.src;
      const url = link?.origin === "https://store.playstation.com" && !link.username && !link.password &&
        /^\/en-us\/product\/[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_\d{2}-[A-Z0-9]{16}$/.test(link.pathname)
        ? link.origin + link.pathname : "";
      let image = "";
      if (art && URL.canParse(art)) {
        const u = new URL(art);
        if (u.origin === "https://image.api.playstation.com" && !u.username && !u.password &&
            /^\/(?:sgst\/prod|gs2-sec\/appkgo)\/[a-zA-Z0-9_./-]+$/.test(u.pathname)) image = u.origin + u.pathname;
      }
      if (url || image) products.push([title, { url, image }]);
    }
    if (!range && !titles.size) return games.length ? { status: "review" } : wait;
    // Count each platform row before merging duplicate game titles.
    const count = range ? last - first + 1 : purchased && Number(text(purchased).match(/\((\d+)\)$/)?.[1]);
    const result = { titles: [...titles], ...(products.length && { products }) };
    const incomplete = count !== covered || count !== games.length;
    if (range && last < total) {
      const next = list('button[data-qa="pagination#next"][aria-label="Go to next page"]');
      if (!scan.advance || next.length !== 1 || next[0].disabled || next[0].getAttribute("aria-disabled") === "true")
        return { ...result, status: "partial" };
      next[0].click();
      return { ...result, status: "next", offset: last, total, incomplete };
    }
    return { ...result, status: incomplete ? "partial" : "synced" };
  }

  // Store histories represent only a date range or a page. Even a clean read
  // cannot establish that every historical game has been found.
  if (source.name === "Xbox") {
    if (scan.advance) {
      const filters = list('div[role="combobox"][aria-label="Ordered within"]');
      if (filters.length !== 1) return wait;
      const filter = filters[0];
      const sevenYears = el => /^Past 7 years(?:\s*[\ue000-\uf8ff])?$/.test(text(el));
      const selected = sevenYears(filter) || filter.getAttribute("aria-valuetext") === "Past 7 years";
      if (!selected) {
        if (!scan.range) {
          if (filter.getAttribute("aria-expanded") !== "true") filter.click();
          return { status: "opening" };
        }
        if (scan.range === "selecting") return wait;
        const options = list('[role="option"]').filter(el => sevenYears(el) &&
          el.getAttribute("aria-disabled") !== "true");
        if (options.length !== 1) return wait;
        options[0].click();
        return { status: "selecting" };
      }
      // Order history loads in batches, some rows are ready before others.
    }
    const noOrders = list('h1, h2, h3, p, [role="status"], div:not(:has(*))').find(el =>
      /^(?:you (?:have|made) )?no (?:purchases|orders)(?:\b|$)/i.test(text(el)));
    if (noOrders) return !scan.advance || /past 7 years/i.test(text(noOrders)) ? partial : wait;
    const normalize = title => title.replace(/[™©®]/g, "").normalize("NFKD").toLowerCase()
      .replace(/[\p{M}'’]/gu, "").replace(/\+/g, " plus ").replace(/&/g, " and ")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const known = new Set(scan.known || []);
    const knownGame = title => {
      if (/\b(?:robux|game pass|packs?|currency|coins?|credits?|tokens?|points?|v[- ]?bucks?|add[- ]?ons?|dlc|subscription|gift cards?)\b/i.test(title)) return false;
      const base = title.replace(/\s+(?:\(PC\)|Xbox One & Xbox Series X\|S)$/i, "");
      return [title, base, base.replace(/\s+(?:Champions|Standard) Edition$/i, "")]
        .some(value => known.has(normalize(value)));
    };
    const links = 'a[href*="/games/store/" i], a[href*="/games/p/" i], a[href*="/store/p/" i], a[href*="/store/productid/" i]';
    for (const el of list(links)) {
      if (el.protocol !== "https:" || el.port || el.username || el.password || !text(el)) continue;
      const xbox = /^(?:www\.)?xbox\.com$/i.test(el.hostname) &&
        /^\/(?:[a-z]{2}-[a-z]{2}\/)?(?:games\/store|games\/p|store\/p)\/[\w%-]+\/[a-z0-9]+\/?$/i.test(el.pathname);
      const microsoft = el.hostname === "www.microsoft.com" &&
        /^\/en-us\/store\/p\/[\w%-]+\/[a-z0-9]{12}\/[a-z0-9]{4}\/?$/i.test(el.pathname);
      if ((!xbox && !microsoft) || !knownGame(text(el))) continue;
      let row = el.parentElement;
      for (let i = 0; i < 9 && row && row !== document.body; i++, row = row.parentElement) {
        const items = list(links, row).filter(a => text(a));
        if (new Set(items.map(a => a.origin + a.pathname)).size !== 1 || excluded(row)) break;
        const states = list('div:not(:has(*)), span:not(:has(*)), .status, [role="status"]', row);
        if (states.some(e => /^(?:refund\w*|cancel\w*|declined|failed|pending|gift\w*|in progress|returned)\b/i.test(text(e)))) break;
        if (states.some(e => /^(?:completed|redeemed)$/i.test(text(e)))) {
          const title = add(el);
          if (title && microsoft) {
            const artwork = items.length && list(links,row).find(a => a.origin === el.origin &&
              a.pathname === el.pathname && a.querySelector("img"))?.querySelector("img");
            const src = artwork?.currentSrc || artwork?.src;
            let image = "";
            if (src && URL.canParse(src)) {
              const u = new URL(src);
              if (u.origin === "https://store-images.s-microsoft.com" &&
                /^\/image\/apps\.[a-zA-Z0-9.-]{20,220}$/.test(u.pathname)) image = u.origin + u.pathname;
            }
            xboxProducts.push([title,{url:el.origin + el.pathname, image}]);
          }
          break;
        }
        if (row.matches('article, li, tr, [role="listitem"], [data-testid="order"]')) break;
      }
    }
    if (scan.advance && list('[role="progressbar"], [aria-busy="true"]').length && titles.size) {
      return { status:"loading", titles:[...titles], products:xboxProducts };
    }
  } else if (source.name === "Nintendo") {
    if (list("h1").some(el => text(el) === "Purchase History") &&
        list("div:not(:has(*))").some(el => text(el) === "There is no account activity available.")) return partial;
    for (const row of list('article, li, tr, [role="listitem"], [class*="transaction-item" i], [class*="transactionItem" i], [class*="transaction__item" i]')) {
      const fields = list('.transaction-title, .transaction__title, .software-title, [class*="softwareTitle"], [class*="transactionTitle"], [data-testid="game-title"], a[href*="/titles/"]', row);
      if (fields.length !== 1 || excluded(row)) continue;
      const badges = labels(row);
      if (!badges.some(e => /^(?:purchase|purchased|software purchase|redeemed|downloadable software purchase)$/i.test(text(e)))) continue;
      if (!badges.some(e => /^(?:nintendo switch(?: 2)? )?(?:game|(?:downloadable )?software)(?: purchase)?$/i.test(text(e))) &&
          !fields[0].matches('a[href^="https://ec.nintendo.com/apps/"], a[href^="/titles/"], .software-title, [data-testid="game-title"]')) continue;
      add(fields[0]);
    }
  } else return { status: "review" };
  return titles.size ? { status: "partial", titles: [...titles], ...(xboxProducts.length && {products:xboxProducts}) } : wait;
}

function matches(source, url) {
  if (!URL.canParse(url)) return false;
  const dest = new URL(url);
  return !dest.username && !dest.password && dest.origin === new URL(source.url).origin &&
    new RegExp(source.path).test(dest.pathname);
}

function entries(source, titles, products) {
  const games = new Map();
  const url = source.name === "Xbox" ? "https://www.xbox.com/en-US/play" :
    source.name === "Nintendo" ? "https://accounts.nintendo.com/portal/vgcs" : source.url;
  for (const title of titles) {
    const slug = title.replace(/[™®©]/g, "").normalize("NFKD").replace(/\p{M}/gu, "")
      .toLowerCase().replace(/\+/g, " plus ").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
    if (!slug || slug.length > 270) continue;
    const id = "import:" + source.name.toLowerCase() + ":" + slug;
    const product = products.get(title);
    if (!games.has(id)) games.set(id, { id, title, store: source.name, url: product?.url || url, kind: "deal",
      image: product?.image || "", owned: true, imported: true, productType: "Game" });
  }
  return [...games.values()];
}

export async function scanConsole(source, allowed) {
  const known = consoleSources.find(x => x.name === source?.name && x.url === source?.url);
  const stop = status => ({ status, games: [] });
  if (!known || !await allowed()) return stop("review");
  const scan = { advance: true };
  if (known.name === "Xbox") scan.known = xboxGames;
  if (known.name === "PlayStation") Object.assign(scan, { page: 1, offset: 0, total: 0 });
  const titles = new Set();
  const products = new Map();
  let incomplete = false;
  let tab;
  try {
    tab = await chrome.tabs.create({ url: known.url, active: false });
    let idle = 0, delay = 500;
    const maxIdle = known.name === "Xbox" ? 48 : 22;
    for (let attempt = 0; attempt < 180 && idle < maxIdle; attempt++) {
      await new Promise(resolve => setTimeout(resolve, delay));
      delay = known.name === "Xbox" && idle > 4 ? 1000 : 500;
      idle++;
      if (!await allowed()) return stop("review");
      const current = await chrome.tabs.get(tab.id);
      if (current.active) return stop("review");
      if (current.status !== "complete") continue;
      if (!matches(known, current.url)) {
        if (idle < 7) continue;
        return stop(!current.url ? "sign-in" : "review");
      }
      const [reading] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: inspectConsole, args: [known, scan],
      });
      const view = reading?.result;
      if (view?.status === "wait" || (view?.status === "sign-in" && idle < 7)) continue;
      if (!await allowed()) return stop("review");
      const after = await chrome.tabs.get(tab.id);
      if (after.active || !matches(known, after.url)) return stop("review");
      if (view?.status === "sign-in") return stop("sign-in");
      if (known.name === "Xbox" && ["opening", "selecting"].includes(view?.status)) {
        scan.range = view.status;
        if (view.status === "selecting") delay = 1800;
        continue;
      }
      const loading = known.name === "Xbox" && view?.status === "loading";
      if (!loading && !["next", "synced", "partial"].includes(view?.status)) return stop("review");
      for (const title of view.titles) titles.add(title);
      if (known.name !== "Nintendo") for (const [title, product] of view.products || []) {
        const previous = products.get(title);
        products.set(title, { url: previous?.url || product.url, image: previous?.image || product.image });
      }
      if (loading) continue;
      if (view.status === "next") {
        if (known.name !== "PlayStation" || view.offset <= scan.offset ||
            (scan.total && scan.total !== view.total)) return stop("review");
        incomplete ||= view.incomplete;
        Object.assign(scan, { page: scan.page + 1, offset: view.offset, total: view.total });
        idle = 0;
        continue;
      }
      const games = entries(known, titles, products);
      return { status: incomplete ? "partial" : view.status, games };
    }
    return titles.size && await allowed()
      ? { status: "partial", games: entries(known, titles, products) } : stop("review");
  } catch {
    return stop("error");
  } finally {
    if (tab) try {
      const current = await chrome.tabs.get(tab.id);
      if (!current.active && matches(known, current.url)) await chrome.tabs.remove(tab.id);
    } catch { /* Tab already closed or access withdrawn. */ }
  }
}
