/**
 * React Query hook for MKTIQ Research's municipal property tax rates (Canada): the manifest, then the
 * rate table of its version, read once and kept for the session.
 */
import { useQuery } from '@tanstack/react-query';
import type { MktiqManifest, MunicipalTaxRate } from '@/domain/mktiq/models';
import { statisticsDatasetUrl } from '@/config/statistics';
import { createMktiqClient } from '@/integrations/mktiq/client';

const client = createMktiqClient(statisticsDatasetUrl('mktiq'));
const NO_ROWS: MunicipalTaxRate[] = [];

export interface MunicipalTaxRates {
  status: 'pending' | 'error' | 'success';
  error: unknown;
  refetch: () => void;
  manifest: MktiqManifest | null;
  /** The province's municipalities, sorted by name; empty when MKTIQ lists none there. */
  rows: MunicipalTaxRate[];
}

/** `province` is a Statistics Canada province code, e.g. `35` for Ontario. */
export function useMunicipalTaxRates(province: string | null): MunicipalTaxRates {
  const manifest = useQuery({ queryKey: ['mktiq', 'manifest'], queryFn: ({ signal }) => client.manifest(signal), staleTime: 5 * 60_000, retry: 1 });
  const rates = useQuery({
    queryKey: ['mktiq', manifest.data?.version, 'rates'],
    queryFn: ({ signal }) => client.rates(manifest.data!, signal),
    enabled: !!manifest.data,
    staleTime: Infinity,
  });
  const failed = [manifest, rates].find((query) => query.isError);
  return {
    status: failed ? 'error' : rates.data ? 'success' : 'pending',
    error: failed?.error ?? null,
    refetch: () => {
      void manifest.refetch();
      void rates.refetch();
    },
    manifest: manifest.data ?? null,
    rows: (province && rates.data?.provinces[province]) || NO_ROWS,
  };
}
