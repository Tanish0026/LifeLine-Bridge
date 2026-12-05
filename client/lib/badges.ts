import type { PriorityBand, Severity, VerificationStatus } from '../../src/shared/constants';
import type { AssessmentCheck } from '../../src/shared/schemas';
import type { Tone } from '../components/ui';

/**
 * One mapping from domain state to badge meaning, shared by every page.
 *
 * Before this existed, the queue and the incident page disagreed about what an
 * `unverified` badge looked like (green on one, grey on the other), which makes
 * a colour that should signal "needs attention" mean nothing.
 */

export function bandTone(band: PriorityBand): Tone {
  return band === 'S1' ? 'critical' : band === 'S2' ? 'warning' : band === 'S3' ? 'info' : 'neutral';
}

export function verificationTone(status: VerificationStatus): Tone {
  if (status === 'corroborated' || status === 'operator_verified') return 'success';
  if (status === 'conflicting') return 'danger';
  return 'neutral';
}

export function severityTone(severity: Severity): Tone {
  return severity === 'critical'
    ? 'critical'
    : severity === 'high'
      ? 'warning'
      : severity === 'moderate'
        ? 'info'
        : 'neutral';
}

export const OUTCOME_LABELS: Record<AssessmentCheck['outcome'], string> = {
  pass: 'Supported',
  warn: 'Caution',
  fail: 'Contradicted',
  unavailable: 'Not available',
};

export function outcomeTone(outcome: AssessmentCheck['outcome']): Tone {
  switch (outcome) {
    case 'pass':
      return 'success';
    case 'warn':
      return 'warning';
    case 'fail':
      return 'danger';
    default:
      return 'neutral';
  }
}
