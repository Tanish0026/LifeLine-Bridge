/**
 * Development runner: Bun server (watch mode) + Vite dev server with an /api
 * proxy. Both processes are owned here so Ctrl+C stops them together.
 */
export {};

const bun = process.execPath;

// Vite's proxy targets 8787, so a platform-provided PORT=0 (ephemeral) must not
// leak into the development server or the proxy would point at nothing.
const configuredPort = Number(process.env.PORT ?? '');
const devPort = Number.isInteger(configuredPort) && configuredPort > 0 ? String(configuredPort) : '8787';

const server = Bun.spawn([bun, '--watch', 'src/server/index.ts'], {
  stdout: 'inherit',
  stderr: 'inherit',
  stdin: 'inherit',
  env: { ...process.env, PORT: devPort },
});

console.log(`API on http://127.0.0.1:${devPort} · client on http://127.0.0.1:5173`);

const vite = Bun.spawn([bun, 'x', 'vite'], {
  stdout: 'inherit',
  stderr: 'inherit',
  stdin: 'inherit',
});

let shuttingDown = false;
const shutdown = (): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  server.kill();
  vite.kill();
};

process.on('SIGINT', () => {
  shutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdown();
  process.exit(0);
});

await Promise.all([server.exited, vite.exited]);
shutdown();
