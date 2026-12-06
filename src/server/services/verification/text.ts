import type { Extraction } from '../../../shared/schemas';

const STOP_WORDS = new Set([
  'the',
  'and',
  'near',
  'at',
  'in',
  'on',
  'of',
  'to',
  'for',
  'from',
  'with',
  'road',
  'street',
  'area',
  'city',
  'district',
  'village',
  'town',
  'block',
  'main',
  'new',
  'old',
  'our',
  'my',
  'we',
  'is',
  'are',
]);

export function areaTokens(value: string): string[] {
  return (
    value
      .toLowerCase()
      // Unicode-aware: keeps letters and digits in any script, drops punctuation.
      .replace(/[^\p{L}\p{N} ]+/gu, ' ')
      .split(/\s+/)
      .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
  );
}

/** Cheap token overlap; deliberately conservative so it does not over-corroborate. */
export function areasOverlap(left: string, right: string): boolean {
  const rightTokens = new Set(areaTokens(right));
  return areaTokens(left).some((token) => rightTokens.has(token));
}

/** ISO timestamp `hours` before the current clock reading. */
export function hoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString();
}

/** The location text the signal and duplicate scans match on. */
export function areaTextFor(extraction: Extraction): string {
  return `${extraction.location.text} ${extraction.location.region ?? ''}`.trim();
}
