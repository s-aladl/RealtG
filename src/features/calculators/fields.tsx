/**
 * Inputs and result rows shared by the Market tab's calculators. Amounts to start from, and municipalities,
 * are offered like the location search's suggestions: a list under the box when it is clicked.
 */
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CountryCode } from '@/domain/models/geo';
import { formatCurrency, formatNumber } from '@/i18n/format';
import { SourceName } from '@/features/market/Tiles';

/** A number typed as text ("6.2", "650,000"); null when empty or not a number. */
export function parseAmount(text: string | undefined): number | null {
  const cleaned = (text ?? '').replace(/[\s,$]/g, '');
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const isInvalid = (value: string, max?: number) => {
  const parsed = parseAmount(value);
  return value.trim() !== '' && (parsed == null || (max != null && parsed > max));
};

const inputClass = (invalid: boolean, prefix?: string, suffix?: boolean) =>
  `field tabular ${prefix ? 'pl-6' : ''} ${suffix ? 'pr-12' : ''} ${invalid ? 'border-negative' : ''}`;

function Prefix({ children }: { children?: string }) {
  return children ? <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[13px] text-ink-3">{children}</span> : null;
}

export function NumberField({ label, value, onChange, prefix, suffix, placeholder, hint, max }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  prefix?: string;
  suffix?: string;
  placeholder?: string;
  hint?: ReactNode;
  /** Values above this are flagged as not valid. */
  max?: number;
}) {
  const id = useId();
  const invalid = isInvalid(value, max);
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <Prefix>{prefix}</Prefix>
        <input id={id} className={inputClass(invalid, prefix, !!suffix)} inputMode="decimal" autoComplete="off" value={value} placeholder={placeholder}
          aria-invalid={invalid || undefined} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(event) => onChange(event.target.value)} />
        {suffix && <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[12px] text-ink-3">{suffix}</span>}
      </div>
      {hint && <div id={`${id}-hint`} className="mt-1 text-[11.5px] text-ink-3">{hint}</div>}
    </div>
  );
}

export function SelectField<T extends string | number>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <select id={id} className="field" value={String(value)}
        onChange={(event) => onChange(options.find((option) => String(option.value) === event.target.value)!.value)}>
        {options.map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
      </select>
    </div>
  );
}

/** A published or collected amount the person can use as an input, naming where it comes from. */
export interface AmountReference {
  id: string;
  value: number;
  label: string;
  /** Where it comes from, e.g. "Zillow Research" or "Your last search". */
  source: string;
  /** Area and date, e.g. "Austin, Texas · Oct 2026". */
  detail?: string;
}

/** One suggestion row, as in the location search. */
export interface SuggestionItem {
  id: string;
  primary: string;
  secondary?: string;
  trailing?: string;
}

/**
 * A text box whose suggestions open under it when it is clicked or focused (arrow keys move, Enter picks,
 * Escape closes), the way the location search shows its suggestions.
 */
function SuggestionBox({ label, items, onPick, renderInput, empty, note }: {
  label: string;
  items: SuggestionItem[];
  onPick: (index: number) => void;
  /** The input, given the combobox attributes and handlers to spread on it. */
  renderInput: (props: ComboboxInputProps) => ReactNode;
  /** Shown when the list is open but empty (e.g. nothing matches the text typed). */
  empty?: string;
  /** A line under the list. */
  note?: ReactNode;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const active = Math.min(activeIndex, Math.max(items.length - 1, 0));
  const show = open && (items.length > 0 || !!empty || !!note);

  const pick = (index: number) => {
    onPick(index);
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return setOpen(true);
      if (items.length) setActiveIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (event.key === 'Enter' && show && items[active]) {
      event.preventDefault();
      pick(active);
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation(); // keep the drawer open
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        {renderInput({
          id, role: 'combobox', 'aria-expanded': show, 'aria-controls': listId, 'aria-autocomplete': 'list', autoComplete: 'off',
          'aria-activedescendant': show && items[active] ? `${listId}-${active}` : undefined,
          onFocus: () => setOpen(true), onClick: () => setOpen(true), onBlur: () => setOpen(false), onKeyDown,
          onTyped: () => { setActiveIndex(0); setOpen(true); },
        })}
        {items.length > 0 && <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />}
      </div>
      {show && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-line-strong bg-surface shadow-lg">
          {items.length === 0 && empty && <p className="px-3 py-2.5 text-[12.5px] text-ink-2" role="status">{empty}</p>}
          <ul id={listId} role="listbox" aria-label={`${label} suggestions`} className={items.length ? 'max-h-72 overflow-y-auto py-1' : 'hidden'}>
            {items.map((item, index) => (
              <li key={item.id} id={`${listId}-${index}`} role="option" aria-selected={index === active}
                className={`flex cursor-pointer items-center gap-2.5 px-3 py-1.5 ${index === active ? 'bg-accent-soft' : ''}`}
                onPointerMove={() => setActiveIndex(index)} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(index)}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-medium text-ink">{item.primary}</span>
                  {item.secondary && <span className="block text-[11px] text-ink-3">{item.secondary}</span>}
                </span>
                {item.trailing && <span className="tabular shrink-0 text-[12.5px] font-semibold text-ink">{item.trailing}</span>}
              </li>
            ))}
          </ul>
          {note && <p className="border-t border-line px-3 py-1.5 text-[11px] text-ink-3">{note}</p>}
        </div>
      )}
    </div>
  );
}

