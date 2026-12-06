import { SIGNAL_CORROBORATION_WINDOW_HOURS, type CheckOutcome, type SignalRelation } from '../../../shared/constants';
import type { AssessmentCheck, Extraction } from '../../../shared/schemas';
import type { AssessmentDeps, SignalLinkInput } from './deps';
import { ALL_CLEAR, WEATHER_SENSITIVE } from './rules';
import { areasOverlap, areaTextFor, hoursAgo } from './text';

interface SignalAssessment {
  check: AssessmentCheck;
  links: SignalLinkInput[];
}

export async function buildSignalCorroborationCheck(
  extraction: Extraction,
  deps: AssessmentDeps,
): Promise<SignalAssessment> {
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
