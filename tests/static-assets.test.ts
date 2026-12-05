import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileAssets } from '../src/server/http/static-assets';

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'lifeline-assets-'));
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<!doctype html><div id="root">app shell</div>');
  await writeFile(join(root, 'assets', 'app-abc123.js'), 'console.log("bundle")');
  await writeFile(join(root, 'secret.txt'), 'do not serve me');
});

// The directory is created outside the project and removed once, after the suite.
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

describe('Bun static asset adapter', () => {
  test('serves the SPA shell at the root with no-cache', async () => {
    const assets = createFileAssets(root);
    const response = await assets.fetch(new Request('http://localhost/', { headers: { accept: 'text/html' } }));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(await response.text()).toContain('app shell');
  });

  test('serves hashed assets immutably with the right MIME type', async () => {
    const assets = createFileAssets(root);
    const response = await assets.fetch(new Request('http://localhost/assets/app-abc123.js'));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/javascript');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(await response.text()).toContain('bundle');
  });

  test('returns 404 for a missing non-navigation asset', async () => {
    const assets = createFileAssets(root);
    const response = await assets.fetch(new Request('http://localhost/assets/missing.js'));
    expect(response.status).toBe(404);
  });

  test('falls back to the shell for SPA navigation but not for API clients', async () => {
    const assets = createFileAssets(root);
    const navigation = await assets.fetch(
      new Request('http://localhost/incidents/abc', { headers: { accept: 'text/html' } }),
    );
    expect(navigation.status).toBe(200);
    expect(await navigation.text()).toContain('app shell');

    const api = await assets.fetch(
      new Request('http://localhost/unknown', { headers: { accept: 'application/json' } }),
    );
    expect(api.status).toBe(404);
  });

  test('refuses encoded path traversal outside the asset root', async () => {
    const assets = createFileAssets(root);
    for (const path of ['/..%2fsecret.txt', '/%2e%2e%2fsecret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const response = await assets.fetch(new Request(`http://localhost${path}`));
      expect(response.status).toBe(404);
    }
  });

  test('a missing build directory degrades to 404, not a crash', async () => {
    const assets = createFileAssets(join(root, 'does-not-exist'));
    const response = await assets.fetch(new Request('http://localhost/', { headers: { accept: 'text/html' } }));
    expect(response.status).toBe(404);
  });
});
