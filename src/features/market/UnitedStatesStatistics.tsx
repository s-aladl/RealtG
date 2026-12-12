/**
 * Market analytics for U.S. locations: the areas each source matched, the key figures (Zillow Research and
 * Redfin Data Center prices, rents and market activity; U.S. Census Bureau ACS 5-year estimates), the
 * search's listings next to the area benchmarks, then one tab per source with everything it publishes for
 * the location's areas.
 */
import { ErrorState, Section, UnavailableState } from '@/components/States';
import { acsComparisonArea, acsLevelLabel } from '@/domain/acs/areas';
import { ACS_HIGHLIGHTS, ACS_TOPIC_ORDER } from '@/domain/acs/highlights';
import type { AcsDataset, AcsManifest } from '@/domain/acs/models';
import { marketLevelLabel } from '@/domain/markets/areas';
import type { SearchRadius, SourceLocation } from '@/domain/models/geo';
import { formatDate } from '@/i18n/format';
import { useUnitedStatesStatistics, type UnitedStatesStatistics as AcsData } from '@/services/statistics/acsQueries';
import { useMarketData, type MarketData } from '@/services/statistics/marketQueries';
import { CoverageCard } from './Coverage';
import { formatSurveyPeriod } from './format';
import {
  AGENCY_NAMES, Forecast, ListingsVsBenchmarks, MarketActivity, MarketAttribution, MarketPrices, MarketSourcePanel, PriceHistory, ZillowAppreciation, marketDateOf,
} from './HousingMarket';
import { KeyFigures, TilesLoading, type DateFormatter, type KeyFiguresConfig } from './KeyFigures';
import { SeriesExplorer } from './SeriesExplorer';
import { SourcePanel, SourceTabs, seriesCount, type SourceTableRow } from './SourceTabs';

const COUNTRY = 'US';
const ACS_NAME = 'U.S. Census Bureau ACS';
const acsDateOf: DateFormatter = (_series, date) => formatSurveyPeriod(date);

export function UnitedStatesStatistics({ location, radius }: { location: SourceLocation; radius: SearchRadius | null }) {
  const city = location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null;
  const postalCode = location.postalCode ?? null;
  const admin1Code = location.admin1?.code ?? null;
  const marketQuery = { postalCode, city, county: location.hierarchy.find((ref) => ref.type === 'county')?.name ?? null, admin1Code };
  const zillow = useMarketData('zillow', marketQuery);
  const redfin = useMarketData('redfin', marketQuery);
  const acs = useUnitedStatesStatistics({ postalCode, city, admin1Code });
  const dateOf = marketDateOf([zillow.manifest, redfin.manifest]);
  const market = [zillow, redfin];
  const marketShown = market.some((set) => set.status === 'pending' || set.areas.length > 0);
  const count = (data: { status: string; areas: { series: unknown[] }[] }) => (data.status === 'success' ? seriesCount(data.areas) : null);

  return (
    <div className="space-y-8 p-4 sm:p-6">
      <CoverageCard
        rows={[
          ...market.map((set) => ({ key: set.dataset, label: AGENCY_NAMES[set.dataset], status: set.status, error: set.error, onRetry: set.refetch, areas: set.areas, loadingAreas: set.loadingAreas, levelLabel: marketLevelLabel })),
          { key: 'acs', label: ACS_NAME, status: acs.status, error: acs.error, onRetry: acs.refetch, areas: acs.areas, loadingAreas: acs.loadingAreas, levelLabel: acsLevelLabel },
        ]}
        notes={[...zillow.notes, ...redfin.notes, ...acs.notes]}
      />

      {marketShown && <MarketPrices zillow={zillow} redfin={redfin} dateOf={dateOf} />}
      {marketShown && <MarketActivity redfin={redfin} dateOf={dateOf} />}
      <CensusKeyFigures acs={acs} />
      {zillow.areas.length + redfin.areas.length > 0 && (
        <ListingsVsBenchmarks location={location} radius={radius} zillow={zillow.areas} redfin={redfin.areas} dateOf={dateOf} />
      )}

      <SourceTabs tabs={[
        {
          key: 'zillow', label: AGENCY_NAMES.zillow, count: count(zillow),
          content: (
            <MarketSourcePanel data={zillow} dateOf={dateOf}>
              <PriceHistory id="zillow-history" title="Price and rent history" views={['values', 'rents', 'ratio']} zillow={zillow.areas} dateOf={dateOf} />
              <ZillowAppreciation areas={zillow.areas} />
              <Forecast areas={zillow.areas} />
            </MarketSourcePanel>
          ),
        },
        {
          key: 'redfin', label: AGENCY_NAMES.redfin, count: count(redfin),
          content: (
            <MarketSourcePanel data={redfin} dateOf={dateOf}>
              <PriceHistory id="redfin-history" title="Sale and asking price history" views={['sales']} redfin={redfin.areas} dateOf={dateOf} />
            </MarketSourcePanel>
          ),
        },
        { key: 'acs', label: ACS_NAME, count: count(acs), content: <AcsPanel acs={acs} /> },
      ]} />

      <Footer market={market} acs={acs.manifest} />
    </div>
  );
}

