import type { ReactElement } from 'react';
import type { AssessmentCheck, PriorityFactor } from '../../src/shared/schemas';
import { OUTCOME_LABELS, outcomeTone } from '../lib/badges';
import { confidencePercent, verificationLabel } from '../lib/format';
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
  status: string;
  factors: PriorityFactor[];
}): ReactElement {
  return (
    <div className="assessment">
      <div className="assessment__summary">
        <p>
          <strong>{confidencePercent(confidence)}</strong> evidence strength ·{' '}
          {verificationLabel(status as Parameters<typeof verificationLabel>[0])}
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
          <ul className="factor-list">
            {factors.map((factor) => (
              <li key={factor.label}>
                <span>{factor.label}</span>
                <span className={factor.points >= 0 ? 'factor-list__positive' : 'factor-list__negative'}>
                  {factor.points >= 0 ? '+' : ''}
                  {factor.points}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
