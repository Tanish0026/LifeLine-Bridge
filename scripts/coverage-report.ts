/**
 * Per-file coverage from the lcov report, lowest first.
 *
 * The gate only enforces area floors; when a refactor touches a few files it is
 * useful to see which of them actually lost lines. Temporary diagnostic tool.
 */
import { readFileSync } from 'node:fs';

interface FileCoverage {
  path: string;
  lines: number;
  hit: number;
  functions: number;
  hitFunctions: number;
}

const files: FileCoverage[] = [];
let current: FileCoverage | null = null;

for (const raw of readFileSync('coverage/lcov.info', 'utf8').split('\n')) {
  const line = raw.trim();
  if (line.startsWith('SF:')) {
    current = {
      path: line.slice(3).replace(/\\/g, '/'),
      lines: 0,
      hit: 0,
      functions: 0,
      hitFunctions: 0,
    };
    files.push(current);
  } else if (line.startsWith('DA:') && current) {
    // DA:<line>,<hits>[,<checksum>] — the hit count is the second field.
    const hits = Number(line.slice(3).split(',')[1]);
    current.lines += 1;
    if (hits > 0) current.hit += 1;
  } else if (line.startsWith('FNF:') && current) {
    current.functions = Number(line.slice(4));
  } else if (line.startsWith('FNH:') && current) {
    current.hitFunctions = Number(line.slice(4));
  }
}

const filter = process.argv[2] ?? 'client/';
const rows = files
  .filter((file) => file.path.includes(filter))
  .map((file) => ({
    ...file,
    linePct: file.lines === 0 ? 100 : (file.hit / file.lines) * 100,
  }))
  .sort((a, b) => a.linePct - b.linePct);

for (const row of rows) {
  const fnPct = row.functions === 0 ? 100 : (row.hitFunctions / row.functions) * 100;
  console.log(
    `${row.linePct.toFixed(1).padStart(5)}% lines ${String(row.hit).padStart(4)}/${String(row.lines).padEnd(4)}` +
      ` fn ${fnPct.toFixed(1).padStart(5)}%  ${row.path}`,
  );
}
