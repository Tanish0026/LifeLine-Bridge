import type { PriorityBand, Severity, VerificationStatus } from './constants';

/** A single, human-readable contribution to the score. */
export interface PriorityFactor {
  label: string;
  points: number;
}

/**
 * Deterministic priority engine.
 *
 * Deliberately NOT model-driven: the LLM only extracts facts, while the
 * life-safety ranking is a transparent, unit-tested formula that a duty officer
 * can audit. Every factor is returned so the UI can show *why* a report is S1.
 */

const SEVERITY_BASE: Record<Severity, number> = {
  critical: 45,
  high: 32,
  moderate: 18,
  low: 8,
};

const VERIFICATION_ADJUSTMENT: Record<VerificationStatus, number> = {
  operator_verified: 15,
  corroborated: 12,
  unverified: 0,
  conflicting: -12,
};

export interface PriorityInput {
  severity: Severity;
  peopleAffected: number | null;
  vulnerableGroups: number;
  lifeThreat: boolean;
  verificationStatus: VerificationStatus;
}

export interface PriorityResult {
  score: number;
  band: PriorityBand;
  factors: PriorityFactor[];
}

/** Scaling by log2 keeps a 500-person emergency from drowning out triage of small ones. */
export function scalePoints(peopleAffected: number | null): number {
  if (!peopleAffected || peopleAffected <= 0) return 0;
  return Math.min(20, Math.round(Math.log2(peopleAffected + 1) * 6));
}

export function computePriority(input: PriorityInput): PriorityResult {
  const factors: PriorityFactor[] = [];

  const basePoints = SEVERITY_BASE[input.severity];
  factors.push({ label: `${input.severity} severity`, points: basePoints });

  if (input.lifeThreat) factors.push({ label: 'Immediate danger to life', points: 12 });

  const scale = scalePoints(input.peopleAffected);
  if (scale > 0) factors.push({ label: `${input.peopleAffected} people affected`, points: scale });

  const vulnerability = Math.min(8, Math.max(0, input.vulnerableGroups) * 3);
  if (vulnerability > 0) factors.push({ label: 'Vulnerable people at risk', points: vulnerability });

  const verification = VERIFICATION_ADJUSTMENT[input.verificationStatus];
  if (verification !== 0) {
    factors.push({
      label:
        verification > 0
          ? `Evidence ${input.verificationStatus.replace('_', ' ')}`
          : 'Conflicting evidence lowers confidence',
      points: verification,
    });
  }

  const raw = factors.reduce((total, factor) => total + factor.points, 0);
  const score = Math.max(0, Math.min(100, raw));

  return { score, band: bandForScore(score), factors };
}

export function bandForScore(score: number): PriorityBand {
  if (score >= 80) return 'S1';
  if (score >= 60) return 'S2';
  if (score >= 40) return 'S3';
  return 'S4';
}
