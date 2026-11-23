/**
 * The city or town a person typed in a search, e.g. "Dorchester" in
 * "2156 Dorchester Rd, Dorchester, ON" or "Dorchester ON". Sites that search
 * by city (Redfin Canada, Zillow in Canada) use it in their address,
 * because geocoders sometimes return the surrounding municipality instead
 * (Dorchester → "Thames Centre").
 */

const REGIONS = new Set([
  'ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt',
  'alberta', 'british columbia', 'manitoba', 'new brunswick', 'newfoundland and labrador', 'newfoundland', 'nova scotia',
  'northwest territories', 'nunavut', 'ontario', 'prince edward island', 'quebec', 'québec', 'saskatchewan', 'yukon',
]);
const US_STATE = /^[A-Z]{2}$/; // capitals only, so words like "St" are not regions
const POSTAL_SUFFIX = /\s+(?:[A-Z]\d[A-Z]\s?\d[A-Z]\d|\d{5}(?:-\d{4})?)$/i;

const isRegion = (text: string) => REGIONS.has(text.trim().toLowerCase()) || US_STATE.test(text.trim());
const isPlaceName = (text: string) => /\p{L}/u.test(text) && !/\d/.test(text) && text.trim().length >= 2;

export function typedLocality(text: string): string | null {
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length && /^(?:canada|ca|usa|us|united states)$/i.test(parts.at(-1)!)) parts.pop();
  // "…, Dorchester, ON [N0L 1G0]"
  for (let index = parts.length - 1; index >= 1; index--) {
    if (isRegion(parts[index].replace(POSTAL_SUFFIX, ''))) return isPlaceName(parts[index - 1]) ? parts[index - 1] : null;
  }
  // "Dorchester ON [N0L 1G0]" or "…, Dorchester ON"
  const last = (parts.at(-1) ?? '').replace(POSTAL_SUFFIX, '');
  const match = last.match(/^(.+?)\s+(\S+(?:\s+\S+){0,3})$/);
  if (match) {
    for (const [place, region] of [[match[1], match[2]], ...regionSplits(last)]) {
      if (isRegion(region) && isPlaceName(place)) return place.trim();
    }
  }
  return null;
}

/** Every "place region" split of the text, for multi-word provinces ("Halifax Nova Scotia"). */
function regionSplits(text: string): [string, string][] {
  const words = text.split(/\s+/);
  return words.slice(1).map((_, index) => [words.slice(0, index + 1).join(' '), words.slice(index + 1).join(' ')] as [string, string]);
}

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The typed city when the geocoded place is really in it (its description names it), else the geocoder's city. */
export function preferTypedCity(typed: string | null, geocodedCity: string | null, label: string): string | null {
  return typed && plain(label).includes(plain(typed)) ? typed : geocodedCity;
}
