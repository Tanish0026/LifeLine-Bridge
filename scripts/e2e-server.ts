/**
 * Server for the Playwright journey.
 *
 * Every run starts from an empty, throwaway SQLite file in `.e2e/`, so the test
 * never touches the developer database and never depends on leftover rows. The
 * operator is bootstrapped from test-only seed variables, the model and live
 * feeds are disabled (deterministic offline extraction, no outbound calls), and
 * no production secret is read.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const directory = join(process.cwd(), '.e2e');
const databasePath = join(directory, 'lifeline.sqlite');

await mkdir(directory, { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  await rm(`${databasePath}${suffix}`, { force: true });
}

process.env.APP_ENV = 'test';
process.env.PORT = '4317';
process.env.DATABASE_PATH = databasePath;
process.env.SEED_OPERATOR_EMAIL = 'e2e-operator@lifeline.local';
process.env.SEED_OPERATOR_PASSWORD = 'e2e-operator-password';
process.env.WEATHER_ENABLED = 'false';
process.env.LIVE_SIGNALS_ENABLED = 'false';
delete process.env.GEMINI_API_KEY;

await import('../src/server/index');
