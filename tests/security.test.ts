import { afterEach, describe, expect, test } from 'bun:test';
import { AppError } from '../src/server/errors';
import { hashPassword, verifyPassword } from '../src/server/auth/password';
import { generateToken, hashToken, parseCookies, serializeSessionCookie } from '../src/server/auth/session';
import { RateLimiter } from '../src/server/http/security';
import { validatePhoto } from '../src/server/services/intake';
import { createHarness, request, signIn, type Harness } from './helpers';

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const harnesses: Harness[] = [];
afterEach(() => {
  while (harnesses.length > 0) harnesses.pop()?.close();
});

describe('password storage', () => {
  test('hashes are salted PBKDF2 strings with encoded iteration count, never the password', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    expect(hash).toStartWith('pbkdf2$');
    expect(hash).not.toContain('correct-horse');
    expect(hash.split('$')).toHaveLength(4);
  });

  test('the same password hashes differently each time', async () => {
    const [first, second] = await Promise.all([hashPassword('same-password-123'), hashPassword('same-password-123')]);
    expect(first).not.toBe(second);
  });

  test('verification accepts the right password and rejects the wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    expect(await verifyPassword('correct-horse-battery-staple', hash)).toBe(true);
    expect(await verifyPassword('Correct-horse-battery-staple', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  test('a tampered iteration count is rejected instead of attempted', async () => {
    const hash = await hashPassword('correct-horse-battery-staple');
    const parts = hash.split('$');
    const hostile = ['pbkdf2', 2 ** 24, parts[2], parts[3]].join('$');
    expect(await verifyPassword('correct-horse-battery-staple', hostile)).toBe(false);
  });

  test('malformed or truncated hashes fail closed', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything', 'pbkdf2$100000$abc')).toBe(false);
    expect(await verifyPassword('anything', 'pbkdf2$999$abc$def')).toBe(false);
  });
});

describe('session tokens', () => {
  test('tokens are long, random and stored only as a hash', async () => {
    const token = generateToken();
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(generateToken()).not.toBe(token);

    const hash = await hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);

    const harness = await createHarness();
    harnesses.push(harness);
    const session = await signIn(harness.context);

    const raw = session.cookie.split('=')[1] ?? '';
    const row = await harness.context.db
      .query<{ token_hash: string; csrf_token: string }>('SELECT token_hash, csrf_token FROM sessions')
      .get();

    expect(row?.token_hash).toBe(await hashToken(raw));
    expect(row?.token_hash).not.toBe(raw);
    expect(row?.csrf_token).toBe(session.csrfToken);
  });

  test('cookies are HttpOnly, SameSite=Strict and Secure when configured', () => {
    const cookie = serializeSessionCookie('abc', 3600, true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=3600');
  });

  test('cookie parsing ignores malformed pairs and keeps the first value', () => {
    expect(parseCookies('a=1; b=2; broken; a=3')).toEqual({ a: '1', b: '2' });
    expect(parseCookies(undefined)).toEqual({});
  });

  test('cookie parsing survives malformed percent-encoding', () => {
    // decodeURIComponent throws on this input; a hostile cookie must not crash
    // every request that loads the session.
    expect(parseCookies('bad=%E0%A4%A; good=hello%20world')).toEqual({
      bad: '%E0%A4%A',
      good: 'hello world',
    });
  });
});

describe('rate limiting', () => {
  test('blocks once the window budget is spent, then recovers after the window', () => {
    let current = 0;
    const limiter = new RateLimiter({ windowMs: 60_000, max: 2 }, () => new Date(current));

    expect(limiter.check('ip').allowed).toBe(true);
    expect(limiter.check('ip').allowed).toBe(true);
    const blocked = limiter.check('ip');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    current += 61_000;
    expect(limiter.check('ip').allowed).toBe(true);
  });

  test('keeps the bucket map bounded when keys churn', () => {
    const limiter = new RateLimiter({ windowMs: 60_000, max: 1 }, () => new Date(0), 3);
    for (const key of ['a', 'b', 'c', 'd', 'e']) limiter.check(key);
    expect(limiter.size()).toBe(3);
  });
});

describe('image upload validation', () => {
  test('accepts a genuine PNG and returns normalised base64', () => {
    const result = validatePhoto({ mimeType: 'image/png', dataBase64: ` ${PNG_1X1}\n` });
    expect(result.mimeType).toBe('image/png');
    expect(result.dataBase64).toBe(PNG_1X1);
  });

  test('rejects content whose magic bytes do not match the declared type', () => {
    expect(() => validatePhoto({ mimeType: 'image/png', dataBase64: '/9j/4AAQSkZJRgABAQAAAQABAAD' })).toThrow(AppError);
  });

  test('rejects unsupported MIME types', () => {
    expect(() => validatePhoto({ mimeType: 'image/svg+xml', dataBase64: PNG_1X1 })).toThrow(/JPEG, PNG or WebP/);
  });

  test('rejects oversized images after decoding, not by declared length', () => {
    const header = Buffer.from(PNG_1X1, 'base64').subarray(0, 8);
    const oversized = Buffer.concat([header, Buffer.alloc(4 * 1024 * 1024 + 32, 0)]).toString('base64');
    try {
      validatePhoto({ mimeType: 'image/png', dataBase64: oversized });
      throw new Error('expected validation to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(413);
    }
  });

  test('rejects an empty payload', () => {
    expect(() => validatePhoto({ mimeType: 'image/jpeg', dataBase64: ' ' })).toThrow(AppError);
  });
});

describe('security headers', () => {
  test('CSP allows the local blob photo preview but still blocks plugins and framing', async () => {
    const h = await createHarness();
    harnesses.push(h);
    const csp = (await request(h.context, '/')).headers.get('content-security-policy') ?? '';

    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  test('production policy forbids inline script/style and advertises HSTS', async () => {
    const h = await createHarness({ env: 'production', cookieSecure: true });
    harnesses.push(h);
    const response = await request(h.context, '/api/health');
    const csp = response.headers.get('content-security-policy') ?? '';

    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(response.headers.get('strict-transport-security')).toBeTruthy();
  });
});
