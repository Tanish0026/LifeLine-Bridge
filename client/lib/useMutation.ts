import { useCallback, useRef, useState } from 'react';
import { describeError } from './useResource';

/**
 * The lifecycle every console mutation shares: one in-flight operation at a
 * time, a busy key so the right control spins, one error slot, one success
 * notice. It wraps `api` calls rather than replacing them, so CSRF headers,
 * session cookies and authorization stay exactly where they were.
 *
 * Duplicate submissions are rejected by a ref, not by state: two clicks in the
 * same tick both read the pre-update `busy` value, so the ref is what actually
 * prevents the second request.
 */
export interface Mutation {
  /** Key of the operation in flight, or null when idle. */
  busy: string | null;
  error: string;
  notice: string | null;
  run: (key: string, work: () => Promise<string | void>) => Promise<boolean>;
}

export function useMutation(fallbackMessage = 'The change could not be saved.'): Mutation {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (key: string, work: () => Promise<string | void>): Promise<boolean> => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setBusy(key);
      setError('');
      setNotice(null);
      try {
        const message = await work();
        if (message) setNotice(message);
        return true;
      } catch (cause) {
        setError(describeError(cause, fallbackMessage));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    },
    [fallbackMessage],
  );

  return { busy, error, notice, run };
}
