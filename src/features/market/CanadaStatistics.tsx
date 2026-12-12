/**
 * Market analytics for Canadian locations: the Market overview (the most important figures, each tile
 * naming its source), then one tab per source with everything it publishes for the matched census areas:
 * Statistics Canada's own tables, and CMHC's rental survey and housing-start tables (republished by
 * Statistics Canada). Area statistics, not listing prices: nothing here feeds listing statistics.
 */
import { useMemo, useState } from 'react';
import { ErrorState, Section, UnavailableState } from '@/components/States';
import type { SourceLocation } from '@/domain/models/geo';
import { matchMunicipality } from '@/domain/finance/propertyTax';
import { censusLevelLabel, provinceCodeOf } from '@/domain/statcan/areas';
import { STATCAN_HIGHLIGHTS, STATCAN_OVERVIEW, STATCAN_TOPIC_ORDER, type StatcanHighlight } from '@/domain/statcan/highlights';
import type { StatcanDataset, StatcanManifest } from '@/domain/statcan/models';
import { STATCAN_PUBLISHER_NAMES, publisherOf, type StatcanPublisher } from '@/domain/statcan/publishers';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { findSeries, latestPoint, observedPoints, seriesFromTables } from '@/domain/statistics/series';
import { formatDate } from '@/i18n/format';
import { useMunicipalTaxRates } from '@/services/statistics/mktiqQueries';
import { useCanadaStatistics } from '@/services/statistics/statcanQueries';
import { AppreciationTable } from './Appreciation';
import { LineChart } from './charts';
import { formatAxisValue, formatRefDate } from './format';
import { CensusTile, KeyFigures, StatisticsLoading, type DateFormatter, type KeyFiguresConfig } from './KeyFigures';
import { MktiqPanel } from './MktiqRates';
import { SeriesExplorer, type ExplorerConfig } from './SeriesExplorer';
import { MKTIQ_NAME } from './sourceNames';
import { SourcePanel, SourceTabs, seriesCount, type SourceTab, type SourceTableRow } from './SourceTabs';
import { MarketOverview } from './Tiles';

const COUNTRY = 'CA';
const CHART_COLORS = ['var(--series-asking)', 'var(--series-sold)', 'var(--series-neutral)', 'var(--series-estimate)'];

export function CanadaStatistics({ location }: { location: SourceLocation }) {
  const stats = useCanadaStatistics({
    postalCode: location.postalCode ?? null,
    city: location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null,
    admin1Code: location.admin1?.code ?? null,
  });

  if (stats.status === 'error') {
    return <div className="p-4 sm:p-6"><div className="card"><ErrorState title="Statistics Canada data could not be loaded" error={stats.error} onRetry={stats.refetch} /></div></div>;
  }
  if (stats.status === 'pending' || !stats.manifest || !stats.match) {
    return <StatisticsLoading label="Loading Statistics Canada data" />;
  }
  if (!stats.areas.length) {
    return <div className="p-4 sm:p-6"><div className="card"><UnavailableState title="No Statistics Canada data for this location" description={stats.match.notes[0]} /></div></div>;
  }
  return <Dashboard location={location} subdivisionName={stats.match.subdivision?.name ?? null} manifest={stats.manifest} areas={stats.areas}
    notes={stats.match.notes} loadingAreas={stats.loadingAreas} />;
}

