/**
 * Cloudflare Worker runtime check.
 *
 * Starts the *deployed* Worker bundle (dist/worker.js) under `wrangler dev`,
 * i.e. on workerd rather than Bun, then exercises real routes through the D1
 * binding and the ASSETS binding. A successful start is not enough: the check
 * fails unless an authenticated route stays closed and a public intake actually
 * writes to D1 and comes back structured.
 *
 * No credentials are used. `scripts/worker-check.env` is applied last so a
 * developer's local .env cannot supply a model key or enable live feeds.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

const PORT = 8790;
const BASE = `http://127.0.0.1:${PORT}`;
const REPORT =
  'Flood water rising near Adyar bridge in Chennai. Two children are trapped on the first floor and we need a boat.';

const failures: string[] = [];
const log: string[] = [];

function fail(message: string): void {
  failures.push(message);
  console.error(`  FAIL ${message}`);
}

function ok(message: string): void {
  console.log(`  ok   ${message}`);
}

async function waitForHealth(timeoutMs: number, exited: Promise<number>): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const stopped = exited.then(() => 'exited' as const);
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return true;
    } catch {
      // Not listening yet.
    }
    const state = await Promise.race([Bun.sleep(500).then(() => 'waiting' as const), stopped]);
    if (state === 'exited') return false;
  }
  return false;
}

await rm(join(process.cwd(), '.wrangler', 'state'), { recursive: true, force: true });

console.log(`Starting wrangler dev on ${BASE} (worker: dist/worker.js)`);
const server = Bun.spawn(
  [
    'bun',
    'x',
    'wrangler',
    'dev',
    '--config',
    'wrangler.jsonc',
    '--port',
    String(PORT),
    '--ip',
    '127.0.0.1',
    '--env-file',
    'scripts/worker-check.env',
  ],
  {
    cwd: process.cwd(),
    // A local .env must not leak a model key into the runtime check.
    env: { ...process.env, GEMINI_API_KEY: '', WEATHER_ENABLED: 'false', LIVE_SIGNALS_ENABLED: 'false' },
    stdout: 'pipe',
    stderr: 'pipe',
  },
);

const drain = async (stream: ReadableStream<Uint8Array> | null): Promise<void> => {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      log.push(decoder.decode(value));
    }
  } catch {
    // Stream closed with the process.
  }
};

const stdoutTask = drain(server.stdout);
const stderrTask = drain(server.stderr);

/** Kills wrangler *and* the workerd/esbuild children it spawns. */
function stopServer(pid: number): void {
  if (process.platform === 'win32') {
    Bun.spawnSync(['taskkill', '/PID', String(pid), '/T', '/F'], { stdout: 'ignore', stderr: 'ignore' });
    return;
  }
  server.kill('SIGTERM');
}

let healthy = false;
try {
  healthy = await waitForHealth(120_000, server.exited);
  if (!healthy) {
    fail('worker did not answer /api/health within 120s');
  } else {
    ok('worker starts and answers /api/health');

    const health = await fetch(`${BASE}/api/health`);
    const body = (await health.json()) as {
      status?: string;
      engine?: { geminiConfigured?: boolean; weatherEnabled?: boolean };
    };
    if (body.status !== 'ok') fail(`health status was ${String(body.status)}`);
    else ok('health reports ok');

    // Proves scripts/worker-check.env won: no model key, no live weather.
    if (body.engine?.geminiConfigured !== false) fail('the check is not hermetic: a model key was configured');
    else ok('model disabled (hermetic configuration)');
    if (body.engine?.weatherEnabled !== false) fail('live weather was enabled during the check');
    else ok('live weather disabled');

    // Authenticated route must stay closed on the Worker's own session layer.
    const closed = await fetch(`${BASE}/api/incidents`);
    if (closed.status !== 401) fail(`anonymous queue returned ${closed.status}, expected 401`);
    else ok('authenticated route is closed to anonymous callers');

    // The real intake path: extraction, priority, playbook and a D1 write.
    const intake = await fetch(`${BASE}/api/incidents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: REPORT, sourceType: 'text', language: 'en' }),
    });
    if (intake.status !== 201) {
      fail(`intake returned ${intake.status}: ${await intake.text()}`);
    } else {
      const payload = (await intake.json()) as {
        receipt?: { id?: string; category?: string; title?: string; actions?: unknown[] };
      };
      const receipt = payload.receipt;
      if (!receipt?.id) fail('intake receipt has no id');
      else ok(`intake wrote to D1 (receipt ${receipt.id.slice(0, 8)})`);
      if (receipt?.category !== 'flood') fail(`intake category was ${String(receipt?.category)}, expected flood`);
      else ok('structured extraction classified the report as flood');
      if (!receipt?.title) fail('intake receipt has no title');
      if (!Array.isArray(receipt?.actions) || receipt.actions.length === 0) fail('no actions were proposed');
      else ok(`deterministic playbook proposed ${receipt.actions.length} actions`);
    }

    // Static assets are served through env.ASSETS, not the Worker's own router.
    const shell = await fetch(`${BASE}/`);
    const html = await shell.text();
    if (!shell.ok) fail(`SPA shell returned ${shell.status}`);
    else if (!html.includes('<div id="root">')) fail('SPA shell did not contain the app mount point');
    else ok('SPA shell is served through env.ASSETS');
  }
} finally {
  stopServer(server.pid);
  await Promise.race([server.exited, Bun.sleep(5_000)]);
  // The streams close with the process tree; never wait on them indefinitely.
  await Promise.race([Promise.all([stdoutTask, stderrTask]), Bun.sleep(3_000)]);
}

const output = log.join('').trim();
const crashed = /Workers runtime crashed/.test(output);
if (crashed) fail('the Workers runtime reported a crash during the check');

if (failures.length > 0) {
  console.error('\nWorker runtime check FAILED');
  if (output) console.error(`\n--- wrangler output ---\n${output.split('\n').slice(-40).join('\n')}`);
  process.exit(1);
}

console.log('\nWORKER RUNTIME CHECK PASSED');
// Explicit exit: the spawned runtime can keep the event loop alive on Windows.
process.exit(0);
