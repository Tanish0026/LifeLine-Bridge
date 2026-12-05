import type { VerificationStatus } from '../../shared/constants';
import type { Extraction } from '../../shared/schemas';
import { computePriority, type PriorityResult } from '../../shared/priority';

/**
 * Maps an extraction plus its verification result onto the deterministic
 * priority engine. Kept out of the intake service so re-analysis can reuse it
 * without importing the write path.
 */
export function priorityFor(extraction: Extraction, verificationStatus: VerificationStatus): PriorityResult {
  return computePriority({
    severity: extraction.severity,
    peopleAffected: extraction.peopleAffected,
    vulnerableGroups: extraction.vulnerableGroups.length,
    lifeThreat: extraction.lifeThreat,
    verificationStatus,
  });
}
