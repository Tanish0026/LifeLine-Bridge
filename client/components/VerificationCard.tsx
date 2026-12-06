import type { ReactElement } from 'react';
import type { IncidentDetail } from '../../src/shared/schemas';
import { formatDateTime } from '../lib/format';
import { AssessmentPanel } from './AssessmentPanel';
import { Badge, Button, Card, Field } from './ui';

/**
 * The verification card: the evidence panel, the signals it was checked against,
 * and the operator's own verification decision. Kept separate from the incident
 * page so the page can stay about orchestration rather than markup.
 */

export interface VerificationCardProps {
  incident: IncidentDetail;
  verifyNote: string;
  onVerifyNoteChange: (note: string) => void;
  onToggleVerification: () => void;
  onReanalyse: () => void;
  busy: boolean;
}

export function VerificationCard({
  incident,
  verifyNote,
  onVerifyNoteChange,
  onToggleVerification,
  onReanalyse,
  busy,
}: VerificationCardProps): ReactElement {
  const verified = incident.verificationStatus === 'operator_verified';

  return (
    <Card
      title="Verification"
      description="Each layer is independent. A contradiction is never averaged away."
      actions={
        <Button variant="ghost" onClick={onReanalyse} busy={busy}>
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
                    link.relation === 'conflicts' ? 'danger' : link.relation === 'corroborates' ? 'success' : 'neutral'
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
            onChange={(event) => onVerifyNoteChange(event.target.value)}
          />
        </Field>
        <Button variant={verified ? 'secondary' : 'primary'} onClick={onToggleVerification} busy={busy}>
          {verified ? 'Remove operator verification' : 'Mark operator verified'}
        </Button>
      </div>
    </Card>
  );
}
