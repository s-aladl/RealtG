/**
 * React Query hooks for published ACS areas and series.
 * The ZIP code's area file and the state's place list load first; their parent areas (county,
 * metro area, state, nation) follow.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { NATION_ID, matchPlace, orderAcsAreas, stateFipsOf, stateId, zctaId, zipOf, type AcsAreaQuery } from '@/domain/acs/areas';
import type { AcsManifest } from '@/domain/acs/models';
import type { CensusArea } from '@/domain/statistics/models';
import { statisticsDatasetUrl } from '@/config/statistics';
import { createAcsClient } from '@/integrations/acs/client';

const client = createAcsClient(statisticsDatasetUrl('acs'));

const manifestQuery = { queryKey: ['acs', 'manifest'], queryFn: ({ signal }: { signal: AbortSignal }) => client.manifest(signal), staleTime: 5 * 60_000, retry: 1 };

/** ACS areas by id (shares the cache with useUnitedStatesStatistics); areas without published statistics are left out. */
export function useAcsAreasById(ids: string[]): CensusArea[] {
  const manifest = useQuery(manifestQuery);
  const version = manifest.data?.version;
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['acs', version, 'area', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => client.area(manifest.data!, id, signal),
      enabled: !!manifest.data,
      staleTime: Infinity,
    })),
  });
  return results.map((result) => result.data).filter((area): area is CensusArea => !!area);
}

export interface UnitedStatesStatistics {
  status: 'pending' | 'error' | 'success';
  error: unknown;
  refetch: () => void;
  manifest: AcsManifest | null;
  /** Matched areas with published statistics, most local first. */
  areas: CensusArea[];
  notes: string[];
  /** Area files still loading. */
  loadingAreas: number;
}

export function useUnitedStatesStatistics({ postalCode, city, admin1Code }: AcsAreaQuery): UnitedStatesStatistics {
  const zip = zipOf(postalCode);
  const fips = stateFipsOf(admin1Code) ?? null;
  const manifest = useQuery(manifestQuery);
  const version = manifest.data?.version;
  const area = (id: string) => ({
    queryKey: ['acs', version, 'area', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => client.area(manifest.data!, id, signal),
    enabled: !!manifest.data,
    staleTime: Infinity,
  });
  const zcta = useQuery({ ...area(zip ? zctaId(zip) : ''), enabled: !!manifest.data && !!zip });
  const places = useQuery({
    queryKey: ['acs', version, 'places', fips],
    queryFn: ({ signal }) => client.places(manifest.data!, fips!, signal),
    enabled: !!manifest.data && !!fips && !!city,
    staleTime: Infinity,
  });
  const placeMatch = city && places.data ? matchPlace(city, places.data) : null;
  const place = useQuery({ ...area(placeMatch?.place?.id ?? ''), enabled: !!manifest.data && !!placeMatch?.place });

  // Parents of the ZIP area and place, then the state and nation.
  const firstReady = (!zip || !zcta.isPending) && (!fips || !city || !places.isPending) && (!placeMatch?.place || !place.isPending);
  const loaded = [zcta.data, place.data].filter((a): a is CensusArea => !!a);
  const parentIds = firstReady && manifest.data
    ? [...new Set([...loaded.flatMap((a) => a.parents), ...(fips ? [stateId(fips)] : []), NATION_ID])].filter((id) => !loaded.some((a) => a.id === id))
    : [];
  const parents = useQueries({ queries: parentIds.map((id) => area(id)) });

  const failed = [manifest, zcta, places, place, ...parents].find((result) => result.isError);
  const areas = orderAcsAreas([...loaded, ...parents.map((p) => p.data).filter((a): a is CensusArea => !!a)].filter((a) => a.series.length > 0));
  const loadingAreas = parents.filter((p) => p.isPending).length;

  const notes: string[] = [];
  if (zip && zcta.data) notes.push(`ZIP code statistics use ZIP Code Tabulation Area ${zip}, the Census Bureau’s approximation of the ZIP code’s delivery area. County and metro area are those holding most of its land.`);
  if (zip && zcta.isSuccess && !zcta.data) notes.push(`ZIP code ${zip} has no ZIP Code Tabulation Area with published statistics (for example, PO Box or single-building ZIP codes).`);
  if (!zip) notes.push('No 5-digit ZIP code is known for this location, so ZIP code statistics are not shown.');
  if (city && fips && places.isSuccess && !placeMatch?.place) {
    notes.push(placeMatch?.ambiguous ? `Several Census places are named ${city}; none was chosen.` : `No Census place (city, town or CDP) named ${city} was found in the state.`);
  }
  if (!fips) notes.push('The state of this location is not known, so state figures are not shown.');
  notes.push('Figures are 5-year estimates from a sample survey, shown with their margin of error (90% confidence). Changes compare non-overlapping periods; dollar figures are in each period’s own dollars, not adjusted for inflation between periods.');

  return {
    status: failed ? 'error' : !manifest.data || !firstReady || (loadingAreas > 0 && areas.length === 0) ? 'pending' : 'success',
    error: failed?.error ?? null,
    refetch: () => {
      void manifest.refetch();
      [zcta, places, place, ...parents].forEach((query) => void query.refetch());
    },
    manifest: manifest.data ?? null,
    areas,
    notes,
    loadingAreas,
  };
}
