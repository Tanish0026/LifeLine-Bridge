import { CATEGORY_LABELS, type Category, type Severity } from '../../shared/constants';
import type { Extraction } from '../../shared/schemas';
import { sanitizeText } from '../../shared/sanitize';

/**
 * Deterministic, offline extractor.
 *
 * Two jobs: (1) keep the product usable when no model credential is present, and
 * (2) act as a sanity net when a model is configured. It is intentionally
 * conservative — unknown counts stay null rather than being guessed.
 */

interface Place {
  name: string;
  region: string;
  latitude: number;
  longitude: number;
}

/**
 * Small, extensible gazetteer used to attach coordinates when a report names a
 * known city. Real deployments would swap this for a geocoder; the interface is
 * the same so the swap is a one-file change.
 */
export const GAZETTEER: readonly Place[] = [
  { name: 'Chennai', region: 'Tamil Nadu, India', latitude: 13.0827, longitude: 80.2707 },
  { name: 'Mumbai', region: 'Maharashtra, India', latitude: 19.076, longitude: 72.8777 },
  { name: 'Kolkata', region: 'West Bengal, India', latitude: 22.5726, longitude: 88.3639 },
  { name: 'Delhi', region: 'Delhi, India', latitude: 28.6139, longitude: 77.209 },
  { name: 'Bengaluru', region: 'Karnataka, India', latitude: 12.9716, longitude: 77.5946 },
  { name: 'Kochi', region: 'Kerala, India', latitude: 9.9312, longitude: 76.2673 },
  { name: 'Guwahati', region: 'Assam, India', latitude: 26.1445, longitude: 91.7362 },
  { name: 'Patna', region: 'Bihar, India', latitude: 25.5941, longitude: 85.1376 },
  { name: 'Bhubaneswar', region: 'Odisha, India', latitude: 20.2961, longitude: 85.8245 },
  { name: 'Karachi', region: 'Sindh, Pakistan', latitude: 24.8607, longitude: 67.0011 },
  { name: 'Dhaka', region: 'Dhaka, Bangladesh', latitude: 23.8103, longitude: 90.4125 },
  { name: 'Colombo', region: 'Western, Sri Lanka', latitude: 6.9271, longitude: 79.8612 },
  { name: 'Jakarta', region: 'Jakarta, Indonesia', latitude: -6.2088, longitude: 106.8456 },
  { name: 'Manila', region: 'Metro Manila, Philippines', latitude: 14.5995, longitude: 120.9842 },
  { name: 'Nairobi', region: 'Nairobi, Kenya', latitude: -1.2921, longitude: 36.8219 },
  { name: 'Lagos', region: 'Lagos, Nigeria', latitude: 6.5244, longitude: 3.3792 },
];

type CategoryRule = { category: Exclude<Category, 'other'>; keywords: RegExp[] };

const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    category: 'medical',
    keywords: [
      /\bunconscious\b/i,
      /\bnot breathing\b/i,
      /\bchest pain\b/i,
      /\bbleeding\b/i,
      /\bstroke\b/i,
      /\bseizure\b/i,
      /\bambulance\b/i,
      /\bpregnan/i,
      /\blabou?r pains?\b/i,
      /\binjur/i,
      /\bmedical\b/i,
      /\bhospital\b/i,
    ],
  },
  {
    category: 'flood',
    keywords: [
      /\bflood/i,
      /\bwater ?logg/i,
      /\bsubmerg/i,
      /\brising water\b/i,
      // Allows adverbs between the noun and verb: "water is still rising".
      /\bwater\b[^.]{0,20}\b(?:rising|entering|coming up|logging)\b/i,
      /\bwater\b[^.]{0,40}\b(?:floor|home|house|street|lane|village)\b/i,
      /\b(?:need|send|arrange) (?:a |the )?(?:boat|rescue boat)\b/i,
      /\bdrown/i,
      /\bdam\b/i,
      /\boverflow/i,
      /\bhigh tide\b/i,
      /\bstorm\b/i,
      /\btorrential\b/i,
    ],
  },
  {
    category: 'fire',
    keywords: [/\bfire\b/i, /\bsmoke\b/i, /\bburn/i, /\bblaze\b/i, /\bexplos/i, /\bcylinder leak\b/i, /\bgas leak\b/i],
  },
  {
    category: 'structural',
    keywords: [
      /\bcollaps/i,
      /\bbuilding (?:crack|lean|tilt|sink)/i,
      /\bwall (?:fell|collapsed)\b/i,
      /\bdebris\b/i,
      /\bearthquake\b/i,
      /\brubble\b/i,
    ],
  },
  {
    category: 'violence',
    keywords: [
      /\battack/i,
      /\bassault/i,
      /\bgun\b/i,
      /\bweapon\b/i,
      /\bmob\b/i,
      /\bstampede\b/i,
      /\bviolen/i,
      /\bharass/i,
      /\briot\b/i,
    ],
  },
  {
    category: 'traffic',
    keywords: [
      /\btraffic\b/i,
      /\broad\b/i,
      /\bblocked\b/i,
      /\baccident\b/i,
      /\bvehicle\b/i,
      /\bbridge closed\b/i,
      /\btree (?:has |is )?(?:fallen|blocking|down)\b/i,
      /\blandslide on (?:the )?road\b/i,
    ],
  },
  {
    category: 'utility',
    keywords: [
      /\bpower (?:cut|outage|leak)\b/i,
      /\bno electricity\b/i,
      /\btransformer\b/i,
      /\bwater supply\b/i,
      /\bpipeline burst\b/i,
      /\bsewer\b/i,
    ],
  },
];

