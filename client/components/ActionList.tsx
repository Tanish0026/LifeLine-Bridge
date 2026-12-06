import { useRef, useState, type ReactElement } from 'react';
import type { ActionRecord } from '../../src/shared/schemas';
import { formatDateTime, titleCase } from '../lib/format';
import { Badge, Button, Field } from './ui';

const STATUS_TONES: Record<ActionRecord['status'], 'neutral' | 'success' | 'warning' | 'danger'> = {
  proposed: 'warning',
  approved: 'success',
  blocked: 'danger',
  completed: 'neutral',
};

export interface ActionListProps {
  actions: ActionRecord[];
  onDecide: (actionId: string, decision: 'approved' | 'blocked', note: string) => Promise<void>;
  onComplete: (actionId: string) => Promise<void>;
}

/**
 * Every dispatch is a human decision. Blocking asks for a reason because that
 * reason is what later explains why an action was *not* taken.
 */
export function ActionList({ actions, onDecide, onComplete }: ActionListProps): ReactElement {
  const [blockingId, setBlockingId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second click in the same tick would otherwise run this handler twice and
  // its `finally` would clear the busy state while the first request is still in
  // flight, re-enabling the buttons mid-decision.
  const inFlight = useRef(false);

  const run = async (actionId: string, work: () => Promise<void>): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyId(actionId);
    setError(null);
    try {
      await work();
      setBlockingId(null);
      setNote('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The action could not be updated.');
    } finally {
      inFlight.current = false;
      setBusyId(null);
    }
  };

  if (actions.length === 0) {
    return <p className="muted">No actions have been proposed for this incident.</p>;
  }

  return (
    <div className="action-list">
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}

      <ol>
        {actions.map((action) => (
          <li key={action.id} className="action">
            <div className="action__head">
              <h3>{action.title}</h3>
              <Badge tone={STATUS_TONES[action.status]}>{titleCase(action.status)}</Badge>
            </div>
            <p>{action.detail}</p>
            <p className="action__meta">
              Owner: {action.ownerRole} · Timeframe: {action.timeframe}
              {action.decidedAt ? ` · Decided ${formatDateTime(action.decidedAt)} by ${action.decidedBy}` : ''}
              {action.completedAt ? ` · Completed ${formatDateTime(action.completedAt)}` : ''}
            </p>
            {action.decisionNote ? <p className="action__note">Decision note: {action.decisionNote}</p> : null}

            {action.status === 'proposed' ? (
              blockingId === action.id ? (
                <div className="action__block-form">
                  <Field
                    label="Reason for blocking"
                    htmlFor={`block-note-${action.id}`}
                    hint="Required for the audit trail."
                  >
                    <textarea
                      id={`block-note-${action.id}`}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      rows={2}
                      maxLength={500}
                    />
                  </Field>
                  <div className="button-row">
                    <Button
                      variant="danger"
                      busy={busyId === action.id}
                      disabled={note.trim().length < 3}
                      onClick={() => void run(action.id, () => onDecide(action.id, 'blocked', note.trim()))}
                    >
                      Confirm block
                    </Button>
                    <Button variant="ghost" onClick={() => setBlockingId(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="button-row">
                  <Button
                    variant="primary"
                    busy={busyId === action.id}
                    onClick={() => void run(action.id, () => onDecide(action.id, 'approved', ''))}
                  >
                    Approve action
                  </Button>
                  <Button variant="ghost" onClick={() => setBlockingId(action.id)}>
                    Block…
                  </Button>
                </div>
              )
            ) : null}

            {action.status === 'approved' ? (
              <div className="button-row">
                <Button
                  variant="secondary"
                  busy={busyId === action.id}
                  onClick={() => void run(action.id, () => onComplete(action.id))}
                >
                  Mark completed
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
