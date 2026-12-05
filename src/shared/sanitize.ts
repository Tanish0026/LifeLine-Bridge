/**
 * Input hygiene. Applied to every free-text field before it is stored, logged or
 * handed to the model, so downstream code can assume: no control characters,
 * no markup, bounded length, no obvious personal identifiers in derived text.
 */

const HTML_TAG = /<\/?[a-z][^>]*>/gi;

/**
 * Removes C0 controls and DEL while keeping newlines and tabs. Implemented as a
 * code-point filter so the intent is explicit and no control-character regex is
 * needed.
 */
function stripControlCharacters(value: string): string {
  let output = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const isControl = (code < 0x20 && character !== '\n' && character !== '\t') || code === 0x7f;
    if (!isControl) output += character;
  }
  return output;
}
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const LONG_ID = /\b\d{12,}\b/g;

export interface RedactionResult {
  redacted: string;
  findings: { type: 'email' | 'phone' | 'identifier'; count: number }[];
}

/** Collapses whitespace without destroying paragraph intent. */
export function normalizeWhitespace(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Makes model- or user-supplied text safe to store and render. */
export function sanitizeText(value: string, maxLength = 4000): string {
  return normalizeWhitespace(stripControlCharacters(value).replace(HTML_TAG, ' ')).slice(0, maxLength);
}

/**
 * Removes contact details from text that operators may share outside the
 * console (briefings, exports) while the authorised record keeps the original.
 */
export function redactPersonalData(value: string): RedactionResult {
  const findings: RedactionResult['findings'] = [];
  let redacted = value;

  // Long identifiers first: a 12-digit national ID also looks like a phone number.
  for (const [type, pattern, replacement] of [
    ['identifier', LONG_ID, '[identifier redacted]'],
    ['email', EMAIL, '[email redacted]'],
    ['phone', PHONE, '[phone redacted]'],
  ] as const) {
    let count = 0;
    redacted = redacted.replace(pattern, () => {
      count += 1;
      return replacement;
    });
    if (count > 0) findings.push({ type, count });
  }

  return { redacted, findings };
}
