/**
 * Shared geography services. Address searches and listing positions use the same
 * rate-limited geocoder and workspace cache.
 */
import { createNominatimGeocoder } from '@/integrations/geocoding/nominatim';
import { workspace } from '@/services/workspace/workspace';
import { createGeographyProvider, type GeographyProvider, type PlaceDirectory } from './geographyProvider';
import { createListingPositions } from './listingPositions';

const geocoder = createNominatimGeocoder();
const places: PlaceDirectory = { get: (id) => workspace.getPlace(id), put: (place) => workspace.putPlace(place) };

export const geographyProvider: GeographyProvider = createGeographyProvider({ geocoder, places });

export const listingPositions = createListingPositions({ geocoder, places });
