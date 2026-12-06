import type { ReactElement } from 'react';
import type { VerificationStatus } from '../../src/shared/constants';
import type { AssessmentCheck, PriorityFactor } from '../../src/shared/schemas';
import { OUTCOME_LABELS, outcomeTone } from '../lib/badges';
import { confidencePercent, verificationLabel } from '../lib/format';
import { FactorList } from './FactorList';
import { Badge } from './ui';

/**
 * Explains the verification result instead of showing a bare confidence number:
 * every check states what was tested, what was found and how it moved the score.
 */
export function AssessmentPanel({
  checks,
  confidence,
  status,
  factors,
}: {
  checks: AssessmentCheck[];
  confidence: number;
  status: VerificationStatus;
  factors: PriorityFactor[];
}): ReactElement {
  return (
    <div className="assessment">
      <div className="assessment__summary">
        <p>
          <strong>{confidencePercent(confidence)}</strong> evidence strength · {verificationLabel(status)}
        </p>
        <progress
          className="meter"
          max={100}
          value={Math.round(confidence * 100)}
          aria-label={`Evidence strength ${confidencePercent(confidence)}`}
        >
          {confidencePercent(confidence)}
        </progress>
      </div>

      <ul className="check-list">
        {checks.map((check) => (
          <li key={check.id}>
            <div className="check-list__head">
              <span className="check-list__label">{check.label}</span>
              <Badge tone={outcomeTone(check.outcome)}>{OUTCOME_LABELS[check.outcome]}</Badge>
            </div>
            <p className="check-list__detail">{check.detail}</p>
          </li>
        ))}
      </ul>

      {factors.length > 0 ? (
        <details className="disclosure">
          <summary>How the priority score was calculated</summary>
          <FactorList factors={factors} />
        </details>
      ) : null}
    </div>
  );
}
