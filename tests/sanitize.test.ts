import { describe, expect, test } from 'bun:test';
import { normalizeWhitespace, redactPersonalData, sanitizeText } from '../src/shared/sanitize';

describe('input hygiene', () => {
  test('collapses whitespace but keeps paragraph breaks', () => {
    expect(normalizeWhitespace('  a   b\n\n\n\nc  ')).toBe('a b\n\nc');
  });

  test('removes control characters and markup', () => {
    const cleaned = sanitizeText('hello\u0000 <b>world</b> \u001b[31mred', 100);
    // The escape byte and the tag are removed; the now-inert text remains.
    expect(cleaned).toBe('hello world [31mred');
    expect(cleaned).not.toContain('\u0000');
    expect(cleaned).not.toContain('<b>');
  });

  test('enforces the length ceiling', () => {
    expect(sanitizeText('x'.repeat(200), 50)).toHaveLength(50);
  });

  test('redacts phone numbers, emails and long identifiers', () => {
    const { redacted, findings } = redactPersonalData(
      'Call 9876543210 or email help@example.org, ID 123456789012 immediately.',
    );

    expect(redacted).not.toContain('9876543210');
    expect(redacted).not.toContain('help@example.org');
    expect(redacted).not.toContain('123456789012');
    expect(redacted).toContain('[phone redacted]');
    expect(redacted).toContain('[email redacted]');
    expect(findings.map((finding) => finding.type).sort()).toEqual(['email', 'identifier', 'phone']);
  });

  test('leaves ordinary numbers and text untouched', () => {
    const input = 'Three people stuck on floor 2 since 9 am.';
    expect(redactPersonalData(input).redacted).toBe(input);
    expect(redactPersonalData(input).findings).toHaveLength(0);
  });
});
