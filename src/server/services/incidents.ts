import { AUDIT_EVENTS } from '../../shared/audit-events';
import type { IncidentStatus } from '../../shared/constants';
import type {
  ActionRecord,
  AssessmentCheck,
  AuditEntry,
  Extraction,
  IncidentDetail,
  IncidentPage,
  IncidentQuery,
  IncidentSummary,
  MetricsResponse,
} from '../../shared/schemas';
import type { ActionRepository } from '../db/actions.repository';
import type { AuditRepository } from '../db/audit.repository';
import type { IncidentRepository } from '../db/incidents.repository';
import { parseJsonColumn, parseStringArray } from '../db/json';
import type { SignalRepository } from '../db/signals.repository';
import { conflict, notFound } from '../errors';
import { buildDispatchPayload, type Dispatcher } from './dispatch';
import { toIncidentDetail, toIncidentSummary } from './incident-mapper';
import { priorityFor } from './priority';
import { assessReport } from './verification';
import type { WeatherChecker } from './weather';

export interface IncidentServiceDeps {
  incidents: IncidentRepository;
  actions: ActionRepository;
  signals: SignalRepository;
  audit: AuditRepository;
  weather: WeatherChecker;
  weatherEnabled: boolean;
  geminiConfigured: boolean;
  dispatcher: Dispatcher;
  now: () => Date;
}

export class IncidentService {
  constructor(private readonly deps: IncidentServiceDeps) {}

