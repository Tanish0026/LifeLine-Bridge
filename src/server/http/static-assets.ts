import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

/**
 * Static asset provider for the Bun entrypoint.
 *
 * In the Worker, `env.ASSETS` serves the built client. The Bun server gets this
 * adapter instead, so `bun run build && bun run start` is genuinely a
 * single-origin deployment (API + SPA) rather than an API with a 503 page.
 *
 * Safety: the resolved path must stay inside the asset root, directory listings
 * are never produced, and unknown extensions fall back to a generic binary type
 * rather than being sniffed as HTML.
 */

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function contentType(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

export interface AssetsHandler {
  fetch(request: Request): Promise<Response>;
}

export function createFileAssets(directory: string): AssetsHandler {
  const root = resolve(directory);

  const read = async (file: string): Promise<Blob | null> => {
    try {
      // A Blob is a valid BodyInit in both the DOM and Workers typings, which a
      // Node Buffer/Uint8Array is not under the shared type configuration.
      return new Blob([new Uint8Array(await readFile(file))]);
    } catch {
      return null;
    }
  };

  return {
    async fetch(request) {
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response('Bad request', { status: 400 });
      }

      if (pathname.endsWith('/')) pathname += 'index.html';
      const candidate = resolve(root, `.${pathname}`);
      if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
        return new Response('Not found', { status: 404 });
      }

      const body = await read(candidate);
      if (body) {
        const immutable = pathname.startsWith('/assets/');
        return new Response(body, {
          headers: {
            'content-type': contentType(candidate),
            'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
            'x-content-type-options': 'nosniff',
          },
        });
      }

      // SPA navigation: any unknown HTML path renders the app shell. API routes
      // never reach here (they are matched earlier and 404 as JSON).
      const acceptsHtml = request.headers.get('accept')?.includes('text/html') ?? false;
      if (acceptsHtml) {
        const shell = await read(resolve(root, 'index.html'));
        if (shell) {
          return new Response(shell, {
            headers: {
              'content-type': CONTENT_TYPES['.html']!,
              'cache-control': 'no-cache',
            },
          });
        }
      }

      return new Response('Not found', { status: 404 });
    },
  };
}
