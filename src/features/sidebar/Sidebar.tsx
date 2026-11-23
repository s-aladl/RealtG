/** The left panel: the search box and size picker, saved and recent searches, save status and theme. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChartNoAxesCombined, CloudAlert, HardDrive, LoaderCircle, Moon, Search, Sun, X } from 'lucide-react';
import { detectPostalCode, postalLocationId } from '@/domain/geo/postal';
import { searchAreaKindOf, searchAreaKindOfText } from '@/domain/geo/searchArea';
import { DEFAULT_ADDRESS_SQUARE_KM, isSearchSquareKm, type LocationId, type LocationSuggestion, type SearchRadius } from '@/domain/models/geo';
import { useTheme } from '@/hooks/useTheme';
import { usePreference, useSaveStatus } from '@/hooks/useWorkspace';
import { addressSearchQuery } from '@/services/geography/queries';
import { LocationSearch } from './LocationSearch';
import { SavedSearches } from './SavedSearches';
import { SearchSizePicker } from './SearchSizePicker';

interface Props {
  selectedLocationId: LocationId | null;
  selectedRadius: SearchRadius | null;
  onOpen: (locationId: LocationId, radius: SearchRadius | null) => void;
  /** Opens a location and searches its sources (only the Search button does this). */
  onSearch: (locationId: LocationId, radius: SearchRadius | null) => void;
  onGoHome: () => void;
  /** Present when rendered inside the mobile drawer. */
  onClose?: () => void;
}

const squareOf = (km: number): SearchRadius => ({ value: km, unit: 'km' });

export function Sidebar({ selectedLocationId, selectedRadius, onOpen, onSearch, onGoHome, onClose }: Props) {
  const { theme, toggle } = useTheme();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  /** A suggestion picked from the dropdown, while the box still shows its text. */
  const [chosen, setChosen] = useState<{ id: LocationId; text: string } | null>(null);

  const [preferred, setPreferred] = usePreference('searchSquareKm', DEFAULT_ADDRESS_SQUARE_KM);
  const squareKm = isSearchSquareKm(preferred) ? preferred : DEFAULT_ADDRESS_SQUARE_KM;
  /** A US ZIP code searches its own area; addresses and Canadian postal codes a square of the chosen size. */
  const sizeFor = (id: LocationId): SearchRadius | null => (searchAreaKindOf(id) === 'zip' ? null : squareOf(squareKm));
  // What is entered decides the area (a ZIP on its own selects "ZIP"). With nothing entered every size stays
  // available for the next search: the open location (e.g. a US ZIP, which searches its own area) must not
  // lock the picker, or every control in the search panel is disabled at once.
  const typed = text.trim();
  const kind = chosen ? searchAreaKindOf(chosen.id) : typed ? searchAreaKindOfText(typed) : null;
  // The size applies to the next search only; choosing it never starts a search.
  const shownKm = kind === 'zip' ? null : squareKm;
  const changeSize = (km: number | null) => {
    if (km != null) setPreferred(km);
  };

  const changeText = (next: string) => {
    setText(next);
    setSearchError(null);
    if (chosen && next !== chosen.text) setChosen(null);
  };

  /** A picked suggestion fills the box; the search starts only with the Search button. */
  const choose = (id: LocationId, suggestion: LocationSuggestion) => {
    setText(suggestion.name);
    setChosen({ id, text: suggestion.name });
    setSearchError(null);
  };

  const search = (id: LocationId) => {
    setText('');
    setChosen(null);
    setSearchError(null);
    onSearch(id, sizeFor(id));
  };

  /** Searches the picked suggestion, a typed ZIP or postal code, or the best match for a typed address. */
  const runSearch = async () => {
    if (!typed || searching) return;
    if (chosen) { search(chosen.id); return; }
    const code = detectPostalCode(typed);
    if (code) { search(postalLocationId(code)); return; }
    setSearching(true);
    setSearchError(null);
    try {
      const [best] = await queryClient.fetchQuery(addressSearchQuery(typed));
      if (best) search(best.locationId);
      else setSearchError(`No US or Canadian address matches “${typed}”. Check the address, or pick one from the suggestions.`);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : 'The address search failed.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <button type="button" onClick={onGoHome} className="flex items-center gap-2 rounded-md" aria-label="PropertyScout home">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-white dark:text-[#0d1017]">
            <ChartNoAxesCombined className="size-4.5" aria-hidden />
          </span>
          <span className="text-left leading-tight">
            <span className="block text-[15px] font-semibold tracking-tight text-ink">PropertyScout</span>
            <span className="block text-[11px] text-ink-3">Market research · CA + US</span>
          </span>
        </button>
        {onClose && (
          <button type="button" className="icon-btn" aria-label="Close navigation" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="px-4 pb-4">
        {/* Search sits beside the box so the suggestions dropdown never covers it. */}
        <div className="relative flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <LocationSearch onSelect={choose} text={text} onTextChange={changeText} dropdownFromParent />
          </div>
          <button type="button" className="btn btn-primary h-10 shrink-0 px-3" disabled={!typed || searching} onClick={() => void runSearch()}
            aria-label={searching ? 'Finding address' : 'Search'} title="Search the ZIP or postal code, the picked suggestion, or the best match for the address">
            {searching ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
            <span className="max-sm:sr-only">Search</span>
          </button>
        </div>
        {searchError && <p role="alert" className="mt-2 rounded-md bg-warn-soft px-2.5 py-1.5 text-[12px] text-warn-ink">{searchError}</p>}
        <SearchSizePicker value={shownKm} allowWholeZip={kind !== 'square'} allowSquares={kind !== 'zip'} onChange={changeSize} />
      </div>

      <SavedSearches selectedLocationId={selectedLocationId} selectedRadius={selectedRadius} onOpen={onOpen} onCloseLocation={onGoHome} />

      <div className="space-y-2 border-t border-line px-4 py-3">
        <SaveStatus />
        <button type="button" className="btn w-full justify-start border-transparent bg-transparent" onClick={toggle} aria-pressed={theme === 'dark'}>
          {theme === 'dark' ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
      </div>
    </div>
  );
}

/** Whether saved data has been written to this browser's database. */
function SaveStatus() {
  const { status, persistent } = useSaveStatus();
  if (status === 'error' || !persistent) {
    return (
      <p className="flex items-start gap-2 px-2.5 py-1 text-[12px] text-ink-3" role="status">
        <CloudAlert className="mt-px size-4 shrink-0 text-negative" aria-hidden />
        {persistent ? 'Some changes could not be saved in this browser.' : 'This browser blocked local storage; data is kept only until this tab closes.'}
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 px-2.5 py-1 text-[12px] text-ink-3" role="status">
      <HardDrive className={`size-4 shrink-0 ${status === 'saving' ? 'animate-pulse' : 'text-positive'}`} aria-hidden />
      {status === 'saving' ? 'Saving…' : 'Saved in this browser'}
    </p>
  );
}
