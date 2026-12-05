import { join } from 'node:path';
import { LIMITS } from '../shared/constants';
import { loadConfig, ConfigError } from './config';
import { openSqliteDatabase } from './db/sqlite';
import { createServerContext } from './app';
import { createFileAssets } from './http/static-assets';
import { logger } from './logger';

/**
 * Bun entrypoint. The only place that owns the listening socket: the client IP
 * is taken from the connection (never from a client-supplied header) and handed
 * to the app through a trusted internal header.
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    const message = error instanceof ConfigError ? error.message : 'Invalid configuration';
    console.error(`Configuration error: ${message}`);
    process.exit(1);
  }

  const db = openSqliteDatabase(config.databasePath);
  const context = await createServerContext({
    config,
    db,
    // Same origin as the API, exactly like the Worker's env.ASSETS binding.
    assets: createFileAssets(join(process.cwd(), 'dist', 'client')),
  });

  if (config.seedOperator) {
    const result = await context.auth.ensureOperator(config.seedOperator);
    if (result === 'created') {
      logger.info('bootstrap_operator_created', { email: config.seedOperator.email });
    }
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: config.port,
    idleTimeout: 30,
    // Enforced by the runtime, so a chunked request without Content-Length
    // cannot bypass the application-level size check.
    maxRequestBodySize: LIMITS.maxRequestBytes,
    async fetch(request, srv) {
      const headers = new Headers(request.headers);
      headers.set('x-client-ip', srv.requestIP(request)?.address ?? 'unknown');
      headers.delete('x-forwarded-for');
      headers.delete('x-real-ip');
      return context.app.fetch(new Request(request, { headers }));
    },
  });

  const purgeTimer = setInterval(() => void context.auth.purgeExpiredSessions(), 60 * 60 * 1000);
  if (typeof purgeTimer.unref === 'function') purgeTimer.unref();

  const shutdown = async (signal: string): Promise<void> => {
    logger.info('shutdown', { signal });
    clearInterval(purgeTimer);
    await server.stop(true);
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  logger.info('server_started', {
    url: `http://127.0.0.1:${server.port}`,
    environment: config.env,
    database: config.databasePath,
    extractor: config.geminiApiKey ? `gemini:${config.geminiModel}` : 'heuristic-fallback',
    weather: config.weatherEnabled ? 'open-meteo' : 'disabled',
  });

  const operatorCount =
    (await context.db.query<{ count: number }>('SELECT COUNT(*) AS count FROM users').get())?.count ?? 0;
  if (operatorCount === 0) {
    logger.warn('no_operator_account', {
      hint: 'Run `bun run seed` to create an operator account and demo data.',
    });
  }
}

await main();
