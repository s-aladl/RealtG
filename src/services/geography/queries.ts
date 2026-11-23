/** React Query hooks over the geography provider. Components never call the provider directly. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { LocationId } from '@/domain/models/geo';
import { dataProvider } from './provider';

export function useLocationSearch(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ['location-search', trimmed.toLowerCase()],
    queryFn: () => dataProvider.searchLocations({ query: trimmed, limit: 8 }),
    enabled: trimmed.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useLocation(locationId: LocationId | null) {
  return useQuery({
    queryKey: ['location', locationId],
    queryFn: () => dataProvider.getLocation({ locationId: locationId! }),
    enabled: locationId != null,
    staleTime: Infinity,
  });
}

/** Address geocoding, shared by the dropdown and the Search button so each text is geocoded once. */
export const addressSearchQuery = (text: string) => ({
  queryKey: ['address-search', text.trim().toLowerCase()],
  queryFn: ({ signal }: { signal: AbortSignal }) => dataProvider.findAddresses(text.trim(), signal),
  staleTime: Infinity,
});

/** Geocodes a submitted address. Runs once per submitted text, never per keystroke. */
export function useAddressSearch(submitted: string) {
  return useQuery({ ...addressSearchQuery(submitted), enabled: submitted.trim().length > 0 });
}
