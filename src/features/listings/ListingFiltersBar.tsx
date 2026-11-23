import { useId, useState } from 'react';
import { RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { COUNTRIES } from '@/config/countries';
import { countActiveFilters, EMPTY_FILTERS, type ListingFilters } from '@/domain/listings/filters';
import type { CountryCode } from '@/domain/models/geo';
import { PROPERTY_TYPES } from '@/domain/models/property';

interface Props {
  filters: ListingFilters;
  onChange: (filters: ListingFilters) => void;
  country: CountryCode;
}

const toNumber = (raw: string): number | null => {
  const value = Number(raw.replace(/[^\d.]/g, ''));
  return raw.trim() !== '' && Number.isFinite(value) ? value : null;
};

export function ListingFiltersBar({ filters, onChange, country }: Props) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const config = COUNTRIES[country];
  const activeCount = countActiveFilters(filters);
  const set = (patch: Partial<ListingFilters>) => onChange({ ...filters, ...patch });

  const numberField = (key: 'minPrice' | 'maxPrice' | 'minAreaSqft' | 'maxAreaSqft', label: string, placeholder: string) => (
    <div>
      <label className="label" htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        className="field tabular"
        inputMode="numeric"
        placeholder={placeholder}
        value={filters[key] ?? ''}
        onChange={(e) => set({ [key]: toNumber(e.target.value) })}
      />
    </div>
  );

  const select = (
    key: 'minBedrooms' | 'minBathrooms' | 'maxDaysOnMarket',
    label: string,
    options: { value: number; label: string }[],
  ) => (
    <div>
      <label className="label" htmlFor={`${id}-${key}`}>{label}</label>
      <select
        id={`${id}-${key}`}
        className="field"
        value={filters[key] ?? ''}
        onChange={(e) => set({ [key]: e.target.value === '' ? null : Number(e.target.value) })}
      >
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            type="search"
            aria-label="Filter listings by address"
            placeholder={`Filter by address, neighbourhood, or ${config.postalCodeLabel.toLowerCase()}`}
            className="field pl-8"
            value={filters.addressQuery}
            onChange={(e) => set({ addressQuery: e.target.value })}
          />
        </div>
        <button type="button" className="btn" aria-expanded={expanded} aria-controls={`${id}-panel`} onClick={() => setExpanded((v) => !v)}>
          <SlidersHorizontal className="size-3.5" aria-hidden />
          Filters
          {activeCount > 0 && (
            <span className="tabular rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white dark:text-[#0d1017]">{activeCount}</span>
          )}
        </button>
        <button type="button" className="btn" disabled={activeCount === 0} onClick={() => onChange(EMPTY_FILTERS)}>
          <RotateCcw className="size-3.5" aria-hidden />
          Reset
        </button>
      </div>

      <div id={`${id}-panel`} hidden={!expanded} className="mt-3 border-t border-line pt-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-8">
          {numberField('minPrice', `Min price (${config.currency})`, 'No min')}
          {numberField('maxPrice', `Max price (${config.currency})`, 'No max')}
          {select('minBedrooms', 'Bedrooms', [1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}+` })))}
          {select('minBathrooms', 'Bathrooms', [1, 1.5, 2, 3, 4].map((n) => ({ value: n, label: `${n}+` })))}
          {numberField('minAreaSqft', 'Min sq ft', 'No min')}
          {numberField('maxAreaSqft', 'Max sq ft', 'No max')}
          {select('maxDaysOnMarket', 'Days on market', [7, 14, 30, 60, 90].map((n) => ({ value: n, label: `${n} days or fewer` })))}
        </div>

        <fieldset className="mt-3 flex flex-wrap items-center gap-1.5">
          <legend className="label float-left mr-2 mb-0 leading-7">Property type</legend>
          {PROPERTY_TYPES.map((type) => {
            const active = filters.propertyTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                className={`rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${active ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-ink-2 hover:bg-surface-2'}`}
                onClick={() =>
                  set({ propertyTypes: active ? filters.propertyTypes.filter((t) => t !== type) : [...filters.propertyTypes, type] })
                }
              >
                {config.propertyTypeLabels[type]}
              </button>
            );
          })}
        </fieldset>
      </div>
    </div>
  );
}
