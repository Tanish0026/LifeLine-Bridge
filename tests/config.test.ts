import { describe, expect, test } from 'bun:test';
import { ConfigError, isProduction, loadConfig } from '../src/server/config';

/**
 * Configuration is the first trust boundary: a bad PORT, a weak seed password or
 * an unknown environment must stop the process instead of failing later in a
 * request. These tests pin the defaults and every validation branch.
 */

describe('configuration defaults', () => {
  test('development defaults are safe and explicit', () => {
    const config = loadConfig({});

    expect(config.env).toBe('development');
    expect(config.port).toBe(8787);
    expect(config.databasePath).toBe('./data/lifeline.sqlite');
    expect(config.sessionTtlHours).toBe(12);
    expect(config.cookieSecure).toBe(false);
    expect(config.allowedOrigins).toEqual([]);
    expect(config.geminiApiKey).toBeNull();
    expect(config.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(config.geminiTimeoutMs).toBe(20_000);
    expect(config.weatherEnabled).toBe(true);
    expect(config.weatherTimeoutMs).toBe(4_000);
    expect(config.seedOperator).toBeNull();
    expect(config.rateLimits.ingest).toEqual({ windowMs: 60_000, max: 20 });
    expect(config.rateLimits.login).toEqual({ windowMs: 300_000, max: 10 });
    expect(config.rateLimits.mutation).toEqual({ windowMs: 60_000, max: 120 });
    expect(config.logLevel).toBe('info');
    expect(isProduction(config)).toBe(false);
  });

  test('production turns on secure cookies and HSTS-eligible config', () => {
    const config = loadConfig({ APP_ENV: 'production' });
    expect(config.env).toBe('production');
    expect(config.cookieSecure).toBe(true);
    expect(isProduction(config)).toBe(true);
  });

  test('test environment keeps logs quiet without changing security defaults', () => {
    const config = loadConfig({ APP_ENV: 'test' });
    expect(config.logLevel).toBe('error');
    expect(config.cookieSecure).toBe(false);
  });

  test('NODE_ENV is honoured when APP_ENV is absent, and APP_ENV wins', () => {
    expect(loadConfig({ NODE_ENV: 'production' }).env).toBe('production');
    expect(loadConfig({ NODE_ENV: 'production', APP_ENV: 'test' }).env).toBe('test');
  });

  test('an unknown environment is rejected', () => {
    expect(() => loadConfig({ APP_ENV: 'staging' })).toThrow(ConfigError);
    expect(() => loadConfig({ APP_ENV: 'staging' })).toThrow(/APP_ENV must be one of/);
  });
});

describe('numeric and boolean parsing', () => {
  test('boolean values accept common spellings and reject nonsense', () => {
    for (const value of ['1', 'true', 'YES', 'on']) {
      expect(loadConfig({ WEATHER_ENABLED: value }).weatherEnabled).toBe(true);
    }
    for (const value of ['0', 'false', 'No', 'OFF']) {
      expect(loadConfig({ WEATHER_ENABLED: value }).weatherEnabled).toBe(false);
    }
    expect(() => loadConfig({ WEATHER_ENABLED: 'sometimes' })).toThrow(ConfigError);
  });

  test('port 0 is allowed for ephemeral hosting ports', () => {
    expect(loadConfig({ PORT: '0' }).port).toBe(0);
  });

  test('out-of-range and non-integer numbers are rejected with the variable name', () => {
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT must be an integer/);
    expect(() => loadConfig({ PORT: '80.5' })).toThrow(/PORT must be an integer/);
    expect(() => loadConfig({ SESSION_TTL_HOURS: '0' })).toThrow(/SESSION_TTL_HOURS/);
    expect(() => loadConfig({ SESSION_TTL_HOURS: '721' })).toThrow(/SESSION_TTL_HOURS/);
    expect(() => loadConfig({ GEMINI_TIMEOUT_MS: '999' })).toThrow(/GEMINI_TIMEOUT_MS/);
    expect(() => loadConfig({ WEATHER_TIMEOUT_MS: '499' })).toThrow(/WEATHER_TIMEOUT_MS/);
  });

  test('blank numeric values fall back to defaults', () => {
    expect(loadConfig({ PORT: '   ', SESSION_TTL_HOURS: '' }).port).toBe(8787);
    expect(loadConfig({ SESSION_TTL_HOURS: '' }).sessionTtlHours).toBe(12);
  });
});

