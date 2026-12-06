import type { SignalRelation, VerificationStatus } from '../../../shared/constants';
import type { AssessmentCheck } from '../../../shared/schemas';
import type { IncidentRepository } from '../../db/incidents.repository';
import type { SignalRepository } from '../../db/signals.repository';
import type { WeatherChecker } from '../weather';

/**
 * Everything the assessment needs. Intake and the incident service both already
 * hold these collaborators, so a caller passes its own deps object unchanged.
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
