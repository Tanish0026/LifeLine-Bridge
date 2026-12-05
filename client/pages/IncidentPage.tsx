import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { AuditEntry, IncidentDetail } from '../../src/shared/schemas';
import { INCIDENT_STATUSES, STATUS_LABELS, type IncidentStatus } from '../../src/shared/constants';
import { api } from '../lib/api';
import { bandTone, verificationTone } from '../lib/badges';
import { bandLabel, categoryLabel, confidencePercent, formatDateTime, verificationLabel } from '../lib/format';
import { ActionList } from '../components/ActionList';
import { AssessmentPanel } from '../components/AssessmentPanel';
import { AuditTrail } from '../components/AuditTrail';
import { IncidentFactsCard } from '../components/IncidentFactsCard';
import { Alert, Badge, Button, Card, ErrorState, Field, LoadingState } from '../components/ui';

const CONFIRM_STATUSES: IncidentStatus[] = ['resolved', 'duplicate'];

interface IncidentBundle {
  incident: IncidentDetail;
  audit: AuditEntry[];
}

async function fetchIncidentBundle(id: string, signal?: AbortSignal): Promise<IncidentBundle> {
  const [incidentResult, auditResult] = await Promise.all([api.getIncident(id, signal), api.audit(id)]);
  return { incident: incidentResult.incident, audit: auditResult.items };
}

