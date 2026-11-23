/**
 * React Query hooks over the published Statistics Canada files. Components never call the
 * client directly. Area statistics are aggregate data and never touch listing storage.
 */
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { matchCensusAreas, type CensusAreaMatch, type CensusAreaQuery } from '@/domain/statcan/areas';
import type { CensusArea } from '@/domain/statistics/models';
import type { StatcanManifest } from '@/domain/statcan/models';
import { statisticsDatasetUrl } from '@/config/statistics';
import { createStatcanClient } from '@/integrations/statcan/client';

const client = createStatcanClient(statisticsDatasetUrl('statcan'));

export interface CanadaStatistics {
  status: 'pending' | 'error' | 'success';
  error: unknown;
  refetch: () => void;
  manifest: StatcanManifest | null;
  match: CensusAreaMatch | null;
  /** Matched areas with published statistics, most local first. */
  areas: CensusArea[];
  /** Area files still loading. */
  loadingAreas: number;
}

export function useCanadaStatistics({ postalCode, city, admin1Code }: CensusAreaQuery): CanadaStatistics {
  const manifest = useQuery({ queryKey: ['statcan', 'manifest'], queryFn: ({ signal }) => client.manifest(signal), staleTime: 5 * 60_000, retry: 1 });
  const version = manifest.data?.version;
  const geographies = useQuery({
    queryKey: ['statcan', version, 'geographies'],
    queryFn: ({ signal }) => client.geographies(manifest.data!, signal),
    enabled: !!manifest.data,
    staleTime: Infinity,
  });
  const match = useMemo(() => (geographies.data ? matchCensusAreas({ postalCode, city, admin1Code }, geographies.data) : null),
    [geographies.data, postalCode, city, admin1Code]);
  const files = useQueries({
    queries: (match?.areas ?? []).map((area) => ({
      queryKey: ['statcan', version, 'area', area.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => client.area(manifest.data!, area.id, signal),
      staleTime: Infinity,
    })),
  });

  const failed = [manifest, geographies, ...files].find((result) => result.isError);
  const areas = files.map((file) => file.data).filter((area): area is CensusArea => !!area && area.series.length > 0);
  const loadingAreas = files.filter((file) => file.isPending).length;
  return {
    status: failed ? 'error' : !match || (loadingAreas > 0 && areas.length === 0) ? 'pending' : 'success',
    error: failed?.error ?? null,
    refetch: () => {
      void manifest.refetch();
      void geographies.refetch();
      files.forEach((file) => void file.refetch());
    },
    manifest: manifest.data ?? null,
    match,
    areas,
    loadingAreas,
  };
}
