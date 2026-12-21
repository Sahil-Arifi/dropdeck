// Store access is optional and separate from all giveaway controls.
export const sources = [
  ["Steam", "https://steamcommunity.com/my/games/?tab=all"],
  ["Epic Games", "https://accounts.epicgames.com/account/transactions/purchases",
    "https://accounts.epicgames.com/account/transactions/code-redemptions"],
  ["GOG", "https://www.gog.com/en/account"],
  ["IndieGala", "https://www.indiegala.com/library"],
  ["Prime Gaming", "https://luna.amazon.com/claims/my-collection"],
].map(([name, url, extra]) => ({ name, url, extra, origins: [new URL(url).origin + "/*"] }));

export function libraryLocation(start, current) {
  if (!URL.canParse(current)) return "unknown";
  const dest = new URL(current);
  if (dest.origin !== new URL(start).origin || dest.username || dest.password) return "unknown";
  const path = dest.pathname.replace(/\/$/, "");
  if (/^\/(?:[a-z]{2}\/|id\/)?(?:sign-?in|login|log-in|auth)(?:\/|$)/i.test(path)) return "sign-in";
  if (dest.hostname === "steamcommunity.com")
    return /^\/(?:my|(?:id|profiles)\/[^/]+)\/games$/.test(path) && dest.searchParams.get("tab") === "all" ? "ok" : "unknown";
  return path === new URL(start).pathname ? "ok" : "unknown";
}

