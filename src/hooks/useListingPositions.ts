/** Map positions for listings: the sources' coordinates, or remembered geocoded positions, and the "locate" request. */
import { useSyncExternalStore } from 'react';
import { listingPositions } from '@/services/geography/provider';

export function useListingPositions() {
  const progress = useSyncExternalStore(listingPositions.subscribe, listingPositions.getSnapshot);
  return {
    progress,
    positionOf: listingPositions.positionOf,
    locatable: listingPositions.locatable,
    locate: listingPositions.locate,
    cancel: listingPositions.cancel,
  };
}
