import { useEffect, useMemo, useState, type ReactElement } from 'react';

import {
  INCIDENT_STATUSES,
  PRIORITY_BANDS,
  CATEGORIES,
  CATEGORY_LABELS,
  STATUS_LABELS,
} from '../../src/shared/constants';
import { api } from '../lib/api';
import { formatCount } from '../lib/format';
import { useResource } from '../lib/useResource';
import { IncidentCard } from '../components/IncidentCard';
import { Alert, Button, Card, EmptyState, ErrorState, Field, LoadingState, Stat } from '../components/ui';

const PAGE_SIZE = 20;
const METRICS_KEY = 'queue-metrics';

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

  // The queue and the summary are two independent resources; each keeps its own
  // request key so a slow summary never delays the queue it decorates.
  const queue = useResource(
    (signal) => api.listIncidents(params, signal),
    requestKey,
    'The queue could not be loaded.',
  );
  // The summary is aborted with the page too: a stray response must not write
  // state after unmount.
  const metrics = useResource((signal) => api.metrics(signal), METRICS_KEY, 'Queue metrics could not be loaded.');

  // Debounce typing so the queue query runs once per pause, not per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loading = queue.loading;
  const error = queue.error;
  // A failed refresh replaces the rows with the error state, as before.
  const data = error ? null : queue.data;
  const summary = metrics.data;

  const reload = (): void => {
    queue.reload();
    metrics.reload();
  };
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

      {summary ? (
        <section aria-label="Queue summary" className="metrics-grid">
          <Stat
            label="Open incidents"
            value={formatCount(summary.openIncidents)}
            hint="New, acknowledged or dispatched"
          />
          <Stat label="Immediate (S1)" value={formatCount(summary.byBand.S1)} hint="Needs action within minutes" />
          <Stat
            label="Actions awaiting approval"
            value={formatCount(summary.pendingActions)}
            hint="Nothing is dispatched automatically"
          />
          <Stat
            label="Corroborated share"
            value={`${Math.round(summary.verifiedShare * 100)}%`}
            hint={`${formatCount(summary.activeSignals)} signals in the last 24 h`}
          />
        </section>
      ) : null}

      {summary && !summary.engine.geminiConfigured ? (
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
