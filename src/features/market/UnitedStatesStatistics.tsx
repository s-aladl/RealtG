/**
 * Market analytics for U.S. locations: the Market overview (the most important figures from Zillow
 * Research, the Redfin Data Center and the U.S. Census Bureau's ACS, each tile naming its source), the
 * search's listings next to the area benchmarks, then one tab per source with everything it publishes for
 * the location's areas: its areas, key figures, charts, every series and its tables.
 */
import { acsComparisonArea, acsLevelLabel } from '@/domain/acs/areas';
import { ACS_HIGHLIGHTS, ACS_TOPIC_ORDER } from '@/domain/acs/highlights';
import type { AcsDataset, AcsManifest } from '@/domain/acs/models';
import type { SearchRadius, SourceLocation } from '@/domain/models/geo';
import type { Highlight } from '@/domain/statistics/series';
import { formatDate } from '@/i18n/format';
import { useUnitedStatesStatistics, type UnitedStatesStatistics as AcsData } from '@/services/statistics/acsQueries';
import { useMarketData, type MarketData } from '@/services/statistics/marketQueries';
import { formatSurveyPeriod } from './format';
import {
  Forecast, ListingsVsBenchmarks, MarketAttribution, MarketSourcePanel, MarketTile, PriceHistory, PriceToRentTile, RedfinFigures, ValueToIncomeTile,
  ZillowAppreciation, ZillowFigures, marketDateOf, marketHighlight,
} from './HousingMarket';
import { CensusTile, KeyFigures, type DateFormatter, type KeyFiguresConfig } from './KeyFigures';
import { SeriesExplorer } from './SeriesExplorer';
import { SOURCE_LABELS } from './sourceNames';
import { SourcePanel, SourceTabs, seriesCount, type SourceTableRow } from './SourceTabs';
import { FigureTile, MarketOverview, TileSkeleton } from './Tiles';

const COUNTRY = 'US';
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
  const count = (data: { status: string; areas: { series: unknown[] }[] }) => (data.status === 'success' ? seriesCount(data.areas) : null);

  return (
    <div className="space-y-8 p-4 sm:p-6">
      <MarketOverview>
        <MarketTile highlight={marketHighlight('zhvi')} data={zillow} dateOf={dateOf} />
        <MarketTile highlight={marketHighlight('sale-price')} data={redfin} dateOf={dateOf} />
        <MarketTile highlight={marketHighlight('rent')} data={zillow} dateOf={dateOf} />
        <AcsTile id="income" acs={acs} />
        <MarketTile highlight={marketHighlight('dom')} data={redfin} dateOf={dateOf} />
        <MarketTile highlight={marketHighlight('supply')} data={redfin} dateOf={dateOf} />
        <PriceToRentTile zillow={zillow} />
        <ValueToIncomeTile zillow={zillow} />
      </MarketOverview>

      {zillow.areas.length + redfin.areas.length > 0 && (
        <ListingsVsBenchmarks location={location} radius={radius} zillow={zillow.areas} redfin={redfin.areas} dateOf={dateOf} />
      )}

      <SourceTabs tabs={[
        {
          key: 'zillow', label: SOURCE_LABELS.zillow, count: count(zillow),
          content: (
            <MarketSourcePanel data={zillow} dateOf={dateOf}>
              <ZillowFigures zillow={zillow} dateOf={dateOf} />
              <PriceHistory id="zillow-history" title="Price and rent history" views={['values', 'rents', 'ratio']} zillow={zillow.areas} dateOf={dateOf} />
              <ZillowAppreciation areas={zillow.areas} />
              <Forecast areas={zillow.areas} />
            </MarketSourcePanel>
          ),
        },
        {
          key: 'redfin', label: SOURCE_LABELS.redfin, count: count(redfin),
          content: (
            <MarketSourcePanel data={redfin} dateOf={dateOf}>
              <RedfinFigures redfin={redfin} dateOf={dateOf} />
              <PriceHistory id="redfin-history" title="Sale and asking price history" views={['sales']} redfin={redfin.areas} dateOf={dateOf} />
            </MarketSourcePanel>
          ),
        },
        { key: 'acs', label: SOURCE_LABELS.acs, count: count(acs), content: <AcsPanel acs={acs} /> },
      ]} />

      <Footer market={[zillow, redfin]} acs={acs.manifest} />
    </div>
  );
}

function acsFigures(manifest: AcsManifest): KeyFiguresConfig {
  return { country: COUNTRY, levelLabel: acsLevelLabel, compareWith: acsComparisonArea, dateOf: acsDateOf, statuses: manifest.statuses, sourceOf: () => [SOURCE_LABELS.acs] };
}

/** One ACS key figure for the overview, with the ACS loading and error states. */
function AcsTile({ id, acs }: { id: string; acs: AcsData }) {
  const highlight = ACS_HIGHLIGHTS.find((h) => h.id === id) as Highlight;
  if (acs.status === 'pending') return <TileSkeleton />;
  if (acs.status === 'error' || !acs.manifest) {
    return <FigureTile sources={[SOURCE_LABELS.acs]} label={highlight.label} value={null} lines={[`${SOURCE_LABELS.acs} could not be loaded (see its tab below)`]} footnote={highlight.note ?? ''} />;
  }
  return <CensusTile highlight={highlight} areas={acs.areas} config={acsFigures(acs.manifest)} />;
}

function AcsPanel({ acs }: { acs: AcsData }) {
  const { manifest } = acs;
  return (
    <SourcePanel name={SOURCE_LABELS.acs} status={acs.status} error={acs.error} onRetry={acs.refetch}
      coverage={{ areas: acs.areas, loadingAreas: acs.loadingAreas, levelLabel: acsLevelLabel, notes: acs.notes }}
      about={manifest ? <AcsAbout manifest={manifest} /> : <p>{SOURCE_LABELS.acs}</p>} tables={manifest?.datasets.map(acsTableRow) ?? []}>
      {manifest && (
        <>
          <KeyFigures id="acs-highlights" title="Key figures" highlights={ACS_HIGHLIGHTS} areas={acs.areas} config={acsFigures(manifest)}
            subtitle="Each figure comes from the most local area that publishes it, compared with the state, with its margin of error. Calculated figures name every table they use." />
          <SeriesExplorer id="acs-all" title="All series by area" areas={acs.areas} published={manifest}
            subtitle="Every imported ACS series for each matched area, with its latest 5-year estimate, margin of error and earlier periods."
            config={{ country: COUNTRY, levelLabel: acsLevelLabel, topicOrder: ACS_TOPIC_ORDER, dateOf: acsDateOf }} />
        </>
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
