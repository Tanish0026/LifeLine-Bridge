import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppConfig } from './config';
import { migrate, type Db } from './db/client';
import { IncidentRepository } from './db/incidents.repository';
import { ActionRepository } from './db/actions.repository';
import { SignalRepository } from './db/signals.repository';
import { SessionRepository, UserRepository } from './db/users.repository';
import { AuditRepository } from './db/audit.repository';
import { createGeminiClient } from './ai/gemini';
import { createExtractor } from './ai/extractor';
import type { IntakeDeps } from './services/intake';
import { createWeatherChecker } from './services/weather';
import { createDispatcher } from './services/dispatch';
import { IncidentService } from './services/incidents';
import { AuthService } from './auth/service';
import { AppError } from './errors';
import { LIMITS } from '../shared/constants';
import { originGuard, requestContext, requireAuth, securityHeaders, sessionLoader, type AppEnv } from './http/security';
import { createAuthRoutes } from './routes/auth';
import { createIncidentRoutes } from './routes/incidents';
import { createSignalRoutes } from './routes/signals';
import type { AssetsHandler } from './http/static-assets';
import { configureLogger, logger } from './logger';

/** `/api` itself is an API path too, not just `/api/...`. */
function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

function apiNotFound(c: Context<AppEnv>) {
  return c.json({ error: { code: 'not_found', message: 'Endpoint not found' } }, 404);
}

export interface ServerContext {
  app: Hono<AppEnv>;
  config: AppConfig;
  db: Db;
  auth: AuthService;
  incidents: IncidentService;
}

export interface ServerContextOptions {
  config: AppConfig;
  db: Db;
  now?: () => Date;
  fetchImpl?: typeof fetch;
  /** Serves the built client: Workers `env.ASSETS` or the Bun file adapter. */
  assets?: AssetsHandler;
}

export async function createServerContext(options: ServerContextOptions): Promise<ServerContext> {
  const { config, db } = options;
  const now = options.now ?? (() => new Date());
  configureLogger(config.logLevel);

  await migrate(db);

  const incidentsRepo = new IncidentRepository(db);
  const actionsRepo = new ActionRepository(db);
  const signalsRepo = new SignalRepository(db);
  const usersRepo = new UserRepository(db);
  const sessionsRepo = new SessionRepository(db);
  const auditRepo = new AuditRepository(db);

  const gemini = createGeminiClient(config, options.fetchImpl ?? fetch);
  const extractor = createExtractor({ gemini });
  const weather = createWeatherChecker({
    enabled: config.weatherEnabled,
    timeoutMs: config.weatherTimeoutMs,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    now,
  });

  const dispatcher = createDispatcher({
    url: config.dispatchWebhookUrl,
    secret: config.dispatchWebhookSecret,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  const auth = new AuthService({
    users: usersRepo,
    sessions: sessionsRepo,
    sessionTtlHours: config.sessionTtlHours,
    now,
  });

  const intake: IntakeDeps = {
    incidents: incidentsRepo,
    actions: actionsRepo,
    signals: signalsRepo,
    audit: auditRepo,
    extractor,
    weather,
    weatherEnabled: config.weatherEnabled,
    now,
  };

  const incidents = new IncidentService({
    incidents: incidentsRepo,
    actions: actionsRepo,
    signals: signalsRepo,
    audit: auditRepo,
    weather,
    weatherEnabled: config.weatherEnabled,
    geminiConfigured: gemini !== null,
    dispatcher,
    now,
  });

  const assets = options.assets;

  const app = new Hono<AppEnv>();
  app.use('*', requestContext(), securityHeaders(config));
  app.use('/api/*', originGuard(config));
  app.use('/api/*', async (c, next) => {
    const declaredLength = Number(c.req.header('content-length') ?? '0');
    if (Number.isFinite(declaredLength) && declaredLength > LIMITS.maxRequestBytes) {
      return c.json({ error: { code: 'payload_too_large', message: 'Request body is too large' } }, 413);
    }
    return next();
  });
  app.use('/api/*', sessionLoader(auth));

  app.get('/api/health', (c) =>
    c.json({
      status: 'ok',
      time: now().toISOString(),
      engine: { geminiConfigured: gemini !== null, weatherEnabled: config.weatherEnabled },
    }),
  );

  app.get('/api/metrics', requireAuth(), async (c) => c.json(await incidents.metrics()));

  app.route('/api/auth', createAuthRoutes(auth, config));
  app.route('/api/incidents', createIncidentRoutes({ incidents, intake, config }));
  app.route(
    '/api/signals',
    createSignalRoutes({
      signals: signalsRepo,
      audit: auditRepo,
      now,
      config,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    }),
  );

  app.all('/api/*', (c) => apiNotFound(c));

  app.notFound((c) => (isApiPath(c.req.path) ? apiNotFound(c) : serveClient(c.req.raw, assets)));
  app.get('*', (c) => serveClient(c.req.raw, assets));

  app.onError((error, c) => {
    const requestId = c.get('requestId') ?? 'unknown';

    if (error instanceof AppError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.fields ? { fields: error.fields } : {}),
            requestId,
          },
        },
        error.status as ContentfulStatusCode,
      );
    }

    if (error instanceof HTTPException) {
      return c.json(
        { error: { code: 'http_error', message: error.message || 'Request failed', requestId } },
        error.status,
      );
    }

    logger.error('unhandled_request_error', {
      requestId,
      path: c.req.path,
      method: c.req.method,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return c.json(
      {
        error: {
          code: 'internal_error',
          message: 'Something went wrong on our side. Your report was not saved — please retry.',
          requestId,
        },
      },
      500,
    );
  });

  return { app, config, db, auth, incidents };
}

async function serveClient(request: Request, assets?: AssetsHandler): Promise<Response> {
  if (assets) {
    try {
      const response = await assets.fetch(request);
      if (response.status !== 404) return response;
    } catch {
      // Fall through to fallback
    }
  }

  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lifeline Bridge</title></head>
     <body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1.5rem;line-height:1.6">
     <h1>Client build not found</h1>
     <p>The API is running, but static assets are missing.</p>
     </body></html>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}
