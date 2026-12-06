import type { CheckOutcome } from '../../../shared/constants';
import type { AssessmentCheck, Extraction } from '../../../shared/schemas';

/** Does the report itself state the three facts a dispatcher cannot guess? */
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
