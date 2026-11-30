/**
 * The app's geography services: ZIP/postal codes and geocoded addresses (without invented
 * boundaries), and map positions for listings. They share one geocoder, so every request goes
 * through the same one-per-second queue. Listings come from collectors.
 */
import { createNominatimGeocoder } from '@/integrations/geocoding/nominatim';
import { workspace } from '@/services/workspace/workspace';
import { createGeographyProvider, type GeographyProvider, type PlaceDirectory } from './geographyProvider';
import { createListingPositions } from './listingPositions';

const geocoder = createNominatimGeocoder();
const places: PlaceDirectory = { get: (id) => workspace.getPlace(id), put: (place) => workspace.putPlace(place) };

export const dataProvider: GeographyProvider = createGeographyProvider({ geocoder, places });

export const listingPositions = createListingPositions({ geocoder, places });
