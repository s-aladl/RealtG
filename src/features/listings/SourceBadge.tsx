import { sourceById } from '@/config/sources';

/** Coloured monogram identifying a source. Not an official logo. */
export function SourceBadge({ sourceId, size = 'md', showName = false }: { sourceId: string; size?: 'sm' | 'md'; showName?: boolean }) {
  const source = sourceById(sourceId);
  const name = source?.name ?? sourceId;
  const box = size === 'sm' ? 'size-5 text-[9.5px] rounded' : 'size-8 text-[12px] rounded-lg';
  return (
    <span className="inline-flex items-center gap-1.5" title={showName ? undefined : name}>
      <span
        className={`inline-flex shrink-0 items-center justify-center font-bold text-white ${box}`}
        style={{ background: source?.brandColor ?? 'var(--ink-3)' }}
        aria-hidden={showName}
        role={showName ? undefined : 'img'}
        aria-label={showName ? undefined : name}
      >
        {source?.monogram ?? '?'}
      </span>
      {showName && <span className="text-[12px] font-medium text-ink-2">{name}</span>}
    </span>
  );
}