// Serialized into an isolated world. Return titles and public artwork only. The only inputs
// activated here are library tabs, pagination and the close button of a known store ad.
export function inspectLibrary(start, previous = "", advance = false, section = 3) {
  const here = new URL(location.href);
  const target = new URL(start);
  if (here.origin !== target.origin || here.username || here.password ||
      (here.hostname === "steamcommunity.com"
        ? !/^\/(?:my|(?:id|profiles)\/[^/]+)\/games\/?$/.test(here.pathname) || here.searchParams.get("tab") !== "all"
        : here.pathname.replace(/\/$/, "") !== target.pathname)) return { status: "review" };
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  const list = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible);
  const text = (el) => el?.innerText?.trim() || "";
  const wait = { status: "wait" };
  const rows = [];
  let more, incomplete = false, expected = 0, page = "";
  const add = (name, img, app) => {
    const title = name?.replace(/\s+/g, " ").trim();
    if (!title || title.length > 235 || /@|https?:\/\/|\b\d{15,}\b|[\x00-\x1f\x7f]/i.test(title)) return;
    let image = "";
    const src = img?.currentSrc || img?.src;
    if (src && URL.canParse(src)) {
      const u = new URL(src);
      if (u.protocol === "https:" && !u.port && !u.username && !u.password && !u.search &&
          /(^|\.)(gog-statics\.com|indiegalacdn\.com|media-amazon\.com)$/.test(u.hostname))
        image = u.origin + u.pathname;
    }
    rows.push({ title, image, app });
  };
  const login = () => list('input[type="password"], h1, h2, button, a').some(e =>
    e.type === "password" || /^(?:sign in|log in|log in to your account)$/i.test(text(e)));
  const empty = () => login() ? { status: "sign-in" } : wait;
  switch (here.hostname) {
    case "accounts.epicgames.com": {
      const codes = here.pathname.includes("code-redemptions");
      const table = list("table").find(el => {
        const columns = list("th", el).map(text);
        return columns.includes("Description") && columns.includes(codes ? "Redemption Code" : "Marketplace");
      });
      if (!table) {
        if (list("main p, main h3").some(e=>/^(?:no (?:purchases|transactions|codes|redemptions)|you (?:have not|haven't) (?:made|redeemed))/i.test(text(e))))
          return {status:"done",rows};
        return empty();
      }
      const cols = [...table.querySelectorAll("th")].map(text);
      const items = list("tbody tr", table).filter(tr => tr.cells.length === cols.length && [...tr.cells].every(td=>td.tagName==="TD"));
      if (!items.length) return empty();
      const descriptions = [];
      for (const tr of items) {
        const description = text(tr.cells[cols.indexOf("Description")]);
        descriptions.push(description);
        if (codes) {
          if (description && !description.includes("\n")) add(description);
          continue;
        }
        const [status, ...lines] = description.split(/\n+/);
        if (status !== "Purchased" || text(tr.cells[cols.indexOf("Marketplace")]) !== "Epic Games Store") continue;
        if (lines.length !== 1 || /\b(?:items?|products?)\s*$/i.test(lines[0]) && /^\d/.test(lines[0])) {
          incomplete = true;
          continue;
        }
        add(lines[0]);
      }
      // The account table has adjacent unlabeled back/forward buttons. Require the
      // exact arrow and its two-button container, never activate a transaction row.
      page = descriptions.join("\n");
      const area = table.parentElement?.parentElement?.parentElement;
      const controls = area ? list("button", area).filter(b => !b.closest("table") && !text(b)) : [];
      const next = controls.find(b => b.querySelector('svg[viewBox="0 0 24 24"] path[d^="M8.97 4.47"]') &&
        b.parentElement.querySelectorAll("button").length === 2 && b.previousElementSibling?.tagName === "BUTTON");
      more = next || (area && list("button", area).find(b => !b.closest("table") && /^(show more|next page)$/i.test(text(b))));
      if (!more && items.length === 10) incomplete = true;
      break;
    }
    case "www.gog.com": {
      for (const el of list(".product-row__link")) {
        const img = el.querySelector(".product-row__picture img[alt]");
        if (img) add(img.alt, img);
      }
      if (!rows.length && !list(".account__empty, .account__no-products").length) return empty();
      const pagination = list(".pagin").find(p => p.querySelector(".pagin__input"));
      if (pagination) {
        const current = Number(pagination.querySelector(".pagin__input").value);
        const last = Number(text(pagination.querySelector(".pagin__total")).match(/\d+/)?.[0]);
        if (last > current) more = list(".pagin__next", pagination)[0];
        if (last > current && !more) incomplete = true;
      }
      break;
    }
    case "www.indiegala.com": {
      const ad = list('section.popup-time-prize button.fortune-wheel-dismiss[title="Close"]');
      if (ad.length === 1 && !ad[0].closest("form")) {
        ad[0].click();
        return wait;
      }
      const menu = ["Bundles", "Store", "G. Giveaway", "Showcase"];
      const tab = list('.profile-private-page-library-menu-item-inner a[href="#"]').find(a=>text(a)===menu[section]);
      if (!tab) return empty();
      if (!tab.closest(".active")) {
        if (advance) tab.click();
        return {status:"opening"};
      }
      const panel = list(".profile-private-page-library-tab-active")[0];
      if (!panel && section !== 3) return wait;
      const message = text(panel?.querySelector(".profile-private-page-library-no-results"));
      const labels = [/bundle list/i, /store purchase list/i, /gameplay giveaways list/i, /showcase|freebies/i];
      const isEmpty = labels[section].test(message) && /empty/i.test(message);
      if (section < 3) {
        // Purchase sections can contain unused keys or unexpanded bundles. Never
        // expose codes or infer a game license from a bundle name.
        if (!isEmpty && !list(".profile-private-page-library-item",panel).length) return wait;
        return {status:"section", incomplete:!isEmpty,rows:[]};
      }
      const titles = list(".profile-private-page-library-item .profile-private-page-library-title-padding-showcase .profile-private-page-library-title",panel || document);
      for (const el of titles) add(text(el), el.closest("li")?.querySelector('img[alt="showcase-img"]'));
      if (!rows.length && !isEmpty) return wait;
      if (panel && list(".profile-private-page-library-item",panel).length !== rows.length) incomplete = true;
      break;
    }
    case "luna.amazon.com": {
      if (!list("h1").some(h=>text(h)==="My Collection")) return empty();
      const games = list("button").find(b=>text(b)==="Games" && b.classList.contains("tw-interactable--inverted"));
      if (!games) return wait;
      const cards = list('[role="tab"]');
      if (!cards.length) return empty();
      for (const el of cards) {
        const img = el.querySelector("img[alt]");
        if (!img || !list("p,span,div", el).some(x=>!x.children.length && /^Delivered$/i.test(text(x)))) continue;
        add(img.alt.replace(/^Image of /i,""),img);
      }
      more = list("button").find(b=>/^(show more|load more|next page)$/i.test(text(b)));
      break;
    }
    case "steamcommunity.com": {
      // Read the signed-in user's All Games view, without activating any Steam controls.
      const byID = new Map();
      // Steam omits playtime on unplayed games. Their linked capsule still
      // identifies the app, including lazy-loaded images with no currentSrc.
      for (const link of list('a[href^="https://store.steampowered.com/app/"]:has(picture img[alt])')) {
        const id = link.pathname.match(/^\/app\/(\d{1,10})(?:\/|$)/)?.[1];
        const name = link.querySelector("picture img[alt]").alt.trim();
        if (id && name && name === text(link.parentElement).split("\n")[0].trim()) byID.set(id,name);
      }
      for (const el of list('.gameListRow, [id^="game_"], [class*="_GameRow_"], [class*="GameListItem"], [class*="GameListRow"]')) {
        const name = text(el.querySelector('.gameListRowItemName,[class*="GameName"],[class*="GameTitle"]'));
        const link = el.querySelector('a[href^="https://store.steampowered.com/app/"],a[href^="https://steamcommunity.com/app/"]');
        const app = el.id.match(/^game_(\d{1,10})$/)?.[1] || link?.pathname.match(/^\/app\/(\d{1,10})/)?.[1];
        if (name && app && !byID.has(app)) byID.set(app,name);
      }
      // Newer Steam pages use generated CSS classes. Use a public app link or
      // capsule as an anchor, and stay inside a single game row with playtime.
      const anchors = 'img[src*="/apps/"], a[href^="https://store.steampowered.com/app/"], a[href^="https://steamcommunity.com/app/"]';
      const appId = el => (el.src || el.href || "").match(/^https:\/\/(?:[\w-]+\.steamstatic\.com|steamcdn-a\.akamaihd\.net|store\.steampowered\.com|steamcommunity\.com)\/(?:[^?#]*\/)?apps?\/(\d{1,10})(?:\/|$)/)?.[1];
      for (const anchor of list(anchors)) {
        const app = appId(anchor);
        if (!app || byID.has(app)) continue;
        let el = anchor.parentElement;
        for (let depth=0; depth<7 && el && el !== document.body; depth++, el=el.parentElement) {
          if (el.querySelectorAll(anchors).length > 8 ||
              [...el.querySelectorAll(anchors)].some(a=>appId(a) && appId(a)!==app)) break;
          const name = text(el.querySelector('.gameListRowItemName,[class*="GameName"],[class*="GameTitle"]'));
          if (name) { byID.set(app,name); break; }
          const content = text(el);
          if (!/\b(?:hrs? on record|hours? played|total played|last played|playtime|no playtime|achievements earned)\b/i.test(content)) continue;
          const first = content.split(/\n/)[0].trim();
          if (first && first.length <= 180 && !/^(?:play|install|review|links|store page|my game stats|all games|view stats|achievements|total played|last played|playtime|\d+(?:\.\d+)? hrs? on record)(?:\s*[:(]|$)/i.test(first)) {
            byID.set(app,first);
            break;
          }
        }
      }
      for (const [app,title] of byID) add(title,null,app);
      expected = Number(document.body.innerText.match(/\bAll Games\s*[\(:]?\s*([\d,]+)/i)?.[1].replace(/,/g,""));
      if (!rows.length && expected !== 0) return empty();
      if (expected !== rows.length) incomplete = true;
      break;
    }
    default: return { status: "review" };
  }
  // A repeated page means the store is still loading. Don't click twice or treat
  // an absent control on an intermediary render as a completed traversal.
  const signature = page || rows.map(r=>r.app || r.title).join("\n");
  if (previous && previous === signature) return wait;
  const next = more && !more.disabled && more.getAttribute("aria-disabled") !== "true";
  if (next && advance) more.click();
  return {status: next ? "next" : "done", rows, signature, incomplete };
}

export function ownedGame(store, row) {
  const {title, app, image=""} = row;
  let url, id, productType = "Game";
  const slug = (v) => v.replace(/[™®©]/g,"").normalize("NFKD").replace(/\p{M}/gu,"")
    .toLowerCase().replace(/\+/g," plus ").replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-+|-+$/g,"");
  if (store === "Steam") {
    if (!/^\d{1,10}$/.test(app)) return;
    id = "steam-" + app;
    url = "https://store.steampowered.com/app/" + app + "/";
  } else {
    // Transaction descriptions include software, cosmetics, currency and subscriptions.
    if (store === "Epic Games") {
      if (/\b(?:v[- ]?bucks?|nitro|credits?|gift tokens?|gift cards?|season pass|friend[’']s pass|battle pass|starter pack|crew subscription|emotes?|pickaxe|glider|outfit|spray|wrap|loading screen|cosmetic|in-game currency|virtual currency|premium pass|bonus content|trial|soundtrack|dlc|add[- ]?on|expansion pass|skin|subscription|upgrade|free weekend|demo|closed beta|playtest|battle coins|e-?book|artbook)\b/i.test(title) ||
        /^(?:Discord|Blizzabelle|Throwback Axe|Unreal Engine|Twinmotion|Spotify Premium|Fortnite Crew|Fab|Quixel Bridge)$/i.test(title) ||
        /\b(?:pack|bundle)$/i.test(title) && !/jackbox party pack/i.test(title) ||
        /^\d[\d,.]*\s+(?:coins?|gems?|gold|points?|tokens?|crystals?|shards?)\b/i.test(title)) return;
      url = "https://store.epicgames.com/en-US/browse?q=" + encodeURIComponent(title);
    } else if (store === "GOG") url = "https://www.gog.com/en/account";
    else if (store === "IndieGala") url = "https://www.indiegala.com/library";
    else if (store === "Prime Gaming") url = "https://luna.amazon.com/claims/home";
    else return;
    const key = slug(title);
    if (!key) return;
    id = "import:" + slug(store) + ":" + key;
  }
  if (/\b(?:collection|anthology|trilogy|bundle)\b/i.test(title)) productType = "Bundle";
  else if (/\b(?:demo|playtest)\b/i.test(title)) productType = "Demo";
  else if (/\bsoundtrack\b/i.test(title)) productType = "Soundtrack";
  return {id, title, store, url, image: app ? "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + app + "/header.jpg" : image,
    productType, kind: "deal", owned: true, imported: true};
}

const pause = (ms) => new Promise(resolve => setTimeout(resolve,ms));

export async function scanLibrary(source, allowed) {
  const games = new Map();
  let incomplete = false;
  const result = (status) => ({ status: games.size && status !== "synced" ? "partial" : status,
    games: [...games.values()] });
  for (const start of [source.url, source.extra].filter(Boolean)) {
    if (!await allowed()) return result("review");
    const tab = await chrome.tabs.create({ url:start, active:false });
    let previous = "", opening = false, pages = 0, idle = 0, finished = false, section = 0;
    try {
      while (idle < 32 && pages < 300) {
        await pause(500);
        if (!await allowed()) return result("review");
        const current = await chrome.tabs.get(tab.id);
        if (current.active) return result("review");
        idle++;
        if (current.status !== "complete") continue;
        const where = libraryLocation(start,current.url);
        if (where === "sign-in") return result("sign-in");
        if (where !== "ok") {
          if (idle < 8) continue;
          return result(!current.url ? "sign-in" : "review");
        }
        const [exec] = await chrome.scripting.executeScript({
          target:{tabId:tab.id},func:inspectLibrary,args:[start,previous,!opening,section],
        });
        const view = exec?.result;
        if (!view || view.status === "review") return result("review");
        if (view.status === "sign-in") {
          if (idle < 7) continue;
          return result("sign-in");
        }
        if (view.status === "section" && source.name === "IndieGala" && section < 3) {
          incomplete ||= view.incomplete;
          section++;
          idle = 0;
          opening = false;
          continue;
        }
        if (view.status === "opening") opening = true;
        if (!["next","done"].includes(view.status)) continue;
        if (source.name === "Steam" && view.incomplete && idle < 8) continue;
        for (const row of view.rows) {
          const game = ownedGame(source.name,row);
          if (game) games.set(game.id,game);
        }
        pages++;
        if (view.incomplete) incomplete = true;
        if (view.status === "done") { finished = true; break; }
        previous = view.signature;
        idle = 0;
      }
      if (!finished) incomplete = true;
    } catch {
      return result("error");
    } finally {
      // Never close a tab taken over by the user, or an unfamiliar redirect.
      try {
        const current = await chrome.tabs.get(tab.id);
        if (!current.active && libraryLocation(start,current.url) !== "unknown") await chrome.tabs.remove(tab.id);
      } catch { /* Already closed. */ }
    }
  }
  return result(incomplete ? (games.size ? "partial" : "review") : "synced");
}