function Dashboard({ location, subdivisionName, manifest, areas, notes, loadingAreas }: {
  location: SourceLocation; subdivisionName: string | null; manifest: StatcanManifest; areas: CensusArea[]; notes: string[]; loadingAreas: number;
}) {
  const mktiq = useMktiqTab(location, subdivisionName, areas);
  const frequencies = useMemo(() => new Map(manifest.datasets.map((d) => [d.table, d.frequency])), [manifest]);
  const publishers = useMemo(() => new Map(manifest.datasets.map((d) => [d.table, publisherOf(d)])), [manifest]);
  const dateOf: DateFormatter = (series, date) => formatRefDate(date, frequencies.get(series.source));
  const sources = useMemo(() => (['statcan', 'cmhc'] as const).map((publisher) => {
    const datasets = manifest.datasets.filter((dataset) => publisherOf(dataset) === publisher);
    return { publisher, datasets, areas: seriesFromTables(areas, new Set(datasets.map((d) => d.table))) };
  }), [manifest, areas]);
  const figures: KeyFiguresConfig<StatcanHighlight> = {
    country: COUNTRY,
    levelLabel: censusLevelLabel,
    // Each figure is compared with the province (or Canada, when the figure is the province's).
    compareWith: (area, all) => (area.level === 'country' ? null : all.find((a) => a.level === (area.level === 'province' ? 'country' : 'province')) ?? null),
    dateOf,
    statuses: manifest.statuses,
    // Named by the tables the figure uses; a figure not published here by its declared publisher.
    sourceOf: (highlight, value) => [...new Set((value?.sources.map((table) => publishers.get(table)) ?? [highlight.publisher])
      .map((publisher) => STATCAN_PUBLISHER_NAMES[publisher ?? highlight.publisher]))],
  };
  const explorer: ExplorerConfig = { country: COUNTRY, levelLabel: censusLevelLabel, topicOrder: STATCAN_TOPIC_ORDER, dateOf };

  return (
    <div className="space-y-8 p-4 sm:p-6">
      <MarketOverview>
        {STATCAN_OVERVIEW.map((id) => STATCAN_HIGHLIGHTS.find((h) => h.id === id)!).map((highlight) => (
          <CensusTile key={highlight.id} highlight={highlight} areas={areas} config={figures} />
        ))}
      </MarketOverview>

      <SourceTabs tabs={[...sources.map(({ publisher, datasets, areas: sourceAreas }): SourceTab => ({
        key: publisher,
        label: STATCAN_PUBLISHER_NAMES[publisher],
        count: seriesCount(sourceAreas),
        content: (
          <SourcePanel name={STATCAN_PUBLISHER_NAMES[publisher]} status="success"
            coverage={{
              areas: sourceAreas, loadingAreas, levelLabel: censusLevelLabel,
              notes: sourceAreas.length || publisher === 'statcan' ? notes : ['CMHC’s rental survey and housing starts cover metro areas and municipalities of 10,000 people and over.', ...notes],
            }}
            about={<About publisher={publisher} datasets={datasets} manifest={manifest} />} tables={datasets.map(tableRow)}>
            <KeyFigures id={`${publisher}-highlights`} title="Key figures" areas={areas} config={figures}
              highlights={STATCAN_HIGHLIGHTS.filter((h) => h.publisher === publisher)}
              subtitle="Each figure comes from the most local area that publishes it, compared with the province. Calculated figures name every table they use." />
            {publisher === 'statcan' ? (
              <>
                <PriceIndexChart areas={sourceAreas} dateOf={dateOf} />
                <AppreciationTable id="statcan-appreciation" title="New home price change" areas={sourceAreas} metric="new_housing_price_index" levelLabel={censusLevelLabel} country={COUNTRY}
                  valueLabel="Index" subtitle="Change in the New Housing Price Index (new homes, house and land; December 2016 = 100) from the same month 1, 5 and 10 years earlier, with the yearly rate. Prices of new homes from builders, not resale prices; not adjusted for inflation. Table 18-10-0205-01." />
              </>
            ) : <RentHistoryChart areas={sourceAreas} dateOf={dateOf} />}
            <SeriesExplorer id={`${publisher}-all`} title="All series by area" areas={sourceAreas} published={manifest} config={explorer}
              subtitle={`Every series ${publisher === 'cmhc' ? 'CMHC publishes through Statistics Canada' : 'Statistics Canada publishes'} for each matched area, with its latest value and history.`} />
          </SourcePanel>
        ),
      })), ...(mktiq ? [mktiq.tab] : [])]} />

      <footer className="space-y-1 border-t border-line pt-4 text-[12px] text-ink-3">
        <p>{manifest.attribution} Used under the <a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name}</a>.</p>
        {mktiq && <p>{mktiq.attribution} Each rate keeps its publisher’s terms (listed in the {MKTIQ_NAME} tab).</p>}
        <p>Published {new Date(manifest.generated).toLocaleDateString('en-CA', { dateStyle: 'medium' })} from {manifest.datasets.length} tables. Values marked E should be used with caution; missing values were not published by Statistics Canada.</p>
      </footer>
    </div>
  );
}

/** MKTIQ Research's tab, when it publishes municipal rates for the location's province (otherwise none). */
function useMktiqTab(location: SourceLocation, subdivisionName: string | null, areas: CensusArea[]): { tab: SourceTab; attribution: string } | null {
  const city = location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null;
  const provinceCode = provinceCodeOf({ postalCode: location.postalCode ?? null, admin1Code: location.admin1?.code ?? null });
  const rates = useMunicipalTaxRates(provinceCode);
  const match = useMemo(() => matchMunicipality([city, subdivisionName], rates.rows), [city, subdivisionName, rates.rows]);
  if (rates.status !== 'success' || !rates.manifest || !provinceCode || !rates.rows.length) return null;
  const provinceName = location.admin1?.name ?? areas.find((area) => area.level === 'province')?.name ?? 'this province';
  return {
    attribution: rates.manifest.attribution,
    tab: {
      key: 'mktiq', label: MKTIQ_NAME, count: rates.rows.length, countTitle: `${rates.rows.length} municipalities in ${provinceName}`,
      content: <MktiqPanel manifest={rates.manifest} rows={rates.rows} provinceName={provinceName} provinceCode={provinceCode} cityName={city} match={match} />,
    },
  };
}