const LIFE_THREAT =
  /\b(trapped|stuck|unconscious|not breathing|no pulse|drowning|suffocating|collapsed|burning|fire spreading|bleeding heavily|critical(?:ly)? injured|children alone|elderly alone|active shooting|bedridden|immobile|on oxygen|needs? dialysis|life support|cannot (?:move|evacuate) (?:her|him|them|my \w+))\b/i;

const VULNERABLE_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'children', pattern: /\b(child|children|kid|kids|infant|baby|babies|toddler)\b/i },
  {
    label: 'elderly',
    pattern: /\b(elderly|old (?:man|woman|people)|senior citizen|grandmother|grandfather|bedridden)\b/i,
  },
  { label: 'pregnant', pattern: /\b(pregnan|expecting mother|labou?r)\b/i },
  {
    label: 'persons with disability',
    pattern: /\b(disabled|wheelchair|blind|deaf|special needs|bedridden|immobile|cannot walk)\b/i,
  },
  { label: 'injured', pattern: /\b(injur|wounded|bleeding|fracture|burn(?:ed|t)?)\b/i },
];

const NEED_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'drinking water', pattern: /\b(water|drinking water|thirsty)\b/i },
  { label: 'food', pattern: /\b(food|hungry|ration|meals?)\b/i },
  { label: 'medical aid', pattern: /\b(medicine|medical|doctor|nurse|first aid|oxygen|insulin|dialysis|ambulance)\b/i },
  { label: 'shelter', pattern: /\b(shelter|roof|tent|homeless|evacuat)\b/i },
  { label: 'rescue', pattern: /\b(rescue|trapped|stuck|save us|pull us out|boat)\b/i },
  { label: 'transport', pattern: /\b(transport|vehicle|evacuation bus|stranded)\b/i },
  { label: 'electricity', pattern: /\b(power|electricity|generator|charging)\b/i },
  { label: 'sanitation', pattern: /\b(sanitation|toilet|sewage|hygiene)\b/i },
];

const HAZARD_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'rising water', pattern: /\b(rising|water level|increasing|up to (?:my|our) (?:waist|chest|neck))\b/i },
  { label: 'live electrical wires', pattern: /\b(live wire|electric wire|electric shock|hanging wire)\b/i },
  { label: 'gas leak', pattern: /\b(gas leak|smell of gas|lpg leak)\b/i },
  { label: 'fire spreading', pattern: /\b(spreading|spread to|out of control)\b/i },
  { label: 'structural collapse', pattern: /\b(collaps|debris|rubble|sinking)\b/i },
  { label: 'fast-moving water', pattern: /\b(current|fast flow|swept away|washed away)\b/i },
];

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  hundred: 100,
};

const DEDUPE = <T>(values: T[]): T[] => [...new Set(values)];

/**
 * A tie between a hazard and a clinical need should keep the hazard: a flooded
 * house with a bedridden patient needs rescue first, and the medical playbook
 * is still available to the coordinator. Hazard categories therefore win ties.
 */
const CATEGORY_WEIGHT: Record<Category, number> = {
  flood: 3,
  fire: 3,
  structural: 3,
  violence: 3,
  medical: 2,
  traffic: 2,
  utility: 2,
  other: 0,
};

function matchCategory(text: string): { category: Category; score: number } {
  let best: { category: Category; score: number } = { category: 'other', score: 0 };
  for (const rule of CATEGORY_RULES) {
    const score = rule.keywords.reduce((total, pattern) => total + (pattern.test(text) ? 1 : 0), 0);
    const wins =
      score > best.score ||
      (score > 0 && score === best.score && CATEGORY_WEIGHT[rule.category] > CATEGORY_WEIGHT[best.category]);
    if (wins) best = { category: rule.category, score };
  }
  return best;
}

/** Handles "3 kids", "family of 5" and "two elderly people". */
export function extractPeopleCount(text: string): number | null {
  const explicit = text.match(
    /\b(\d{1,4})\s*(?:people|persons?|kids|children|families|family members|villagers|residents|passengers|patients|men|women|elderly)\b/i,
  );
  if (explicit?.[1]) {
    const parsed = Number(explicit[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  const familyOf = text.match(/\bfamily of\s+(\d{1,4}|[a-z]+)\b/i);
  if (familyOf?.[1]) {
    const token = familyOf[1].toLowerCase();
    const value = /^\d+$/.test(token) ? Number(token) : WORD_NUMBERS[token];
    if (value && value > 0) return value;
  }

  const words = text.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\s+(?:people|persons?|kids|children|elderly|men|women)\b/i,
  );
  if (words?.[1]) {
    const value = WORD_NUMBERS[words[1].toLowerCase()];
    if (value) return value;
  }

  return null;
}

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
  if (/\b(smoke|rising|spreading|blocked|no water|no power|stranded)\b/i.test(text)) return 'moderate';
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

/** Never throws: every branch returns a schema-valid extraction. */
export function extractHeuristically(input: { text: string; language: string }): Extraction {
  const text = sanitizeText(input.text, 4000);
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

  const vulnerableGroups = DEDUPE(VULNERABLE_RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label));
  const needs = DEDUPE(NEED_RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label)).slice(0, 12);
  const hazards = DEDUPE(HAZARD_RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.label)).slice(0, 12);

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
