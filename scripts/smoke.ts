/**
 * End-to-end smoke test against a *running* server.
 *
 * Covers the journey a real coordinator takes: sign in, submit a report through
 * the public intake, find it in the queue, approve a proposed action, and read
 * the audit trail. Unlike `bun test`, this exercises the actual HTTP stack,
 * cookies, CSRF and the built client.
 *
 *   bun run seed
 *   bun run start
 *   bun run test:smoke        (override BASE_URL / SMOKE_EMAIL / SMOKE_PASSWORD)
 */
import { loadConfig } from '../src/server/config';
import { openSqliteDatabase } from '../src/server/db/sqlite';
import type { AuthSessionResponse, IncidentDetail, IntakeReceipt } from '../src/shared/schemas';

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const EMAIL = process.env.SMOKE_EMAIL ?? 'coordinator@lifeline.local';
const PASSWORD = process.env.SMOKE_PASSWORD ?? 'bridge-demo-2026';

let cookie = '';
let csrf = '';
let failures = 0;

function check(condition: boolean, message: string): void {
  if (condition) {
    console.log(`  ok   ${message}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${message}`);
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    accept: 'application/json',
    ...(cookie ? { cookie } : {}),
    ...(csrf ? { 'x-csrf-token': csrf } : {}),
    ...extra,
  };
}

async function call<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: headers((init.headers as Record<string, string>) ?? {}),
  });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as T) : (null as T);
  return { status: response.status, body };
}

console.log(`Lifeline Bridge smoke test → ${BASE_URL}\n`);

console.log('1. Health');
const health = await call<{ status: string }>('/api/health');
check(health.status === 200 && health.body.status === 'ok', 'server is healthy');

console.log('2. Sign in');
const login = await fetch(`${BASE_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
check(login.status === 200, 'operator credentials accepted');
if (login.status !== 200) {
  console.error(`  cannot continue without a session (login returned ${login.status})`);
  process.exit(1);
}
const session = (await login.json()) as AuthSessionResponse;
const setCookie = login.headers.get('set-cookie') ?? '';
check(
  setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'),
  'session cookie is HttpOnly + SameSite=Strict',
);
cookie = setCookie.split(';')[0] ?? '';
csrf = session.csrfToken;

console.log('3. Queue is authorized');
const unauthenticated = await fetch(`${BASE_URL}/api/incidents`);
check(unauthenticated.status === 401, 'anonymous queue access is refused');

console.log('4. Submit a messy report (public intake)');
const report = await call<{ receipt: IntakeReceipt }>('/api/incidents', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    sourceType: 'text',
    language: 'en',
    text: 'Smoke test: water is rising near Adyar bridge in Chennai, my uncle and 3 kids are stuck upstairs. Need a boat and drinking water.',
  }),
});
check(report.status === 201, 'report accepted');
const receipt = report.body.receipt;
check(receipt.category === 'flood', `categorised as flood (got ${receipt.category})`);
check(receipt.actions.length > 0, 'response actions were proposed');
check(receipt.checks.length === 4, 'all four verification checks ran');

console.log('5. Read the incident');
const detail = await call<{ incident: IncidentDetail }>(`/api/incidents/${receipt.id}`);
check(detail.status === 200 && Boolean(detail.body.incident), 'incident is readable by the operator');
check((detail.body.incident?.rawText.length ?? 0) > 0, 'original report text is retained for the operator');
check(
  (detail.body.incident?.rawText ?? '').includes('bridge-demo-2026') === false,
  'no credentials leaked into stored text',
);

console.log('6. Approve the first action (human gate)');
const action = detail.body.incident.actions[0];
if (!action) {
  check(false, 'expected at least one proposed action');
} else {
  const approve = await call<{ action: { status: string } }>(
    `/api/incidents/${receipt.id}/actions/${action.id}/decision`,
    {
      method: 'POST',
      body: JSON.stringify({ decision: 'approved', note: 'Smoke test approval' }),
      headers: { 'content-type': 'application/json' },
    },
  );
  check(approve.status === 200 && approve.body.action.status === 'approved', 'action approved');

  const dispatched = await call<{ incident: IncidentDetail }>(`/api/incidents/${receipt.id}`);
  check(dispatched.body.incident.status === 'dispatched', 'incident moved to dispatched');

  const noCsrf = await fetch(`${BASE_URL}/api/incidents/${receipt.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ status: 'resolved' }),
  });
  check(noCsrf.status === 403, 'mutation without CSRF token is refused');
}

console.log('7. Audit trail');
const audit = await call<{ items: { event: string }[] }>(`/api/incidents/${receipt.id}/audit`);
const events = audit.body.items.map((entry) => entry.event);
check(events.includes('report.received'), 'intake is recorded');
check(events.includes('report.extracted'), 'extraction is recorded');
check(events.includes('report.assessed'), 'verification is recorded');
check(events.includes('action.approved'), 'human approval is recorded');

console.log('8. SPA is served');
const page = await fetch(`${BASE_URL}/`);
check(page.status === 200 && (page.headers.get('content-type') ?? '').includes('text/html'), 'client shell is served');
// In development the shell is served by Vite; in production the Worker serves
// it. The app's own API response always carries the security headers.
const appResponse = await fetch(`${BASE_URL}/api/health`);
check((appResponse.headers.get('content-security-policy') ?? '').includes('frame-ancestors'), 'CSP header present');

console.log('9. Cleanup');
// A smoke run must not leave test reports in the demo queue. Only a loopback
// server shares this checkout's database; never touch a remote deployment.
const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE_URL);
if (!isLoopback) {
  console.log('  note remote BASE_URL; leaving test data in place');
} else if (receipt?.id) {
  try {
    const db = openSqliteDatabase(loadConfig().databasePath);
    await db.query('DELETE FROM audit_log WHERE entity_id = ?').run(receipt.id);
    const removed = await db.query('DELETE FROM incidents WHERE id = ?').run(receipt.id);
    db.close();
    console.log(removed.changes > 0 ? '  ok   smoke-test incident removed' : '  note nothing to clean');
  } catch (error) {
    console.warn(`  note cleanup skipped: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

console.log(`\n${failures === 0 ? 'SMOKE PASSED' : `SMOKE FAILED (${failures} check(s))`}`);
process.exit(failures === 0 ? 0 : 1);
