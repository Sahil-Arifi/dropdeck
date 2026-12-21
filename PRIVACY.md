# Dropdeck privacy and permissions

[Dashboard](https://dropdeckapp.pages.dev/) · [Companion setup](SETUP.md) · [Source overview](docs/DEVELOPMENT.md)

You can browse games and compare prices without signing in. Dropdeck saves a guest library in the browser. Linking Steam adds an optional synced library. The companion runs store checks locally in your signed-in browser. Dropdeck runs no hosted claiming service and sends no claim emails.

Dropdeck does not sell personal data, use it for advertising or share it for unrelated purposes. The companion does not track your general browsing history, clicks or keystrokes.

## What goes where

| Feature | Data used | Where it goes |
| --- | --- | --- |
| Browse and search | Search terms, selected region and requested listings | The Dropdeck service requests public catalog and pricing data from [providers](docs/DEVELOPMENT.md#catalog-and-artwork). The browser also contacts CheapShark directly for US prices. |
| Guest library | Game records, bookmarks and dates added | This browser’s site storage until you remove them or clear site data. |
| Dashboard preferences | Region, view, watched stores and notification state | This browser’s site storage. |
| Steam sign-in | SteamID returned through OpenID | The dashboard uses the identifier to select a synced profile. A signed session cookie lasts up to 30 days. |
| Linked library | Saved and owned titles, stores, product types, public store and artwork links, dates and import flags | Cloudflare D1 stores the library under a hash of the SteamID. The same Steam account can retrieve it later. |
| Companion | Enabled stores, permissions and consent choices, region, schedule, sync destination, pending sync items, import summaries and up to 300 recent activity results | Local extension storage in this browser profile. The sync destination is the guest library or a linked SteamID. |

Cloudflare serves the dashboard and processes network requests. The Worker uses the client IP address to rate-limit API calls. The application does not add that address to library records. Public feeds can be cached across visitors. The sign-in and library endpoints return private, non-cacheable responses.

For both scheduled and manual checks, the companion sends your selected store country to Dropdeck to request public offers. This request omits cookies, account identifiers and library contents.

CheapShark receives the search term and network address on direct browser requests for US prices. These requests omit credentials. Image hosts receive ordinary network requests when covers load. Store and marketplace links open external websites with their own policies. A store may send its own receipts or marketing messages.

## How store access works

During setup, **Save extension folder** asks the browser for read and write access to a folder you choose. Dropdeck checks that the folder is empty and writes the companion files there. The setup code does not upload files or save a folder handle. You can use the ZIP instead. [Inspect the folder writer](app/install.ts).

The [extension manifest](companion/manifest.json) lists the dashboard and the exact store domains it can request. The browser prompts for optional store access when you enable a feature that needs it.

| Permission | Purpose |
| --- | --- |
| Storage | Keep settings, import status and recent Activity in the extension. |
| Alarms | Schedule checks and library imports while the browser runs. |
| Scripting and approved site access | Check eligibility and ownership, submit eligible free claims and read game records for the imports you enable. |
| Notifications | Show browser alerts for confirmed claims and offers needing attention. |
| Dashboard access | Fetch public offers, report companion status and optionally add games to the selected library. |

The companion uses the account already signed in at each store. It opens temporary tabs for checks and imports. It does not request browser history, the cookies API or access to every website. Sign in only on the official store pages. Dropdeck does not ask for store passwords, session cookies, payment details or access tokens.

With **Prime to GOG** enabled, the companion can use an included game code on the signed-in GOG account. The code stays in the store redemption flow. With **GOG giveaway marketing** enabled, the companion can accept the specified marketing condition on qualifying giveaways. [Review these choices](SETUP.md#optional-approvals) before enabling them.

## Status and sync

The [status script](companion/status.js) tells the dashboard which companion version is installed, which stores and schedules are enabled, when checks ran, whether sync or Steam claims are enabled and the latest per-store status. Library summaries include counts and timestamps. This status channel omits game titles, account identifiers and store URLs.

**Sync games to Dropdeck** is optional. A temporary dashboard tab adds confirmed claims, games already owned and selected imports to your chosen library. This can include earlier confirmations from Activity if the offers are still listed.

For a guest library, game records stay in this browser. For a linked library, the dashboard sends the game records and expected SteamID to Dropdeck over HTTPS. The browser includes the dashboard’s own session cookie. Dropdeck checks that the signed-in SteamID matches before saving records under the hashed identifier. A mismatch pauses sync.

**Library imports** read game titles and ownership, purchase or redemption status from the selected stores’ library or transaction pages. They can copy public product and artwork links. They do not copy prices paid, payment details, order numbers or redemption codes. Xbox, PlayStation and Nintendo access is for library imports only.

## Your controls

- **Pause checks.** Choose **Settings → Check frequency → Manual only** in the companion. Disable individual stores or revoke site access through the browser’s Extensions page.
- **Stop imports.** Deselect stores in the companion’s Library tab or turn off **Sync games to Dropdeck**. Disable imports before removing titles that a future import may add back.
- **Remove saved data.** Linked library entries stay saved until you remove them from that library. Clear the dashboard’s browser site data to reset the guest library and local preferences. If you copied browser games into a linked library, each copy is managed separately.
- **Sign out.** Open the dashboard avatar and choose **Sign out** to end the Dropdeck session in this browser. Linked library entries remain available the next time you sign in. Sign out of stores separately.
- **Uninstall.** Remove the extension through the browser’s Extensions page to clear its local activity and settings. This leaves the dashboard’s guest and linked records in place. Manage existing marketing consent directly on GOG.

## Privacy questions

For private support or a privacy request, email **dropdeck.business@gmail.com**. Never send passwords, cookies or game codes.

For general questions, use [GitHub Issues](https://github.com/Sahil-Arifi/dropdeck/issues). Issues are public. Keep account identifiers, personal details, purchase records, redemption codes and sign-in information out of posts and screenshots.

For an implementation review, see the [sign-in handler](api/steam.mjs), [library records](api/library.mjs), [companion sync](companion/sync.js) and [Worker](cloudflare/worker.mjs).
