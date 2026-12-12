/**
 * The Market tab's right-hand panel: a mortgage calculator and a property tax calculator for the open
 * location, in its own currency. Amounts the person can start from are offered with their source, area and
 * date (the search's listings, Zillow Research, the Redfin Data Center, the ACS, Statistics Canada); rates come
 * from MKTIQ Research (Canada) or the ACS (United States). The figures read here share the Market tab's cache.
 */
import { useMemo, useState } from 'react';
import { SidePanelHeader } from '@/components/SidePanel';
import { COUNTRIES } from '@/config/countries';
import { ACS_HIGHLIGHTS } from '@/domain/acs/highlights';
import { acsLevelLabel } from '@/domain/acs/areas';
import { acsTaxRatio, matchMunicipality, taxFromRate } from '@/domain/finance/propertyTax';
import { marketLevelLabel } from '@/domain/markets/areas';
import { summarizeListings } from '@/domain/markets/indicators';
import type { CountryCode, SearchRadius, SourceLocation } from '@/domain/models/geo';
import type { CalculatorInputs } from '@/domain/models/workspace';
import { censusLevelLabel, provinceCodeOf } from '@/domain/statcan/areas';
import { STATCAN_HIGHLIGHTS } from '@/domain/statcan/highlights';
import { STATCAN_PUBLISHER_NAMES } from '@/domain/statcan/publishers';
import { kindOf } from '@/domain/sources/listingKind';
import { locationKeyFor } from '@/domain/sources/models';
import type { CensusArea } from '@/domain/statistics/models';
import { pickHighlight, type Highlight, type HighlightValue } from '@/domain/statistics/series';
import { marketDateOf, marketHighlight } from '@/features/market/HousingMarket';
import { formatRefDate, formatSurveyPeriod } from '@/features/market/format';
import { SOURCE_LABELS } from '@/features/market/sourceNames';
import { useSourceFeed } from '@/hooks/useSources';
import { usePreference } from '@/hooks/useWorkspace';
import { useUnitedStatesStatistics } from '@/services/statistics/acsQueries';
import { useMarketData } from '@/services/statistics/marketQueries';
import { useMunicipalTaxRates } from '@/services/statistics/mktiqQueries';
import { useCanadaStatistics } from '@/services/statistics/statcanQueries';
import { parseAmount, type AmountReference } from './fields';
import { MortgageCalculator } from './MortgageCalculator';
import { CanadaPropertyTax, UnitedStatesPropertyTax } from './PropertyTaxCalculator';

interface Props {
  location: SourceLocation;
  radius: SearchRadius | null;
  /** Closes the drawer (below xl). */
  onClose?: () => void;
}

export function CalculatorsPanel({ location, radius, onClose }: Props) {
  const country = location.countryCode;
  const [saved, setSaved] = usePreference('calculator', {});
  const inputs: CalculatorInputs = saved[country] ?? {};
  const onChange = (patch: Partial<CalculatorInputs>) => setSaved({ ...saved, [country]: { ...inputs, ...patch } });
  const listings = useListingsReference(location, radius, country);

  return (
    <div className="flex min-h-full flex-col">
      <SidePanelHeader title="Calculators" onClose={onClose} closeLabel="Close calculators" />
      <p className="px-4 pt-0.5 text-[12px] text-ink-3">Estimates in {COUNTRIES[country].currency}, not quotes or valuations.</p>
      <div className="space-y-3 p-4">
        {country === 'CA'
          ? <CanadaCalculators location={location} inputs={inputs} onChange={onChange} listings={listings} />
          : <UnitedStatesCalculators location={location} inputs={inputs} onChange={onChange} listings={listings} />}
      </div>
    </div>
  );
}

interface CountryProps {
  location: SourceLocation;
  inputs: CalculatorInputs;
  onChange: (patch: Partial<CalculatorInputs>) => void;
  /** The median asking price of the homes found by the location's last search. */
  listings: AmountReference | null;
}

const cityOf = (location: SourceLocation) => location.hierarchy.find((ref) => ref.type === 'city')?.name ?? null;

function useListingsReference(location: SourceLocation, radius: SearchRadius | null, country: CountryCode): AmountReference | null {
  const feed = useSourceFeed(locationKeyFor(location.id, radius));
  return useMemo(() => {
    const summary = summarizeListings(feed.properties.filter((p) => kindOf(p.listing) === 'home').map((p) => p.listing));
    if (summary.medianPrice == null) return null;
    const searched = feed.location?.lastSearchedAt;
    return {
      id: 'listings', value: summary.medianPrice, label: 'Median asking price, your search',
      source: `${summary.count} homes found`, detail: searched ? `searched ${new Date(searched).toLocaleDateString(COUNTRIES[country].locale, { dateStyle: 'medium' })}` : 'last search',
    };
  }, [feed.properties, feed.location?.lastSearchedAt, country]);
}

