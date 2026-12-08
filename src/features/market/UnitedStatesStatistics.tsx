/**
 * Market analytics for U.S. locations: housing market figures (Zillow Research and Redfin Data Center,
 * HousingMarket), then ACS 5-year estimates for the location's ZIP area, city, county, metro area and state.
 */
import { ErrorState, UnavailableState } from '@/components/States';
import { acsComparisonArea, acsLevelLabel } from '@/domain/acs/areas';
import { ACS_HIGHLIGHTS, ACS_TOPIC_ORDER } from '@/domain/acs/highlights';
import type { SearchRadius, SourceLocation } from '@/domain/models/geo';
import { useUnitedStatesStatistics } from '@/services/statistics/acsQueries';
import { formatSurveyPeriod } from './format';
import { HousingMarket } from './HousingMarket';
import { StatisticsDashboard, StatisticsLoading, type DashboardConfig } from './StatisticsDashboard';

export function UnitedStatesStatistics({ location, radius }: { location: SourceLocation; radius: SearchRadius | null }) {
  return (
    <>
      <HousingMarket location={location} radius={radius} />
      <CensusStatistics location={location} />
    </>
  );
}

function CensusStatistics({ location }: { location: SourceLocation }) {
  const stats = useUnitedStatesStatistics({
    postalCode: location.postalCode ?? null,
    city: location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null,
    admin1Code: location.admin1?.code ?? null,
  });

  if (stats.status === 'error') {
    return <div className="p-4 sm:p-6"><div className="card"><ErrorState title="U.S. Census Bureau data could not be loaded" error={stats.error} onRetry={stats.refetch} /></div></div>;
  }
  if (stats.status === 'pending' || !stats.manifest) return <StatisticsLoading label="Loading U.S. Census Bureau data" />;
  if (!stats.areas.length) {
    return <div className="p-4 sm:p-6"><div className="card"><UnavailableState title="No U.S. Census Bureau data for this location" description={stats.notes[0]} /></div></div>;
  }
  const { manifest } = stats;
  const years = [...new Set(manifest.datasets.flatMap((d) => d.years))].sort();
  const config: DashboardConfig = {
    country: 'US',
    highlights: ACS_HIGHLIGHTS,
    levelLabel: acsLevelLabel,
    areasTitle: 'U.S. Census Bureau areas for this location',
    highlightsSubtitle: 'American Community Survey 5-year estimates. Each figure comes from the most local area that publishes it, compared with the state, with its margin of error. Calculated figures name every table they use. These describe the area, not any listed property.',
    explorerSubtitle: 'Every imported ACS series for each area, with its latest 5-year estimate, margin of error and earlier periods.',
    topicOrder: ACS_TOPIC_ORDER,
    compareWith: acsComparisonArea,
    dateOf: (_series, date) => formatSurveyPeriod(date),
    footer: (
      <p>
        Published {new Date(manifest.generated).toLocaleDateString('en-US', { dateStyle: 'medium' })} from {manifest.datasets.length} ACS tables
        ({years.map((year) => formatSurveyPeriod(String(year))).join(', ')}). Margins of error are at 90% confidence. Values marked n were not published because the
        sample was too small; + and − mark medians in the table’s open-ended top or bottom interval.
      </p>
    ),
  };
  return <StatisticsDashboard manifest={manifest} areas={stats.areas} notes={stats.notes} loadingAreas={stats.loadingAreas} config={config} />;
}
