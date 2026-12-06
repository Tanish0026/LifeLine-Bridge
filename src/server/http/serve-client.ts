import type { AssetsHandler } from './static-assets';

/** Serves the built client, with an honest 503 when the build is missing. */
export async function serveClient(request: Request, assets?: AssetsHandler): Promise<Response> {
  if (assets) {
    try {
      const response = await assets.fetch(request);
      if (response.status !== 404) return response;
    } catch {
      // Fall through to the fallback page.
    }
  }

  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lifeline Bridge</title></head>
     <body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1.5rem;line-height:1.6">
     <h1>Client build not found</h1>
     <p>The API is running, but static assets are missing.</p>
     </body></html>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}
