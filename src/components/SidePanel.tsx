/**
 * The right-hand panel of a location's views (the listings' sources, the market's calculators): a column that
 * stays in view while the middle scrolls on wide screens (xl), a drawer over the page below that, closed with
 * its close button, the backdrop or Escape.
 */
import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function SidePanel({ label, open, onOpenChange, children }: {
  label: string;
  /** Whether the drawer is open (screens narrower than xl; the column always shows from xl). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && onOpenChange(false);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-black/40 xl:hidden" onClick={() => onOpenChange(false)} aria-hidden />}
      <aside
        aria-label={label}
        className={`side-panel fixed right-0 z-40 max-xl:inset-y-0 w-[340px] max-w-[90vw] overflow-y-auto overscroll-contain border-l border-line bg-surface transition-transform duration-200 xl:sticky xl:z-auto xl:w-[320px] xl:shrink-0 xl:translate-x-0 ${
          open ? 'translate-x-0 shadow-2xl' : 'translate-x-full max-xl:invisible'
        }`}
      >
        {children}
      </aside>
    </>
  );
}

/** The panel's title row, with a close button while it is a drawer. */
export function SidePanelHeader({ title, onClose, closeLabel }: { title: string; onClose?: () => void; closeLabel: string }) {
  return (
    <div className="flex items-center justify-between px-4 pt-4">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {onClose && <button type="button" className="icon-btn" aria-label={closeLabel} onClick={onClose}><X className="size-4" aria-hidden /></button>}
    </div>
  );
}
