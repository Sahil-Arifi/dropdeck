import { stores } from "./catalog.js";

const account = "https://www.gog.com/en/account";
const required = stores.filter((store) => ["GOG", "Prime Gaming"].includes(store.name));

// Serialized into the top frame's isolated world. Only a matching title can leave the tab.
export function matchGogLibraryTitle(title) {
  if (window.top !== window || location.href !== "https://www.gog.com/en/account") return null;
  const visible = (el) => el.getClientRects().length > 0 &&
    el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false;
  for (const image of document.querySelectorAll(".product-row__link .product-row__picture img[alt]")) {
    if (image.alt.trim().toLowerCase() !== title.trim().toLowerCase()) continue;
    if (visible(image) && visible(image.closest(".product-row__link"))) return image.alt.trim();
  }
  return null;
}

// Read-only ownership check, independent of the optional partner redemption flow.
export async function ownedGogPartner(game, enabled) {
  if (game.store !== "Prime Gaming" || game.kind !== "perk" ||
      !/^https:\/\/luna\.amazon\.com\/claims\/[a-z0-9-]+-gog\/dp\/amzn1\.pg\.item\.[0-9a-f-]+\/?$/i.test(game.url))
    return null;
  const allowed = async () => required.length === 2 && (await Promise.all(required.map(enabled))).every(Boolean);
  let tab;
  try {
    if (!await allowed()) return null;
    tab = await chrome.tabs.create({ url: account, active: false });
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const current = await chrome.tabs.get(tab.id);
      if (current.active || !await allowed()) return null;
      if (current.status !== "complete") continue;
      if (current.url !== account) return null;
      const [proof] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "ISOLATED",
        func: matchGogLibraryTitle,
        args: [game.title],
      });
      const title = proof?.result;
      if (typeof title !== "string" || title.toLowerCase() !== game.title.trim().toLowerCase()) continue;
      const latest = await chrome.tabs.get(tab.id);
      return latest.url === account && !latest.active && await allowed() ? title : null;
    }
  } catch {
    // Keep the normal partner-code review state whenever ownership cannot be established.
  } finally {
    if (tab) {
      try {
        const current = await chrome.tabs.get(tab.id);
        if (current.url === account && !current.active) await chrome.tabs.remove(tab.id);
      } catch { /* Closed by the user. */ }
    }
  }
  return null;
}

