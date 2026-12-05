import { useCallback, useEffect, useState } from 'react';

/**
 * Minimal hash router. A hash route keeps deep links working when the SPA is
 * served from any static path and avoids pulling in a routing dependency.
 */
export function useHashRoute(): { path: string; navigate: (next: string) => void } {
  const read = (): string => window.location.hash.replace(/^#/, '') || '/';
  const [path, setPath] = useState<string>(read);

  useEffect(() => {
    const onChange = (): void => {
      setPath(read());
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      // Focus moves in App once the new route has rendered; scroll here so the
      // page never stays halfway down the previous report.
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: string) => {
    if (window.location.hash === `#${next}`) return;
    window.location.hash = next;
  }, []);

  return { path, navigate };
}

export function navigateTo(path: string): void {
  window.location.hash = path;
}
