import { COUNTRIES } from '@/config/countries';
import type { CountryCode } from '@/domain/models/geo';

/**
 * Small country flag. Drawn as SVG because Windows does not render flag
 * emoji (🇨🇦 / 🇺🇸 show as the letters "CA" / "US" there).
 */
export function CountryFlag({ country, className = 'h-3 w-[18px]' }: { country: CountryCode; className?: string }) {
  const label = COUNTRIES[country].name;
  return (
    <svg viewBox="0 0 18 12" className={`inline-block shrink-0 rounded-[2px] ring-1 ring-black/10 ${className}`} role="img" aria-label={label}>
      <title>{label}</title>
      {country === 'CA' ? (
        <>
          <rect width="18" height="12" fill="#fff" />
          <rect width="4.5" height="12" fill="#d52b1e" />
          <rect x="13.5" width="4.5" height="12" fill="#d52b1e" />
          <path fill="#d52b1e" d="M9 1.8l.8 1.6.9-.5-.4 2.2 1.1-1 .2.7 1.3-.2-.5 1.5.5.3-2.1 1.7.3.8-2-.3V10h-.2V8.6l-2 .3.3-.8-2.1-1.7.5-.3-.5-1.5 1.3.2.2-.7 1.1 1-.4-2.2.9.5z" />
        </>
      ) : (
        <>
          <rect width="18" height="12" fill="#fff" />
          {[0, 2, 4, 6].map((i) => (
            <rect key={i} y={(i * 12) / 7} width="18" height={12 / 7} fill="#b22234" />
          ))}
          <rect width="7.6" height={(12 / 7) * 4} fill="#3c3b6e" />
        </>
      )}
    </svg>
  );
}
