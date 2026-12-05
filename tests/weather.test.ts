import { describe, expect, test } from 'bun:test';
import { createWeatherChecker } from '../src/server/services/weather';

const NOW = new Date('2026-06-01T09:00:00.000Z');

function stubFetch(responses: (() => Response)[]) {
  let calls = 0;
  const fetchImpl = (() => {
    calls += 1;
    const next = responses.shift();
    if (!next) return Promise.reject(new Error('unexpected extra weather call'));
    return Promise.resolve(next());
  }) as unknown as typeof fetch;
  return { fetchImpl, calls: () => calls };
}

function ok(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}

const CONDITIONS = { current: { precipitation: 4.2, wind_speed_10m: 22, temperature_2m: 27, weather_code: 63 } };

describe('Open-Meteo weather corroboration', () => {
  test('returns a parsed snapshot and never calls the provider while disabled', async () => {
    const stub = stubFetch([() => ok(CONDITIONS)]);
    const enabled = createWeatherChecker({ enabled: true, timeoutMs: 500, fetchImpl: stub.fetchImpl, now: () => NOW });

    expect(await enabled.current(13.0827, 80.2707)).toEqual({
      precipitationMm: 4.2,
      windSpeedKmh: 22,
      temperatureC: 27,
      weatherCode: 63,
      fetchedAt: NOW.toISOString(),
    });

    const disabled = createWeatherChecker({
      enabled: false,
      timeoutMs: 500,
      fetchImpl: stub.fetchImpl,
      now: () => NOW,
    });
    expect(await disabled.current(13.0827, 80.2707)).toBeNull();
    expect(stub.calls()).toBe(1);
  });

  test('serves a repeated coordinate from cache inside the TTL', async () => {
    const stub = stubFetch([() => ok(CONDITIONS)]);
    const checker = createWeatherChecker({ enabled: true, timeoutMs: 500, fetchImpl: stub.fetchImpl, now: () => NOW });

    await checker.current(13.0827, 80.2707);
    await checker.current(13.083, 80.2705);
    expect(stub.calls()).toBe(1);
  });

  test('a provider failure or malformed payload degrades to null, never a throw', async () => {
    const stub = stubFetch([
      () => new Response('down', { status: 503 }),
      () => ok({ current: { precipitation: 'wet' } }),
    ]);
    const checker = createWeatherChecker({ enabled: true, timeoutMs: 500, fetchImpl: stub.fetchImpl, now: () => NOW });

    expect(await checker.current(1, 2)).toBeNull();
    expect(await checker.current(3, 4)).toBeNull();
  });

  test('a transport rejection is contained', async () => {
    const checker = createWeatherChecker({
      enabled: true,
      timeoutMs: 500,
      fetchImpl: (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch,
      now: () => NOW,
    });
    expect(await checker.current(1, 2)).toBeNull();
  });
});
