import { SEARCH_SQUARE_SIZES_KM } from '@/domain/models/geo';

interface Props {
  /** Square side in km, or null for the ZIP code's own area. */
  value: number | null;
  /** A US ZIP code searches its own area. */
  allowWholeZip: boolean;
  /** Addresses and Canadian postal codes search a square. */
  allowSquares: boolean;
  onChange: (sizeKm: number | null) => void;
}

/** The search area: a US ZIP code's own area, or a square around an address or Canadian postal code. */
export function SearchSizePicker({ value, allowWholeZip, allowSquares, onChange }: Props) {
  const options: { key: string; label: string; size: number | null; disabled: boolean; title: string }[] = [
    { key: 'zip', label: 'ZIP', size: null, disabled: !allowWholeZip, title: allowWholeZip ? 'The whole ZIP code area' : 'Only a US ZIP code searches its own area' },
    ...SEARCH_SQUARE_SIZES_KM.map((size) => ({
      key: String(size), label: `${size} km`, size, disabled: !allowSquares,
      title: allowSquares ? `A ${size} × ${size} km square around the address or postal code` : 'A US ZIP code searches its whole area',
    })),
  ];
  return (
    <div className="mt-2.5">
      <p id="search-size-label" className="mb-1 text-[11px] font-medium text-ink-3">
        Search area · {allowWholeZip && !allowSquares ? 'whole ZIP code' : 'square around an address or postal code'}
      </p>
      <div role="radiogroup" aria-labelledby="search-size-label" className="grid grid-cols-5 rounded-md border border-line bg-surface p-0.5">
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={value === option.size}
            disabled={option.disabled}
            title={option.title}
            className={`tabular rounded px-1 py-1 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${value === option.size ? 'bg-accent text-white dark:text-[#0d1017]' : 'text-ink-2 hover:bg-surface-2'}`}
            onClick={() => onChange(option.size)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
