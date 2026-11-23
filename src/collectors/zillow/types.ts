/** One home as read from Zillow search results. Missing values are null, never zero. */
export interface ZillowHome {
  zpid: string | null;
  listing_url: string | null;
  address?: string | null;
  street_address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  price?: number | null;
  currency?: string | null;
  beds?: number | null;
  baths?: number | null;
  square_feet?: number | null;
  lot_size?: number | null;
  /** e.g. `sqft` or `acres`. */
  lot_size_unit?: string | null;
  property_type?: string | null;
  status?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  days_on_zillow?: number | null;
  year_built?: number | null;
  description?: string | null;
  images?: string[];
  /** Visible card text and other raw values, e.g. `card_text: "… Lot / Land for sale …"`. */
  raw_fields?: Record<string, unknown>;
  /** When the collector read the page that contained the home (not a Zillow update time). */
  last_checked_at?: string;
}