export function IncidentPage({ id }: { id: string }): ReactElement {
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusChoice, setStatusChoice] = useState<IncidentStatus | ''>('');
  const [verifyNote, setVerifyNote] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const applyBundle = useCallback((bundle: IncidentBundle) => {
    setIncident(bundle.incident);
    setAudit(bundle.audit);
    setStatusChoice(bundle.incident.status);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchIncidentBundle(id, controller.signal)
      .then((bundle) => {
        if (active) applyBundle(bundle);
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'The incident could not be loaded.');
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [id, applyBundle, reloadKey]);

  const refresh = async (): Promise<void> => {
    applyBundle(await fetchIncidentBundle(id));
  };

  // Action decisions are persisted by the server; the page must reload them, or
  // the card keeps showing "Proposed" after a successful approval.
  const refreshAfterAction = async (message: string): Promise<void> => {
    setNotice(message);
    try {
      await refresh();
    } catch {
      setError('The decision was saved, but the latest state could not be loaded. Reload the page.');
    }
  };

  const withBusy = async (key: string, work: () => Promise<void>): Promise<void> => {
    setBusy(key);
    setError('');
    setNotice(null);
    try {
      await work();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The change could not be saved.');
    } finally {
      setBusy(null);
    }
  };

  const applyStatus = (next: IncidentStatus): Promise<void> =>
    withBusy('status', async () => {
      await api.updateStatus(id, next);
      setNotice(`Status updated to ${STATUS_LABELS[next]}.`);
    });

  const reanalyse = (): Promise<void> =>
    withBusy('reanalyse', async () => {
      const result = await api.reanalyse(id);
      setIncident(result.incident);
      setNotice('Verification re-run with the latest signals and live weather.');
    });

  const toggleVerification = (): Promise<void> =>
    withBusy('verify', async () => {
      if (!incident) return;
      const nowVerified = incident.verificationStatus !== 'operator_verified';
      await api.verify(id, nowVerified, verifyNote.trim());
      setVerifyNote('');
      setNotice(
        nowVerified
          ? 'Marked as operator verified. This decision is recorded in the audit trail.'
          : 'Operator verification removed; the incident returns to system-derived evidence.',
      );
    });

  if (!incident && !error) return <LoadingState label="Loading the incident…" />;
  if (!incident) {
    return (
      <ErrorState
        message={error || 'Incident not found.'}
        onRetry={() => {
          setError('');
          setReloadKey((key) => key + 1);
        }}
      />
    );
  }

  const requiresConfirmation =
    statusChoice !== '' && CONFIRM_STATUSES.includes(statusChoice) && statusChoice !== incident.status;

  return (
    <div className="stack">
      <nav aria-label="Breadcrumb" className="breadcrumb">
        <a href="#/incidents">Response queue</a>
        <span aria-hidden="true"> / </span>
        <span aria-current="page">Incident detail</span>
      </nav>

      {notice ? (
        <Alert tone="success" title="Saved">
          {notice}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="danger" title="That did not work">
          {error}
        </Alert>
      ) : null}

      <header className="incident-header">
        <div>
          <div className="badge-row">
            <Badge tone={bandTone(incident.priorityBand)}>{bandLabel(incident.priorityBand)}</Badge>
            <Badge tone="neutral">{categoryLabel(incident.category)}</Badge>
            <Badge tone={verificationTone(incident.verificationStatus)}>
              {verificationLabel(incident.verificationStatus)}
            </Badge>
            <Badge tone="neutral">{STATUS_LABELS[incident.status]}</Badge>
          </div>
          <h1>{incident.title}</h1>
          <p className="page-heading__lede">{incident.summary}</p>
          <p className="muted">
            Received {formatDateTime(incident.createdAt)} · {incident.sourceType} report · language{' '}
            {incident.language.toUpperCase()} · priority score {incident.priorityScore}/100
          </p>
        </div>
        <div className="page-heading__actions">
          <Button variant="secondary" onClick={() => void reanalyse()} busy={busy === 'reanalyse'}>
            Re-verify with live signals
          </Button>
        </div>
      </header>

      <div className="incident-columns">
        <div className="stack">
          <IncidentFactsCard incident={incident} />

          <Card
            title="Verification"
            description="Each layer is independent. A contradiction is never averaged away."
            actions={
              <Button variant="ghost" onClick={() => void reanalyse()} busy={busy === 'reanalyse'}>
                Re-run
              </Button>
            }
          >
            <AssessmentPanel
              checks={incident.checks}
              confidence={incident.confidence}
              status={incident.verificationStatus}
              factors={incident.priorityFactors}
            />

            {incident.signalLinks.length > 0 ? (
              <div className="signal-links">
                <h3>Linked signals</h3>
                <ul>
                  {incident.signalLinks.map((link) => (
                    <li key={link.signalId}>
                      <Badge
                        tone={
                          link.relation === 'conflicts'
                            ? 'danger'
                            : link.relation === 'corroborates'
                              ? 'success'
                              : 'neutral'
                        }
                      >
                        {link.relation}
                      </Badge>
                      <span>{link.headline}</span>
                      <span className="muted">
                        {link.sourceName} · {formatDateTime(link.observedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="verify-box">
              <Field
                label="Verification note (optional)"
                htmlFor="verify-note"
                hint="Recorded with the decision, e.g. “Called the ward officer, water is waist-deep.”"
              >
                <input
                  id="verify-note"
                  value={verifyNote}
                  maxLength={500}
                  onChange={(event) => setVerifyNote(event.target.value)}
                />
              </Field>
              <Button
                variant={incident.verificationStatus === 'operator_verified' ? 'secondary' : 'primary'}
                onClick={() => void toggleVerification()}
                busy={busy === 'verify'}
              >
                {incident.verificationStatus === 'operator_verified'
                  ? 'Remove operator verification'
                  : 'Mark operator verified'}
              </Button>
            </div>
          </Card>

          <Card
            title="Response actions"
            description="Proposed by a deterministic playbook. Approving an action moves the incident to dispatched."
          >
            <ActionList
              actions={incident.actions}
              onDecide={async (actionId, decision, note) => {
                await api.decideAction(id, actionId, decision, note);
                await refreshAfterAction(`Action ${decision}.`);
              }}
              onComplete={async (actionId) => {
                await api.completeAction(id, actionId);
                await refreshAfterAction('Action marked completed.');
              }}
            />
          </Card>
        </div>

        <div className="stack">
          <Card title="Triage">
            <div className="stack-sm">
              <Field label="Incident status" htmlFor="status-select">
                <select
                  id="status-select"
                  value={statusChoice}
                  onChange={(event) => setStatusChoice(event.target.value as IncidentStatus)}
                >
                  {INCIDENT_STATUSES.map((option) => (
                    <option key={option} value={option}>
                      {STATUS_LABELS[option]}
                    </option>
                  ))}
                </select>
              </Field>

              {requiresConfirmation ? (
                <Alert tone="warning" title="Confirm status change">
                  Marking this incident as <strong>{statusChoice}</strong> closes it from the active queue.
                  <div className="button-row">
                    <Button variant="danger" busy={busy === 'status'} onClick={() => void applyStatus(statusChoice)}>
                      Confirm {statusChoice}
                    </Button>
                    <Button variant="ghost" onClick={() => setStatusChoice(incident.status)}>
                      Cancel
                    </Button>
                  </div>
                </Alert>
              ) : (
                <Button
                  variant="secondary"
                  busy={busy === 'status'}
                  disabled={statusChoice === '' || statusChoice === incident.status}
                  onClick={() => void applyStatus(statusChoice || incident.status)}
                >
                  Update status
                </Button>
              )}
            </div>
          </Card>

          <Card title="Priority" description="Why this report sits where it does.">
            <p className="priority-summary">
              <strong>{incident.priorityScore}</strong> / 100 · {bandLabel(incident.priorityBand)}
            </p>
            <p className="muted">Evidence strength {confidencePercent(incident.confidence)}</p>
            <ul className="factor-list">
              {incident.priorityFactors.map((factor) => (
                <li key={factor.label}>
                  <span>{factor.label}</span>
                  <span className={factor.points >= 0 ? 'factor-list__positive' : 'factor-list__negative'}>
                    {factor.points >= 0 ? '+' : ''}
                    {factor.points}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <AuditTrail entries={audit} />
        </div>
      </div>
    </div>
  );
}
