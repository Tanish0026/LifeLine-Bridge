import { describe, expect, test } from 'bun:test';
import { requestWithClientIp } from '../src/server/http/client-ip';

describe('requestWithClientIp', () => {
  test('carries the transport address in the trusted internal header', () => {
    const request = new Request('http://localhost/api/health', { headers: { cookie: 'a=b' } });
    const rewritten = requestWithClientIp(request, '203.0.113.7');
    expect(rewritten.headers.get('x-client-ip')).toBe('203.0.113.7');
    // Unrelated headers survive the rewrite.
    expect(rewritten.headers.get('cookie')).toBe('a=b');
  });

  test('discards client-supplied forwarding headers so rate limits cannot be spoofed', () => {
    const request = new Request('http://localhost/api/health', {
      headers: { 'x-forwarded-for': '10.0.0.1', 'x-real-ip': '10.0.0.2', 'x-client-ip': '10.0.0.3' },
    });
    const rewritten = requestWithClientIp(request, '203.0.113.7');
    expect(rewritten.headers.get('x-forwarded-for')).toBeNull();
    expect(rewritten.headers.get('x-real-ip')).toBeNull();
    expect(rewritten.headers.get('x-client-ip')).toBe('203.0.113.7');
  });

  test('falls back to a literal unknown address rather than trusting a header', () => {
    const request = new Request('http://localhost/api/health', { headers: { 'x-client-ip': '10.0.0.3' } });
    expect(requestWithClientIp(request, null).headers.get('x-client-ip')).toBe('unknown');
    expect(requestWithClientIp(request, '   ').headers.get('x-client-ip')).toBe('unknown');
  });

  test('does not mutate the incoming request', () => {
    const request = new Request('http://localhost/api/health', { headers: { 'x-forwarded-for': '10.0.0.1' } });
    requestWithClientIp(request, '203.0.113.7');
    expect(request.headers.get('x-forwarded-for')).toBe('10.0.0.1');
    expect(request.headers.get('x-client-ip')).toBeNull();
  });
});
