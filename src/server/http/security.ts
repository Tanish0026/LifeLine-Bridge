import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppConfig, RateLimitRule } from '../config';
import type { SessionUser } from '../../shared/schemas';
import type { AuthService } from '../auth/service';
import { SESSION_COOKIE, parseCookies } from '../auth/session';
import { CSRF_HEADER } from './validate';

export interface AppEnv {
  Variables: {
    requestId: string;
    user: SessionUser;
    csrfToken: string;
    clientIp: string;
  };
}

/** The Bun entrypoint injects this trusted header from the socket address. */
export function clientIpFrom(headers: Headers): string {
  return headers.get('x-client-ip')?.trim() || 'unknown';
}

export function requestContext() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set('requestId', requestId);
    c.set('clientIp', clientIpFrom(c.req.raw.headers));
    c.header('x-request-id', requestId);
    await next();
  });
}

/**
 * Strict security headers. The development CSP is relaxed only where Vite's HMR
 * needs it; the production policy allows no inline script or style at all.
 */
export function securityHeaders(config: AppConfig) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const isDev = config.env !== 'production';
    const csp = [
      "default-src 'self'",
      `script-src 'self'${isDev ? " 'unsafe-inline'" : ''}`,
      `style-src 'self'${isDev ? " 'unsafe-inline'" : ''}`,
      // `blob:` is required for the local photo preview before upload.
      "img-src 'self' data: blob:",
      "font-src 'self'",
      `connect-src 'self'${isDev ? ' ws: http://127.0.0.1:*' : ''}`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');

    const headers: Record<string, string> = {
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=()',
      'X-Request-Id': c.get('requestId'),
    };
    if (config.cookieSecure) headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
    if (c.req.path.startsWith('/api/')) headers['Cache-Control'] = 'no-store';

    await next();

    // Applied to the final response, which includes raw `Response` objects from
    // the static handler that never pass through `c.json()`.
    // Clone headers if they are immutable (e.g., from Cloudflare Assets).
    try {
      for (const [name, value] of Object.entries(headers)) {
        if (value) c.res.headers.set(name, value);
      }
    } catch {
      // Headers are immutable; create a new response with mutable headers
      const newHeaders = new Headers(c.res.headers);
      for (const [name, value] of Object.entries(headers)) {
        if (value) newHeaders.set(name, value);
      }
      c.res = new Response(c.res.body, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers: newHeaders,
      });
    }
  });
}

function normalizeOrigin(origin: string): string | null {
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF defence in depth: SameSite=Strict cookies plus an Origin allow-list plus a
 * per-session token header for authenticated mutations. Non-browser clients
 * (no Origin header) still need the token.
 */
export function originGuard(config: AppConfig) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

    const origin = c.req.header('origin');
    if (origin) {
      const requestUrl = new URL(c.req.url);
      const normalized = normalizeOrigin(origin);
      const sameOrigin = normalized === requestUrl.origin;
      const allowListed = normalized !== null && config.allowedOrigins.includes(normalized);
      if (!sameOrigin && !allowListed) {
        return c.json({ error: { code: 'origin_not_allowed', message: 'Request origin is not allowed' } }, 403);
      }
    }
    return next();
  });
}

const MAX_TRACKED_KEYS = 5000;

/**
 * In-process fixed-window limiter.
 *
 * The bucket map is capped: a flood of unique client addresses cannot exhaust
 * memory. When every bucket is still live the oldest is evicted, which trades a
 * narrow bypass risk under a distributed attack for a hard memory bound. A
 * shared limiter (Redis) is the production answer; `check` is the seam.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly rule: RateLimitRule,
    private readonly now: () => Date = () => new Date(),
    private readonly maxKeys: number = MAX_TRACKED_KEYS,
  ) {}

  check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const current = this.now().getTime();
    const bucket = this.buckets.get(key);

    if (!bucket || bucket.resetAt <= current) {
      // Re-inserting keeps Map order aligned with freshness, so eviction below
      // removes the least recently created bucket.
      this.buckets.delete(key);
      this.makeRoom(current);
      this.buckets.set(key, { count: 1, resetAt: current + this.rule.windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (bucket.count >= this.rule.max) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)) };
    }

    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Number of tracked keys; exposed for tests and operational metrics. */
  size(): number {
    return this.buckets.size;
  }

  private makeRoom(current: number): void {
    if (this.buckets.size < this.maxKeys) return;
    for (const [key, value] of this.buckets) {
      if (value.resetAt <= current) this.buckets.delete(key);
    }
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next();
      if (oldest.done) break;
      this.buckets.delete(oldest.value);
    }
  }
}

export function rateLimit(rule: RateLimitRule, keyFor: (c: Context<AppEnv>) => string) {
  const limiter = new RateLimiter(rule);
  return createMiddleware<AppEnv>(async (c, next) => {
    const result = limiter.check(keyFor(c));
    if (!result.allowed) {
      return c.json(
        {
          error: {
            code: 'rate_limited',
            message: `Too many requests. Try again in ${result.retryAfterSeconds} seconds.`,
          },
        },
        429,
        { 'retry-after': String(result.retryAfterSeconds) },
      );
    }
    await next();
  });
}

/**
 * Resolves the session cookie on every request. Authentication itself is
 * enforced per route so public intake stays open while the console is closed.
 */
export function sessionLoader(auth: AuthService) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const cookies = parseCookies(c.req.header('cookie'));
    const session = await auth.authenticate(cookies[SESSION_COOKIE]);
    if (session) {
      c.set('user', session.user);
      c.set('csrfToken', session.csrfToken);
    }
    await next();
  });
}

export function requireAuth() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!c.get('user')) {
      return c.json({ error: { code: 'unauthorized', message: 'Sign in to continue' } }, 401);
    }
    return next();
  });
}

export function requireCsrf() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const supplied = c.req.header(CSRF_HEADER);
    const expected = c.get('csrfToken');
    if (!expected || !supplied || supplied.length !== expected.length) {
      return c.json({ error: { code: 'csrf_failed', message: 'Security token missing or invalid' } }, 403);
    }
    // Constant-time comparison over fixed-length random tokens.
    let mismatch = 0;
    for (let index = 0; index < expected.length; index += 1) {
      mismatch |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
    }
    if (mismatch !== 0) {
      return c.json({ error: { code: 'csrf_failed', message: 'Security token missing or invalid' } }, 403);
    }
    return next();
  });
}

/**
 * Authenticated mutations are also rate limited per operator. The public intake
 * and login limits are keyed by address; a signed-in account gets its own budget
 * so one compromised session cannot hammer the write path.
 */
export function mutationRateLimit(rule: RateLimitRule) {
  const limiter = new RateLimiter(rule);
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    const result = limiter.check(`user:${user?.id ?? 'anonymous'}`);
    if (!result.allowed) {
      return c.json(
        {
          error: {
            code: 'rate_limited',
            message: `Too many changes. Try again in ${result.retryAfterSeconds} seconds.`,
          },
        },
        429,
        { 'retry-after': String(result.retryAfterSeconds) },
      );
    }
    await next();
  });
}

/**
 * Everything an authenticated console mutation needs. Pairing them here stops a
 * new write route from forgetting CSRF or the mutation budget, which is easy to
 * miss route by route.
 */
export function operatorMutation(rule?: RateLimitRule) {
  return [requireAuth(), requireCsrf(), ...(rule ? [mutationRateLimit(rule)] : [])] as const;
}
