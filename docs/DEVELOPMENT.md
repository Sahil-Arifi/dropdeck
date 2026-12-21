# Developing Dropdeck

[Overview](../README.md) · [Setup](../SETUP.md) · [Privacy](../PRIVACY.md) · [Dashboard](https://dropdeckapp.pages.dev/)

## Run locally

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npx playwright install chromium --no-shell
npm run dev
```

Vite serves the React app and API routes together. Its [development middleware](../vite.config.ts) creates a temporary sign-in key if needed. Library data stays in browser storage without a database.

The companion targets the published dashboard. Running Vite leaves that origin unchanged. For an independent deployment, review the dashboard origin in the [manifest](../companion/manifest.json), [catalog](../companion/catalog.js), [sync handler](../companion/sync.js), [popup](../companion/popup.html) and tests together. Keep host access limited to the intended origin.

## Code map

| Directory | Responsibility |
| --- | --- |
| [app](../app/) | Discover, price comparisons, calendar, library and extension setup. |
| [api](../api/) | Free listings, deals, Steam OpenID and library endpoints. |
| [server](../server/) | Store feeds, product matching, identity, storage and tests. |
| [companion](../companion/) | Manifest V3 worker, optional store permissions, checks, imports and sync. |
| [cloudflare](../cloudflare/) | Worker routing, caching, headers and library schema. |
| [scripts](../scripts/) | Packaging, browser tests, deployment verification and artwork refreshes. |

## Test a release

Run the full suite before publishing.

```sh
npm run test:release
```

This type-checks and builds the app, packages the companion, bundles the Worker and runs the unit and browser suites. The browser tests use isolated Chromium contexts with synthetic store pages. They establish behavior against known examples. A real redemption still requires confirmation in both **Activity** and the official store library.

| Command | Scope |
| --- | --- |
| `npm test` | API, store parsing, library, sign-in, scheduling, caching and rate limits. |
| `npm run test:links` | Documentation, extension files, marketplace links, sale reminders and public metadata. |
| `npm run test:companion` | Popup controls, consent, imports, page handling and scheduled checks. |
| `npm run test:onboarding` | Install guide, package download, setup recovery and version status. |
| `npm run test:dashboard` | Discover, library, calendar, keyboard controls and responsive layouts. |
| `npm run test:controls` | Desktop and mobile controls, account actions, menus, downloads and failure recovery. |
| `npm run test:prices` | Offer ranking, price parity, delivery filters, pagination and retries. |
| `npm run verify:live` | Read-only comparison of the current build against the deployed assets, headers and US feeds. |

Run `npm run bundle` first when testing dashboard changes individually. `npm run companion` builds the ZIP from an [explicit file list](../scripts/companion.mjs). Development and production builds run this step automatically. Keep the package version in [manifest.json](../companion/manifest.json) aligned with the setup instructions.

## Cloudflare deployment

The public shortcuts [dropdeckapp.pages.dev](https://dropdeckapp.pages.dev/) and [dropdeckapp.pages.dev/setup](https://dropdeckapp.pages.dev/setup) use [two static redirects](../cloudflare/shortcut/_redirects) on Cloudflare Pages. The application, Steam sign-in and extension use the same [Workers origin](https://games.dropdeck-app.workers.dev/) so existing browser storage and site permissions still work. Deploy the shortcut directory separately only when changing these destinations.

1. Run `npm run test:release`. The [bundler](../scripts/bundle.mjs) produces the Worker module and a separate list of public files. Publish only the intended assets.
2. For a new deployment, apply [schema.sql](../cloudflare/schema.sql) to D1 and bind it as `DB`. Set `DROPDECK_SIGNING_KEY` as an encrypted Worker secret generated from 32 random bytes encoded as hex. Preserve both bindings on updates. Rotating the key invalidates current sign-ins.
3. Follow [Workers Static Assets direct upload](https://developers.cloudflare.com/workers/static-assets/direct-upload/). Use `dist/worker-assets.json` for the manifest, asset bodies, MIME types and header rules. Upload requested buckets and supply the completion token and asset configuration with the Worker. Keep deployment metadata and Worker source out of public assets.
4. Deploy `dist/dropdeck.mjs` as a module Worker with `nodejs_compat` and compatibility date `2026-05-01`. Configure the [rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) `API_RATE` with a dedicated namespace and a limit of 60 per 60 seconds. Keep [security headers](../cloudflare/headers.json) consistent across assets and API routes.
5. Once the release has propagated, use `npm run verify:live` from the same build. Investigate any unavailable feeds. Check a signed-in library separately. Shared caches must exclude account and library responses.
6. For unpacked companion updates, replace the files in the original folder and reload the extension. Follow the [update instructions](../SETUP.md#update-or-remove).

The hosted dashboard provides public feeds and an optional synced library. All store checks and claims run in the extension.

## Scheduling and store behavior

The [worker](../companion/worker.js) restores pending alarms on startup. An overdue check runs once. A feed outage affecting a selected store can bring one retry forward by five minutes. Library imports run on a separate daily alarm.

The [candidate filter](../companion/catalog.js) checks the source, title, product type, deadline and URL before a store page opens. Store-specific checks must independently establish eligibility. A recent uncertain submission gets an ownership check without another submission. Review the [store controls](../SETUP.md#what-each-store-supports) when changing any checkout behavior.

Steam’s separate opt-in covers official limited-time single-game offers. A matching app, title and visible English free-to-keep notice are required along with the full discount and a free or zero USD price. Other currencies, unexpected terms and ambiguous prompts require review. [Valve prohibits automation](https://store.steampowered.com/subscriber_agreement/#4). Test with the offline fixtures.

The [library sync handler](../companion/sync.js) and [library API](../api/library.mjs) share title normalization and product-link validation. Keep both in sync when adding a store or changing import formats. Preserve edition names, product types and existing bookmarks. Imported records are library metadata, never proof of purchase.

## Catalog and artwork

- [Free listings](../server/free.mjs) combine Epic promotions, Steam, GOG, IndieGala, [GamerPower](https://www.gamerpower.com/), [FreeToGame](https://www.freetogame.com/) and [LootScraper](https://eikowagenknecht.com/lootscraper/) for Prime Gaming. Some sources supply only global or US listings. Discover separates limited giveaways, permanent free games, trials and add-ons.
- [Price comparisons](../server/prices.mjs) use Steam, GOG, [CheapShark](https://www.cheapshark.com/) in the US and [SuperDuperBundle](https://superduperbundle.com/). Currency groups remain separate. The browser adds US offers directly. Additional deals pages are requested on demand. The visible dashboard checks for updates every 15 minutes.
- [Sales dates](../server/sales.mjs) come from linked announcements. Update the calendar as new dates are confirmed.
- `node scripts/update-xbox.mjs` refreshes recognized Xbox titles from the cover catalog and Wikipedia’s Xbox One lists for [A–L](https://en.wikipedia.org/wiki/List_of_Xbox_One_games_%28A%E2%80%93L%29) and [M–Z](https://en.wikipedia.org/wiki/List_of_Xbox_One_games_%28M%E2%80%93Z%29). Title matching runs in the browser.
- `node scripts/update-covers.mjs` refreshes the library artwork index from [EpicFreeGamesList](https://github.com/josephmate/EpicFreeGamesList) and [Steam Games DB](https://github.com/Fxrlorn/Steam-Games-DB). `node scripts/update-epic-art.mjs` uses [Game Store Catalog](https://github.com/Ephellon/game-store-catalog) and the giveaway archive. Cover matches affect presentation only. Unmatched entries retain a text cover.
- Inter and Anton ship with their [font licenses](../public/fonts/). Store marks include [Simple Icons](https://simpleicons.org/). Trademarks and game artwork belong to their owners.
- The [GitHub mark](https://primer.style/octicons/icon/mark-github-16/) comes from Octicons under its [MIT license](OCTICONS-LICENSE.txt).
