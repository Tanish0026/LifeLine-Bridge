import { describe, expect, test } from 'bun:test';
import { extractHeuristically } from '../src/server/ai/heuristic';
import { migrate } from '../src/server/db/client';
import { IncidentRepository } from '../src/server/db/incidents.repository';
import { SignalRepository } from '../src/server/db/signals.repository';
import { openSqliteDatabase } from '../src/server/db/sqlite';
import type { Extraction } from '../src/shared/schemas';
import { assessReport } from '../src/server/services/verification';
import type { WeatherChecker, WeatherSnapshot } from '../src/server/services/weather';

const NOW = new Date('2026-06-01T09:00:00.000Z');

const CHENNAI = { text: 'Adyar, Chennai', region: 'Tamil Nadu, India', latitude: 13.08, longitude: 80.27 };

/** A report of the given hazard at known coordinates, so weather can be fetched. */
function extractionFor(category: Extraction['category']): Extraction {
  const base = extractHeuristically({
    language: 'en',
    text: 'Flood water is rising fast near Adyar bridge in Chennai. Three children are stuck on the first floor.',
  });
  return { ...base, category, location: CHENNAI };
}

async function assessWith(weather: WeatherChecker, category: Extraction['category'], weatherEnabled = true) {
  const db = openSqliteDatabase(':memory:');
  await migrate(db);
  const incidents = new IncidentRepository(db);
  const signals = new SignalRepository(db);
  return assessReport(
    { extraction: extractionFor(category), receivedAt: NOW },
    { signals, incidents, weather, weatherEnabled, now: () => NOW },
  );
}

function conditions(overrides: Partial<WeatherSnapshot>): WeatherChecker {
  return {
    current: () =>
      Promise.resolve<WeatherSnapshot>({
        precipitationMm: 0,
        windSpeedKmh: 5,
        temperatureC: 24,
        weatherCode: 0,
        fetchedAt: NOW.toISOString(),
        ...overrides,
      }),
  };
}

const weatherCheck = async (weather: WeatherChecker, category: Extraction['category']) => {
  const assessment = await assessWith(weather, category);
  return assessment.checks.find((check) => check.id === 'live_weather');
};

describe('live weather check for fire reports', () => {
  test('heat supports a fire report', async () => {
    const check = await weatherCheck(conditions({ temperatureC: 41 }), 'fire');
    expect(check?.outcome).toBe('pass');
    expect(check?.detail).toContain('Hot or windy conditions');
  });

  test('strong wind supports fire spread even when mild', async () => {
    const check = await weatherCheck(conditions({ windSpeedKmh: 35 }), 'fire');
    expect(check?.outcome).toBe('pass');
  });

  test('calm, cool conditions neither confirm nor contradict a fire', async () => {
    const check = await weatherCheck(conditions({ temperatureC: 22, windSpeedKmh: 6 }), 'fire');
    expect(check?.outcome).toBe('warn');
    expect(check?.detail).toContain('neither confirm nor contradict');
  });
});

describe('live weather check for other weather-sensitive hazards', () => {
  test('severe rain is a plausible structural cause', async () => {
    const check = await weatherCheck(conditions({ precipitationMm: 3.4 }), 'structural');
    expect(check?.outcome).toBe('pass');
    expect(check?.detail).toContain('plausible cause');
  });

  test('high wind is a plausible traffic cause', async () => {
    const check = await weatherCheck(conditions({ windSpeedKmh: 52 }), 'traffic');
    expect(check?.outcome).toBe('pass');
  });

  test('mild weather warns rather than confirming', async () => {
    const check = await weatherCheck(conditions({ precipitationMm: 0.1, windSpeedKmh: 11 }), 'structural');
    expect(check?.outcome).toBe('warn');
    expect(check?.detail).toContain('No severe weather');
  });

  test('an unrelated hazard is not scored by weather at all', async () => {
    const check = await weatherCheck(conditions({ precipitationMm: 9 }), 'medical');
    expect(check?.outcome).toBe('unavailable');
    expect(check?.detail).toContain('Not applicable');
  });

  test('a provider that returns nothing is unavailable, never failed', async () => {
    const check = await weatherCheck({ current: () => Promise.resolve(null) }, 'fire');
    expect(check?.outcome).toBe('unavailable');
    expect(check?.detail).toContain('did not respond');
  });

  test('disabled weather checks are reported as disabled', async () => {
    const db = openSqliteDatabase(':memory:');
    await migrate(db);
    const assessment = await assessReport(
      { extraction: extractionFor('fire'), receivedAt: NOW },
      {
        signals: new SignalRepository(db),
        incidents: new IncidentRepository(db),
        weather: conditions({ temperatureC: 42 }),
        weatherEnabled: false,
        now: () => NOW,
      },
    );
    const check = assessment.checks.find((entry) => entry.id === 'live_weather');
    expect(check?.outcome).toBe('unavailable');
    expect(check?.detail).toContain('disabled');
  });
});