/** A published figure as an amount to start from, named by its source, area and date. */
function reference(id: string, label: string, source: string, value: HighlightValue | null, levelLabel: (level: string) => string, date: (value: HighlightValue) => string): AmountReference | null {
  return value ? { id, label, source, value: value.latest.value, detail: `${value.area.name} (${levelLabel(value.area.level)}) · ${date(value)}` } : null;
}

const present = <T,>(items: (T | null)[]) => items.filter((item): item is T => item !== null);

function UnitedStatesCalculators({ location, inputs, onChange, listings }: CountryProps) {
  const city = cityOf(location);
  const postalCode = location.postalCode ?? null;
  const admin1Code = location.admin1?.code ?? null;
  const marketQuery = { postalCode, city, county: location.hierarchy.find((ref) => ref.type === 'county')?.name ?? null, admin1Code };
  const zillow = useMarketData('zillow', marketQuery);
  const redfin = useMarketData('redfin', marketQuery);
  const acs = useUnitedStatesStatistics({ postalCode, city, admin1Code });
  const dateOf = marketDateOf([zillow.manifest, redfin.manifest]);

  const references = present([
    listings,
    reference('zhvi', 'Typical home value (estimate)', SOURCE_LABELS.zillow, pickHighlight(marketHighlight('zhvi'), zillow.areas), marketLevelLabel, (v) => dateOf(v.series, v.latest.date)),
    reference('sale-price', 'Median sale price', SOURCE_LABELS.redfin, pickHighlight(marketHighlight('sale-price'), redfin.areas), marketLevelLabel, (v) => dateOf(v.series, v.latest.date)),
    reference('acs-value', 'Median home value (owners’ estimates)', SOURCE_LABELS.acs, pickHighlight(acsHighlight('home-value'), acs.areas), acsLevelLabel, (v) => formatSurveyPeriod(v.latest.date)),
  ]);
  const ratio = acs.status === 'success' ? acsTaxRatio(acs.areas) : null;
  const price = parseAmount(inputs.price);

  return (
    <>
      <MortgageCalculator country="US" provinceCode={null} inputs={inputs} onChange={onChange} references={references}
        yearlyTax={ratio && price != null ? (price * ratio.percent) / 100 : null} />
      <UnitedStatesPropertyTax status={acs.status} error={acs.error} onRetry={acs.refetch} ratio={ratio} price={price} />
    </>
  );
}

const acsHighlight = (id: string) => ACS_HIGHLIGHTS.find((h) => h.id === id) as Highlight;
const statcanHighlight = (id: string) => STATCAN_HIGHLIGHTS.find((h) => h.id === id)!;

function CanadaCalculators({ location, inputs, onChange, listings }: CountryProps) {
  const city = cityOf(location);
  const postalCode = location.postalCode ?? null;
  const admin1Code = location.admin1?.code ?? null;
  const provinceCode = provinceCodeOf({ postalCode, admin1Code });
  const stats = useCanadaStatistics({ postalCode, city, admin1Code });
  const rates = useMunicipalTaxRates(provinceCode);
  const [chosen, setChosen] = useState<string | null>(null);
  const [assessed, setAssessed] = useState('');

  const statcanReference = (id: string, label: string, areas: CensusArea[]) => {
    const highlight = statcanHighlight(id);
    return reference(`statcan-${id}`, label, STATCAN_PUBLISHER_NAMES[highlight.publisher], pickHighlight(highlight, areas), censusLevelLabel, (v) => formatRefDate(v.latest.date));
  };
  const priceReferences = present([listings, statcanReference('home-value', 'Median home value (owners’ estimates)', stats.areas)]);
  const assessment = statcanReference('assessment', 'Median assessment value', stats.areas);

  const match = useMemo(() => matchMunicipality([city, stats.match?.subdivision?.name], rates.rows), [city, stats.match?.subdivision?.name, rates.rows]);
  const municipality = (chosen ? rates.rows.find((row) => row.name === chosen) : null) ?? match.match;
  const price = parseAmount(inputs.price);
  const assessedValue = parseAmount(assessed);
  const assessedReferences = present([
    price != null ? { id: 'price', value: price, label: 'Home price entered above', source: 'Your input' } : null,
    assessment,
  ]);

  return (
    <>
      <MortgageCalculator country="CA" provinceCode={admin1Code?.toUpperCase() ?? null} inputs={inputs} onChange={onChange} references={priceReferences}
        yearlyTax={municipality && assessedValue != null ? taxFromRate(assessedValue, municipality.per100k) : null} />
      <CanadaPropertyTax status={rates.status} error={rates.error} onRetry={rates.refetch} manifest={rates.manifest} rows={rates.rows}
        provinceName={location.admin1?.name ?? null} provinceCode={provinceCode} cityName={city} municipality={municipality} candidates={match.candidates}
        onMunicipalityChange={(name) => setChosen(name || null)} assessed={assessed} onAssessedChange={setAssessed} references={assessedReferences} />
    </>
  );
}
