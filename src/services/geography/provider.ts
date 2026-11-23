/** The app's geography provider: ZIP/postal codes and geocoded addresses, without invented boundaries. Listings come from collectors. */
import { createNominatimGeocoder } from '@/integrations/geocoding/nominatim';
import { workspace } from '@/services/workspace/workspace';
import { createGeographyProvider, type GeographyProvider } from './geographyProvider';

export const dataProvider: GeographyProvider = createGeographyProvider({
  geocoder: createNominatimGeocoder(),
  places: { get: (id) => workspace.getPlace(id), put: (place) => workspace.putPlace(place) },
});
