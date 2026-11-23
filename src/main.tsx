/** Entry point: opens the browser database, then renders the app. */
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { workspace } from '@/services/workspace/workspace';
import App from './App';
import './index.css';

const queryClient = new QueryClient({
  // Searches are explicit, so cached geography and statistics are reused rather than refetched.
  defaultOptions: { queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false } },
});

/** Loads saved data (IndexedDB) before showing the dashboard. */
function WorkspaceLoader({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<'loading' | 'ready' | { failed: string }>('loading');

  useEffect(() => {
    let cancelled = false;
    workspace.open()
      .then(() => { if (!cancelled) setPhase('ready'); })
      .catch((error: unknown) => { if (!cancelled) setPhase({ failed: error instanceof Error ? error.message : 'Saved data could not be loaded.' }); });
    return () => { cancelled = true; };
  }, []);

  if (phase === 'ready') return <>{children}</>;
  if (phase === 'loading') {
    return (
      <div className="flex h-dvh items-center justify-center text-ink-3" role="status">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        <span className="sr-only">Loading…</span>
      </div>
    );
  }
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <div className="card max-w-sm p-6 text-center" role="alert">
        <p className="text-sm text-ink-2">Saved data could not be loaded: {phase.failed}</p>
        <button type="button" className="btn btn-primary mt-4" onClick={() => window.location.reload()}>Try again</button>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <WorkspaceLoader>
        <App />
      </WorkspaceLoader>
    </QueryClientProvider>
  </StrictMode>,
);
