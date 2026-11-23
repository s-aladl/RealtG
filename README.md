# PropertyScout

A Chrome extension for researching homes for sale in Canada and the US. Search an area, and it collects the listings from Zillow and Redfin into one list without duplicates. It also shows official housing statistics for the area.

## Install

```bash
npm install
npm run build
```

Then in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist` folder.
3. Click the PropertyScout button in the toolbar.

## Use

1. Type a US ZIP code, a Canadian postal code or an address.
2. Choose the search size, then press **Search**.
3. A Zillow or Redfin tab opens. Leave it open while it reads the results. If the site asks you to prove you're human, do that in the tab, then click **continue**.

You can pause, stop and resume a search. Results, saved searches and settings stay in your browser. There's no account and nothing is uploaded.

## Area statistics

The **Market** tab shows data from Statistics Canada for Canadian locations and from the U.S. Census Bureau for US locations. That data comes from a separate server; see [statistics-server/README.md](statistics-server/README.md).

This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.

## Development

```bash
npm run dev        # rebuild on every change, then reload the extension
npm run typecheck
npm run lint
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code is organized and the rules for changing it.

## Troubleshooting

- **A search is slow or stuck:** keep the collection tab in front. Chrome slows down hidden tabs.
- **A site keeps failing:** it's limiting requests. Wait about an hour before searching it again.
- **Changes don't show up:** rebuild, then reload the extension at `chrome://extensions`.
