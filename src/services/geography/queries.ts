/** React Query hooks for location lookup and address search. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { LocationId } from '@/domain/models/geo';
import { geographyProvider } from './provider';

export function useLocationSearch(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ['location-search', trimmed.toLowerCase()],
    queryFn: () => geographyProvider.searchLocations({ query: trimmed, limit: 8 }),
    enabled: trimmed.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useLocation(locationId: LocationId | null) {
  return useQuery({
    queryKey: ['location', locationId],
    queryFn: () => geographyProvider.getLocation({ locationId: locationId! }),
    enabled: locationId != null,
    staleTime: Infinity,
  });
}

/** Address geocoding, shared by the dropdown and the Search button so each text is geocoded once. */
export const addressSearchQuery = (text: string) => ({
  queryKey: ['address-search', text.trim().toLowerCase()],
  queryFn: ({ signal }: { signal: AbortSignal }) => geographyProvider.findAddresses(text.trim(), signal),
  staleTime: Infinity,
});

/** Geocodes an explicitly submitted address, cached by query text. */
export function useAddressSearch(submitted: string) {
  return useQuery({ ...addressSearchQuery(submitted), enabled: submitted.trim().length > 0 });
}
