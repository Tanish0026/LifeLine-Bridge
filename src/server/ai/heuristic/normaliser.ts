import type { Category } from '../../../shared/constants';
import { sanitizeText } from '../../../shared/sanitize';
import { CATEGORY_RULES, CATEGORY_WEIGHT, WORD_NUMBERS } from './lexicon';

/**
 * Everything that turns raw text into comparable values: sanitising, scoring a
 * category, and reading a headcount without inventing one. No output is produced
 * here — the extractor decides what an unknown value becomes.
 */

/** Capped so a pasted document cannot exhaust the regexes or the database row. */
export const MAX_REPORT_TEXT = 4000;

export function normaliseText(text: string): string {
  return sanitizeText(text, MAX_REPORT_TEXT);
}

export const dedupe = <T>(values: T[]): T[] => [...new Set(values)];

export function matchCategory(text: string): { category: Category; score: number } {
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
