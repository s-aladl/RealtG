import { useState } from 'react';
import { Bookmark, BookmarkCheck, ChevronDown, ExternalLink, House, LandPlot, MapPin } from 'lucide-react';
import { COUNTRIES } from '@/config/countries';
import { sourceById } from '@/config/sources';
import { pricePerSqft } from '@/domain/listings/filters';
import type { AggregatedProperty } from '@/domain/sources/models';
import { SourceBadge } from './SourceBadge';
import { kindOf } from '@/domain/sources/listingKind';
import { formatBathrooms, formatCurrency, formatDate, formatLotSize, formatNumber, formatPercent, formatStreetAddress } from '@/i18n/format';

interface Props {
  property: AggregatedProperty;
  layout: 'grid' | 'list';
  selected: boolean;
  onOpenAnalysis: (listingId: string) => void;
  /** Price per sq ft vs. the area average of unique properties, in percent. */
  areaDifferencePct: number | null;
  saved: boolean;
  onToggleSave: () => void;
  /** Selects the property on the map; absent when the map is hidden or the property has no position. */
  onShowOnMap?: () => void;
}

/** One unique property with every source that lists it. */
export function PropertyCard({ property, layout, selected, onOpenAnalysis, areaDifferencePct, saved, onToggleSave, onShowOnMap }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { listing, sources } = property;
  const country = listing.countryCode;
  const config = COUNTRIES[country];
  const ppsf = pricePerSqft(listing);
  const canonical = sourceById(property.canonicalSourceId)?.name ?? property.canonicalSourceId;
  const list = layout === 'list';
  const land = kindOf(listing) === 'land';

  return (
    <article data-property-key={property.key} className={`card flex flex-col overflow-hidden transition-shadow hover:shadow-sm ${selected ? 'ring-2 ring-accent' : ''}`}>
      <div className={list ? 'flex flex-col sm:flex-row' : 'flex flex-col'}>
        <div className={`relative flex shrink-0 items-center justify-center bg-surface-2 text-ink-3 ${list ? 'h-24 sm:h-auto sm:w-36' : 'h-28'}`} role="img" aria-label="No photograph available">
          {listing.photos?.[0] ? <img src={listing.photos[0]} alt={listing.address.line1} className="absolute inset-0 h-full w-full object-cover" loading="lazy" /> : land ? <LandPlot className="size-7" aria-hidden /> : <House className="size-7" aria-hidden />}
          <button type="button" className={`absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-md bg-surface/90 transition-colors hover:bg-surface ${saved ? 'text-accent' : 'text-ink-2'}`} aria-pressed={saved} aria-label={`${saved ? 'Remove from' : 'Add to'} saved properties: ${formatStreetAddress(listing.address)}`} title={saved ? 'Saved' : 'Save property'} onClick={onToggleSave}>
            {saved ? <BookmarkCheck className="size-4" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
          </button>
          {land && (
            <span className="absolute bottom-2 left-2 rounded-md bg-surface/95 px-1.5 py-0.5 text-[10.5px] font-semibold text-ink">Lot / land</span>
          )}
        </div>

        <div className={`flex min-w-0 flex-1 flex-col gap-2 p-3 ${list ? 'sm:flex-row sm:items-center sm:gap-4' : ''}`}>
          <div className="min-w-0 flex-1">
            <button type="button" className="block max-w-full truncate rounded text-left text-[14px] font-semibold text-ink hover:text-accent-ink" onClick={() => onOpenAnalysis(listing.id)}>
              {formatStreetAddress(listing.address)}
            </button>
            <p className="truncate text-[12px] text-ink-3">
              {[listing.address.neighborhood, listing.address.city, listing.address.admin1Code].filter(Boolean).join(', ')} {listing.address.postalCode}
            </p>
            <p className="tabular mt-1.5 text-[12.5px] text-ink-2">
              {land ? `Lot / land · ${listing.lotSizeSqft == null ? 'lot size unavailable' : formatLotSize(listing.lotSizeSqft, country)}` : <>
              {listing.bedrooms ?? '—'} bd · {listing.bathrooms == null ? '—' : formatBathrooms(listing.bathrooms)} ba · {listing.interiorAreaSqft == null ? '—' : formatNumber(listing.interiorAreaSqft, country)} sq ft · {listing.propertyType == null ? 'Type unavailable' : config.propertyTypeLabels[listing.propertyType]}
              {listing.lotSizeSqft != null && ` · ${formatLotSize(listing.lotSizeSqft, country)}`}
              </>}
            </p>
            <p className="tabular text-[12px] text-ink-3">
              {ppsf != null && `${formatCurrency(ppsf, country)}/sq ft · `}
              {listing.daysOnMarket == null ? 'Days on market unavailable' : `${listing.daysOnMarket} days on market`}
            </p>
            {areaDifferencePct != null && (
              <p
                className={`tabular mt-1 w-fit rounded px-1.5 py-0.5 text-[11.5px] font-medium ${areaDifferencePct < 0 ? 'bg-positive-soft text-positive' : 'bg-surface-2 text-ink-3'}`}
                title="Price per sq ft compared with the average across unique properties in this location."
              >
                {formatPercent(Math.abs(areaDifferencePct), country, { fractionDigits: 0 })} {areaDifferencePct < 0 ? 'below' : 'above'} area average
              </p>
            )}
          </div>

          <div className={list ? 'sm:w-52 sm:shrink-0 sm:text-right' : ''}>
            <p className="tabular text-[18px] leading-tight font-semibold tracking-tight text-ink">
              {listing.askingPrice == null ? 'Price unavailable' : formatCurrency(listing.askingPrice, country)} <span className="text-[11px] font-medium text-ink-3">{listing.currency}</span>
            </p>
            {property.hasPriceConflict && (
              <span className="mt-1 inline-block rounded-md bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn-ink" title="Sources report different asking prices. Expand to compare them.">
                Prices differ
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-auto flex items-center gap-2 border-t border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="flex shrink-0 -space-x-1">
            {sources.map((s) => (
              <span key={s.sourceId} className="rounded ring-2 ring-surface">
                <SourceBadge sourceId={s.sourceId} size="sm" />
              </span>
            ))}
          </span>
          <span className="truncate text-[11.5px] text-ink-3">
            {sources.map((s) => sourceById(s.sourceId)?.name ?? s.sourceId).join(' · ')}
          </span>
        </div>
        {onShowOnMap && (
          <button type="button" className="icon-btn size-7" aria-label={`Show ${formatStreetAddress(listing.address)} on the map`} title="Show on map" onClick={onShowOnMap}>
            <MapPin className="size-4" aria-hidden />
          </button>
        )}
        <button type="button" className="btn h-7 shrink-0 px-2 text-[12px]" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {sources.length} source{sources.length === 1 ? '' : 's'}
          <ChevronDown className={`size-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      </div>

      {expanded && (
        <div className="border-t border-line bg-surface-2 px-3 py-2.5">
          <table className="w-full text-[12px]">
            <caption className="sr-only">Source records for {formatStreetAddress(listing.address)}</caption>
            <thead className="text-left text-[11px] text-ink-3">
              <tr>
                <th scope="col" className="pb-1 font-medium">Source</th>
                <th scope="col" className="pb-1 text-right font-medium">Asking price</th>
                <th scope="col" className="pb-1 pl-3 font-medium">Last checked</th>
                <th scope="col" className="pb-1"><span className="sr-only">Link</span></th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => {
                const name = sourceById(s.sourceId)?.name ?? s.sourceId;
                return (
                  <tr key={s.sourceId} className="border-t border-line">
                    <td className="py-1.5">
                      <SourceBadge sourceId={s.sourceId} size="sm" showName />
                    </td>
                    <td className="tabular py-1.5 text-right font-medium text-ink">
                      {s.askingPrice == null ? '—' : formatCurrency(s.askingPrice, country)}
                      {s.sourceId === property.canonicalSourceId && sources.length > 1 && <span className="ml-1 rounded bg-accent-soft px-1 text-[10px] font-semibold text-accent-ink">Used</span>}
                    </td>
                    <td className="tabular py-1.5 pl-3 text-ink-2">{formatDate(s.lastCheckedAt, country, 'dateTime')}</td>
                    <td className="py-1.5 text-right">
                      <a className="inline-flex items-center gap-1 font-medium text-accent hover:underline" href={s.listingUrl} target="_blank" rel="noreferrer noopener" aria-label={`Open ${name} in a new tab`}>
                        Open <ExternalLink className="size-3" aria-hidden />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
            Statistics use the {canonical} asking price. Missing values are excluded from averages. Retrieved timestamps show when the listing was read.
          </p>
          <button type="button" className="btn mt-2 h-7 text-[12px]" onClick={() => onOpenAnalysis(listing.id)}>
            View property details
          </button>
        </div>
      )}
    </article>
  );
}
