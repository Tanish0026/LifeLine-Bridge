import type { AssessmentCheck, Extraction } from '../../../shared/schemas';
import { RAIN_CODES, THUNDERSTORM_CODES } from '../weather';
import type { AssessmentDeps } from './deps';
import { WEATHER_SENSITIVE } from './rules';

/** Does live weather at the reported coordinates support or weaken the report? */
export async function buildWeatherCheck(extraction: Extraction, deps: AssessmentDeps): Promise<AssessmentCheck> {
  const base = { id: 'live_weather', label: 'Live weather corroboration' };

  if (!WEATHER_SENSITIVE.has(extraction.category)) {
    return { ...base, outcome: 'unavailable', detail: 'Not applicable for this hazard type.' };
  }
  if (!deps.weatherEnabled) {
    return { ...base, outcome: 'unavailable', detail: 'Live weather checks are disabled in configuration.' };
  }
  const { latitude, longitude } = extraction.location;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return { ...base, outcome: 'unavailable', detail: 'No coordinates for this report; add a known location.' };
  }

  const snapshot = await deps.weather.current(latitude, longitude);
  if (!snapshot) {
    return { ...base, outcome: 'unavailable', detail: 'Weather service did not respond; no corroboration derived.' };
  }

  const rainy = RAIN_CODES.has(snapshot.weatherCode) || snapshot.precipitationMm > 0.2;
  const storm = THUNDERSTORM_CODES.has(snapshot.weatherCode);
  const conditions = `${snapshot.precipitationMm.toFixed(1)} mm/h precipitation, ${snapshot.windSpeedKmh.toFixed(0)} km/h wind, ${snapshot.temperatureC.toFixed(0)} °C at ${snapshot.fetchedAt.slice(11, 16)} UTC.`;

  if (extraction.category === 'flood') {
    if (rainy || storm)
      return { ...base, outcome: 'pass', detail: `Active rainfall supports a flood report. ${conditions}` };
    return {
      ...base,
      outcome: 'warn',
      detail: `No current rainfall at these coordinates. Possible upstream release, coastal flooding or a false report. ${conditions}`,
    };
  }

  if (extraction.category === 'fire') {
    if (snapshot.temperatureC >= 35 || snapshot.windSpeedKmh >= 30)
      return { ...base, outcome: 'pass', detail: `Hot or windy conditions support fire spread. ${conditions}` };
    return { ...base, outcome: 'warn', detail: `Conditions neither confirm nor contradict a fire. ${conditions}` };
  }

  if (snapshot.precipitationMm >= 2 || snapshot.windSpeedKmh >= 45) {
    return { ...base, outcome: 'pass', detail: `Severe weather is a plausible cause for this report. ${conditions}` };
  }
  return { ...base, outcome: 'warn', detail: `No severe weather at these coordinates. ${conditions}` };
}
