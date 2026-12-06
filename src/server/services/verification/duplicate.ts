import { DUPLICATE_WINDOW_HOURS, type Severity } from '../../../shared/constants';
import type { AssessmentCheck, Extraction } from '../../../shared/schemas';
import type { AssessmentDeps } from './deps';
import { areasOverlap, areaTextFor, hoursAgo } from './text';

const SEVERITY_ORDER: Severity[] = ['low', 'moderate', 'high', 'critical'];

function severityDistance(a: Severity, b: Severity): number {
  return Math.abs(SEVERITY_ORDER.indexOf(a) - SEVERITY_ORDER.indexOf(b));
}

export async function buildDuplicateCheck(extraction: Extraction, deps: AssessmentDeps): Promise<AssessmentCheck> {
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
