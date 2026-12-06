/**
 * The client address is taken from the transport (the Worker's
 * `cf-connecting-ip`, the Bun socket's peer address) and handed to the app in a
 * trusted internal header. Any client-supplied forwarding header is removed
 * first, so rate limits cannot be evaded by spoofing one.
 */
export function requestWithClientIp(request: Request, address: string | null | undefined): Request {
  const headers = new Headers(request.headers);
  headers.set('x-client-ip', address?.trim() || 'unknown');
  headers.delete('x-forwarded-for');
  headers.delete('x-real-ip');
  return new Request(request, { headers });
}