interface ComboboxInputProps {
  id: string;
  role: 'combobox';
  'aria-expanded': boolean;
  'aria-controls': string;
  'aria-autocomplete': 'list';
  'aria-activedescendant': string | undefined;
  autoComplete: 'off';
  onFocus: () => void;
  onClick: () => void;
  onBlur: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** Call when the person types, to reopen the list at its first entry. */
  onTyped: () => void;
}

/** An amount box; clicking it lists amounts for the area, each with its source, area and date. */
export function AmountField({ label, value, onChange, references, country, placeholder, note }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  references: AmountReference[];
  country: CountryCode;
  placeholder?: string;
  note?: ReactNode;
}) {
  const invalid = isInvalid(value);
  return (
    <SuggestionBox label={label} note={note} onPick={(index) => onChange(formatNumber(Math.round(references[index].value), country))}
      items={references.map((r) => ({ id: r.id, primary: r.label, secondary: [r.source, r.detail].filter(Boolean).join(' · '), trailing: formatCurrency(r.value, country) }))}
      renderInput={({ onTyped, ...props }) => (
        <>
          <Prefix>$</Prefix>
          <input {...props} className={`${inputClass(invalid, '$')} pr-8`} inputMode="decimal" value={value} placeholder={placeholder}
            aria-invalid={invalid || undefined} onChange={(event) => { onChange(event.target.value); onTyped(); }} />
        </>
      )} />
  );
}

/** A box that filters a long list as the person types (e.g. a province's municipalities). */
export function SearchField({ label, selected, items, query, onQueryChange, onPick, placeholder, empty }: {
  label: string;
  /** What the box shows when the person is not typing (the current choice). */
  selected: string;
  items: SuggestionItem[];
  /** The text typed, or null when not typing. */
  query: string | null;
  onQueryChange: (query: string | null) => void;
  onPick: (index: number) => void;
  placeholder?: string;
  empty?: string;
}) {
  return (
    <SuggestionBox label={label} items={items} empty={empty} onPick={(index) => { onPick(index); onQueryChange(null); }}
      renderInput={({ onTyped, onBlur, onFocus, ...props }) => (
        <input {...props} className="field pr-8" value={query ?? selected} placeholder={placeholder} spellCheck={false}
          onFocus={(event) => { event.target.select(); onFocus(); }} onBlur={() => { onQueryChange(null); onBlur(); }}
          onChange={(event) => { onQueryChange(event.target.value); onTyped(); }} />
      )} />
  );
}

export function ResultRow({ label, value, strong, note }: { label: ReactNode; value: ReactNode; strong?: boolean; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className={`text-[12.5px] ${strong ? 'font-medium text-ink' : 'text-ink-2'}`}>
        {label}
        {note && <span className="block text-[11px] font-normal text-ink-3">{note}</span>}
      </dt>
      <dd className={`tabular shrink-0 text-right ${strong ? 'text-[18px] font-semibold tracking-tight text-ink' : 'text-[12.5px] text-ink'}`}>{value}</dd>
    </div>
  );
}

/** Explanations kept out of the way until asked for. */
export function MoreAbout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group text-[11.5px] text-ink-3">
      <summary className="cursor-pointer text-ink-2 hover:text-ink">{title}</summary>
      <div className="mt-1.5 space-y-1">{children}</div>
    </details>
  );
}

/** A short line in the space where results appear, saying what is still needed. */
export const Waiting = ({ children }: { children: ReactNode }) => <p className="rounded-md bg-surface-2 px-2.5 py-2 text-[12px] text-ink-3">{children}</p>;

/** One calculator, with the bar naming its sources like the Market tab's tiles. */
export function CalculatorCard({ id, title, sources, badge, children }: { id: string; title: string; sources: string[]; badge?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="card">
      <div className="flex items-center justify-between gap-2 rounded-t-xl border-b border-line bg-surface-2 px-3 py-1.5">
        <SourceName sources={sources} />
        {badge}
      </div>
      <div className="space-y-3 p-3">
        <h3 id={`${id}-title`} className="text-[14px] font-semibold text-ink">{title}</h3>
        {children}
      </div>
    </section>
  );
}
