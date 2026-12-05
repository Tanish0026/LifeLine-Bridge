import type { IncidentRow } from '../db/incidents.repository';
import { parseJsonArray, parseStringArray } from '../db/json';
import type {
  ActionRecord,
  AssessmentCheck,
  IncidentDetail,
  IncidentSummary,
  PriorityFactor,
  SignalLink,
} from '../../shared/schemas';

export function toIncidentSummary(
  row: IncidentRow,
  actions: ActionRecord[] = [],
  signalLinks: SignalLink[] = [],
): IncidentSummary {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    category: row.category,
    severity: row.severity,
    title: row.title,
    summary: row.summary,
    locationText: row.location_text,
    region: row.region,
    latitude: row.latitude,
    longitude: row.longitude,
    peopleAffected: row.people_affected,
    vulnerableGroups: parseStringArray(row.vulnerable_groups),
    needs: parseStringArray(row.needs),
    hazards: parseStringArray(row.hazards),
    missingInfo: parseStringArray(row.missing_info),
    priorityScore: row.priority_score,
    priorityBand: row.priority_band,
    priorityFactors: parseJsonArray<PriorityFactor>(row.priority_factors),
    verificationStatus: row.verification_status,
    confidence: row.confidence,
    checks: parseJsonArray<AssessmentCheck>(row.checks),
    engine: row.engine,
    engineNote: row.engine_note,
    sourceType: row.source_type,
    language: row.language,
    redactedText: row.redacted_text,
    actions,
    signalLinks,
  };
}

export function toIncidentDetail(row: IncidentRow, actions: ActionRecord[], signalLinks: SignalLink[]): IncidentDetail {
  return { ...toIncidentSummary(row, actions, signalLinks), rawText: row.raw_text };
}
