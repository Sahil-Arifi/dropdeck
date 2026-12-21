# Set up Dropdeck

[Open companion setup](https://dropdeckapp.pages.dev/setup) · [Dashboard](https://dropdeckapp.pages.dev/) · [Privacy and permissions](PRIVACY.md)

**Already installed?** Open the browser’s Extensions menu and choose **Dropdeck**. Skip to [Choose your stores](#choose-your-stores).

The optional companion runs in desktop Brave or Chrome. You can use the dashboard without it. Open [setup](https://dropdeckapp.pages.dev/setup). When **Install from Chrome Web Store** appears, select it and confirm in your browser. Skip to [Choose your stores](#choose-your-stores). If the store listing is unavailable, use the manual steps below. Enable only one copy per browser profile.

## Moving to the new address

Open [Dropdeck](https://dropdeckapp.pages.dev/) and link the same Steam account to see your synced games. Browser-only games stay on the [original dashboard](https://games.dropdeck-app.workers.dev/). You can link Steam there and use **Copy browser games** to transfer them before switching. The 1.6.6 companion still uses that address. Version 1.6.7 uses the Pages site. Check your library destination after updating.

## Install the companion manually

1. Open [setup](https://dropdeckapp.pages.dev/setup). If **Save extension folder** is available, create and select an empty folder called `Dropdeck` somewhere you can keep it. Approve writing the files there.
2. Open a new tab. Enter `brave://extensions` in Brave or `chrome://extensions` in Chrome. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder containing `manifest.json`. Leave that folder in place. Your browser uses it to run the extension.

**No folder picker?** [Download the ZIP](https://dropdeckapp.pages.dev/dropdeck-companion.zip) instead. With Developer mode on, drag the ZIP from your file manager onto the Extensions page. If the browser declines it, unzip the archive and use **Load unpacked** on the extracted folder. You can also load the [companion source folder](companion/) from a checkout of this repository.

The first installation opens **Stores** in a new tab. If that tab is missing, open the browser’s Extensions menu and choose **Dropdeck**. No store is selected until you choose one.

## Choose your stores

1. In **Stores**, follow the sign-in link for a store you use. Sign in on the store’s own site, then return to Dropdeck. Check which account is active before enabling a store.
2. Turn on that store and review the browser’s site access prompt. In **Settings**, select your **Store region** and **Check frequency**. The defaults are United States and every six hours.
3. Choose **Check now** to run a check immediately, or leave the browser running for the first scheduled check in about a minute. Open **Activity** for the result.

You can close the dashboard and setup tab. The browser needs to stay running with the extension enabled. Checks pause during sleep, shutdown or a full browser quit. When the browser returns, an overdue check runs once for offers that are still active.

**Manual only** pauses automatic claims and alerts. Daily library imports have separate controls. Turn off a store and its imports before switching that store’s signed-in account.

## What each store supports

| Store | What to expect |
| --- | --- |
| Epic Games | A matching single-game order with a zero total. The compact checkout needs the separate **Epic $0.00 checkout** setting. |
| GOG | Direct giveaways. Offers that require marketing consent need the optional **GOG giveaway marketing** setting. |
| IndieGala | Eligible games in [Freebies](https://freebies.indiegala.com/). Contests are excluded. |
| Prime Gaming | Supported included titles on an eligible existing membership. Some partner codes need manual redemption. |
| Steam | Alerts or a separate **Steam · Free to keep** option for eligible base games. Review the account risk below. |
| itch.io and STOVE | Alerts only. Open the store to finish the claim. |

> [!WARNING]
> [Steam’s rules](https://store.steampowered.com/subscriber_agreement/#4) prohibit automation. Valve can restrict or close accounts. **Steam · Free to keep** starts off. Steam sign-in, Steam alerts and library imports do not switch it on.

### Optional approvals

Each option starts off. Only enable one if you understand and accept its specific terms.

- **Epic $0.00 checkout** applies to single-game “Add to library” orders. Enabling it certifies that you are over 18, authorized to use the payment method and agree to the [Epic license](https://legal.epicgames.com/store/eula). The companion may continue past a compatibility notice for Windows games on macOS.
- **GOG giveaway marketing** approves the specified marketing condition on qualifying giveaways. Promotional messages may come from GOG by email and through GOG and its trusted partners. Turning it off stops future approvals. Change existing consent on GOG.
- **Prime to GOG** uses a one-time game code from the active Prime account on the active GOG account. Check both accounts first. Both stores must be enabled and signed in. Turning either store off clears this option.

Store pages and requirements can change. The companion skips unsupported offers and stops for unexpected prices, extra items, new terms, subscription prompts or verification steps. Trials, DLC and permanently free games are excluded from automatic claims.

## Import games you already own

Choose your destination first. Guest games stay in this browser. To sync a library across devices, open the dashboard avatar, choose **Link Steam** and complete Steam’s sign-in. **Copy browser games** copies existing guest entries to the linked library while keeping the guest copy.

1. In the companion, turn on **Settings → Sync games to Dropdeck**. This also saves new claims and games a store confirms you already own.
2. In **Library**, choose stores and select **Import libraries**. To import all supported PC stores together, use **Enable PC stores and import**. Review each access request.
3. Check the result by store. Imports run daily while the browser is available. Repeat imports add missing entries and preserve existing bookmarks.

If you linked Steam after starting with a guest library, use **Sync to linked Steam profile** in the companion’s Library tab. Turning sync off clears import selections and leaves saved titles in place.

| Source | Coverage |
| --- | --- |
| Steam, GOG and IndieGala | Steam Community’s All Games, GOG’s library and IndieGala’s library sections. |
| Epic Games and Prime Gaming | Epic order and redemption history and delivered games in Amazon Luna’s My Collection. Bundles can appear as a single entry. |
| PlayStation, Xbox and Nintendo | PlayStation Purchased, recognized games in up to seven years of Microsoft orders and up to two years of Nintendo activity. Console imports are read-only. |

Purchase histories can miss physical games, subscriptions or older orders. Use **Library → Add game** on the dashboard for missing titles. Removing a record in Dropdeck leaves the store license untouched.

## Read a result

| Status | Next step |
| --- | --- |
| **Claimed** or **Already owned** | The store confirmed ownership. Open the store library to download the game. |
| **Review** | Use the store link in Activity. **Check again** can retry before submission. **Verify ownership** checks a recent uncertain submission without placing another order. |
| **Check incomplete** | An unavailable feed gets one early retry after five minutes on scheduled checks. If the issue continues, check Activity and try again later. |
| **Sign in** or **Partial import** | Sign in to the correct store in this browser and retry the import. Some stores limit the history they show. |

**No activity?** Confirm that a store is enabled, the browser has site access and **Check frequency** is set to an interval. If the dashboard still shows installation instructions, enable Dropdeck on the Extensions page and refresh the dashboard tab.

## Update or remove

The current companion is **1.6.7**. Unpacked installs require manual updates. Replace the files in the original extension folder with the contents of the latest ZIP, then choose **Reload** on the Dropdeck card in Extensions. Refresh the dashboard. Keeping the original folder helps preserve your settings.

Use the Extensions page to disable or remove Dropdeck. Removing the extension clears its local settings and Activity. Guest and linked library records are managed separately. See [Privacy](PRIVACY.md#your-controls).
