import { Menu, Search } from 'lucide-react';
import type { LocationId } from '@/domain/models/geo';
import { LocationSearch } from '@/features/sidebar/LocationSearch';

/** Shown when no location is open. Picking a suggestion opens it; searching starts from the sidebar. */
export function Welcome({ onOpen, onOpenNavigation }: { onOpen: (id: LocationId) => void; onOpenNavigation: () => void }) {
  return (
    <div className="mx-auto max-w-2xl px-5 py-12 sm:py-20">
      <button type="button" className="btn mb-6 lg:hidden" onClick={onOpenNavigation}><Menu className="size-4" aria-hidden /> Saved searches</button>
      <span className="mb-5 inline-flex rounded-xl bg-accent-soft p-3 text-accent"><Search className="size-6" aria-hidden /></span>
      <h1 className="text-3xl font-semibold tracking-tight">Find homes by ZIP code or address</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink-2">
        Search a US ZIP code, or an address or Canadian postal code with a 1–5 km square around it. US searches use Zillow and Redfin;
        Canadian searches use Zillow and Redfin Canada. Use the search panel on the left to choose the square size.
      </p>
      <div className="mt-6"><LocationSearch onSelect={onOpen} /></div>
    </div>
  );
}
