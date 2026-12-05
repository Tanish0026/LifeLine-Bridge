export interface WeatherSnapshot {
  precipitationMm: number;
  windSpeedKmh: number;
  temperatureC: number;
  weatherCode: number;
  fetchedAt: string;
}

export interface WeatherChecker {
  current(latitude: number, longitude: number): Promise<WeatherSnapshot | null>;
}

interface OpenMeteoResponse {
  current?: {
    precipitation?: number;
    wind_speed_10m?: number;
    temperature_2m?: number;
    weather_code?: number;
  };
}

const CACHE_TTL_MS = 5 * 60_000;
const CACHE_LIMIT = 200;

/**
 * Live conditions from Open-Meteo (keyless). Corroboration only: a failed or
 * slow lookup degrades to "unavailable" and never blocks intake.
 */
export function createWeatherChecker(options: {
  enabled: boolean;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): WeatherChecker {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const cache = new Map<string, { value: WeatherSnapshot | null; expiresAt: number }>();

  return {
    async current(latitude, longitude) {
      if (!options.enabled) return null;

      const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now().getTime()) return cached.value;

      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', latitude.toFixed(4));
      url.searchParams.set('longitude', longitude.toFixed(4));
      url.searchParams.set('current', 'precipitation,wind_speed_10m,temperature_2m,weather_code');
      url.searchParams.set('timezone', 'UTC');

      let snapshot: WeatherSnapshot | null = null;
      try {
        const response = await fetchImpl(url.toString(), {
          signal: AbortSignal.timeout(options.timeoutMs),
          headers: { accept: 'application/json' },
        });
        if (response.ok) {
          const body = (await response.json()) as OpenMeteoResponse;
          const current = body.current;
          if (
            current &&
            typeof current.precipitation === 'number' &&
            typeof current.wind_speed_10m === 'number' &&
            typeof current.temperature_2m === 'number' &&
            typeof current.weather_code === 'number'
          ) {
            snapshot = {
              precipitationMm: current.precipitation,
              windSpeedKmh: current.wind_speed_10m,
              temperatureC: current.temperature_2m,
              weatherCode: current.weather_code,
              fetchedAt: now().toISOString(),
            };
          }
        }
      } catch {
        snapshot = null;
      }

      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
      cache.set(key, { value: snapshot, expiresAt: now().getTime() + CACHE_TTL_MS });
      return snapshot;
    },
  };
}

export const THUNDERSTORM_CODES = new Set([95, 96, 99]);
export const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