  async listIncidents(query: IncidentQuery): Promise<IncidentPage> {
    const { rows, total } = await this.deps.incidents.list(query);
    const actionsByIncident = await this.deps.actions.listByIncidentIds(rows.map((row) => row.id));
    const items = rows.map((row) => toIncidentSummary(row, actionsByIncident.get(row.id) ?? []));
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async getIncident(id: string): Promise<IncidentDetail> {
    const row = await this.deps.incidents.findById(id);
    if (!row) throw notFound('Incident');
    return this.hydrate(id, row);
  }

  private async hydrate(
    id: string,
    row: NonNullable<Awaited<ReturnType<IncidentRepository['findById']>>>,
  ): Promise<IncidentDetail> {
    const [actions, links] = await Promise.all([
      this.deps.actions.listByIncidentIds([id]),
      this.deps.signals.linksForIncident(id),
    ]);
    return toIncidentDetail(row, actions.get(id) ?? [], links);
  }

  async updateStatus(id: string, status: IncidentStatus, actor: string): Promise<IncidentSummary> {
    const row = await this.deps.incidents.findById(id);
    if (!row) throw notFound('Incident');
    if (row.status === status) throw conflict(`Incident is already ${status}`);

    const at = this.deps.now().toISOString();
    await this.deps.incidents.updateStatus(id, status, at);
    await this.deps.audit.append({
      entity: 'incident',
      entityId: id,
      event: AUDIT_EVENTS.statusChanged,
      actor,
      at,
      detail: { from: row.status, to: status },
    });

    const actions = await this.deps.actions.listByIncidentIds([id]);
    return toIncidentSummary({ ...row, status, updated_at: at }, actions.get(id) ?? []);
  }

  async markVerified(id: string, verified: boolean, note: string, actor: string): Promise<IncidentDetail> {
    const row = await this.deps.incidents.findById(id);
    if (!row) throw notFound('Incident');

    const at = this.deps.now().toISOString();
    const extraction = extractionFromRow(row);
    const status = verified ? 'operator_verified' : 'unverified';
    const priority = priorityFor(extraction, status);

    await this.deps.incidents.updateAssessment(
      id,
      {
        verificationStatus: status,
        confidence: verified ? Math.max(row.confidence, 0.9) : row.confidence,
        checks: parseJsonColumn<AssessmentCheck[]>(row.checks, []),
        priorityScore: priority.score,
        priorityBand: priority.band,
        priorityFactors: priority.factors,
      },
      at,
    );

    if (verified && row.status === 'new') {
      await this.deps.incidents.updateStatus(id, 'acknowledged', at);
      await this.deps.audit.append({
        entity: 'incident',
        entityId: id,
        event: AUDIT_EVENTS.statusChanged,
        actor,
        at,
        detail: { from: 'new', to: 'acknowledged', reason: 'verification' },
      });
    }

    await this.deps.audit.append({
      entity: 'incident',
      entityId: id,
      event: verified ? AUDIT_EVENTS.verificationConfirmed : AUDIT_EVENTS.verificationReopened,
      actor,
      at,
      detail: { note, previous: row.verification_status, newPriorityBand: priority.band },
    });

    const updated = await this.deps.incidents.findById(id);
    return this.hydrate(id, updated ?? row);
  }

  async reanalyse(id: string, actor: string): Promise<IncidentDetail> {
    const row = await this.deps.incidents.findById(id);
    if (!row) throw notFound('Incident');

    const at = this.deps.now();
    const extraction = extractionFromRow(row);
    const assessment = await assessReport(
      { extraction, receivedAt: at },
      {
        signals: this.deps.signals,
        incidents: this.deps.incidents,
        weather: this.deps.weather,
        weatherEnabled: this.deps.weatherEnabled,
        now: this.deps.now,
      },
    );

    const status =
      row.verification_status === 'operator_verified' ? 'operator_verified' : assessment.verificationStatus;
    const priority = priorityFor(extraction, status);

    await this.deps.incidents.updateAssessment(
      id,
      {
        verificationStatus: status,
        confidence: Math.max(assessment.confidence, row.verification_status === 'operator_verified' ? 0.9 : 0),
        checks: assessment.checks,
        priorityScore: priority.score,
        priorityBand: priority.band,
        priorityFactors: priority.factors,
      },
      at.toISOString(),
    );

    await this.deps.signals.clearLinks(id);
    for (const link of assessment.signalLinks) {
      await this.deps.signals.link(id, link.signalId, link.relation, link.note, at.toISOString());
    }

    await this.deps.audit.append({
      entity: 'incident',
      entityId: id,
      event: AUDIT_EVENTS.verificationRerun,
      actor,
      at: at.toISOString(),
      detail: {
        previousStatus: row.verification_status,
        verificationStatus: status,
        confidence: assessment.confidence,
        checks: assessment.checks.map((check) => ({ id: check.id, outcome: check.outcome })),
      },
    });

    const updated = await this.deps.incidents.findById(id);
    return this.hydrate(id, updated ?? row);
  }

  async decideAction(
    incidentId: string,
    actionId: string,
    decision: 'approved' | 'blocked',
    note: string,
    actor: string,
  ): Promise<ActionRecord> {
    const incident = await this.deps.incidents.findById(incidentId);
    if (!incident) throw notFound('Incident');

    const action = await this.deps.actions.findById(actionId);
    if (!action || action.incidentId !== incidentId) throw notFound('Action');

    const at = this.deps.now().toISOString();
    const changed = await this.deps.actions.decide(actionId, decision, actor, note, at);
    if (!changed) throw conflict('This action has already been decided');

    if (decision === 'approved' && (incident.status === 'new' || incident.status === 'acknowledged')) {
      await this.deps.incidents.updateStatus(incidentId, 'dispatched', at);
      await this.deps.audit.append({
        entity: 'incident',
        entityId: incidentId,
        event: AUDIT_EVENTS.statusChanged,
        actor,
        at,
        detail: { from: incident.status, to: 'dispatched', reason: 'first action approved' },
      });
    }

    await this.deps.audit.append({
      entity: 'incident',
      entityId: incidentId,
      event: decision === 'approved' ? AUDIT_EVENTS.actionApproved : AUDIT_EVENTS.actionBlocked,
      actor,
      at,
      detail: { actionId, title: action.title, note },
    });

    if (decision === 'approved' && this.deps.dispatcher.enabled) {
      const payload = buildDispatchPayload({
        incident: await this.hydrate(incidentId, incident),
        action,
        actor,
        at,
      });
      const delivery = await this.deps.dispatcher.send(payload);
      await this.deps.audit.append({
        entity: 'incident',
        entityId: incidentId,
        event: delivery.ok ? AUDIT_EVENTS.dispatchSent : AUDIT_EVENTS.dispatchFailed,
        actor: 'system:dispatch',
        at,
        detail: { actionId, status: delivery.status, error: delivery.error },
      });
    }

    const decided = await this.deps.actions.findById(actionId);
    if (!decided) throw new Error('Action disappeared after its decision was recorded');
    return decided;
  }

  async completeAction(incidentId: string, actionId: string, actor: string): Promise<ActionRecord> {
    const incident = await this.deps.incidents.findById(incidentId);
    if (!incident) throw notFound('Incident');

    const action = await this.deps.actions.findById(actionId);
    if (!action || action.incidentId !== incidentId) throw notFound('Action');

    const at = this.deps.now().toISOString();
    const changed = await this.deps.actions.complete(actionId, at);
    if (!changed) throw conflict('Only an approved action can be completed');

    await this.deps.audit.append({
      entity: 'incident',
      entityId: incidentId,
      event: AUDIT_EVENTS.actionCompleted,
      actor,
      at,
      detail: { actionId, title: action.title },
    });

    const completed = await this.deps.actions.findById(actionId);
    if (!completed) throw new Error('Action disappeared after it was completed');
    return completed;
  }

  async auditTrail(id: string, limit: number): Promise<AuditEntry[]> {
    if (!(await this.deps.incidents.findById(id))) throw notFound('Incident');
    return this.deps.audit.list(id, limit);
  }

  async metrics(): Promise<MetricsResponse> {
    const since = new Date(this.deps.now().getTime() - 24 * 60 * 60 * 1000).toISOString();
    // Independent aggregates; one round trip instead of five sequential ones.
    const [incidentMetrics, activeSignals] = await Promise.all([
      this.deps.incidents.metrics(),
      this.deps.signals.count(since),
    ]);
    return {
      openIncidents: incidentMetrics.open,
      byBand: incidentMetrics.byBand,
      pendingActions: incidentMetrics.pendingActions,
      verifiedShare:
        incidentMetrics.total === 0 ? 0 : Math.round((incidentMetrics.verified / incidentMetrics.total) * 100) / 100,
      activeSignals,
      engine: { geminiConfigured: this.deps.geminiConfigured, weatherEnabled: this.deps.weatherEnabled },
    };
  }
}

export function extractionFromRow(row: {
  title: string;
  summary: string;
  category: Extraction['category'];
  severity: Extraction['severity'];
  location_text: string;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
  people_affected: number | null;
  life_threat: number;
  vulnerable_groups: string;
  needs: string;
  hazards: string;
  missing_info: string;
}): Extraction {
  return {
    title: row.title,
    summary: row.summary,
    category: row.category,
    severity: row.severity,
    location: {
      text: row.location_text,
      ...(row.region ? { region: row.region } : {}),
      ...(typeof row.latitude === 'number' ? { latitude: row.latitude } : {}),
      ...(typeof row.longitude === 'number' ? { longitude: row.longitude } : {}),
    },
    peopleAffected: row.people_affected,
    lifeThreat: row.life_threat === 1,
    vulnerableGroups: parseStringArray(row.vulnerable_groups),
    needs: parseStringArray(row.needs),
    hazards: parseStringArray(row.hazards),
    missingInfo: parseStringArray(row.missing_info),
  };
}
