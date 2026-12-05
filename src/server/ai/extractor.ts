import type { ExtractionEngine } from '../../shared/constants';
import { extractionSchema, type Extraction } from '../../shared/schemas';
import { sanitizeText } from '../../shared/sanitize';
import { GeminiError, type GeminiClient } from './gemini';
import { extractHeuristically } from './heuristic';

export interface ExtractRequest {
  text: string;
  language: string;
  photo?: { mimeType: string; dataBase64: string };
}

export interface ExtractionOutcome {
  extraction: Extraction;
  engine: ExtractionEngine;
  /** Operator-facing explanation when the primary engine was not used. */
  note: string | null;
}

export interface Extractor {
  run(request: ExtractRequest): Promise<ExtractionOutcome>;
}

/**
 * Normalises model output before it becomes domain state: trims, strips markup,
 * removes duplicates, caps array lengths and rejects placeholder values.
 */
export function normalizeExtraction(candidate: Extraction): Extraction {
  const unique = (values: string[], limit: number): string[] =>
    [...new Set(values.map((value) => sanitizeText(value, 80)).filter((value) => value.length > 0))].slice(0, limit);

  const location = {
    text: sanitizeText(candidate.location.text || 'Location not specified', 300) || 'Location not specified',
    ...(candidate.location.region ? { region: sanitizeText(candidate.location.region, 120) } : {}),
    ...(typeof candidate.location.latitude === 'number' && Number.isFinite(candidate.location.latitude)
      ? { latitude: candidate.location.latitude }
      : {}),
    ...(typeof candidate.location.longitude === 'number' && Number.isFinite(candidate.location.longitude)
      ? { longitude: candidate.location.longitude }
      : {}),
  };

  return {
    ...candidate,
    title: sanitizeText(candidate.title, 160) || 'Untriaged report',
    summary: sanitizeText(candidate.summary, 600),
    location,
    peopleAffected: candidate.peopleAffected === null ? null : Math.max(0, Math.round(candidate.peopleAffected)),
    vulnerableGroups: unique(candidate.vulnerableGroups, 10),
    needs: unique(candidate.needs, 12),
    hazards: unique(candidate.hazards, 12),
    missingInfo: unique(candidate.missingInfo, 8),
  };
}

export interface ExtractorDeps {
  gemini: GeminiClient | null;
  fallback?: (request: ExtractRequest) => Extraction;
}

export function createExtractor(deps: ExtractorDeps): Extractor {
  const fallback = deps.fallback ?? extractHeuristically;

  return {
    async run(request) {
      const safeRequest: ExtractRequest = {
        text: sanitizeText(request.text, 4000),
        language: /^[a-zA-Z-]{2,12}$/.test(request.language) ? request.language : 'en',
        ...(request.photo ? { photo: request.photo } : {}),
      };

      if (!deps.gemini) {
        return {
          extraction: fallback(safeRequest),
          engine: 'heuristic',
          note: 'GEMINI_API_KEY is not configured, so the deterministic rule-based extractor was used.',
        };
      }

      try {
        const raw = await deps.gemini.extract(safeRequest);
        const parsed = extractionSchema.safeParse(raw);
        if (!parsed.success) {
          return {
            extraction: fallback(safeRequest),
            engine: 'heuristic',
            note: 'The AI response did not match the extraction schema, so it was discarded and the rule-based extractor was used.',
          };
        }
        return { extraction: normalizeExtraction(parsed.data), engine: 'gemini', note: null };
      } catch (error) {
        const detail = error instanceof GeminiError ? error.message : 'unexpected AI provider error';
        return {
          extraction: fallback(safeRequest),
          engine: 'heuristic',
          note: `Gemini was unavailable (${detail}). The rule-based extractor was used for this report.`,
        };
      }
    },
  };
}
