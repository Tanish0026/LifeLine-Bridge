import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import type { IncidentPage, MetricsResponse } from '../../src/shared/schemas';
import {
  INCIDENT_STATUSES,
  PRIORITY_BANDS,
  CATEGORIES,
  CATEGORY_LABELS,
  STATUS_LABELS,
} from '../../src/shared/constants';
import { api } from '../lib/api';
import { formatCount } from '../lib/format';
import { IncidentCard } from '../components/IncidentCard';
import { Alert, Button, Card, EmptyState, ErrorState, Field, LoadingState, Stat } from '../components/ui';

const PAGE_SIZE = 20;

export function DashboardPage(): ReactElement {
  const [band, setBand] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const params = useMemo(() => {
    const query = new URLSearchParams();
    query.set('page', String(page));
    query.set('pageSize', String(PAGE_SIZE));
    if (band) query.set('band', band);
    if (status) query.set('status', status);
    if (category) query.set('category', category);
    if (search) query.set('search', search);
    return query;
  }, [band, status, category, search, page]);
  const requestKey = params.toString();

  // Loading is derived from the request key rather than toggled inside the
  // effect, which avoids a second render pass and stale result flashes.
  const [result, setResult] = useState<{ key: string; page: IncidentPage } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Debounce typing so the queue query runs once per pause, not per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    api
      .listIncidents(params, controller.signal)
      .then((pageResult) => {
        if (active) setResult({ key: requestKey, page: pageResult });
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setFailure({
          key: requestKey,
          message: cause instanceof Error ? cause.message : 'The queue could not be loaded.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [params, requestKey, reloadKey]);

  useEffect(() => {
    let active = true;
    api
      .metrics()
      .then((value) => {
        if (active) setMetrics(value);
      })
      .catch(() => {
        /* Metrics are supplementary; the queue error state already covers outages. */
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const loading = result?.key !== requestKey;
  const error = failure?.key === requestKey ? failure.message : '';
  const data = !loading && !error ? (result?.page ?? null) : null;

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  const filtersActive = useMemo(() => Boolean(band || status || category || search), [band, status, category, search]);

  const resetFilters = (): void => {
    setBand('');
    setStatus('');
    setCategory('');
    setSearchInput('');
    setSearch('');
    setPage(1);
  };

  return (
    <div className="stack">
      <header className="page-heading">
        <div>
          <p className="eyebrow">Response queue</p>
          <h1>Reports ranked by confirmed risk</h1>
          <p className="page-heading__lede">
            Ordered by the transparent priority score, not by arrival time. Open a report to review its evidence and
            approve or block the proposed actions.
          </p>
        </div>
        <div className="page-heading__actions">
          <a className="btn btn--primary" href="#/report">
            New report
          </a>
        </div>
      </header>

      {metrics ? (
        <section aria-label="Queue summary" className="metrics-grid">
          <Stat
            label="Open incidents"
            value={formatCount(metrics.openIncidents)}
            hint="New, acknowledged or dispatched"
          />
          <Stat label="Immediate (S1)" value={formatCount(metrics.byBand.S1)} hint="Needs action within minutes" />
          <Stat
            label="Actions awaiting approval"
            value={formatCount(metrics.pendingActions)}
            hint="Nothing is dispatched automatically"
          />
          <Stat
            label="Corroborated share"
            value={`${Math.round(metrics.verifiedShare * 100)}%`}
            hint={`${formatCount(metrics.activeSignals)} signals in the last 24 h`}
          />
        </section>
      ) : null}

      {metrics && !metrics.engine.geminiConfigured ? (
        <Alert tone="warning" title="Rule-based extraction is active">
          No <code>GEMINI_API_KEY</code> is configured, so reports are parsed by the deterministic offline extractor and
          each incident is labelled accordingly. Add a key to enable Gemini extraction; the verification and priority
          logic is identical either way.
        </Alert>
      ) : null}

      <Card title="Filters" description="Filters combine with AND. Results are paginated.">
        <div className="filter-grid">
          <Field label="Priority band" htmlFor="filter-band">
            <select
              id="filter-band"
              value={band}
              onChange={(event) => {
                setBand(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All bands</option>
              {PRIORITY_BANDS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Status" htmlFor="filter-status">
            <select
              id="filter-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {INCIDENT_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {STATUS_LABELS[option]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Hazard category" htmlFor="filter-category">
            <select
              id="filter-category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All categories</option>
              {CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {CATEGORY_LABELS[option]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Search" htmlFor="filter-search" hint="Matches the title or location.">
            <input
              id="filter-search"
              type="search"
              value={searchInput}
              maxLength={120}
              placeholder="e.g. Adyar"
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </Field>
        </div>

        <div className="filter-actions">
          <Button variant="ghost" onClick={resetFilters} disabled={!filtersActive}>
            Clear filters
          </Button>
          <Button variant="secondary" onClick={reload} busy={loading}>
            Refresh queue
          </Button>
        </div>
      </Card>

      {loading ? <LoadingState label="Loading the response queue…" /> : null}
      {!loading && error ? <ErrorState message={error} onRetry={reload} /> : null}

      {data ? (
        <section aria-label="Incidents" className="stack">
          <p className="muted" aria-live="polite">
            {data.total === 0
              ? 'No reports match these filters.'
              : `Showing ${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)} of ${formatCount(data.total)} reports`}
          </p>

          {data.items.length === 0 ? (
            <EmptyState
              title="Nothing in the queue"
              description="No reports match the current filters. Try clearing them, or submit a test report to see the pipeline."
              action={
                <a className="btn btn--secondary" href="#/report">
                  Open report intake
                </a>
              }
            />
          ) : (
            <ul className="incident-list">
              {data.items.map((incident) => (
                <IncidentCard key={incident.id} incident={incident} />
              ))}
            </ul>
          )}

          {data.totalPages > 1 ? (
            <nav className="pagination" aria-label="Pagination">
              {/* aria-disabled rather than disabled: a disabled control loses
                  focus, stranding keyboard users after a page change. */}
              <Button
                variant="secondary"
                aria-disabled={data.page <= 1}
                onClick={() => {
                  if (data.page > 1) setPage((current) => Math.max(1, current - 1));
                }}
              >
                Previous page
              </Button>
              <p>
                Page {data.page} of {data.totalPages}
              </p>
              <Button
                variant="secondary"
                aria-disabled={data.page >= data.totalPages}
                onClick={() => {
                  if (data.page < data.totalPages) setPage((current) => Math.min(data.totalPages, current + 1));
                }}
              >
                Next page
              </Button>
            </nav>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
