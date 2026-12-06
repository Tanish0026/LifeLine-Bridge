import { useCallback, useEffect, useState } from 'react';

/**
 * Minimal hash router. A hash route keeps deep links working when the SPA is
 * served from any static path and avoids pulling in a routing dependency.
 */

/** The current route, treating an empty hash as the response queue. */
function readPath(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

/**
 * Navigate by hash. Assigning an identical hash would push a duplicate history
 * entry, so an unchanged destination is a no-op.
 */
export function navigateTo(path: string): void {
  if (window.location.hash === `#${path}`) return;
  window.location.hash = path;
}

export function useHashRoute(): { path: string; navigate: (next: string) => void } {
  const [path, setPath] = useState<string>(readPath);

  useEffect(() => {
    const onChange = (): void => {
      setPath(readPath());
      // Focus moves in App once the new route has rendered; scroll here so the
      // page never stays halfway down the previous report.
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: string) => navigateTo(next), []);

  return { path, navigate };
}