function About({ publisher, datasets, manifest }: { publisher: StatcanPublisher; datasets: StatcanDataset[]; manifest: StatcanManifest }) {
  const released = datasets.map((d) => d.released).filter((d): d is string => !!d).sort().at(-1);
  return (
    <>
      <p>
        {publisher === 'cmhc'
          ? 'Canada Mortgage and Housing Corporation: average rents and vacancy rates from its Rental Market Survey (purpose-built rows and apartments of three units and over, each October), and monthly housing starts, homes under construction and completions. Republished by Statistics Canada.'
          : 'Statistics Canada: the new housing price index, census counts, household incomes, owners’ home values, shelter costs and tenure, property assessments, experimental asking and paid rents, and population estimates.'}
      </p>
      <p className="text-[12px] text-ink-3">
        {datasets.length} tables{released ? `, newest release ${formatDate(released, COUNTRY)}` : ''}; imported {formatDate(manifest.generated, COUNTRY)}.
      </p>
    </>
  );
}

const tableRow = (dataset: StatcanDataset): SourceTableRow => ({
  id: dataset.table,
  url: dataset.url,
  title: dataset.title,
  details: [
    dataset.topic && STATCAN_TOPIC_ORDER.find((t) => t.topic === dataset.topic)?.label,
    dataset.frequency,
    dataset.released && `released ${formatDate(dataset.released, COUNTRY)}`,
  ].filter((detail): detail is string => !!detail),
});

function PriceIndexChart({ areas, dateOf }: { areas: CensusArea[]; dateOf: (s: StatSeries, d: string) => string }) {
  const [years, setYears] = useState<10 | 20 | null>(10);
  const lines = areas.flatMap((area) => findSeries(area, 'new_housing_price_index').map((series) => ({ area, series }))).slice(0, 4);
  if (lines.length === 0) return null;
  const newest = Math.max(...lines.map(({ series }) => Number(latestPoint(series)?.date.slice(0, 4) ?? 0)));
  const from = years ? String(newest - years) : '';
  return (
    <Section
      id="statcan-nhpi"
      title="New housing price index"
      subtitle="Prices of new homes (house and land) relative to December 2016 = 100, by area. Table 18-10-0205-01."
      actions={
        <div className="flex gap-1" role="group" aria-label="Period">
          {([10, 20, null] as const).map((option) => (
            <button key={String(option)} type="button" className={`btn ${years === option ? 'border-accent text-accent-ink' : ''}`} aria-pressed={years === option} onClick={() => setYears(option)}>
              {option ? `${option} years` : 'All'}
            </button>
          ))}
        </div>
      }
    >
      <div className="card p-4">
        <LineChart
          title="New housing price index by area"
          lines={lines.map(({ area, series }, i) => ({ label: `${area.name} (${censusLevelLabel(area.level)})`, color: CHART_COLORS[i], points: observedPoints(series).filter((p) => p.date >= from) }))}
          format={(value) => formatAxisValue(value, 'Index')}
          formatDate={(date) => dateOf(lines[0].series, date)}
        />
      </div>
    </Section>
  );
}

const TWO_BEDROOMS = { 'Type of unit': 'Two bedroom units' };

/** CMHC's October average rents for two-bedroom units: the most local area that publishes them, the province and Canada. */
function RentHistoryChart({ areas, dateOf }: { areas: CensusArea[]; dateOf: (s: StatSeries, d: string) => string }) {
  const withRent = areas.filter((area) => findSeries(area, 'average_rent', TWO_BEDROOMS).length > 0);
  const local = withRent.find((area) => area.level !== 'province' && area.level !== 'country');
  const picks = [
    local && { area: local, color: 'var(--series-asking)' },
    ...withRent.filter((area) => area.level === 'province').slice(0, 1).map((area) => ({ area, color: 'var(--series-sold)' })),
    ...withRent.filter((area) => area.level === 'country').slice(0, 1).map((area) => ({ area, color: 'var(--series-third)' })),
  ].filter((pick): pick is { area: CensusArea; color: string } => !!pick);
  const lines = picks.map(({ area, color }) => {
    const series = findSeries(area, 'average_rent', TWO_BEDROOMS)[0];
    return { label: `${area.name} (${censusLevelLabel(area.level)})`, color, points: observedPoints(series), series };
  });
  if (!lines.some((line) => line.points.length > 1)) return null;
  return (
    <Section id="statcan-rent-history" title="Average rent history, 2 bedrooms"
      subtitle={`CMHC Rental Market Survey (October each year): purpose-built rental rows and apartments of three units and over. Rents of occupied and vacant units, not asking rents. Table ${lines[0].series.source}.`}>
      <div className="card p-4">
        <LineChart title="Average rent, two-bedroom units, by area" lines={lines} format={(value) => formatAxisValue(value, 'Dollars', COUNTRY)}
          formatDate={(date) => dateOf(lines[0].series, date)} />
      </div>
    </Section>
  );
}
