// Serialized by chrome.scripting. Only the visible English Steam Store UI is used.
export function inspectSteam(game, stage, perform = "") {
  const app = /^\/app\/([1-9]\d*)(?:\/[\w-]+)?\/?$/.exec(location.pathname);
  if (window !== window.top || location.origin !== "https://store.steampowered.com" ||
      location.search || location.hash || !app || game.id !== "steam-" + app[1] ||
      game.url !== location.origin + "/app/" + app[1] + "/" || game.store !== "Steam" ||
      game.kind !== "keep" || game.steamKeep !== true) return "ignore";
  if (!(Date.parse(game.endsAt) > Date.now()) ||
      (game.startsAt && !(Date.parse(game.startsAt) <= Date.now()))) return "expired";

  function visible(element) {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 &&
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      !element.closest('[hidden],[inert],[aria-hidden="true"]');
  }
  const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const one = (selector, root) => {
    const matches = all(selector, root);
    return matches.length === 1 ? matches[0] : null;
  };
  const text = el => el?.innerText?.replace(/\s+/g, " ").trim() || "";
  const title = game.title.replace(/\s+/g, " ").trim();
  if (all('#captcha, [id*="captcha" i], iframe[title*="captcha" i], #agegate_box, #agecheck_form').length)
    return "challenge";
  if (all('input[type="password"]').length || !text(one("#global_actions #account_pulldown")))
    return "login";
  if (!title || text(one("#appHubAppName")) !== title) return "unclear";
  if (all(".game_area_dlc_bubble").length) return "ignore";
  // The current Steam banner puts its short flag and full title in separate elements.
  // Require the matching title whenever the banner spells out game ownership.
  for (const banner of all(".game_area_already_owned")) {
    const label = text(one(".already_in_library", banner));
    const short = /^in (your )?library$/i;
    if (label && !short.test(label)) {
      if (label === title + " is already in your Steam library" ||
          label === title + " is already in your Steam library.") return "owned";
      continue;
    }
    if (short.test(label) || all(".ds_flag.ds_owned, .ds_flag.ds_owned_flag", banner)
      .some(el => short.test(text(el)))) return "owned";
  }
  if (stage !== "start" || (perform && perform !== "submit")) return "wait";
  if (all('[role="dialog"], dialog[open], .newmodal, .game_area_already_owned').length) return "consent";
  const purchase = one("#game_area_purchase");
  if (!purchase) return "wait";
  const offers = all(".game_area_purchase_game", purchase).filter(el =>
    text(one("h2.title", el)) === "Get " + title);
  if (offers.length !== 1) return "unclear";
  const offer = offers[0];
  if (/\b(?:EULA|requires agreement|license agreement|subscription|recurring|free weekend|trial|bundle|DLC)\b/i.test(text(offer)) ||
      all('input[type="checkbox"]', offer).length ||
      all(".game_area_details_specs_ctn, .game_area_details_specs, .game_details").some(el =>
        /requires agreement|third.party EULA|3rd.party EULA/i.test(text(el)))) return "consent";
  const notice = text(one(".game_purchase_discount_quantity", offer));
  if (!/^Free to keep when you get it before \S+/i.test(notice)) return "unclear";
  const action = one(".game_purchase_action", offer);
  if (!action || text(one(".discount_pct", action)) !== "-100%") return "unclear";
  const original = text(one(".discount_original_price", action));
  const final = text(one(".discount_final_price", action));
  if (!/^\$\d+(?:,\d{3})*\.\d{2}$/.test(original) || !/[1-9]/.test(original) ||
      !/^(?:\$0\.00|Free)$/.test(final)) return "unclear";
  const control = one('.btn_addtocart a[role="button"], .btn_addtocart button', action);
  if (!control || text(control) !== "Add to Account" ||
      control.closest('[disabled], [aria-disabled="true"], .disabled') ||
      getComputedStyle(control).pointerEvents === "none") return "unclear";
  // Run all checks a second time in the pinned document immediately before dispatch.
  if (perform === "submit") control.click();
  return "submit";
}
