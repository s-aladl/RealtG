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

Listings show asking prices. Sale prices of individual homes and valuation estimates are not available. Collection depends on the source sites' page layouts and may pause for verification.

## Area statistics

The **Market** tab shows data from Statistics Canada and CMHC for Canadian locations. For US locations it shows Zillow Research home values, rents and forecasts and Redfin Data Center sale prices, asking prices and market activity (by ZIP code, city, county, metro area and state, with 1, 5 and 10-year appreciation, price to rent, rental yield and a comparison of your search's listings with these benchmarks), followed by U.S. Census Bureau survey data. These figures describe areas, not individual homes. They come from a separate server; see [statistics-server/README.md](statistics-server/README.md), which lists every source, what it provides and how often it updates.

A panel beside the Market tab holds a **mortgage calculator** (with Canada's minimum down payment and CMHC mortgage insurance premiums; in the US, private mortgage insurance below 20% down at the rate your lender quotes, until it ends at 78% of the price; "How it's calculated" shows each step with your numbers) and a **property tax calculator**: in Canada it uses the municipality's residential rate from MKTIQ Research's table of published municipal rates (the province's rates are also listed in an MKTIQ Research tab); in the US, the area's median real estate taxes paid as a share of its median home value (Census Bureau survey data). You enter the interest rate (and the PMI rate); none is suggested. The results are estimates, not quotes.

Housing market data: Zillow Research (zillow.com/research/data); Redfin Data Center (redfin.com/news/data-center), used for non-commercial purposes. Canadian property tax rates: MKTIQ Research (mktiq.ca), compiled from each municipality's or province's published rates.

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