function CensusKeyFigures({ acs }: { acs: AcsData }) {
  const title = 'Census Bureau key figures';
  const subtitle = 'American Community Survey 5-year estimates. Each figure comes from the most local area that publishes it, compared with the state, with its margin of error. Calculated figures name every table they use. These describe the area, not any listed property.';
  if (acs.status === 'error') {
    return <Section id="acs-highlights" title={title}><div className="card"><ErrorState title="U.S. Census Bureau data could not be loaded" error={acs.error} onRetry={acs.refetch} /></div></Section>;
  }
  if (acs.status === 'pending' || !acs.manifest) {
    return <Section id="acs-highlights" title={title} subtitle={subtitle}><TilesLoading label="Loading U.S. Census Bureau data" /></Section>;
  }
  if (!acs.areas.length) {
    return <Section id="acs-highlights" title={title}><div className="card"><UnavailableState title="No U.S. Census Bureau data for this location" description={acs.notes[0]} /></div></Section>;
  }
  const config: KeyFiguresConfig = {
    country: COUNTRY, highlights: ACS_HIGHLIGHTS, levelLabel: acsLevelLabel, compareWith: acsComparisonArea, dateOf: acsDateOf, statuses: acs.manifest.statuses,
  };
  return <KeyFigures id="acs-highlights" title={title} subtitle={subtitle} areas={acs.areas} config={config} />;
}

function AcsPanel({ acs }: { acs: AcsData }) {
  const { manifest } = acs;
  return (
    <SourcePanel name={ACS_NAME} status={acs.status} error={acs.error} onRetry={acs.refetch} hasAreas={acs.areas.length > 0}
      emptyDescription={acs.notes[0]} about={manifest ? <AcsAbout manifest={manifest} /> : <p>{ACS_NAME}</p>} tables={manifest?.datasets.map(acsTableRow) ?? []}>
      {manifest && (
        <SeriesExplorer id="acs-all" title="All series by area" areas={acs.areas} published={manifest}
          subtitle="Every imported ACS series for each matched area, with its latest 5-year estimate, margin of error and earlier periods."
          config={{ country: COUNTRY, levelLabel: acsLevelLabel, topicOrder: ACS_TOPIC_ORDER, dateOf: acsDateOf }} />
      )}
    </SourcePanel>
  );
}

const surveyPeriods = (manifest: AcsManifest) => [...new Set(manifest.datasets.flatMap((d) => d.years))].sort().map((year) => formatSurveyPeriod(String(year)));

function AcsAbout({ manifest }: { manifest: AcsManifest }) {
  return (
    <>
      <p className="font-medium text-ink">American Community Survey 5-year estimates</p>
      <p>Home values, rents, vacancy, household incomes, owner costs, ownership, housing stock and population from the Census Bureau’s sample survey, each with its 90% margin of error. Dollar figures are in each period’s own dollars.</p>
      <p className="text-[12px] text-ink-3">
        {manifest.datasets.length} tables, periods {surveyPeriods(manifest).join(', ')}; imported {formatDate(manifest.generated, COUNTRY)}.
        {' '}<a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name}</a>.
      </p>
    </>
  );
}

const acsTableRow = (dataset: AcsDataset): SourceTableRow => ({
  id: dataset.table,
  url: dataset.url,
  title: dataset.title,
  details: [
    ACS_TOPIC_ORDER.find((t) => t.topic === dataset.topic)?.label,
    dataset.years.length ? `periods ${dataset.years.map((year) => formatSurveyPeriod(String(year))).join(', ')}` : null,
  ].filter((detail): detail is string => !!detail),
});

function Footer({ market, acs }: { market: MarketData[]; acs: AcsManifest | null }) {
  return (
    <footer className="space-y-1 border-t border-line pt-4 text-[12px] text-ink-3">
      <MarketAttribution sets={market} />
      <p>Figures describe areas, not any listed property. Dollar figures are in U.S. dollars of each month or period, not adjusted for inflation.</p>
      {acs && (
        <>
          <p>{acs.attribution} Used under the <a className="underline hover:text-ink" href={acs.licence.url} target="_blank" rel="noreferrer">{acs.licence.name}</a>.</p>
          <p>
            Census figures published {formatDate(acs.generated, COUNTRY)} from {acs.datasets.length} ACS tables ({surveyPeriods(acs).join(', ')}). Margins of error are at 90% confidence.
            Values marked n were not published because the sample was too small; + and − mark medians in the table’s open-ended top or bottom interval.
          </p>
        </>
      )}
    </footer>
  );
}
