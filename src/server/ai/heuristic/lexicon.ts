import type { Category } from '../../../shared/constants';

/**
 * The offline extractor's vocabulary: place names, category keywords, life-threat
 * phrases and the need/hazard/vulnerability rules. Keeping the patterns apart
 * from the extraction algorithm makes a lexicon change reviewable on its own —
 * the flow that consumes them does not move when a phrase is added.
 */

export interface Place {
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

export type CategoryRule = { category: Exclude<Category, 'other'>; keywords: RegExp[] };

export const CATEGORY_RULES: readonly CategoryRule[] = [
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

export const LIFE_THREAT =
  /\b(trapped|stuck|unconscious|not breathing|no pulse|drowning|suffocating|collapsed|burning|fire spreading|bleeding heavily|critical(?:ly)? injured|children alone|elderly alone|active shooting|bedridden|immobile|on oxygen|needs? dialysis|life support|cannot (?:move|evacuate) (?:her|him|them|my \w+))\b/i;

export const VULNERABLE_RULES: readonly { label: string; pattern: RegExp }[] = [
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

export const NEED_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'drinking water', pattern: /\b(water|drinking water|thirsty)\b/i },
  { label: 'food', pattern: /\b(food|hungry|ration|meals?)\b/i },
  { label: 'medical aid', pattern: /\b(medicine|medical|doctor|nurse|first aid|oxygen|insulin|dialysis|ambulance)\b/i },
  { label: 'shelter', pattern: /\b(shelter|roof|tent|homeless|evacuat)\b/i },
  { label: 'rescue', pattern: /\b(rescue|trapped|stuck|save us|pull us out|boat)\b/i },
  { label: 'transport', pattern: /\b(transport|vehicle|evacuation bus|stranded)\b/i },
  { label: 'electricity', pattern: /\b(power|electricity|generator|charging)\b/i },
  { label: 'sanitation', pattern: /\b(sanitation|toilet|sewage|hygiene)\b/i },
];

export const HAZARD_RULES: readonly { label: string; pattern: RegExp }[] = [
  { label: 'rising water', pattern: /\b(rising|water level|increasing|up to (?:my|our) (?:waist|chest|neck))\b/i },
  { label: 'live electrical wires', pattern: /\b(live wire|electric wire|electric shock|hanging wire)\b/i },
  { label: 'gas leak', pattern: /\b(gas leak|smell of gas|lpg leak)\b/i },
  { label: 'fire spreading', pattern: /\b(spreading|spread to|out of control)\b/i },
  { label: 'structural collapse', pattern: /\b(collaps|debris|rubble|sinking)\b/i },
  { label: 'fast-moving water', pattern: /\b(current|fast flow|swept away|washed away)\b/i },
];

export const WORD_NUMBERS: Record<string, number> = {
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

/**
 * A tie between a hazard and a clinical need should keep the hazard: a flooded
 * house with a bedridden patient needs rescue first, and the medical playbook
 * is still available to the coordinator. Hazard categories therefore win ties.
 */
export const CATEGORY_WEIGHT: Record<Category, number> = {
  flood: 3,
  fire: 3,
  structural: 3,
  violence: 3,
  medical: 2,
  traffic: 2,
  utility: 2,
  other: 0,
};
