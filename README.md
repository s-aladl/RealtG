# PropertyScout

A Chrome extension for researching homes for sale in Canada and the US. Search an area, and it collects the listings from Zillow and Redfin into one list without duplicates. It also shows official housing statistics for the area.

## Install

Use Node.js 24 and Chrome 116 or later.

```bash
npm ci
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

You can pause, stop and resume a search. Results, saved searches and settings stay in your browser. No account is required. Address lookups use OpenStreetMap Nominatim; maps and area statistics load from external services.

Listings show asking prices. Completed sales and valuation estimates are not available. Collection depends on the source sites' page layouts and may pause for verification.

## Area statistics

The **Market** tab shows data from Statistics Canada for Canadian locations and from the U.S. Census Bureau for US locations. That data comes from a separate server; see [statistics-server/README.md](statistics-server/README.md).

This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.

## Development

The dashboard uses React, TypeScript and Tailwind CSS. MapLibre renders the listings map. Page parsing lives in `src/collectors/`, application logic in `src/domain/` and `src/services/`, and browser storage in `src/storage/`.

```bash
npm run dev        # rebuild on every change, then reload the extension
npm run dev:web    # dashboard preview on :5173; collection requires the extension
npm run typecheck
npm run lint
npm test
npm run test:statistics
```

The statistics tests require Python 3.10 or later and use the standard library only. The extension uses the hosted statistics service by default; local imports and server setup are optional.