describe('rate limit configuration', () => {
  test('ingest limits are configurable within bounds', () => {
    const config = loadConfig({
      RATE_LIMIT_INGEST_MAX: '5',
      RATE_LIMIT_INGEST_WINDOW_MS: '1000',
    });
    expect(config.rateLimits.ingest).toEqual({ windowMs: 1_000, max: 5 });
  });

  test('rate limit values outside the accepted range fail fast', () => {
    expect(() => loadConfig({ RATE_LIMIT_INGEST_MAX: '0' })).toThrow(/RATE_LIMIT_INGEST_MAX/);
    expect(() => loadConfig({ RATE_LIMIT_INGEST_MAX: '10001' })).toThrow(/RATE_LIMIT_INGEST_MAX/);
    expect(() => loadConfig({ RATE_LIMIT_INGEST_WINDOW_MS: '999' })).toThrow(/RATE_LIMIT_INGEST_WINDOW_MS/);
  });
});

describe('secrets and operator seed', () => {
  test('a blank Gemini key disables the provider instead of sending an empty header', () => {
    expect(loadConfig({ GEMINI_API_KEY: '   ' }).geminiApiKey).toBeNull();
    expect(loadConfig({ GEMINI_API_KEY: ' test-key ' }).geminiApiKey).toBe('test-key');
  });

  test('seed credentials are normalised and require a 12-character password', () => {
    const seeded = loadConfig({
      SEED_OPERATOR_EMAIL: '  Coordinator@Example.ORG ',
      SEED_OPERATOR_PASSWORD: 'long-enough-password',
    });
    expect(seeded.seedOperator).toEqual({
      email: 'coordinator@example.org',
      password: 'long-enough-password',
      displayName: 'Duty Coordinator',
    });

    expect(() => loadConfig({ SEED_OPERATOR_EMAIL: 'ops@example.org', SEED_OPERATOR_PASSWORD: 'short' })).toThrow(
      /SEED_OPERATOR_PASSWORD must be at least 12 characters/,
    );
  });

  test('half-configured seed credentials are refused instead of silently ignored', () => {
    // An email with no password looks like a misconfiguration, not "no seed".
    expect(() => loadConfig({ SEED_OPERATOR_EMAIL: 'ops@example.org' })).toThrow(
      /SEED_OPERATOR_PASSWORD must be at least 12 characters/,
    );
    // A password without an email has nobody to attach to, so no operator is seeded.
    expect(loadConfig({ SEED_OPERATOR_PASSWORD: 'long-enough-password' }).seedOperator).toBeNull();
  });

  test('the seed display name can be overridden', () => {
    const config = loadConfig({
      SEED_OPERATOR_EMAIL: 'ops@example.org',
      SEED_OPERATOR_PASSWORD: 'long-enough-password',
      SEED_OPERATOR_NAME: '  Night Shift  ',
    });
    expect(config.seedOperator?.displayName).toBe('Night Shift');
  });

  test('the dispatch webhook is disabled by default and requires a valid URL', () => {
    expect(loadConfig({}).dispatchWebhookUrl).toBeNull();
    expect(loadConfig({}).dispatchWebhookSecret).toBeNull();

    expect(() => loadConfig({ DISPATCH_WEBHOOK_URL: 'javascript:alert(1)' })).toThrow(
      /DISPATCH_WEBHOOK_URL must be an http\(s\) URL/,
    );
    expect(() =>
      loadConfig({ DISPATCH_WEBHOOK_URL: 'https://dispatch.example/hook', DISPATCH_WEBHOOK_SECRET: 'short' }),
    ).toThrow(/DISPATCH_WEBHOOK_SECRET must be at least 16 characters/);
    expect(() => loadConfig({ DISPATCH_WEBHOOK_SECRET: '0123456789abcdef' })).toThrow(
      /DISPATCH_WEBHOOK_SECRET requires DISPATCH_WEBHOOK_URL/,
    );

    const configured = loadConfig({
      DISPATCH_WEBHOOK_URL: 'https://dispatch.example/hook',
      DISPATCH_WEBHOOK_SECRET: '0123456789abcdef',
    });
    expect(configured.dispatchWebhookUrl).toBe('https://dispatch.example/hook');
    expect(configured.dispatchWebhookSecret).toBe('0123456789abcdef');
  });

  test('allowed origins are split, trimmed and empty entries dropped', () => {
    const config = loadConfig({
      ALLOWED_ORIGINS: ' https://console.example.org , ,https://partner.example ',
    });
    expect(config.allowedOrigins).toEqual(['https://console.example.org', 'https://partner.example']);
  });
});

describe('logging level', () => {
  test('a known level is accepted case-insensitively', () => {
    expect(loadConfig({ LOG_LEVEL: 'WARN' }).logLevel).toBe('warn');
    expect(loadConfig({ LOG_LEVEL: 'debug' }).logLevel).toBe('debug');
  });

  test('an unknown level is rejected instead of silently disabling the threshold', () => {
    expect(() => loadConfig({ LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL must be one of/);
    expect(loadConfig({ LOG_LEVEL: ' ' }).logLevel).toBe('info');
  });
});
