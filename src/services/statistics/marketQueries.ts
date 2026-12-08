/**
 * React Query hooks for the Zillow Research and Redfin Data Center files. For each dataset: the
 * manifest, then the ZIP code index and the state's city list, then the matched areas and the areas
 * containing them (county, metro area, state, nation).
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { statisticsDatasetUrl } from '@/config/statistics';
import { MARKET_NATION_ID, marketStateId, matchMarketCity, orderMarketAreas, stateFipsOf, zipOf, type MarketAreaQuery } from '@/domain/markets/areas';
import { SOURCE_NAMES } from '@/domain/markets/highlights';
import type { MarketDatasetId, MarketManifest } from '@/domain/markets/models';
import type { CensusArea } from '@/domain/statistics/models';
import { createMarketClient, type MarketClient } from '@/integrations/markets/client';

const clients: Record<MarketDatasetId, MarketClient> = {
  zillow: createMarketClient('zillow', statisticsDatasetUrl('zillow')),
  redfin: createMarketClient('redfin', statisticsDatasetUrl('redfin')),
};

export interface MarketData {
  dataset: MarketDatasetId;
  status: 'pending' | 'error' | 'success';
  error: unknown;
  refetch: () => void;
  manifest: MarketManifest | null;
  /** Matched areas with published figures, most local first. */
  areas: CensusArea[];
  notes: string[];
  loadingAreas: number;
}

export function useMarketData(dataset: MarketDatasetId, { postalCode, city, county, admin1Code }: MarketAreaQuery): MarketData {
  const client = clients[dataset];
  const name = SOURCE_NAMES[dataset];
  const zip = zipOf(postalCode);
  const fips = stateFipsOf(admin1Code);
  const manifest = useQuery({ queryKey: [dataset, 'manifest'], queryFn: ({ signal }) => client.manifest(signal), staleTime: 5 * 60_000, retry: 1 });
  const version = manifest.data?.version;
  const zipAreas = useQuery({
    queryKey: [dataset, version, 'zip', zip],
    queryFn: ({ signal }) => client.zipAreas(manifest.data!, zip!, signal),
    enabled: !!manifest.data && !!zip,
    staleTime: Infinity,
  });
  const cities = useQuery({
    queryKey: [dataset, version, 'cities', fips],
    queryFn: ({ signal }) => client.cities(manifest.data!, fips!, signal),
    enabled: !!manifest.data && !!fips && !!city,
    staleTime: Infinity,
  });
  const cityMatch = city && cities.data ? matchMarketCity(city, county, cities.data) : null;
  const indexReady = (!zip || !zipAreas.isPending) && (!fips || !city || !cities.isPending);
  const area = (id: string) => ({
    queryKey: [dataset, version, 'area', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => client.area(manifest.data!, id, signal),
    enabled: !!manifest.data,
    staleTime: Infinity,
  });
  const cityArea = useQuery({ ...area(cityMatch?.city?.id ?? ''), enabled: !!manifest.data && !!cityMatch?.city });
  const firstIds = indexReady && manifest.data ? [...(zipAreas.data ?? []), ...(fips ? [marketStateId(fips)] : []), MARKET_NATION_ID] : [];
  const cityParents = (cityArea.data?.parents ?? []).filter((id) => !firstIds.includes(id));
  const ids = [...new Set([...firstIds, ...cityParents])].filter((id) => id !== cityMatch?.city?.id);
  const others = useQueries({ queries: ids.map((id) => area(id)) });

  const failed = [manifest, zipAreas, cities, cityArea, ...others].find((result) => result.isError);
  const loaded = [cityArea.data, ...others.map((result) => result.data)].filter((a): a is CensusArea => !!a && a.series.length > 0);
  const areas = orderMarketAreas(loaded);
  const loadingAreas = others.filter((result) => result.isPending).length + (cityMatch?.city && cityArea.isPending ? 1 : 0);

  const notes: string[] = [];
  if (zip && zipAreas.isSuccess) {
    const own = zipAreas.data[0] === `us-zip-${zip}`;
    if (!own) notes.push(`${name} publishes no figures for ZIP code ${zip}; the most local figures are for ${zipAreas.data.length ? 'the areas containing it' : 'the state and country'}.`);
  }
  if (!zip) notes.push(`No 5-digit ZIP code is known for this location, so ${name}’s ZIP code figures are not shown.`);
  if (city && fips && cities.isSuccess && !cityMatch?.city) {
    notes.push(cityMatch?.ambiguous ? `${name} publishes several cities named ${city} in this state; none was chosen.` : `${name} publishes no city named ${city} in this state.`);
  }

  return {
    dataset,
    status: failed ? 'error' : !manifest.data || !indexReady || (loadingAreas > 0 && areas.length === 0) ? 'pending' : 'success',
    error: failed?.error ?? null,
    refetch: () => [manifest, zipAreas, cities, cityArea, ...others].forEach((query) => void query.refetch()),
    manifest: manifest.data ?? null,
    areas,
    notes,
    loadingAreas,
  };
}
