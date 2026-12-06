import type { AssessmentCheck, Extraction } from '../../../shared/schemas';
import { buildCompletenessCheck } from './completeness';
import { buildSignalCorroborationCheck } from './corroboration';
import type { Assessment, AssessmentDeps } from './deps';
import { buildDuplicateCheck } from './duplicate';
import { computeConfidence, deriveStatus } from './rules';
import { buildWeatherCheck } from './weather-check';

/**
 * Verification engine.
 *
 * The core claim of the product is "verified actions", so verification is
 * explicit, layered and explainable rather than a single opaque confidence
 * number:
 *   1. completeness of the report,
 *   2. corroboration by independent signals (weather/traffic/news/field),
 *   3. live weather at the reported coordinates,
 *   4. duplicate / contradictory report scan.
 * Every layer returns a check with a human-readable reason, and the derived
 * status never hides a contradiction.
 *
 * The three evidence lookups are independent, so they run concurrently: a slow
 * weather provider no longer adds its latency to the signal and duplicate scans.
 * Each check lives in its own module; this file only orders them.
 */
export async function assessReport(
  input: { extraction: Extraction; receivedAt: Date },
  deps: AssessmentDeps,
): Promise<Assessment> {
  const { extraction } = input;

  const [signal, weather, duplicate] = await Promise.all([
    buildSignalCorroborationCheck(extraction, deps),
    buildWeatherCheck(extraction, deps),
    buildDuplicateCheck(extraction, deps),
  ]);

  const checks: AssessmentCheck[] = [buildCompletenessCheck(extraction), signal.check, weather, duplicate];
  const confidence = computeConfidence(checks);
  return {
    checks,
    confidence,
    verificationStatus: deriveStatus(checks, confidence),
    signalLinks: signal.links,
  };
}

export type { Assessment, AssessmentDeps, SignalLinkInput } from './deps';
export { buildCompletenessCheck } from './completeness';
export { computeConfidence, deriveStatus } from './rules';
export { areasOverlap, areaTokens } from './text';
