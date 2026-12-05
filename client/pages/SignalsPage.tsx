import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type { LiveSyncReport, SignalRecord } from '../../src/shared/schemas';
import { CATEGORIES, CATEGORY_LABELS, SEVERITIES, type Category } from '../../src/shared/constants';
import { ApiError, api } from '../lib/api';
import { severityTone } from '../lib/badges';
import { formatDateTime, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, LoadingState } from '../components/ui';

interface SignalForm {
  kind: 'weather' | 'traffic' | 'news' | 'field';
  headline: string;
  body: string;
  area: string;
  category: Category | '';
  severity: 'critical' | 'high' | 'moderate' | 'low';
  observedAt: string;
  sourceName: string;
  sourceUrl: string;
}

function localDateTimeValue(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 16);
}

const EMPTY_FORM: SignalForm = {
  kind: 'field',
  headline: '',
  body: '',
  area: '',
  category: '',
  severity: 'moderate',
  observedAt: localDateTimeValue(),
  sourceName: '',
  sourceUrl: '',
};

export function SignalsPage(): ReactElement {
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [form, setForm] = useState<SignalForm>(EMPTY_FORM);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<LiveSyncReport | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const applySignals = useCallback((items: SignalRecord[]) => {
    setSignals(items);
    setState('ready');
  }, []);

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
      const report = await api.syncSignals();
      setSyncReport(report);
      applySignals((await api.signals()).items);
    } catch (cause) {
      setSyncError(cause instanceof Error ? cause.message : 'The live feeds could not be reached.');
    } finally {
      setSyncing(false);
    }
  };

  const update = <K extends keyof SignalForm>(key: K, value: SignalForm[K]): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    setFields({});
    setNotice(null);
    try {
      await api.createSignal({
        kind: form.kind,
        headline: form.headline.trim(),
        body: form.body.trim(),
        area: form.area.trim(),
        category: form.category || null,
        severity: form.severity,
        observedAt: new Date(form.observedAt).toISOString(),
        sourceName: form.sourceName.trim(),
        ...(form.sourceUrl.trim() ? { sourceUrl: form.sourceUrl.trim() } : {}),
      });
      setForm({ ...EMPTY_FORM, observedAt: localDateTimeValue() });
      setNotice('Signal recorded. New reports in this area will be corroborated against it.');
      applySignals((await api.signals()).items);
    } catch (cause) {
      if (cause instanceof ApiError) {
        setFormError(cause.message);
        setFields(cause.fields);
      } else {
        setFormError('The signal could not be saved.');
      }
    } finally {
      setBusy(false);
    }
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
            {signals.length > 0 ? (
              <ul className="signal-list">
                {signals.map((signal) => (
                  <li key={signal.id}>
                    <div className="signal-list__head">
                      <Badge tone={severityTone(signal.severity)}>
                        {titleCase(signal.kind)} · {titleCase(signal.severity)}
                      </Badge>
                      <time dateTime={signal.observedAt} className="muted">
                        {formatDateTime(signal.observedAt)}
                      </time>
                    </div>
                    <h3>{signal.headline}</h3>
                    <p>{signal.body}</p>
                    <p className="muted">
                      {signal.area} · {signal.sourceName}
                      {signal.category ? ` · ${CATEGORY_LABELS[signal.category]}` : ''}
                    </p>
                    {signal.sourceUrl ? (
                      <a href={signal.sourceUrl} rel="noopener noreferrer nofollow" target="_blank">
                        Source
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </div>

        <Card title="Add a signal" description="Use the wording of the issuing authority; do not editorialise.">
          <form onSubmit={(event) => void submit(event)} noValidate>
            {formError ? (
              <Alert tone="danger" title="Signal not saved">
                {formError}
              </Alert>
            ) : null}

            <div className="filter-grid filter-grid--two">
              <Field label="Signal type" htmlFor="signal-kind" required error={fields.kind}>
                <select
                  id="signal-kind"
                  value={form.kind}
                  onChange={(event) => update('kind', event.target.value as SignalForm['kind'])}
                >
                  <option value="weather">Weather</option>
                  <option value="traffic">Traffic</option>
                  <option value="news">News</option>
                  <option value="field">Field / partner</option>
                </select>
              </Field>

              <Field label="Severity" htmlFor="signal-severity" required error={fields.severity}>
                <select
                  id="signal-severity"
                  value={form.severity}
                  onChange={(event) => update('severity', event.target.value as SignalForm['severity'])}
                >
                  {SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {titleCase(severity)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Headline" htmlFor="signal-headline" required error={fields.headline}>
              <input
                id="signal-headline"
                value={form.headline}
                maxLength={160}
                required
                onChange={(event) => update('headline', event.target.value)}
              />
            </Field>

            <Field label="Detail" htmlFor="signal-body" hint="What exactly was observed or issued?" error={fields.body}>
              <textarea
                id="signal-body"
                rows={3}
                maxLength={1000}
                value={form.body}
                onChange={(event) => update('body', event.target.value)}
              />
            </Field>

            <Field
              label="Area"
              htmlFor="signal-area"
              hint="The place names a report would mention, e.g. “Adyar Chennai”."
              required
              error={fields.area}
            >
              <input
                id="signal-area"
                value={form.area}
                maxLength={120}
                required
                onChange={(event) => update('area', event.target.value)}
              />
            </Field>

            <Field label="Hazard category (optional)" htmlFor="signal-category" error={fields.category}>
              <select
                id="signal-category"
                value={form.category}
                onChange={(event) => update('category', event.target.value as Category | '')}
              >
                <option value="">Not specific</option>
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Observed at" htmlFor="signal-observed" required error={fields.observedAt}>
              <input
                id="signal-observed"
                type="datetime-local"
                value={form.observedAt}
                required
                onChange={(event) => update('observedAt', event.target.value)}
              />
            </Field>

            <Field label="Source name" htmlFor="signal-source" required error={fields.sourceName}>
              <input
                id="signal-source"
                value={form.sourceName}
                maxLength={80}
                required
                placeholder="e.g. Regional Meteorological Centre"
                onChange={(event) => update('sourceName', event.target.value)}
              />
            </Field>

            <Field label="Source URL (optional)" htmlFor="signal-url" error={fields.sourceUrl}>
              <input
                id="signal-url"
                type="url"
                value={form.sourceUrl}
                maxLength={500}
                placeholder="https://…"
                onChange={(event) => update('sourceUrl', event.target.value)}
              />
            </Field>

            <Button type="submit" variant="primary" busy={busy} className="btn--block">
              Save signal
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
