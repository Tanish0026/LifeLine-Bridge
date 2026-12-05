import { loadConfig } from './config';
import { openDatabase } from './db/client';
import { createServerContext } from './app';
// Type-only: erased at build time, so `node:fs` never reaches the Worker bundle.
import type { AssetsHandler } from './http/static-assets';
import { logger } from './logger';

interface Env {
  DB: unknown;
  ASSETS: AssetsHandler;
  APP_ENV?: string;
  PORT?: string;
  SESSION_TTL_HOURS?: string;
  COOKIE_SECURE?: string;
  ALLOWED_ORIGINS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_TIMEOUT_MS?: string;
  DISPATCH_WEBHOOK_URL?: string;
  DISPATCH_WEBHOOK_SECRET?: string;
  WEATHER_ENABLED?: string;
  WEATHER_TIMEOUT_MS?: string;
  LIVE_SIGNALS_ENABLED?: string;
  LIVE_FEED_TIMEOUT_MS?: string;
  SEED_OPERATOR_EMAIL?: string;
  SEED_OPERATOR_PASSWORD?: string;
  SEED_OPERATOR_NAME?: string;
  RATE_LIMIT_INGEST_WINDOW_MS?: string;
  RATE_LIMIT_INGEST_MAX?: string;
  LOG_LEVEL?: string;
  DATABASE_PATH?: string;
}

let cachedContext: Awaited<ReturnType<typeof createServerContext>> | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!cachedContext) {
      try {
        // The Worker is the deployed runtime; default to production so secure
        // cookies, HSTS and the strict CSP are on unless explicitly overridden.
        const config = loadConfig({
          ...env,
          APP_ENV: env.APP_ENV ?? 'production',
        } as unknown as Record<string, string | undefined>);
        const db = openDatabase(env.DB);
        cachedContext = await createServerContext({
          config,
          db,
          fetchImpl: fetch,
          assets: env.ASSETS,
        });

        if (config.seedOperator) {
          const result = await cachedContext.auth.ensureOperator(config.seedOperator);
          if (result === 'created') {
            logger.info('bootstrap_operator_created', { email: config.seedOperator.email });
          }
        }
      } catch (error) {
        console.error('Failed to initialize server context:', error);
        return new Response('Internal Server Error', { status: 500 });
      }
    }

    const headers = new Headers(request.headers);
    headers.set('x-client-ip', request.headers.get('cf-connecting-ip') ?? 'unknown');
    headers.delete('x-forwarded-for');
    headers.delete('x-real-ip');

    const newRequest = new Request(request, { headers });
    return cachedContext.app.fetch(newRequest);
  },
};
