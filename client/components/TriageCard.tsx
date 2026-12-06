import { useEffect, useRef, useState, type ReactElement } from 'react';
import { INCIDENT_STATUSES, STATUS_LABELS, type IncidentStatus } from '../../src/shared/constants';
import { Alert, Button, Card, Field } from './ui';

/** Closing an incident removes it from the active queue, so it asks first. */
const CONFIRM_STATUSES: IncidentStatus[] = ['resolved', 'duplicate'];

export interface TriageCardProps {
  status: IncidentStatus;
  busy: boolean;
  onApply: (next: IncidentStatus) => Promise<void>;
}

export function TriageCard({ status, busy, onApply }: TriageCardProps): ReactElement {
  // The pending choice is an override, not a copy: when it is cleared the
  // control reads the stored status again, so no effect has to sync the two.
  const [pending, setPending] = useState<IncidentStatus | null>(null);
  const choice = pending ?? status;
  const confirmRef = useRef<HTMLButtonElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  const requiresConfirmation = CONFIRM_STATUSES.includes(choice) && choice !== status;

  // A keyboard user should not have to hunt for the confirmation they just
  // triggered: focus moves to the destructive button, then back on cancel.
  useEffect(() => {
    if (requiresConfirmation) confirmRef.current?.focus();
  }, [requiresConfirmation]);

  const cancel = (): void => {
    setPending(null);
    selectRef.current?.focus();
  };

  const apply = async (): Promise<void> => {
    await onApply(choice);
    setPending(null);
  };

  return (
    <Card title="Triage">
      <div className="stack-sm">
        <Field label="Incident status" htmlFor="status-select">
          <select
            id="status-select"
            ref={selectRef}
            value={choice}
            onChange={(event) => setPending(event.target.value as IncidentStatus)}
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
            Marking this incident as <strong>{STATUS_LABELS[choice]}</strong> closes it from the active queue.
            <div className="button-row">
              <Button ref={confirmRef} variant="danger" busy={busy} onClick={() => void apply()}>
                Confirm {STATUS_LABELS[choice].toLowerCase()}
              </Button>
              <Button variant="ghost" onClick={cancel}>
                Cancel
              </Button>
            </div>
          </Alert>
        ) : (
          <Button variant="secondary" busy={busy} disabled={choice === status} onClick={() => void apply()}>
            Update status
          </Button>
        )}
      </div>
    </Card>
  );
}
