import { useSyncExternalStore } from 'react';

type Theme = 'light' | 'dark';
const STORAGE_KEY = 'realtg.theme';

// The initial class is set by the inline script in index.html before first paint.
let current: Theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
const listeners = new Set<() => void>();

function setTheme(next: Theme) {
  current = next;
  document.documentElement.classList.toggle('dark', next === 'dark');
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage unavailable — the theme still applies for this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shared theme state — every component sees the same value. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current);
  return { theme, toggle: () => setTheme(current === 'dark' ? 'light' : 'dark') };
}
