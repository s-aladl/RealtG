/**
 * The market figures shown for U.S. locations, by dataset. Each comes from the most local area that
 * publishes it and is compared with the state. `kind` keeps estimated values, sale prices, asking
 * prices and rents apart on screen.
 */
import type { Highlight } from '@/domain/statistics/series';
import type { MarketDatasetId, MetricKind } from './models';

export interface MarketHighlight extends Highlight {
  dataset: MarketDatasetId;
  kind: MetricKind;
  /** A count that grows with an area's size (homes for sale, listed, sold): never compared with a larger area. */
  count?: boolean;
}

export const PRICE_HIGHLIGHTS: MarketHighlight[] = [
  { id: 'zhvi', dataset: 'zillow', kind: 'estimated_value', label: 'Typical home value', metric: 'home_value_index',
    note: 'Zillow Home Value Index: a model’s estimate for homes in the middle third of values, seasonally adjusted' },
  { id: 'sale-price', dataset: 'redfin', kind: 'sale_price', label: 'Median sale price', metric: 'median_sale_price',
    note: 'Homes sold in the period, all residential types (Redfin, from MLS records)' },
  { id: 'asking-price', dataset: 'redfin', kind: 'asking_price', label: 'Median asking price, new listings', metric: 'median_new_listing_price',
    note: 'Homes newly listed for sale in the period (Redfin)' },
  { id: 'rent', dataset: 'zillow', kind: 'rent', label: 'Typical asking rent', metric: 'rent_index',
    note: 'Zillow Observed Rent Index: asking rents of listed rentals, all homes and apartments' },
  { id: 'sale-ppsf', dataset: 'redfin', kind: 'sale_price', label: 'Median sale price per sq ft', metric: 'median_sale_price_per_sqft',
    note: 'Homes sold in the period (Redfin)' },
];

export const ACTIVITY_HIGHLIGHTS: MarketHighlight[] = [
  { id: 'dom', dataset: 'redfin', kind: 'activity', label: 'Median days on market', metric: 'median_days_on_market', note: 'Homes sold in the period, from listing to contract' },
  { id: 'sale-to-list', dataset: 'redfin', kind: 'activity', label: 'Sale-to-list price ratio', metric: 'sale_to_list_ratio', note: 'Average sale price ÷ last list price; above 100% means over asking' },
  { id: 'above-list', dataset: 'redfin', kind: 'activity', label: 'Sold above list price', metric: 'sold_above_list', note: 'Share of homes sold for more than their list price' },
  { id: 'quick', dataset: 'redfin', kind: 'activity', label: 'Under contract within two weeks', metric: 'off_market_in_two_weeks', note: 'Share of listings that went under contract within two weeks' },
  { id: 'supply', dataset: 'redfin', kind: 'activity', label: 'Months of supply', metric: 'months_of_supply', note: 'Homes for sale ÷ homes sold per month; lower means a tighter market' },
  { id: 'inventory', dataset: 'redfin', kind: 'activity', count: true, label: 'Homes for sale', metric: 'inventory', note: 'Active listings at the end of the period' },
  { id: 'new-listings', dataset: 'redfin', kind: 'activity', count: true, label: 'New listings', metric: 'new_listings', note: 'Homes newly listed in the period' },
  { id: 'sold', dataset: 'redfin', kind: 'activity', count: true, label: 'Homes sold', metric: 'homes_sold', note: 'Sales closed in the period' },
  { id: 'price-drops', dataset: 'redfin', kind: 'activity', label: 'Listings with a price drop', metric: 'listings_with_price_drops', note: 'Share of active listings whose price was cut' },
];

export const KIND_LABELS: Record<MetricKind, string> = {
  estimated_value: 'Estimated value',
  sale_price: 'Sale price',
  asking_price: 'Asking price',
  rent: 'Asking rent',
  forecast: 'Forecast',
  activity: 'Market activity',
};

/** Zillow's forecast horizons, nearest first. */
export const FORECAST_HORIZONS = ['1 month', '3 months', '12 months'];

export const SOURCE_NAMES: Record<MarketDatasetId, string> = { zillow: 'Zillow', redfin: 'Redfin' };
