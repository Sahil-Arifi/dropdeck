// Serialized by chrome.scripting. Only return fixed status labels, never page content.
export function inspectPage(game, stage, perform = "", storeConsent = false) {
  const epic = game.store === "Epic Games";
  // Injected functions cannot import catalog.js. Match the same two routes to its canonical game URL.
  const here = epic
    ? location.href
        .replace(/\?lang=en-US$/, "")
        .replace(/^https:\/\/store\.epicgames\.com\/p\//, "https://store.epicgames.com/en-US/p/")
    : location.href.split(/[?#]/)[0];
  const product =
    window.top === window && here.replace(/\/$/, "") === game.url.replace(/\/$/, "");
  const checkout =
    epic &&
    stage !== "start" &&
    ["https://store.epicgames.com", "https://www.epicgames.com"].includes(location.origin) &&
    /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:purchase|checkout)(?:\/|$)/i.test(location.pathname);
  const giveaway = game.store === "GOG" && window.top === window && stage !== "start" &&
    (location.href === "https://www.gog.com/en/#giveaway" || location.href === "https://www.gog.com/#giveaway");
  const gogThanks = game.store === "GOG" && window.top === window && stage === "submitted" &&
    location.href === "https://www.gog.com/giveaway/thank-you";
  const prime = game.store === "Prime Gaming" && /^https:\/\/luna\.amazon\.com\/claims\/[a-z0-9-]+-(?:epic|aga)\/dp\//.test(game.url);
  const details = prime && window.top === window && stage === "submitted" && location.href === game.url+"/details";
  if (!product && !checkout && !giveaway && !gogThanks && !details) return "ignore";
  if (game.endsAt && !(Date.parse(game.endsAt) > Date.now())) return "expired";
  if (document.readyState === "loading" || !document.body) return "wait";
  const norm = (s) =>
    String(s || "")
      .replace(/[®™©]/g, "")
      .normalize("NFKC")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const visible = (el) =>
    el.getClientRects().length > 0 &&
    el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false;
  const list = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const text = (el) => norm(el.innerText);
  const lines = (el) => el.innerText.split(/\n+/).map(norm).filter(Boolean);
  // Luna uses both a colon and a spaced dash between the same title and subtitle.
  const titleText = (s) => prime ? norm(s).replace(/\s+[-–—]\s+/g, ": ") : norm(s);
  const title = titleText(game.title);
  const headings = list("h1, [data-testid='product-title'], .productcard-basics__title");
  const named =
    headings.some((el) => titleText(el.innerText) === title) ||
    (!headings.length && list("main h2").filter((el) => text(el) === title).length === 1);
  const body = lines(document.body);
  const has = (pattern) => body.some((l) => pattern.test(l));
  const action = (el, name) => {
    if (!el || el.matches(":disabled, [aria-disabled=true], [disabled]") || el.closest("[inert]"))
      return "wait";
    if (perform === name) el.click();
    return name;
  };
  const select = (selector, pattern, root) => list(selector, root).filter((el) => pattern.test(text(el)));
  const buttons = 'button, a[role="button"], [role="button"], input[type="submit"]';
  if (
    list(
      'input[type="password"], iframe[title*="challenge" i], iframe[title*="captcha" i], [role="dialog"] input[type="date"]',
    ).length ||
    (epic &&
      list("h1, h2, h3, h4, h5, h6, [role=heading]").some((el) =>
        /^(?:please )?enter your date of birth\b/.test(text(el)),
      )) ||
    has(
      /^(?:verify (?:that )?you are human|security verification|are you human\??|please enter your date of birth|age verification|sign in to (?:continue|get|claim)|accept the (?:terms|license)|parental approval|just a moment|checking your browser|captcha)/,
    )
  )
    return "challenge";
  if (
    epic &&
    (has(/^(?:sign in|log in)$/) ||
      list("a[href]").some((el) => el.origin === "https://store.epicgames.com" && /^\/login\/?$/.test(el.pathname)))
  )
    return "login";
  if (
    list("dialog[open] input[type=checkbox], [role=dialog] [role=checkbox], input[type=checkbox][required]")
      .length
  )
    return "consent";
  if (prime) {
    const epicDelivery = game.url.includes("-epic/dp/");
    if (details) {
      const target = epicDelivery ? "epic games store" : "amazon games";
      const receipt = "success, " + title + " will be available to play from your " + target + " library.";
      const titles = list("h1");
      return titles.length === 1 && titleText(titles[0].innerText) === receipt ? "confirmed" : "wait";
    }
    if (product && named && has(/^you collected this on [a-z]+ [0-9]{1,2}, [0-9]{4}\.$/) &&
        has(epicDelivery ? /^sent to your epic games store library: .+$/ : /^sent to your amazon games library\.$/) &&
        select("button:disabled, button[aria-disabled=true]", /^get game$/).length === 1)
      return "owned";
  }
  if (gogThanks) {
    const success = list("h1.order__title--success");
    const products = list("a.product-row__link");
    if (!success.length || !products.length) return "wait";
    // Match the personalized message locally. Never return or store the account name.
    if (success.length !== 1 || products.length !== 1 ||
        !/^and it['’]s yours! thank you .{1,128} for claiming the giveaway\.$/.test(text(success[0])))
      return "unclear";
    const row = products[0];
    const images = list("img[alt]", row);
    return row.href === "https://www.gog.com/en/account" && images.length === 1 &&
      norm(images[0].alt) === title && lines(row).includes(title) ? "confirmed" : "unclear";
  }
  if (giveaway) {
    if (list("dialog[open], [role=dialog], [aria-modal=true]").length) return "challenge";
    const claimed = list(".giveaway__content.giveaway__content--claimed");
    if (claimed.length) {
      const headers = list(".giveaway__content-header", claimed[0]);
      if (claimed.length !== 1 || headers.length !== 1 ||
          text(headers[0]) !== "success! " + title + " was added to your library." ||
          select("button.giveaway__button", /^add to library$/).length) return "unclear";
      return stage === "submitted" ? "confirmed" : "owned";
    }
    const sections = list(".giveaway");
    if (!sections.length) return "wait";
    const section = sections[0];
    const contents = list(".giveaway__content", section);
    const images = list("img[alt]", section).filter((img) => norm(img.alt) === title + " giveaway");
    if (sections.length !== 1 || contents.length !== 1 || images.length !== 1) return "unclear";
    const slot = contents[0];
    const clean = (s) => s.replace(/[‘’]/g, "'").replace(/\s+\./g, ".");
    const content = clean(text(slot));
    if (list("button.giveaway__button", slot).some((el) =>
      /^(?:in (?:your )?library|added to (?:your )?library|already claimed|claimed)$/.test(text(el))))
      return "owned";
    if (stage === "submitted") return "wait";
    if (!storeConsent) return "consent";
    if (has(/^(?:sign in|log in)$/)) return "login";
    const policy = list("a[href]", slot);
    const add = list("button.button-primary.giveaway__button", slot);
    if (policy.length !== 1 || text(policy[0]) !== "privacy policy" ||
        policy[0].href !== "https://support.gog.com/hc/en-us/articles/212632109-Privacy-Policy" ||
        list("input,select,textarea,iframe,[role=checkbox],[role=radio]", section).length ||
        list(buttons, slot).length !== 1 || add.length !== 1 || text(add[0]) !== "add to library" ||
        add[0].form || add[0].hasAttribute("formaction")) return "consent";
    const prefix = clean("giveaway: claim " + title + " and don't miss the best gog offers! " +
      "by clicking the 'add to library' button, i agree to receive marketing communications from gog on my " +
      "email address and through gog services and gog's trusted partners' services, to get " + title +
      ". see our privacy policy. ");
    if (!content.startsWith(prefix)) return "consent";
    const timer = /^(\d{1,3})\s*:\s*([0-5]?\d)\s*:\s*([0-5]?\d) left add to library$/.exec(content.slice(prefix.length));
    if (!timer) return "unclear";
    if (timer.slice(1).every((n) => Number(n) === 0)) return "expired";
    return action(add[0], "submit");
  }
  if (stage === "submitted") {
    const success =
      /^(?:thank you for (?:your )?(?:order|purchase)|order (?:confirmed|complete)|(?:game |successfully )?added to (?:your )?(?:library|collection)|you(?:'|’)ve claimed (?:this|the) game|game claimed|claimed successfully)[!.]?$/;
    if (!epic && !prime && named && select('[role="status"],[role="alert"],dialog[open] h2,.developer-product-download-button-cont',success).length === 1)
      return "confirmed";
    if (epic) {
      // A product description or review can contain the same words as a receipt.
      // Require the title and confirmation together in checkout or its result dialog.
      const dialogs = list("dialog[open], [role=dialog], [aria-modal=true]");
      const scope = dialogs.length === 1 ? dialogs[0] : !dialogs.length && checkout ? document.body : null;
      if (
        scope &&
        lines(scope).filter((row) => row === title).length === 1 &&
        !select(buttons, /^(?:place order|add to library)$/, scope).length &&
        select("h1,h2,h3,h4,p,[role=heading],[role=status],[role=alert]", success, scope).filter(
          (el) => text(el) !== title && !el.closest("blockquote,aside,article"),
        ).length === 1
      )
        return "confirmed";
      // The launcher prompt after checkout is a cue to recheck the product page.
      // It is not a receipt, and the extension never launches or installs anything.
      if (product && named && dialogs.length === 1 &&
          list("h1,h2,h3,h4,h5,h6,[role=heading]",dialogs[0]).some(
            el=>text(el)==="is epic games launcher installed?"))
        return "verifyLibrary";
      if (dialogs.length) return "wait";
    }
    if (!product) return "wait";
  }
  if (product && named) {
    const ownership =
      /^(?:in (?:your )?library|go to (?:your )?library|view in (?:your )?library|already owned|claimed|in collection|already in (?:your )?library)$/;
    if (epic && headings.every((el) => text(el) === title)) {
      const controls = 'button, [role=button], [data-testid="purchase-cta-button"]';
      const owned = select(controls, ownership).filter((el) => {
        if (el.closest("article, blockquote, [data-testid='offer-card']")) return false;
        const block = el.closest('[data-testid="purchase-block"], [data-testid="purchase-section"]');
        const scope = block || el.closest("section, aside");
        if (!scope) return el.matches('[data-testid="purchase-cta-button"]');
        const rows = lines(scope);
        if (
          rows.some((row) => /\b(?:add.on|demo|dlc|trial|subscription|requires base game)\b/.test(row)) ||
          list("h1,h2,h3,[data-testid='product-title']", scope).some((h) => text(h) !== title)
        )
          return false;
        if (block || el.matches('[data-testid="purchase-cta-button"]')) return true;
        // Only the single base-game panel can prove ownership on the section layout.
        if (rows.includes("base game"))
          return body.filter((row) => row === "base game").length === 1 && list("h1").length === 1;
        // Older compact panels contain just a free price and the library control.
        return scope.matches("aside") && list("aside").length === 1 &&
          text(scope).replace(/\s/g, "") === "free" + text(el).replace(/\s/g, "");
      });
      if (owned.length) {
        if (owned.length !== 1 || select(controls, /^(?:get|buy now|place order)$/).length)
          return stage === "submitted" ? "wait" : "unclear";
        return "owned";
      }
    }
    if (game.store === "IndieGala") {
      const slots = list(".developer-product-download");
      if (slots.length === 1 &&
          list(".developer-product-download-button-cont a.developer-product-download-button-login[href='https://www.indiegala.com/library'] i.fa-download",slots[0]).length === 1 &&
          !list("button",slots[0]).length &&
          lines(slots[0]).includes('to download the game just go to your library in the "showcase" section.'))
        return "owned";
    }
    const proof = {
      GOG: '.product-actions button,.productcard-basics button, [data-testid="product-actions"] button',
      IndieGala: ".developer-product-download-button-cont button",
      "Prime Gaming": 'main [data-a-target="claim-button"], main [data-testid="claim-button"]',
    };
    if (proof[game.store] && select(proof[game.store], ownership).length === 1) return "owned";
    if (
      game.store === "IndieGala" &&
      list(".developer-product-download-button-cont").some((el) =>
        /^(?:already (?:added to|in)|added to|go to) (?:your )?library[.!]?$/.test(text(el)),
      )
    )
      return "owned";
  }

  if (epic && stage === "checkout") {
    // A Windows-only offer on Mac can be added to the account for use on Windows.
    // Only this exact informational notice is eligible. It never submits an order.
    if (product && named) {
      const dialogs = list('[role=dialog],dialog[open],[aria-modal=true]');
      const notice = dialogs[0];
      if (notice && list("h4,[role=heading]",notice).some(h=>text(h)==="device not supported")) {
        const actions = list(buttons,notice);
        if (dialogs.length!==1 || actions.length!==2 || text(actions[0])!=="cancel" ||
            text(actions[1])!=="continue" || list("input,select,textarea,iframe,a[href],[role=checkbox]",notice).length ||
            !actions[1].matches("button") || actions[1].closest("form") ||
            text(notice).replace(/\s+/g,"") !==
              "devicenotsupportedthisproductisnotcompatiblewithyourcurrentdevicecancelcontinue")
          return "consent";
        return action(actions[1],"compatibility");
      }
    }
    // The compact Epic checkout shows a single free item instead of a separate total.
    // Only allow the exact age and license disclosure opted into in this browser.
    const add = select("button, [role=button]", /^add to library$/);
    if (checkout && add.length) {
      if (location.origin !== "https://store.epicgames.com" || location.pathname !== "/checkout" ||
          !storeConsent) return "consent";
      const notice = "by selecting 'add to library', you certify that you are over 18, are authorized to use this payment method, and agree to the end user license agreement.";
      const free = "this is free. add it to your library to get started.";
      const links = list("a[href]");
      const content = text(document.body).replace(/[‘’]/g, "'").replace(/ +\./g, ".");
      const compact = (s) => s.replace(/\s/g, "");
      if (links.length !== 1 || links[0].origin !== "https://www.epicgames.com" &&
          links[0].origin !== "https://epicgames.com" ||
          links[0].pathname !== "/store/eula" || !["", "?lang=en-US"].includes(links[0].search) ||
          text(links[0]) !== "end user license agreement" ||
          !compact(content).endsWith(compact(notice)) ||
          list("input:not([type=hidden]),select,textarea,[role=checkbox],[role=radio],iframe").length)
        return "consent";
      const proof = compact(title + "$0.00" + free + "add to library" + notice);
      const page = compact(content);
      if (add.length !== 1 || select(buttons, /^(?:place order|buy now|purchase|subscribe|pay now)$/).length ||
          !page.endsWith(proof) || !/^checkout[\p{L}\p{N}_.-]{1,32}$/u.test(page.slice(0,-proof.length)) ||
          (content.match(/\p{Sc}/gu)||[]).length !== 1 ||
          list("img[alt]").filter(el=>norm(el.alt)===title).length !== 1 ||
          !has(/^this is free\. add it to your library to get started\.$/)) return "unclear";
      return action(add[0], "submit");
    }
    const order = select("button, [role=button]", /^place order$/);
    if (!order.length) return checkout ? "checkoutWaiting" : "wait";
    if (order.length !== 1) return "unclear";
    const root =
      order[0].closest("[role=dialog],dialog,.payment-order,.payment-container,main") || document.body;
    const rows = lines(root);
    // Require a distinct exact title and a single unambiguous zero order total.
    if (rows.filter((r) => r === title).length !== 1) return "unclear";
    if (
      list("input:not([type=hidden]), select, [role=checkbox], [role=radio]", root).length ||
      rows.some((l) =>
        /\b(?:i agree|i accept|do you agree|you agree to|you accept|billing address|subscription|auto.renew|recurring|pre.order|payment method|card ending|wallet|credit balance|account balance|rewards applied|redeem rewards|gift card|store credit|gift to|\d+ more items|(?:[2-9]|\d\d+) items)\b/.test(
          l,
        ),
      )
    )
      return "consent";
    const totals = [];
    for (const [i, l] of rows.entries()) {
      const match = /^(?:(?:order |grand )?total(?: due)?|amount due)(?:\s*:\s*|\s+|$)(.*)$/.exec(l);
      if (match) totals.push(match[1] || rows[i + 1] || "");
    }
    const zero =
      /^(?:free|(?:(?:us\$|ca\$|a\$|r\$|[$€£¥₹₩]|usd|cad|eur|gbp|aud)\s*)?0(?:[.,]0{1,2})?(?:\s*(?:usd|cad|eur|gbp|aud|€|£|¥|₹|₩))?)$/;
    if (totals.length !== 1 || !zero.test(totals[0])) return "unclear";
    const items = list(
      '.payment-order-summary__item, .payment-order-summary__product, .payment-order-item, [data-testid="order-item"]',
      root,
    );
    if (items.length !== 1 || !lines(items[0]).includes(title)) return "unclear";
    return action(order[0], "submit");
  }
  if (!product || !named || stage !== "start") return "wait";
  if (list("dialog[open], [aria-modal=true]").length) return "challenge";
  if (epic) {
    const gets = select('button, [data-testid="purchase-cta-button"]', /^get$/);
    if (gets.length !== 1) return "wait";
    const offer = gets[0].closest(
      "aside, [data-testid='purchase-block'], [data-testid='purchase-section'], [data-testid='offer-card']",
    );
    const section = !offer && gets[0].closest("section");
    if (section) {
      const rows = lines(section);
      const base = rows.indexOf("base game");
      // Epic sometimes places its First Run badge between Base Game and the discount.
      const discount = base + (rows[base + 1] === "first run" ? 2 : 1);
      const free = rows.indexOf("free");
      if (
        list("h1").filter((el) => text(el) === title).length !== 1 ||
        base < 0 || base !== rows.lastIndexOf("base game") ||
        free < 0 || free !== rows.lastIndexOf("free") ||
        !/^(?:-100%|100% off)$/.test(rows[discount]) ||
        !(free === discount + 1 ||
          (free === discount + 2 && /^\p{Sc}\s*\d+(?:[.,]\d{1,2})?\*?$/u.test(rows[discount + 1]))) ||
        rows.slice(free + 1).some((row) => /\p{Sc}|\d+%/u.test(row)) ||
        rows.some((row) => /\b(?:add.on|demo|dlc|trial|subscription|requires base game)\b/.test(row))
      )
        return "unclear";
      return action(gets[0], "get");
    }
    const free = /^free$|^100% off$|^-100%$/;
    const priced = offer
      ? lines(offer).some((s) => free.test(s)) ||
        list("b, strong, span, [data-testid='price']", offer).some((el) => free.test(text(el)))
      : list('[data-testid="price"], [data-testid="offer-price"],[data-testid="purchase-price"]').some((e) =>
          lines(e).includes("free"),
        );
    if (
      !priced ||
      (offer &&
        lines(offer).some((l) => /^(?:add.on|demo|dlc|trial|subscription|requires base game)/.test(l)))
    )
      return "unclear";
    return action(gets[0], "get");
  }
  if (game.store === "IndieGala" && location.hostname === "freebies.indiegala.com") {
    const slots = list(".developer-product-download");
    if (slots.length !== 1) return "wait";
    const slot = slots[0];
    if (
      slot.querySelector(".developer-product-download-button-login") ||
      /must be logged in|sign in|log in/i.test(text(slot))
    )
      return "login";
    if (
      list('input, [role="checkbox"]', slot).length ||
      /\b(?:newsletter|subscribe|agree|pay|purchase|win|enter giveaway)\b|[$£€]/.test(text(slot))
    )
      return "consent";
    const add = select(
      ".developer-product-download-button-cont a, .developer-product-download-button-cont button",
      /^add to (?:your )?(?:library|collection)$/,
      slot,
    );
    if (add.length !== 1 || (add[0].matches("a") && !["", "#", null].includes(add[0].getAttribute("href"))))
      return "wait";
    return action(add[0], "submit");
  }
  if (game.store === "GOG" && location.hostname === "www.gog.com") {
    const giveawayLinks = list(".product-actions-body a.cart-button__state-giveaway");
    if (giveawayLinks.length) {
      const link = giveawayLinks[0];
      const area = link.closest(".product-actions-body");
      if (giveawayLinks.length !== 1 || list("h1").length !== 1 || text(list("h1")[0]) !== title ||
          !lines(area).includes("now on giveaway") || text(link) !== "go to giveaway" ||
          link.href !== "https://www.gog.com/#giveaway" || (link.target && link.target !== "_self") ||
          link.hasAttribute("download")) return "unclear";
      return storeConsent ? action(link, "get") : "consent";
    }
    const add = select(
      "button, [role=button]",
      /^(?:add to (?:my |your )?library|get it free|claim (?:free )?game)$/,
    );
    if (add.length !== 1) return "wait";
    const offer = add[0].closest(
      ".product-actions, .productcard-basics, .giveaway, [data-testid='product-actions'], aside",
    );
    if (!offer || !lines(offer).some((l) => /^(?:free|100% off|-100%|\$0\.00)$/.test(l))) return "unclear";
    if (
      /newsletter|consent|agree|marketing|subscribe|mailing list/.test(text(offer)) ||
      list("input, [role=checkbox]", offer).length
    )
      return "consent";
    return action(add[0], "submit");
  }
  if (
    game.store === "Prime Gaming" &&
    location.hostname === "luna.amazon.com" &&
    /-(?:epic|aga)\/dp\//.test(location.pathname)
  ) {
    const claims = select("button, [role=button]", /^(?:claim game|claim now|get game)$/);
    if (claims.length !== 1) return "wait";
    const delivery = location.pathname.includes("-epic/dp/");
    const luna = has(/^claim games with luna, included with prime\./);
    if (luna) {
      if (!has(/^game$/) || !has(delivery
        ? /^claim games with luna, included with prime\. link your epic games store account to get this game\.$/
        : /^claim games with luna, included with prime\. install and play your games with the amazon games app\.$/))
        return "unclear";
      if (delivery && !has(/^send to your epic games store library: .+$/)) return "login";
      if (has(/^(?:by clicking|by selecting|agree to|buy now|pay now|renew|change payment)/)) return "consent";
    }
    if (
      has(
        /^(?:link (?:your )?(?:accounts?|epic)|sign in|join prime|try prime|start (?:your )?free trial|claim code|redeem code|subscribe|activate prime)/,
      )
    )
      return "login";
    if (
      !luna && !has(
        /^(?:free with prime|included with prime|free game with prime|claim with prime|included with your prime membership|free to keep|free)$/,
      )
    )
      return "unclear";
    return action(claims[0], "submit");
  }
  return "wait";
}