// This function executes only on Luna's exact offer or the resulting GOG redemption
// page. The browser follows the store link directly. Never return a code or a URL.
export function inspectPartner(game, step, perform = "") {
  if (window.top !== window || !game.endsAt || !(Date.parse(game.endsAt) > Date.now())) return "stop";
  if (document.readyState === "loading" || !document.body) return "wait";
  const norm = value => String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[®™©]/g, "").replace(/\s+/g, " ").trim().replace(/\s+[-–—]\s+/g, ": ");
  const title = norm(game.title);
  const text = element => norm(element.innerText);
  const visible = selector => [...document.querySelectorAll(selector)].filter(el =>
    el.getClientRects().length && el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true}) !== false);
  const rows = document.body.innerText.split(/\n+/).map(norm).filter(Boolean);
  const includes = pattern => rows.some(line => pattern.test(line));
  if (!title || visible('dialog[open],[role=dialog],[aria-modal=true],input[type=password],input[type=checkbox],iframe[title*="captcha" i],iframe[title*="challenge" i]').length ||
      includes(/^(?:captcha|verify you|log in|sign in|start (?:a |your )?free trial|join prime|subscribe|payment|billing|pay now|by clicking|by selecting|i (?:agree|accept)|accept (?:all|the)|buy now|price:)/))
    return "stop";
  const act = (el, name) => {
    if (el.matches(":disabled,[aria-disabled=true]") || el.closest("[inert]")) return "wait";
    if (perform === name) {
      if (name === "open") {
        // Keep the same isolated background tab through the official redirect.
        el.target = "_self";
        el.rel = "noreferrer noopener";
      }
      el.click();
    }
    return name;
  };
  const headings = visible("h1");
  if (step === "offer") {
    if (location.href !== game.url || !/^https:\/\/luna\.amazon\.com\/claims\/[a-z0-9-]+-gog\/dp\//.test(game.url))
      return "stop";
    if (headings.length !== 1 || text(headings[0]) !== title || !rows.includes("game") ||
        !rows.includes("claim games with luna, included with prime. get your unique code to redeem your game.") ||
        !rows.includes(title + " for pc on gog.com.")) return "wait";
    const get = visible("button").filter(el => text(el) === "get game");
    return get.length === 1 ? act(get[0],"collect") : "wait";
  }
  if (step === "details") {
    if (location.href === game.url) return "wait";
    if (location.href !== game.url + "/details") return "stop";
    if (headings.length !== 1 || text(headings[0]) !== "success, you received a code to redeem " + title + ".")
      return "wait";
    const links = visible("a[href]").filter(a => text(a) === "claim code");
    if (links.length !== 1 || !/^https:\/\/www\.gog\.com\/redeem\/[A-Za-z0-9]{12,32}$/.test(links[0].href) ||
        links[0].hasAttribute("download")) return "stop";
    return act(links[0], "open");
  }
  if (location.href === game.url + "/details") return "wait";
  if (!/^https:\/\/www\.gog\.com\/(?:en\/)?redeem(?:\/[a-z0-9]{12,32})?\/?$/i.test(location.href)) return "stop";
  const item = title + ": amazon luna";
  const controls = visible("button.primary");
  const button = controls[0];
  if (step === "receipt")
    return rows.includes("code redeemed successfully!") && rows.includes(item) ? "confirmed" : "wait";
  if (controls.length !== 1 || includes(/^(?:total|discount|additional items|pre.order|purchase)\b/)) return "wait";
  if (step === "preview" && text(button) === "continue" &&
      includes(/^enter your code below to redeem your game or discount\. it will be added to .+ account\.$/))
    return act(button, "preview");
  if ((step === "preview" || step === "review") && text(button) === "redeem") {
    if (rows.filter(line => line.endsWith(": amazon luna")).length !== 1 || !rows.includes(item) ||
        !includes(/^you are about to redeem 1 item\. it will be added to .+ account and appear in your library\. you can only use this code once\. code expires on [a-z]+ \d{1,2}, \d{4}, \d{1,2}:\d\d [ap]m\.$/)) return "stop";
    return act(button,"redeem");
  }
  return "wait";
}

export async function claimGogPartner(game, allowed, reserve) {
  if (!await allowed()) return null;
  let id, attempted = false, step = "offer";
  const next = {collect:"details", open:"preview", preview:"review", redeem:"receipt"};
  const review = () => ({status:"review", attempted, reason:"Check the Prime offer and your GOG library."});
  try {
    ({id} = await chrome.tabs.create({url:game.url, active:false}));
    for (let i=0; i<55; i++) {
      await new Promise(resolve => setTimeout(resolve, 900));
      const tab = await chrome.tabs.get(id);
      if (tab.active || !await allowed()) return review();
      if (tab.status !== "complete") continue;
      const run = async (verb="", documentId) => {
        const [result] = await chrome.scripting.executeScript({
          target: {tabId:id, ...(documentId && {documentIds:[documentId]})}, world:"ISOLATED",
          func:inspectPartner, args:[game, step, verb],
        });
        return result;
      };
      const {documentId, result} = await run();
      if (result === "wait") continue;
      if (result === "confirmed" && step === "receipt") return {status:"claimed",attempted:true};
      if (!documentId || !Object.hasOwn(next,result)) return review();
      if (result === "collect") {
        attempted = true;
        await reserve(review());
      }
      if ((await chrome.tabs.get(id)).active || !await allowed()) return review();
      if ((await run(result,documentId))?.result !== result) return review();
      step = next[result];
    }
  } catch { /* Uncertain outcomes stay in review. Never replay a code. */ }
  finally {
    if (id != null) {
      try {
        const tab = await chrome.tabs.get(id);
        if (!tab.active && (tab.url === game.url || tab.url === game.url+"/details" ||
            /^https:\/\/www\.gog\.com\/(?:en\/)?redeem(?:\/|$)/.test(tab.url)))
          await chrome.tabs.remove(id);
      } catch { /* The user closed the tab. */ }
    }
  }
  return review();
}
