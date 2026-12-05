import { afterEach, describe, expect, test } from 'bun:test';
import { AuthService } from '../src/server/auth/service';
import { hashToken } from '../src/server/auth/session';
import { migrate, type Db } from '../src/server/db/client';
import { openSqliteDatabase } from '../src/server/db/sqlite';
import { SessionRepository, UserRepository } from '../src/server/db/users.repository';

/**
 * Session lifecycle at the service layer, with a controllable clock. The API
 * tests cover the happy path; these cover expiry boundaries, revocation and the
 * bootstrap-operator contract.
 */

const databases: Db[] = [];

async function createAuth() {
  const db = openSqliteDatabase(':memory:');
  databases.push(db);
  await migrate(db);

  let current = new Date('2026-06-01T09:00:00.000Z');
  const users = new UserRepository(db);
  const sessions = new SessionRepository(db);
  const auth = new AuthService({
    users,
    sessions,
    sessionTtlHours: 1,
    now: () => current,
  });

  return {
    db,
    users,
    sessions,
    auth,
    advanceMinutes: (minutes: number): void => {
      current = new Date(current.getTime() + minutes * 60_000);
    },
    now: () => current,
  };
}

afterEach(() => {
  while (databases.length > 0) databases.pop()?.close();
});

describe('operator bootstrap', () => {
  test('creates the operator once and normalises the email', async () => {
    const { auth, users } = await createAuth();

    expect(
      await auth.ensureOperator({
        email: '  Coordinator@Example.ORG ',
        password: 'correct-horse-battery-staple',
        displayName: 'Coordinator',
      }),
    ).toBe('created');

    expect(
      await auth.ensureOperator({
        email: 'coordinator@example.org',
        password: 'a-different-password',
        displayName: 'Someone Else',
      }),
    ).toBe('existing');

    expect(await users.count()).toBe(1);
    const user = await users.findByEmail('COORDINATOR@example.org');
    expect(user?.display_name).toBe('Coordinator');
    expect(user?.password_hash).not.toContain('correct-horse');
    expect(user?.password_hash).toStartWith('pbkdf2$');
  });

  test('a second bootstrap does not overwrite the original password', async () => {
    const { auth } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'first-password-123', displayName: 'Ops' });
    await auth.ensureOperator({ email: 'ops@example.org', password: 'second-password-456', displayName: 'Ops' });

    expect(await auth.login('ops@example.org', 'first-password-123')).not.toBeNull();
    expect(await auth.login('ops@example.org', 'second-password-456')).toBeNull();
  });
});

describe('login', () => {
  test('normalises email case and whitespace, and returns an identity without the hash', async () => {
    const { auth } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });

    const session = await auth.login('  OPS@Example.org ', 'correct-horse-battery');
    expect(session).not.toBeNull();
    expect(session!.user.email).toBe('ops@example.org');
    expect(session!.user.displayName).toBe('Ops');
    expect(Object.keys(session!.user).sort()).toEqual(['displayName', 'email', 'id', 'role']);
    expect(session!.expiresAt.toISOString()).toBe('2026-06-01T10:00:00.000Z');
  });

  test('wrong password and unknown email both return null', async () => {
    const { auth } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });

    expect(await auth.login('ops@example.org', 'wrong-password-000')).toBeNull();
    expect(await auth.login('missing@example.org', 'correct-horse-battery')).toBeNull();
  });

  test('each login gets a distinct token and CSRF value, and only hashes are stored', async () => {
    const { auth, db } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });

    const first = (await auth.login('ops@example.org', 'correct-horse-battery'))!;
    const second = (await auth.login('ops@example.org', 'correct-horse-battery'))!;

    expect(first.token).not.toBe(second.token);
    expect(first.csrfToken).not.toBe(second.csrfToken);

    const rows = await db
      .query<{ token_hash: string; csrf_token: string }>('SELECT token_hash, csrf_token FROM sessions')
      .all();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.token_hash)).toContain(await hashToken(first.token));
    expect(rows.map((row) => row.token_hash)).not.toContain(first.token);
    expect(rows.map((row) => row.csrf_token)).toContain(first.csrfToken);
  });
});

describe('session expiry and revocation', () => {
  test('a session is valid before its TTL and invalid at the expiry instant', async () => {
    const { auth, advanceMinutes } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });
    const session = (await auth.login('ops@example.org', 'correct-horse-battery'))!;

    expect((await auth.authenticate(session.token))?.user.email).toBe('ops@example.org');

    advanceMinutes(59);
    expect(await auth.authenticate(session.token)).not.toBeNull();

    advanceMinutes(1);
    expect(await auth.authenticate(session.token)).toBeNull();
  });

  test('logout revokes only the presented session', async () => {
    const { auth } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });

    const laptop = (await auth.login('ops@example.org', 'correct-horse-battery'))!;
    const phone = (await auth.login('ops@example.org', 'correct-horse-battery'))!;

    await auth.logout(laptop.token);
    expect(await auth.authenticate(laptop.token)).toBeNull();
    expect(await auth.authenticate(phone.token)).not.toBeNull();

    // Logging out an unknown or missing token is a no-op, never an error.
    expect(async () => {
      await auth.logout(undefined);
    }).not.toThrow();
    expect(async () => {
      await auth.logout('not-a-real-token');
    }).not.toThrow();
  });

  test('a token cannot authenticate using its stored hash', async () => {
    const { auth } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });
    const session = (await auth.login('ops@example.org', 'correct-horse-battery'))!;

    expect(await auth.authenticate(await hashToken(session.token))).toBeNull();
  });

  test('the purge removes expired sessions only', async () => {
    const { auth, advanceMinutes, db } = await createAuth();
    await auth.ensureOperator({ email: 'ops@example.org', password: 'correct-horse-battery', displayName: 'Ops' });

    const stale = (await auth.login('ops@example.org', 'correct-horse-battery'))!;
    advanceMinutes(120);
    const fresh = (await auth.login('ops@example.org', 'correct-horse-battery'))!;

    await auth.purgeExpiredSessions();

    expect(await auth.authenticate(stale.token)).toBeNull();
    expect(await auth.authenticate(fresh.token)).not.toBeNull();
    expect((await db.query<{ count: number }>('SELECT COUNT(*) AS count FROM sessions').get())?.count).toBe(1);
  });
});
