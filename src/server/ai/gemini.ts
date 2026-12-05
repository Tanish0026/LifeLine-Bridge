import type { AppConfig } from '../config';
import { EXTRACTION_RESPONSE_SCHEMA, PHOTO_INSTRUCTION, SYSTEM_INSTRUCTION, buildTextPrompt } from './prompt';

export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiExtractionRequest {
  text: string;
  language: string;
  photo?: { mimeType: string; dataBase64: string };
}

export interface GeminiClient {
  extract(request: GeminiExtractionRequest): Promise<unknown>;
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GeminiError';
  }
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

interface GeminiResponseBody {
  candidates?: {
    content?: { parts?: { text?: string }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

/** Only 429/5xx and transport failures are worth a second attempt. */
function isRetryable(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500;
}

function readCandidateText(body: GeminiResponseBody): string {
  const candidate = body.candidates?.[0];
  if (body.promptFeedback?.blockReason) {
    throw new GeminiError(`Model blocked the request (${body.promptFeedback.blockReason})`);
  }
  if (!candidate) throw new GeminiError('Model returned no candidates');
  const text = (candidate.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  if (text.length === 0)
    throw new GeminiError(`Model returned an empty response (${candidate.finishReason ?? 'unknown'})`);
  return text;
}

/**
 * Thin, dependency-free Gemini client built on the Generative Language REST API.
 * The API key travels in a header (never a URL), is never logged, and the whole
 * call is bounded by an AbortSignal timeout.
 */
export function createGeminiClient(config: AppConfig, fetchImpl: typeof fetch = fetch): GeminiClient | null {
  if (!config.geminiApiKey) return null;
  const apiKey = config.geminiApiKey;
  const endpoint = `${GEMINI_ENDPOINT}/${encodeURIComponent(config.geminiModel)}:generateContent`;

  async function call(parts: GeminiPart[]): Promise<unknown> {
    let lastError: GeminiError | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let status: number | undefined;
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 1500,
              responseMimeType: 'application/json',
              responseSchema: EXTRACTION_RESPONSE_SCHEMA,
            },
          }),
          signal: AbortSignal.timeout(config.geminiTimeoutMs),
        });
        status = response.status;

        if (!response.ok) {
          // Diagnostic detail is kept out of the operator-facing message on
          // purpose: provider errors can echo request content.
          await response.text().catch(() => '');
          lastError = new GeminiError(`Gemini request failed with status ${response.status}`, status);
          if (!isRetryable(status)) throw lastError;
        } else {
          const body = (await response.json()) as GeminiResponseBody;
          const text = readCandidateText(body);
          try {
            return JSON.parse(text) as unknown;
          } catch {
            throw new GeminiError('Model response was not valid JSON');
          }
        }
      } catch (error) {
        if (error instanceof GeminiError && !isRetryable(error.status) && error.status !== undefined) throw error;
        const message = error instanceof Error ? error.message : 'Unknown transport error';
        lastError =
          error instanceof GeminiError ? error : new GeminiError(`Gemini transport error: ${message}`, status);
      }

      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
    }

    throw lastError ?? new GeminiError('Gemini request failed');
  }

  return {
    extract(request) {
      const parts: GeminiPart[] = [{ text: buildTextPrompt(request.text, request.language) }];
      if (request.photo) {
        parts.push({ text: PHOTO_INSTRUCTION });
        parts.push({ inlineData: { mimeType: request.photo.mimeType, data: request.photo.dataBase64 } });
      }
      return call(parts);
    },
  };
}
