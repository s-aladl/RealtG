import { createContext, useContext, type ReactNode } from 'react';
import { CircleSlash, Inbox, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react';

/** Shared building blocks: empty, unavailable and error states, loading skeletons, and section headings. */
interface StateProps {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}

function StateBlock({ icon: Icon, tone, title, description, action }: StateProps & { icon: LucideIcon; tone: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className={`flex size-11 items-center justify-center rounded-full ${tone}`}>
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="max-w-md text-[13px] text-ink-2">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function EmptyState(props: StateProps) {
  return <StateBlock icon={Inbox} tone="bg-surface-2 text-ink-3" {...props} />;
}

/** For data the provider does not offer — distinct from an error or an empty result. */
export function UnavailableState(props: StateProps) {
  return <StateBlock icon={CircleSlash} tone="bg-info-soft text-info" {...props} />;
}

export function ErrorState({ onRetry, error, ...props }: Omit<StateProps, 'description' | 'action'> & { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong while loading this data.';
  return (
    <div role="alert">
      <StateBlock
        icon={TriangleAlert}
        tone="bg-warn-soft text-warn-ink"
        description={message}
        action={
          onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              <RefreshCw className="size-3.5" aria-hidden /> Try again
            </button>
          )
        }
        {...props}
      />
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

const HeadingLevel = createContext<2 | 3>(2);

/** Sections inside `children` get level-3 headings (e.g. inside a tab panel under a level-2 heading). */
export function NestedSections({ children }: { children: ReactNode }) {
  return <HeadingLevel.Provider value={3}>{children}</HeadingLevel.Provider>;
}

/** The heading level of the sections here: 2, or 3 inside `NestedSections`. */
export const useHeadingLevel = () => useContext(HeadingLevel);

/** Section wrapper with a consistent heading row. */
export function Section({ id, title, subtitle, actions, children }: { id: string; title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const level = useHeadingLevel();
  const Heading = level === 3 ? 'h3' : 'h2';
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <Heading id={`${id}-heading`} className={`${level === 3 ? 'text-[15px]' : 'text-[17px]'} font-semibold tracking-tight text-ink`}>
            {title}
          </Heading>
          {subtitle && <p className="mt-0.5 text-[12.5px] text-ink-3">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
