import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { LoaderCircle, MapPin, Search, X } from 'lucide-react';
import { CountryFlag } from '@/components/CountryFlag';
import { LocationTypeIcon } from '@/components/LocationTypeIcon';
import { locationTypeLabel } from '@/config/countries';
import type { LocationId, LocationSuggestion } from '@/domain/models/geo';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { detectPostalCode } from '@/domain/geo/postal';
import { GEOCODER_ATTRIBUTION } from '@/integrations/geocoding/nominatim';
import { useAddressSearch, useLocationSearch } from '@/services/geography/queries';

interface Props {
  onSelect: (locationId: LocationId, suggestion: LocationSuggestion) => void;
  /** Optional controlled text, so a parent can read what was typed. */
  text?: string;
  onTextChange?: (text: string) => void;
  /** Position the suggestions under the nearest positioned parent (e.g. a row that also holds a Search button), so they use its full width. */
  dropdownFromParent?: boolean;
}

/**
 * Location search: ZIP and postal codes are suggested as you type; any other
 * text is geocoded as an address when you press Enter (never per keystroke).
 */
export function LocationSearch({ onSelect, text: controlledText, onTextChange, dropdownFromParent = false }: Props) {
  const [ownText, setOwnText] = useState('');
  const text = controlledText ?? ownText;
  const setText = onTextChange ?? setOwnText;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const [submitted, setSubmitted] = useState('');
  const query = useDebouncedValue(text, 180);
  const search = useLocationSearch(query);
  const trimmed = text.trim();
  const hasQuery = trimmed.length > 0;
  const isPostal = detectPostalCode(trimmed) != null;
  const addressMode = hasQuery && !isPostal;
  const address = useAddressSearch(addressMode ? submitted : '');
  const addressSubmitted = addressMode && submitted === trimmed;
  // Only suggestions for the text as typed now: never stale ones from the previous entry.
  const postalSuggestions = query === text && !search.isPlaceholderData ? (search.data?.data ?? []) : [];
  const suggestions: LocationSuggestion[] = !hasQuery ? [] : addressMode ? (addressSubmitted ? (address.data ?? []) : []) : postalSuggestions;
  const waiting = hasQuery && (addressMode ? addressSubmitted && address.isFetching : search.isFetching || query !== text);
  const failed = addressMode ? addressSubmitted && address.isError : search.isError;
  const active = Math.min(activeIndex, Math.max(suggestions.length - 1, 0));

  // "/" focuses the search from anywhere outside a text field.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !target.isContentEditable) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const choose = (suggestion: LocationSuggestion) => {
    onSelect(suggestion.locationId, suggestion);
    if (controlledText === undefined) setText('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (suggestions.length) {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((active + delta + suggestions.length) % suggestions.length);
      }
    } else if (event.key === 'Enter') {
      if (open && suggestions[active]) {
        event.preventDefault();
        choose(suggestions[active]);
      } else if (addressMode && !addressSubmitted) {
        event.preventDefault();
        setOpen(true);
        setSubmitted(trimmed);
      }
    } else if (event.key === 'Escape') {
      if (open) setOpen(false);
      else setText('');
    } else if (event.key === 'Home' && open && suggestions.length) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && open && suggestions.length) {
      event.preventDefault();
      setActiveIndex(suggestions.length - 1);
    }
  };

  const showPanel = open && hasQuery;

  return (
    <div ref={rootRef} className={dropdownFromParent ? undefined : 'relative'}>
      <label htmlFor={`${listId}-input`} className="sr-only">
        Search locations in Canada and the United States
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <input
          ref={inputRef}
          id={`${listId}-input`}
          type="text"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && suggestions[active] ? `${listId}-opt-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="ZIP code, postal code or address…"
          className="h-10 w-full rounded-lg border border-line-strong bg-surface pr-9 pl-9 text-[13.5px] text-ink shadow-xs placeholder:text-ink-3 focus:border-accent focus:ring-2 focus:ring-accent/25 focus:outline-none"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActiveIndex(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <span className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center">
          {waiting ? (
            <LoaderCircle className="size-4 animate-spin text-ink-3" aria-hidden />
          ) : text ? (
            <button type="button" className="icon-btn size-6" aria-label="Clear search" onClick={() => { setText(''); inputRef.current?.focus(); }}>
              <X className="size-3.5" aria-hidden />
            </button>
          ) : (
            <kbd className="rounded border border-line px-1.5 text-[11px] text-ink-3" aria-hidden>/</kbd>
          )}
        </span>
      </div>

      {showPanel && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-lg border border-line-strong bg-surface shadow-lg">
          {failed ? (
            <p role="alert" className="px-3 py-3 text-[13px] text-ink-2">
              {addressMode && address.error instanceof Error ? address.error.message : 'Search is unavailable right now.'}{' '}
              <button type="button" className="font-medium text-accent underline" onClick={() => (addressMode ? address.refetch() : search.refetch())}>
                Retry
              </button>
            </p>
          ) : addressMode && !addressSubmitted ? (
            <button type="button" className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13px] text-ink-2 hover:bg-surface-2"
              onPointerDown={(e) => e.preventDefault()} onClick={() => setSubmitted(trimmed)}>
              <MapPin className="size-4 shrink-0 text-ink-3" aria-hidden />
              <span className="min-w-0 flex-1">Find address “<span className="font-medium text-ink">{trimmed}</span>”</span>
              <kbd className="rounded border border-line px-1.5 text-[11px] text-ink-3">Enter</kbd>
            </button>
          ) : suggestions.length === 0 ? (
            <p className="px-3 py-3 text-[13px] text-ink-2" role="status">
              {waiting ? 'Searching…' : addressMode ? `No US or Canadian address matches “${trimmed}”.` : `No locations match “${trimmed}”.`}
            </p>
          ) : null}
          <ul id={listId} role="listbox" aria-label="Location suggestions" className={suggestions.length && !failed ? 'max-h-[60vh] overflow-y-auto py-1' : 'hidden'}>
            {suggestions.map((s, index) => (
              <li
                key={s.locationId}
                id={`${listId}-opt-${index}`}
                role="option"
                aria-selected={index === active}
                className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 ${index === active ? 'bg-accent-soft' : ''}`}
                onPointerMove={() => setActiveIndex(index)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(s)}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-2 text-ink-2">
                  <LocationTypeIcon type={s.type} className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-ink">
                    <CountryFlag country={s.countryCode} />
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="block text-[12px] break-words whitespace-normal text-ink-3">{s.hierarchyLabel || 'Country'}</span>
                </span>
                <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium text-ink-2">
                  {locationTypeLabel(s.type, s.countryCode)}
                </span>
              </li>
            ))}
          </ul>
          {addressSubmitted && suggestions.length > 0 && <p className="border-t border-line px-3 py-1.5 text-[10.5px] text-ink-3">{GEOCODER_ATTRIBUTION}</p>}
        </div>
      )}
    </div>
  );
}
