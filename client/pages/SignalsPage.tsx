import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { LiveSyncReport, SignalRecord } from '../../src/shared/schemas';
import { api } from '../lib/api';
import { Alert, Button, Card, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { SignalForm } from '../components/SignalForm';
import { SignalList } from '../components/SignalList';

export function SignalsPage(): ReactElement {
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<LiveSyncReport | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const applySignals = useCallback((items: SignalRecord[]) => {
    setSignals(items);
    setState('ready');
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    applySignals((await api.signals()).items);
  }, [applySignals]);

  useEffect(() => {
    let active = true;
    api
      .signals()
      .then((result) => {
        if (active) applySignals(result.items);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Signals could not be loaded.');
        setState('error');
      });
    return () => {
      active = false;
    };
  }, [applySignals, reloadKey]);

  const pullLiveFeeds = async (): Promise<void> => {
    setSyncing(true);
    setSyncError(null);
    setSyncReport(null);
    try {
      setSyncReport(await api.syncSignals());
      await reload();
    } catch (cause) {
      setSyncError(cause instanceof Error ? cause.message : 'The live feeds could not be reached.');
    } finally {
      setSyncing(false);
    }
  };

  const onSignalSaved = async (): Promise<void> => {
    setNotice('Signal recorded. New reports in this area will be corroborated against it.');
    await reload();
  };

  return (
    <div className="stack">
      <header className="page-heading">
        <div>
          <p className="eyebrow">Independent signals</p>
          <h1>Weather, traffic, news and field reports</h1>
          <p className="page-heading__lede">
            Verification is only as good as its independent sources. Signals added here are matched by area and time
            window when a new report arrives, and can corroborate or contradict it.
          </p>
        </div>
        <div className="page-heading__actions">
          <Button variant="secondary" busy={syncing} onClick={() => void pullLiveFeeds()}>
            Pull live feeds
          </Button>
        </div>
      </header>

      {notice ? (
        <Alert tone="success" title="Saved">
          {notice}
        </Alert>
      ) : null}

      {syncError ? (
        <Alert tone="danger" title="Live feeds not reachable">
          {syncError} Operators can still add a signal manually below.
        </Alert>
      ) : null}

      {syncReport ? (
        <Alert
          tone={syncReport.inserted > 0 ? 'success' : 'info'}
          title={syncReport.enabled ? 'Live feeds checked' : 'Live feeds are disabled'}
        >
          {syncReport.enabled ? (
            <>
              <p>
                {syncReport.inserted === 0
                  ? 'No new alerts since the last check.'
                  : `${syncReport.inserted} new signal${syncReport.inserted === 1 ? '' : 's'} recorded.`}
              </p>
              <ul>
                {syncReport.sources.map((source) => (
                  <li key={source.id}>
                    {source.label}: {source.fetched} read, {source.inserted} new
                    {source.error ? ` — unavailable (${source.error})` : ''}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>
              Set <code>LIVE_SIGNALS_ENABLED=true</code> to ingest GDACS alerts and Transport for London disruptions.
            </p>
          )}
        </Alert>
      ) : null}

      <div className="incident-columns incident-columns--wide">
        <div className="stack">
          <Card title="Recent signals" description="Newest first, last 50 entries.">
            {state === 'loading' ? <LoadingState label="Loading signals…" /> : null}
            {state === 'error' ? <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} /> : null}
            {state === 'ready' && signals.length === 0 ? (
              <EmptyState
                title="No signals yet"
                description="Add a weather alert, traffic closure or partner update so incoming reports can be corroborated."
              />
            ) : null}
            {signals.length > 0 ? <SignalList signals={signals} /> : null}
          </Card>
        </div>

        <Card title="Add a signal" description="Use the wording of the issuing authority; do not editorialise.">
          <SignalForm onSaved={onSignalSaved} />
        </Card>
      </div>
    </div>
  );
}
