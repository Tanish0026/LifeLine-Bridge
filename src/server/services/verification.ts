import {
  DUPLICATE_WINDOW_HOURS,
  SIGNAL_CORROBORATION_WINDOW_HOURS,
  type CheckOutcome,
  type Severity,
  type SignalRelation,
  type VerificationStatus,
} from '../../shared/constants';
import type { AssessmentCheck, Extraction } from '../../shared/schemas';
import type { IncidentRepository } from '../db/incidents.repository';
import type { SignalRepository } from '../db/signals.repository';
import { RAIN_CODES, THUNDERSTORM_CODES, type WeatherChecker } from './weather';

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
 */

export interface AssessmentDeps {
  signals: SignalRepository;
  incidents: IncidentRepository;
  weather: WeatherChecker;
  weatherEnabled: boolean;
  now: () => Date;
}

export interface SignalLinkInput {
  signalId: string;
  relation: SignalRelation;
  note: string;
}

export interface Assessment {
  checks: AssessmentCheck[];
  verificationStatus: VerificationStatus;
  confidence: number;
  signalLinks: SignalLinkInput[];
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'near',
  'at',
  'in',
  'on',
  'of',
  'to',
  'for',
  'from',
  'with',
  'road',
  'street',
  'area',
  'city',
  'district',
  'village',
  'town',
  'block',
  'main',
  'new',
  'old',
  'our',
  'my',
  'we',
  'is',
  'are',
]);

export function areaTokens(value: string): string[] {
  return (
    value
      .toLowerCase()
      // Unicode-aware: keeps letters and digits in any script, drops punctuation.
      .replace(/[^\p{L}\p{N} ]+/gu, ' ')
      .split(/\s+/)
      .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
  );
}

/** Cheap token overlap; deliberately conservative so it does not over-corroborate. */
export function areasOverlap(left: string, right: string): boolean {
  const rightTokens = new Set(areaTokens(right));
  return areaTokens(left).some((token) => rightTokens.has(token));
}

/** ISO timestamp `hours` before the current clock reading. */
function hoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
}

/** The location text the signal and duplicate scans match on. */
function areaTextFor(extraction: Extraction): string {
  return `${extraction.location.text} ${extraction.location.region ?? ''}`.trim();
}

const SEVERITY_ORDER: Severity[] = ['low', 'moderate', 'high', 'critical'];

function severityDistance(a: Severity, b: Severity): number {
  return Math.abs(SEVERITY_ORDER.indexOf(a) - SEVERITY_ORDER.indexOf(b));
}

const WEATHER_SENSITIVE = new Set(['flood', 'fire', 'structural', 'traffic']);

const ALL_CLEAR =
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

export function buildCompletenessCheck(extraction: Extraction): AssessmentCheck {
  const missing: string[] = [];
  if (extraction.location.text === 'Location not specified') missing.push('location');
  if (extraction.peopleAffected === null) missing.push('number of people');
  if (extraction.needs.length === 0) missing.push('stated need');

  const present = 3 - missing.length;
  const outcome: CheckOutcome = present === 3 ? 'pass' : present === 2 ? 'warn' : 'fail';
  return {
    id: 'completeness',
    label: 'Report completeness',
    outcome,
    detail:
      missing.length === 0
        ? 'Location, people affected and a concrete need were all stated.'
        : `${present} of 3 key facts present. Dispatcher must confirm: ${missing.join(', ')}.`,
  };
}

interface SignalAssessment {
  check: AssessmentCheck;
  links: SignalLinkInput[];
}

async function buildSignalCorroborationCheck(extraction: Extraction, deps: AssessmentDeps): Promise<SignalAssessment> {
  const sinceSignals = hoursAgo(deps.now(), SIGNAL_CORROBORATION_WINDOW_HOURS);
  const areaText = areaTextFor(extraction);
  const relatedSignals = (await deps.signals.listRecent(sinceSignals, 100)).filter(
    (signal) => areasOverlap(signal.area, areaText) || areasOverlap(signal.headline, areaText),
  );

  const links: SignalLinkInput[] = [];
  let outcome: CheckOutcome = 'unavailable';
  let detail = 'No independent signal covers this location yet.';

  if (relatedSignals.length > 0) {
    const conflictingSignals = relatedSignals.filter(
      (signal) => ALL_CLEAR.test(signal.body) && (signal.category === extraction.category || signal.category === null),
    );

    const corroborating = relatedSignals.filter(
      (signal) =>
        !conflictingSignals.includes(signal) &&
        (signal.category === extraction.category ||
          (signal.kind === 'weather' && WEATHER_SENSITIVE.has(extraction.category)) ||
          (signal.category === null && signal.severity === 'critical')),
    );

    for (const signal of relatedSignals) {
      const relation: SignalRelation = conflictingSignals.includes(signal)
        ? 'conflicts'
        : corroborating.includes(signal)
          ? 'corroborates'
          : 'context';
      links.push({
        signalId: signal.id,
        relation,
        note:
          relation === 'corroborates'
            ? `${signal.sourceName} reports ${signal.category ?? signal.kind} at the same area.`
            : relation === 'conflicts'
              ? `${signal.sourceName} indicates no active incident at this area.`
              : `Related ${signal.kind} signal in the same area.`,
      });
    }

    if (conflictingSignals.length > 0) {
      outcome = 'fail';
      detail = `${conflictingSignals.length} signal(s) contradict this report: ${conflictingSignals
        .map((signal) => `"${signal.headline}" (${signal.sourceName})`)
        .join('; ')}.`;
    } else if (corroborating.length > 0) {
      outcome = 'pass';
      detail = `${corroborating.length} independent signal(s) corroborate: ${corroborating
        .map((signal) => `${signal.sourceName} — ${signal.headline}`)
        .join('; ')}.`;
    } else {
      outcome = 'warn';
      detail = `${relatedSignals.length} related signal(s) found but none confirms this category.`;
    }
  }

  return {
    check: { id: 'signal_corroboration', label: 'Independent corroboration', outcome, detail },
    links,
  };
}

