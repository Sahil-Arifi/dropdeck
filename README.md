<h1 align="center">
  <img src="docs/dropdeck.svg" alt="Dropdeck" width="448">
</h1>

<p align="center">
  <strong>Find free-to-keep games, compare prices and see what you already own.</strong>
</p>

<p align="center">
  <a href="https://dropdeckapp.pages.dev/"><strong>dropdeckapp.pages.dev</strong></a> &nbsp; · &nbsp;
  <a href="SETUP.md">Set up auto-claim</a> &nbsp; · &nbsp;
  <a href="PRIVACY.md">Privacy</a> &nbsp; · &nbsp;
  <a href="docs/DEVELOPMENT.md">Development</a>
</p>

## Start with a game

Open the [dashboard](https://dropdeckapp.pages.dev/) and try searching for **Cyberpunk**. The base game and *Phantom Liberty* appear in separate sections when both have listings. Choose **Keys** and the cards update to show the cheapest matching key. Open a card to check where it activates and follow the store link.

Dropdeck is free. Browsing, comparing prices and saving games work without an account or extension.

| View | What you can do |
| --- | --- |
| **Discover** | See which giveaways are ending soon. Browse permanent free games, trials and membership offers separately. Roll the die to pick a free game. |
| **Deals** | Compare direct purchases, keys, gifts and accounts by region and platform. Choose **Show more** to browse additional discounts. |
| **Sales calendar** | Check announced sales and download a calendar reminder. |
| **Library** | Keep bookmarks separate from games you own. Add a title by hand or import a store library with the companion. |

Press <kbd>⌘</kbd> <kbd>K</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd> to search. Prices can change, and some marketplaces provide only search links. Check the edition, transfer rules, fees and activation region at checkout.

## Optional browser companion

[Open setup](https://dropdeckapp.pages.dev/setup) in desktop Brave or Chrome. The companion checks eligible offers in the browser where you signed in. Choose each store individually. All stores start off.

- **Auto-claim** supports selected giveaways from Epic Games, GOG and IndieGala, plus eligible Prime Gaming offers with an existing membership. Some checkouts require separate approval.
- **Alerts** are available for Steam, itch.io and STOVE. Steam auto-claim is a separate opt-in with account risk.
- **Imports** can bring existing PC games and supported Xbox, PlayStation and Nintendo titles into your library. Coverage depends on the history each store makes available.

The dashboard can stay closed. The browser needs to run with the extension enabled and the device awake. Missed checks resume when the browser returns. An expired offer cannot be recovered.

> [!WARNING]
> [Steam prohibits automation](https://store.steampowered.com/subscriber_agreement/#4) and may restrict or close an account. Leave **Steam · Free to keep** off to use alerts only. Linking Steam for library sync does not enable claims.

[![Dropdeck extension showing store controls](docs/web-store/01-auto-claim.png)](SETUP.md)

[Installation and troubleshooting](SETUP.md) · [Permissions and saved data](PRIVACY.md) · [Companion source](companion/)

## Run locally

With Node.js 24 and npm installed, run these commands from the project root.

```sh
npm ci
npm run dev
```

The development server uses local browser storage. The packaged companion connects to the published dashboard. See the [development guide](docs/DEVELOPMENT.md) for the release tests, hosting configuration, data sources and credits.

## License

Dropdeck’s original code is available under the [MIT License](LICENSE). Third-party fonts, artwork, datasets and trademarks retain their respective rights and licenses. See the [credits](docs/DEVELOPMENT.md#catalog-and-artwork).

If Dropdeck helped you find your next game, you can [buy me a coffee](https://buymeacoffee.com/sahilszn).
