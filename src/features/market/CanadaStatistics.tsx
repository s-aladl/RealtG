/**
 * Market analytics for Canadian locations: the census areas matched, the key figures, then one tab per
 * source with everything it publishes for those areas: Statistics Canada's own tables, and CMHC's rental
 * survey and housing-start tables (republished by Statistics Canada). Area statistics, not listing
 * prices: nothing here feeds listing statistics.
 */
import { useMemo, useState } from 'react';
import { ErrorState, Section, UnavailableState } from '@/components/States';
import type { SourceLocation } from '@/domain/models/geo';
import { censusLevelLabel } from '@/domain/statcan/areas';
import { STATCAN_HIGHLIGHTS, STATCAN_TOPIC_ORDER } from '@/domain/statcan/highlights';
import type { StatcanDataset, StatcanManifest } from '@/domain/statcan/models';
import { STATCAN_PUBLISHER_NAMES, publisherOf, type StatcanPublisher } from '@/domain/statcan/publishers';
import type { CensusArea, StatSeries } from '@/domain/statistics/models';
import { findSeries, latestPoint, observedPoints, seriesFromTables } from '@/domain/statistics/series';
import { formatDate } from '@/i18n/format';
import { useCanadaStatistics } from '@/services/statistics/statcanQueries';
import { AppreciationTable } from './Appreciation';
import { LineChart } from './charts';
import { CoverageCard } from './Coverage';
import { formatAxisValue, formatRefDate } from './format';
import { KeyFigures, StatisticsLoading, type DateFormatter, type KeyFiguresConfig } from './KeyFigures';
import { SeriesExplorer, type ExplorerConfig } from './SeriesExplorer';
import { SourcePanel, SourceTabs, seriesCount, type SourceTableRow } from './SourceTabs';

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
  return <Dashboard manifest={stats.manifest} areas={stats.areas} notes={stats.match.notes} loadingAreas={stats.loadingAreas} />;
}

function Dashboard({ manifest, areas, notes, loadingAreas }: { manifest: StatcanManifest; areas: CensusArea[]; notes: string[]; loadingAreas: number }) {
  const frequencies = useMemo(() => new Map(manifest.datasets.map((d) => [d.table, d.frequency])), [manifest]);
  const dateOf: DateFormatter = (series, date) => formatRefDate(date, frequencies.get(series.source));
  const sources = useMemo(() => (['statcan', 'cmhc'] as const).map((publisher) => {
    const datasets = manifest.datasets.filter((dataset) => publisherOf(dataset) === publisher);
    return { publisher, datasets, areas: seriesFromTables(areas, new Set(datasets.map((d) => d.table))) };
  }), [manifest, areas]);
  const figures: KeyFiguresConfig = {
    country: COUNTRY,
    highlights: STATCAN_HIGHLIGHTS,
    levelLabel: censusLevelLabel,
    // Each figure is compared with the province (or Canada, when the figure is the province's).
    compareWith: (area, all) => (area.level === 'country' ? null : all.find((a) => a.level === (area.level === 'province' ? 'country' : 'province')) ?? null),
    dateOf,
    statuses: manifest.statuses,
  };
  const explorer: ExplorerConfig = { country: COUNTRY, levelLabel: censusLevelLabel, topicOrder: STATCAN_TOPIC_ORDER, dateOf };

  return (
    <div className="space-y-8 p-4 sm:p-6">
      <CoverageCard notes={notes}
        rows={[{ key: 'statcan', label: 'Statistics Canada and CMHC', status: 'success', areas, loadingAreas, levelLabel: censusLevelLabel }]} />

      <KeyFigures id="statcan-highlights" title="Key figures" areas={areas} config={figures}
        subtitle="Each figure comes from the most local area that publishes it, compared with the province. Calculated figures name every table they use. These describe the area, not any listed property." />

      <SourceTabs tabs={sources.map(({ publisher, datasets, areas: sourceAreas }) => ({
        key: publisher,
        label: STATCAN_PUBLISHER_NAMES[publisher],
        count: seriesCount(sourceAreas),
        content: (
          <SourcePanel name={STATCAN_PUBLISHER_NAMES[publisher]} status="success" hasAreas={sourceAreas.length > 0}
            about={<About publisher={publisher} datasets={datasets} manifest={manifest} />} tables={datasets.map(tableRow)}
            emptyDescription={publisher === 'cmhc' ? 'CMHC’s rental survey and housing starts cover metro areas and municipalities of 10,000 people and over.' : undefined}>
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
      }))} />

      <footer className="space-y-1 border-t border-line pt-4 text-[12px] text-ink-3">
        <p>{manifest.attribution} Used under the <a className="underline hover:text-ink" href={manifest.licence.url} target="_blank" rel="noreferrer">{manifest.licence.name}</a>.</p>
        <p>Published {new Date(manifest.generated).toLocaleDateString('en-CA', { dateStyle: 'medium' })} from {manifest.datasets.length} tables. Values marked E should be used with caution; missing values were not published by Statistics Canada.</p>
      </footer>
    </div>
  );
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