async function buildDuplicateCheck(extraction: Extraction, deps: AssessmentDeps): Promise<AssessmentCheck> {
  const base = { id: 'duplicate_scan', label: 'Duplicate / contradiction scan' };

  if (extraction.location.text === 'Location not specified') {
    return { ...base, outcome: 'unavailable', detail: 'Cannot compare reports without a location.' };
  }

  const sinceDuplicates = hoursAgo(deps.now(), DUPLICATE_WINDOW_HOURS);
  const areaText = areaTextFor(extraction);
  const recent = (await deps.incidents.findRecentByCategory(extraction.category, sinceDuplicates)).filter((row) =>
    areasOverlap(`${row.location_text} ${row.region ?? ''}`, areaText),
  );

  if (recent.length === 0) {
    return {
      ...base,
      outcome: 'pass',
      detail: 'No other report for this hazard in the last 6 hours.',
    };
  }

  const largestGap = recent.reduce((max, row) => Math.max(max, severityDistance(row.severity, extraction.severity)), 0);
  // A severity gap between two reports of the same event is uncertainty about
  // scale, not a contradiction: it warns a coordinator instead of downgrading
  // the incident. Only an explicit contradicting signal fails this check.
  return {
    ...base,
    outcome: 'warn',
    detail:
      largestGap >= 2
        ? `${recent.length} nearby report(s) of the same category report a very different severity — reconcile the scale before dispatch.`
        : `${recent.length} nearby report(s) of the same category within 6 hours — possible duplicate.`,
  };
}

export async function assessReport(
  input: { extraction: Extraction; receivedAt: Date },
  deps: AssessmentDeps,
): Promise<Assessment> {
  const { extraction } = input;

  // Independent evidence: run the three providers concurrently instead of
  // paying weather latency after two database round trips.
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

async function buildWeatherCheck(extraction: Extraction, deps: AssessmentDeps): Promise<AssessmentCheck> {
  const base = { id: 'live_weather', label: 'Live weather corroboration' };

  if (!WEATHER_SENSITIVE.has(extraction.category)) {
    return { ...base, outcome: 'unavailable', detail: 'Not applicable for this hazard type.' };
  }
  if (!deps.weatherEnabled) {
    return { ...base, outcome: 'unavailable', detail: 'Live weather checks are disabled in configuration.' };
  }
  const { latitude, longitude } = extraction.location;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return { ...base, outcome: 'unavailable', detail: 'No coordinates for this report; add a known location.' };
  }

  const snapshot = await deps.weather.current(latitude, longitude);
  if (!snapshot) {
    return { ...base, outcome: 'unavailable', detail: 'Weather service did not respond; no corroboration derived.' };
  }

  const rainy = RAIN_CODES.has(snapshot.weatherCode) || snapshot.precipitationMm > 0.2;
  const storm = THUNDERSTORM_CODES.has(snapshot.weatherCode);
  const conditions = `${snapshot.precipitationMm.toFixed(1)} mm/h precipitation, ${snapshot.windSpeedKmh.toFixed(0)} km/h wind, ${snapshot.temperatureC.toFixed(0)} °C at ${snapshot.fetchedAt.slice(11, 16)} UTC.`;

  if (extraction.category === 'flood') {
    if (rainy || storm)
      return { ...base, outcome: 'pass', detail: `Active rainfall supports a flood report. ${conditions}` };
    return {
      ...base,
      outcome: 'warn',
      detail: `No current rainfall at these coordinates. Possible upstream release, coastal flooding or a false report. ${conditions}`,
    };
  }

  if (extraction.category === 'fire') {
    if (snapshot.temperatureC >= 35 || snapshot.windSpeedKmh >= 30)
      return { ...base, outcome: 'pass', detail: `Hot or windy conditions support fire spread. ${conditions}` };
    return { ...base, outcome: 'warn', detail: `Conditions neither confirm nor contradict a fire. ${conditions}` };
  }

  if (snapshot.precipitationMm >= 2 || snapshot.windSpeedKmh >= 45) {
    return { ...base, outcome: 'pass', detail: `Severe weather is a plausible cause for this report. ${conditions}` };
  }
  return { ...base, outcome: 'warn', detail: `No severe weather at these coordinates. ${conditions}` };
}
