import { describe, expect, test } from 'bun:test';
import { GeminiError, createGeminiClient } from '../src/server/ai/gemini';
import { EXTRACTION_RESPONSE_SCHEMA } from '../src/server/ai/prompt';
import { expectRejects, testConfig } from './helpers';

const CANDIDATE = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: JSON.stringify({
              title: 'Flood near Adyar bridge',
              summary: 'Water is rising near the Adyar bridge and three children are trapped.',
              category: 'flood',
              severity: 'critical',
              location: { text: 'Adyar, Chennai', region: 'Tamil Nadu, India' },
              peopleAffected: 3,
              vulnerableGroups: ['children'],
              needs: ['rescue'],
              hazards: ['rising water'],
              missingInfo: [],
              lifeThreat: true,
            }),
          },
        ],
      },
      finishReason: 'STOP',
    },
  ],
};

interface Capture {
  url: string;
  init: RequestInit;
}

function stubFetch(responses: (() => Response)[]): { fetchImpl: typeof fetch; calls: Capture[] } {
  const calls: Capture[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      init: init ?? {},
    });
    const next = responses.shift();
    if (!next) return Promise.reject(new Error('unexpected extra provider call'));
    return Promise.resolve(next());
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const config = testConfig({ geminiApiKey: 'test-key-not-a-secret', geminiModel: 'gemini-test-model' });

describe('Gemini transport', () => {
  test('is unavailable, not broken, when no API key is configured', () => {
    expect(createGeminiClient(testConfig({ geminiApiKey: null }))).toBeNull();
  });

  test('sends the key in a header (never the URL) and requests structured output', async () => {
    const { fetchImpl, calls } = stubFetch([() => jsonResponse(CANDIDATE)]);
    const client = createGeminiClient(config, fetchImpl);
    expect(client).not.toBeNull();

    const result = await client!.extract({ text: 'water rising near Adyar, 3 kids trapped', language: 'en' });

    expect(result).toMatchObject({ category: 'flood', peopleAffected: 3 });
    expect(calls).toHaveLength(1);

    const call = calls[0]!;
    expect(call.url).toContain('/gemini-test-model:generateContent');
    expect(call.url).not.toContain('test-key');
    expect(new Headers(call.init.headers).get('x-goog-api-key')).toBe('test-key-not-a-secret');

    const rawBody = typeof call.init.body === 'string' ? call.init.body : '{}';
    const body = JSON.parse(rawBody) as {
      systemInstruction: { parts: { text: string }[] };
      contents: { parts: { text: string }[] }[];
      generationConfig: { responseMimeType: string; responseSchema: unknown; temperature: number };
    };
    expect(body.systemInstruction.parts[0]?.text).toContain('untrusted data');
    expect(body.contents[0]?.parts[0]?.text).toContain('<report>');
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toEqual(EXTRACTION_RESPONSE_SCHEMA);
    expect(body.generationConfig.temperature).toBeLessThan(0.5);
  });

  test('forwards a validated image as inline data alongside the text', async () => {
    const { fetchImpl, calls } = stubFetch([() => jsonResponse(CANDIDATE)]);
    const client = createGeminiClient(config, fetchImpl)!;

    await client.extract({
      text: '',
      language: 'en',
      photo: { mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
    });

    const rawBody = calls[0]!.init.body;
    const body = JSON.parse(typeof rawBody === 'string' ? rawBody : '{}') as {
      contents: { parts: Record<string, unknown>[] }[];
    };
    const parts = body.contents[0]!.parts;
    expect(parts.some((part) => 'inlineData' in part)).toBe(true);
    expect(parts.at(-1)).toEqual({ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } });
  });

  test('retries a 503 once and succeeds on the second attempt', async () => {
    const { fetchImpl, calls } = stubFetch([() => jsonResponse({ error: 'busy' }, 503), () => jsonResponse(CANDIDATE)]);
    const client = createGeminiClient(config, fetchImpl)!;

    const result = await client.extract({ text: 'flood in Chennai', language: 'en' });
    expect(result).toMatchObject({ category: 'flood' });
    expect(calls).toHaveLength(2);
  });

  test('does not retry a client error such as 400', async () => {
    const { fetchImpl, calls } = stubFetch([() => jsonResponse({ error: 'bad request' }, 400)]);
    const client = createGeminiClient(config, fetchImpl)!;

    let caught: unknown;
    try {
      await client.extract({ text: 'flood in Chennai', language: 'en' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GeminiError);
    expect((caught as GeminiError).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  test('surfaces a safety block instead of inventing an extraction', async () => {
    const { fetchImpl } = stubFetch([
      () => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
      () => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
    ]);
    const client = createGeminiClient(config, fetchImpl)!;

    await expectRejects(client.extract({ text: 'report', language: 'en' }), /blocked the request/);
  });

  test('rejects a response that is not JSON instead of storing free text', async () => {
    const { fetchImpl } = stubFetch([
      () => jsonResponse({ candidates: [{ content: { parts: [{ text: 'not json at all' }] }, finishReason: 'STOP' }] }),
      () => jsonResponse({ candidates: [{ content: { parts: [{ text: 'still not json' }] }, finishReason: 'STOP' }] }),
    ]);
    const client = createGeminiClient(config, fetchImpl)!;

    await expectRejects(client.extract({ text: 'report', language: 'en' }), /not valid JSON/);
  });

  test('rejects a response with no candidate', async () => {
    const { fetchImpl } = stubFetch([() => jsonResponse({ candidates: [] }), () => jsonResponse({ candidates: [] })]);
    const client = createGeminiClient(config, fetchImpl)!;

    await expectRejects(client.extract({ text: 'report', language: 'en' }), /no candidates/);
  });
});
