/** One home as read from Redfin search results. Missing values are null, never zero. */
export interface RedfinHome {
  home_id: string;
  listing_url: string;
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
  price_per_square_foot?: number | null;
  days_on_redfin?: number | null;
  neighborhood?: string | null;
  property_type?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
  images?: { attribute: string; value: string }[];
  /** Table columns, card fields and `data-rf-test-name` values, as shown. */
  raw_fields?: Record<string, unknown>;
  /** When the collector read the page that contained the home (not a Redfin update time). */
  last_checked_at?: string;
}
