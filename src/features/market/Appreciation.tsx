/**
 * Change of a monthly price series from the same month 1, 5 and 10 years earlier, by area, with the
 * yearly rate. Used for Zillow's Home Value Index (U.S.) and Statistics Canada's New Housing Price
 * Index (Canada). Only published months are compared; a missing month leaves the cell empty.
 */
import { Section } from '@/components/States';
import { appreciation } from '@/domain/markets/indicators';
import type { CountryCode } from '@/domain/models/geo';
import type { CensusArea } from '@/domain/statistics/models';
import { findSeries, latestPoint, newestSeries } from '@/domain/statistics/series';
import { formatPercent } from '@/i18n/format';
import { formatRefDate, formatStatValue } from './format';

const PERIODS = [1, 5, 10];

export function AppreciationTable({ id, title, subtitle, areas, metric, dimensions, levelLabel, country, valueLabel }: {
  id: string; title: string; subtitle: string; areas: CensusArea[]; metric: string; dimensions?: Record<string, string>;
  levelLabel: (level: string) => string; country: CountryCode; valueLabel: string;
}) {
  const rows = areas.flatMap((area) => {
    const series = newestSeries(findSeries(area, metric, dimensions));
    const latest = series && latestPoint(series);
    return series && latest ? [{ area, series, latest, changes: PERIODS.map((years) => appreciation(series, years)) }] : [];
  });
  if (!rows.length) return null;
  return (
    <Section id={id} title={title} subtitle={subtitle}>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-[12.5px]">
          <thead className="border-b border-line bg-surface-2 text-left text-[11.5px] text-ink-3">
            <tr>
              <th className="px-4 py-2 font-medium">Area</th>
              <th className="w-48 px-4 py-2 text-right font-medium">{valueLabel}</th>
              {PERIODS.map((years) => <th key={years} className="w-32 px-4 py-2 text-right font-medium">{years === 1 ? '1 year' : `${years} years`}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map(({ area, series, latest, changes }) => (
              <tr key={area.id}>
                <td className="px-4 py-2 text-ink-2"><span className="font-medium text-ink">{area.name}</span> · {levelLabel(area.level)}</td>
                <td className="tabular px-4 py-2 text-right whitespace-nowrap text-ink">
                  {formatStatValue(latest.value, series.unit, country)} <span className="text-[11px] text-ink-3">{formatRefDate(latest.date)}</span>
                </td>
                {changes.map((change, i) => (
                  <td key={PERIODS[i]} className="tabular px-4 py-2 text-right whitespace-nowrap">
                    {change ? (
                      <>
                        <span className="font-medium text-ink">{formatPercent(change.change, country, { signed: true })}</span>
                        {change.years > 1 && <span className="block text-[11px] text-ink-3">{formatPercent(change.annualized, country, { signed: true })} a year</span>}
                      </>
                    ) : <span className="text-ink-3" title="No published value for the earlier month">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
