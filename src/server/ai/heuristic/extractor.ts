import { CATEGORY_LABELS, type Category, type Severity } from '../../../shared/constants';
import type { Extraction } from '../../../shared/schemas';
import { sanitizeText } from '../../../shared/sanitize';
import { GAZETTEER, HAZARD_RULES, LIFE_THREAT, NEED_RULES, VULNERABLE_RULES, type Place } from './lexicon';
import { dedupe, extractPeopleCount, matchCategory, normaliseText } from './normaliser';

/**
 * Deterministic, offline extractor.
 *
 * Two jobs: (1) keep the product usable when no model credential is present, and
 * (2) act as a sanity net when a model is configured. It is intentionally
 * conservative — unknown counts stay null rather than being guessed.
 */

function findPlace(text: string): Place | null {
  const lower = text.toLowerCase();
  return GAZETTEER.find((place) => lower.includes(place.name.toLowerCase())) ?? null;
}

function locate(text: string): Extraction['location'] {
  const place = findPlace(text);
  const landmark = text.match(/\b(?:near|beside|behind|opposite|next to|at|on|in)\s+([^.,;:\n]{3,60})/i)?.[1]?.trim();
  const cleanedLandmark = landmark ? sanitizeText(landmark, 80).replace(/\s+/g, ' ') : null;

  if (place) {
    // Avoid "Adyar bridge Chennai, Chennai" when the landmark already names the city.
    const includesPlace = cleanedLandmark?.toLowerCase().includes(place.name.toLowerCase()) ?? false;
    return {
      text: cleanedLandmark ? (includesPlace ? cleanedLandmark : `${cleanedLandmark}, ${place.name}`) : place.name,
      region: place.region,
      latitude: place.latitude,
      longitude: place.longitude,
    };
  }

  if (cleanedLandmark) return { text: cleanedLandmark };
  return { text: 'Location not specified' };
}

function inferSeverity(text: string, lifeThreat: boolean, peopleAffected: number | null): Severity {
  if (lifeThreat) return 'critical';
  if (/\b(minor|small|slight|no one hurt|nobody hurt)\b/i.test(text)) return 'low';
  if (peopleAffected !== null && peopleAffected >= 20) return 'high';
  if (/\b(urgent|severe|large|major|many people|whole (?:street|village|building))\b/i.test(text)) return 'high';
  // No escalation evidence: moderate is the conservative floor for a report
  // that has not been verified yet.
  return 'moderate';
}

function buildTitle(text: string, category: Category, location: Extraction['location']): string {
  const firstSentence = text.split(/(?<=[.!?])\s|\n/)[0]?.trim() ?? '';
  const base = firstSentence.length >= 8 ? firstSentence : `${CATEGORY_LABELS[category]} report`;
  const clipped = base.length > 110 ? `${base.slice(0, 107).trimEnd()}…` : base;
  const withLocation =
    location.text !== 'Location not specified' && !clipped.toLowerCase().includes(location.text.toLowerCase())
      ? `${clipped} — ${location.text}`
      : clipped;
  return withLocation.slice(0, 160);
}

function labelsFor(rules: readonly { label: string; pattern: RegExp }[], text: string, limit: number): string[] {
  return dedupe(rules.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label)).slice(0, limit);
}

/** Never throws: every branch returns a schema-valid extraction. */
export function extractHeuristically(input: { text: string; language: string }): Extraction {
  const text = normaliseText(input.text);
  const hasText = text.trim().length > 0;

  if (!hasText) {
    return {
      title: 'Photo report awaiting description',
      summary:
        'A photo report was submitted without a description and no vision model is configured. Add a short description so this report can be triaged.',
      category: 'other',
      severity: 'moderate',
      location: { text: 'Location not specified' },
      peopleAffected: null,
      vulnerableGroups: [],
      needs: [],
      hazards: [],
      missingInfo: ['Written description of the situation', 'Exact location', 'Number of people affected'],
      lifeThreat: false,
    };
  }

  const { category } = matchCategory(text);
  const lifeThreat = LIFE_THREAT.test(text);
  const peopleAffected = extractPeopleCount(text);
  const location = locate(text);
  const severity = inferSeverity(text, lifeThreat, peopleAffected);

  const vulnerableGroups = labelsFor(VULNERABLE_RULES, text, Infinity);
  const needs = labelsFor(NEED_RULES, text, 12);
  const hazards = labelsFor(HAZARD_RULES, text, 12);

  const missingInfo: string[] = [];
  if (location.text === 'Location not specified') missingInfo.push('Exact location or landmark');
  if (peopleAffected === null) missingInfo.push('Number of people affected');
  if (needs.length === 0) missingInfo.push('What is needed most right now');
  if (hazards.length === 0) missingInfo.push('Any ongoing hazard (water level, fire, wires)');

  const summaryBase = text.length > 280 ? `${text.slice(0, 277).trimEnd()}…` : text;

  return {
    title: buildTitle(text, category, location),
    summary:
      summaryBase.length >= 10 ? summaryBase : `${CATEGORY_LABELS[category]} reported. ${summaryBase}`.slice(0, 600),
    category,
    severity,
    location,
    peopleAffected,
    vulnerableGroups,
    needs,
    hazards,
    missingInfo: missingInfo.slice(0, 8),
    lifeThreat,
  };
}
