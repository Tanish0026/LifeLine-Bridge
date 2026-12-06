import type { CheckOutcome, VerificationStatus } from '../../../shared/constants';
import type { AssessmentCheck } from '../../../shared/schemas';

const CHECK_WEIGHTS: Record<string, number> = {
  completeness: 0.3,
  signal_corroboration: 0.35,
  live_weather: 0.2,
  duplicate_scan: 0.15,
};

/**
 * Checks whose failure means an independent source contradicted the report.
 *
 * A failed completeness check is not a contradiction: it means the report is
 * missing facts (a photo with no description, a caller who did not know the
 * street), so the honest status is "unverified" — something to confirm — not
 * "conflicting" — something to disbelieve. Only counter-evidence can downgrade
 * a report, and today only signal corroboration carries it.
 */
const CONTRADICTION_CHECKS = new Set<string>(['signal_corroboration']);

/** Hazard types where live weather is meaningful evidence either way. */
export const WEATHER_SENSITIVE = new Set(['flood', 'fire', 'structural', 'traffic']);

export const ALL_CLEAR =
  /\b(no (?:flooding|fire|blockage|rain|water)|all clear|false alarm|normal conditions|not confirmed)\b/i;

function outcomeScore(outcome: CheckOutcome): number | null {
  switch (outcome) {
    case 'pass':
      return 1;
    case 'warn':
      return 0.5;
    case 'fail':
      return 0;
    default:
      return null;
  }
}

export function deriveStatus(checks: AssessmentCheck[], confidence: number): VerificationStatus {
  // A contradiction is never averaged away.
  if (checks.some((check) => check.outcome === 'fail' && CONTRADICTION_CHECKS.has(check.id))) {
    return 'conflicting';
  }

  // "Corroborated" must mean an *independent* source agreed: completeness of the
  // report or the absence of duplicates is not corroboration on its own.
  const independentSupport = checks.some(
    (check) => (check.id === 'signal_corroboration' || check.id === 'live_weather') && check.outcome === 'pass',
  );
  if (independentSupport && confidence >= 0.7) return 'corroborated';
  return 'unverified';
}

export function computeConfidence(checks: AssessmentCheck[]): number {
  let weighted = 0;
  let available = 0;
  for (const check of checks) {
    const score = outcomeScore(check.outcome);
    if (score === null) continue;
    const weight = CHECK_WEIGHTS[check.id] ?? 0.1;
    weighted += weight * score;
    available += weight;
  }
  if (available === 0) return 0;
  return Math.round((weighted / available) * 100) / 100;
}
