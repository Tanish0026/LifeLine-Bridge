import { Hono } from 'hono';
import type { AppConfig } from '../config';
import type { IncidentService } from '../services/incidents';
import { intakeReport, type IntakeDeps } from '../services/intake';
import type { IntakeReceipt } from '../../shared/schemas';
import {
  actionDecisionSchema,
  auditQuerySchema,
  incidentQuerySchema,
  intakeSchema,
  statusUpdateSchema,
  verifySchema,
} from '../../shared/schemas';
import { operatorMutation, rateLimit, requireAuth, type AppEnv } from '../http/security';
import { parseWith, queryObject, readJson } from '../http/validate';

export interface IncidentRouteDeps {
  incidents: IncidentService;
  intake: IntakeDeps;
  config: AppConfig;
}

function buildReceipt(incident: Awaited<ReturnType<typeof intakeReport>>): IntakeReceipt {
  return {
    id: incident.id,
    title: incident.title,
    summary: incident.summary,
    category: incident.category,
    severity: incident.severity,
    priorityBand: incident.priorityBand,
    priorityScore: incident.priorityScore,
    verificationStatus: incident.verificationStatus,
    confidence: incident.confidence,
    engine: incident.engine,
    engineNote: incident.engineNote,
    checks: incident.checks,
    peopleAffected: incident.peopleAffected,
    locationText: incident.locationText,
    actions: incident.actions.map((action) => ({
      title: action.title,
      ownerRole: action.ownerRole,
      timeframe: action.timeframe,
    })),
    duplicateSuspected: incident.checks.some((check) => check.id === 'duplicate_scan' && check.outcome === 'warn'),
  };
}

export function createIncidentRoutes(deps: IncidentRouteDeps): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  // Public intake: the citizen-facing half of the bridge. Rate limited and
  // size limited, but deliberately not behind a login (people in danger do not
  // have an account).
  router.post(
    '/',
    rateLimit(deps.config.rateLimits.ingest, (c) => `ingest:${c.get('clientIp')}`),
    async (c) => {
      const input = parseWith(intakeSchema, await readJson(c));
      const incident = await intakeReport(input, deps.intake);
      return c.json({ receipt: buildReceipt(incident) }, 201);
    },
  );

  router.get('/', requireAuth(), async (c) => {
    const query = parseWith(incidentQuerySchema, queryObject(new URL(c.req.url)));
    return c.json(await deps.incidents.listIncidents(query));
  });

  router.get('/:id', requireAuth(), async (c) => {
    const { id } = c.req.param();
    return c.json({ incident: await deps.incidents.getIncident(id) });
  });

  router.patch('/:id', ...operatorMutation(deps.config.rateLimits.mutation), async (c) => {
    const { id } = c.req.param();
    const body = parseWith(statusUpdateSchema, await readJson(c));
    return c.json({ incident: await deps.incidents.updateStatus(id, body.status, c.get('user').email) });
  });

  router.post('/:id/verify', ...operatorMutation(deps.config.rateLimits.mutation), async (c) => {
    const { id } = c.req.param();
    const body = parseWith(verifySchema, await readJson(c));
    return c.json({
      incident: await deps.incidents.markVerified(id, body.verified, body.note, c.get('user').email),
    });
  });

  router.post('/:id/reanalyse', ...operatorMutation(deps.config.rateLimits.mutation), async (c) => {
    const { id } = c.req.param();
    return c.json({ incident: await deps.incidents.reanalyse(id, c.get('user').email) });
  });

  router.get('/:id/audit', requireAuth(), async (c) => {
    const { id } = c.req.param();
    const { limit } = parseWith(auditQuerySchema, queryObject(new URL(c.req.url)));
    return c.json({ items: await deps.incidents.auditTrail(id, limit) });
  });

  router.post('/:id/actions/:actionId/decision', ...operatorMutation(deps.config.rateLimits.mutation), async (c) => {
    const { id, actionId } = c.req.param();
    const body = parseWith(actionDecisionSchema, await readJson(c));
    return c.json({
      action: await deps.incidents.decideAction(id, actionId, body.decision, body.note, c.get('user').email),
    });
  });

  router.post('/:id/actions/:actionId/complete', ...operatorMutation(deps.config.rateLimits.mutation), async (c) => {
    const { id, actionId } = c.req.param();
    return c.json({ action: await deps.incidents.completeAction(id, actionId, c.get('user').email) });
  });

  return router;
}
