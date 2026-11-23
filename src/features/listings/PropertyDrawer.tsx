import { kindOf } from '@/domain/sources/listingKind';
import { sourceById } from '@/config/sources';
import { useEffect, useRef } from 'react';
import { ExternalLink, House, X } from 'lucide-react';
import { useSourceStore } from '@/hooks/useSources';
import { pricePerSqft } from '@/domain/listings/filters';
import { formatCurrency, formatNumber, formatStreetAddress, formatLotSize } from '@/i18n/format';

export function PropertyDrawer({ propertyId, onClose }: { propertyId: string; onClose: () => void }) {
  const store = useSourceStore();
  const record = Object.values(store.locations).flatMap((location) => Object.values(location.sources).flatMap((source) => source.records))
    .find((item) => item.listing.id === propertyId);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const focusable = panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, select, [tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, [onClose]);
  const listing = record?.listing;
  // Prices stay in the listing's own currency (USD in the US, CAD in Canada).
  const country = listing?.countryCode ?? 'US';
  const money = (value: number | null) => value == null ? '—' : formatCurrency(value, country);
  const value = (number: number | null) => number == null ? '—' : formatNumber(number, country);
  return <div className="fixed inset-0 z-50 flex justify-end">
    <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden />
    <section ref={panel} role="dialog" aria-modal="true" aria-labelledby="property-title" className="relative flex h-full w-full max-w-xl flex-col border-l border-line bg-bg shadow-xl">
      <header className="flex items-center justify-between gap-3 border-b border-line p-5"><h2 id="property-title" className="text-lg font-semibold">{listing ? formatStreetAddress(listing.address) : 'Property unavailable'}</h2><button autoFocus className="icon-btn" aria-label="Close property details" onClick={onClose}><X className="size-5" aria-hidden /></button></header>
      {listing && record ? <div className="space-y-5 overflow-y-auto p-5">
        <div className="flex h-52 items-center justify-center overflow-hidden rounded-xl bg-surface-2">{listing.photos?.[0] ? <img src={listing.photos[0]} className="h-full w-full object-cover" alt={listing.address.line1} /> : <House className="size-8 text-ink-3" aria-label="No photo available" />}</div>
        <p className="text-sm text-ink-3">{[listing.address.city, listing.address.admin1Code, listing.address.postalCode].filter(Boolean).join(', ')}</p>
        <p className="text-3xl font-semibold">{money(listing.askingPrice)} <span className="text-sm text-ink-3">{listing.currency}</span></p>
        <dl className="card grid grid-cols-2 gap-4 p-4">{(kindOf(listing) === 'land'
          ? [['Type', 'Lot / land'], ['Lot size', listing.lotSizeSqft == null ? '—' : formatLotSize(listing.lotSizeSqft, country)], ['Price / lot sq ft', listing.lotSizeSqft && listing.askingPrice != null ? money(listing.askingPrice / listing.lotSizeSqft) : '—'], ['Days on market', value(listing.daysOnMarket)]]
          : [['Beds', value(listing.bedrooms)], ['Baths', value(listing.bathrooms)], ['Living area', listing.interiorAreaSqft == null ? '—' : `${value(listing.interiorAreaSqft)} sq ft`], ['Lot size', listing.lotSizeSqft == null ? '—' : formatLotSize(listing.lotSizeSqft, country)], ['Price / sq ft', money(pricePerSqft(listing))], ['Days on market', value(listing.daysOnMarket)], ['Year built', listing.yearBuilt ?? '—']]).map(([label, metric]) => <div key={label}><dt className="text-xs text-ink-3">{label}</dt><dd className="mt-1 font-medium">{metric}</dd></div>)}</dl>
        {listing.description && <p className="text-sm leading-relaxed text-ink-2">{listing.description}</p>}
        <p className="text-xs text-ink-3">Missing fields are not published in the search results. Completed sales and price history are not part of the search results.</p>
        <a href={record.listingUrl} target="_blank" rel="noreferrer" className="btn btn-primary"><ExternalLink className="size-4" aria-hidden /> Open listing on {sourceById(record.sourceId)?.name ?? 'the source'}</a>
        <p className="text-xs text-ink-3">Retrieved {new Date(record.lastCheckedAt).toLocaleString()}</p>
      </div> : <p className="p-5 text-sm text-ink-3">Search this location again to load the listing details.</p>}
    </section>
  </div>;
}
