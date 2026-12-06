import { expect, test } from '@playwright/test';

/**
 * The one journey that matters: a member of the public files a report, an
 * operator signs in, finds it in the queue, opens it, and approves a response
 * action. The assertions read the real API afterwards, so a UI that merely
 * looked right would not pass.
 *
 * Everything here is deterministic: offline extraction (no model key), live
 * feeds disabled, an isolated database per run, and no fixed sleeps.
 */

const OPERATOR = {
  email: 'e2e-operator@lifeline.local',
  password: 'e2e-operator-password',
};

const REPORT =
  'Flood water rising near Adyar bridge in Chennai. Two children are trapped on the first floor and we need a boat.';

test('public report reaches the queue and an operator approves an action', async ({ page }) => {
  // 1. Public intake — no account, no fields beyond the free-text box.
  await page.goto('/#/report');
  await page.getByLabel(/What is happening\?/).fill(REPORT);
  await page.getByRole('button', { name: 'Submit report' }).click();

  await expect(page.getByRole('heading', { name: 'Your report is in the response queue' })).toBeVisible();
  // The receipt proves the report was structured, not merely stored.
  await expect(page.getByText(/Flood \/ water/).first()).toBeVisible();
  await expect(page.getByText(/Two children are trapped/).first()).toBeVisible();

  // 2. Operator sign-in through the same UI.
  // The header link, not the receipt's duplicate prompt further down the page.
  await page.getByRole('banner').getByRole('link', { name: 'Operator sign in' }).click();
  await page.getByLabel('Email address').fill(OPERATOR.email);
  await page.getByLabel('Password').fill(OPERATOR.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Reports ranked by confirmed risk' })).toBeVisible();

  // 3. The new report is in the queue; open it.
  const incidentLink = page.getByRole('link', { name: /Flood water rising near Adyar bridge/ }).first();
  await expect(incidentLink).toBeVisible();
  await incidentLink.click();
  await expect(page.getByRole('heading', { name: 'Response actions' })).toBeVisible();

  const incidentId = new URL(page.url()).hash.split('/').pop() ?? '';
  expect(incidentId).not.toBe('');

  // 4. The proposed action is human-gated, then approved.
  const approve = page.getByRole('button', { name: 'Approve action' }).first();
  await expect(approve).toBeVisible();
  await approve.click();

  await expect(page.getByText('Action approved.')).toBeVisible();
  await expect(page.getByText('action.approved')).toBeVisible();

  // 5. The server, not just the DOM, recorded the decision.
  const detail = await page.request.get(`/api/incidents/${encodeURIComponent(incidentId)}`);
  expect(detail.ok()).toBe(true);
  const body = (await detail.json()) as { incident: { actions: { status: string; decidedBy: string | null }[] } };
  const approved = body.incident.actions.filter((action) => action.status === 'approved');
  expect(approved).toHaveLength(1);
  expect(approved[0]?.decidedBy).toBeTruthy();

  const audit = await page.request.get(`/api/incidents/${encodeURIComponent(incidentId)}/audit?limit=100`);
  const auditBody = (await audit.json()) as { items: { event: string; actor: string }[] };
  const decision = auditBody.items.find((entry) => entry.event === 'action.approved');
  expect(decision).toBeDefined();
  expect(decision?.actor).toBeTruthy();

  // 6. A reload shows the persisted state rather than a cached render.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Response actions' })).toBeVisible();
  await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
  // The playbook proposes several actions; exactly one is now approved and can be completed.
  await expect(page.getByRole('button', { name: 'Mark completed' })).toHaveCount(1);
});
