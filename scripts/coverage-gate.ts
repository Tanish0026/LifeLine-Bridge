/**
 * Coverage gate.
 *
 * Bun reads `test --coverage-threshold` per file only, which a global floor
 * cannot express, so CI reads the lcov report and enforces floors per area
 * instead. Thresholds sit a little under the measured values: the gate exists to
 * stop a regression, not to make a routine refactor fail.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Totals {
  linesFound: number;
  linesHit: number;
  functionsFound: number;
  functionsHit: number;
}

interface Floor {
  area: string;
  match: (file: string) => boolean;
  lines: number;
  functions: number;
}

const FLOORS: Floor[] = [
  { area: 'server (src/server)', match: (file) => file.includes('src/server/'), lines: 96, functions: 93 },
  { area: 'shared (src/shared)', match: (file) => file.includes('src/shared/'), lines: 97, functions: 95 },
  { area: 'client (client/)', match: (file) => file.includes('client/'), lines: 88, functions: 80 },
];

const LCOV = join(process.cwd(), 'coverage', 'lcov.info');

function parseLcov(source: string): Map<string, Totals> {
  const files = new Map<string, Totals>();
  let current: Totals | null = null;
  let currentFile = '';

  const flush = () => {
    if (!current) return;
    if (currentFile) files.set(currentFile.replace(/\\/g, '/'), current);
    current = null;
  };

  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      flush();
      currentFile = line.slice(3).trim();
      current = { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };
    } else if (!current) {
      continue;
    } else if (line.startsWith('LF:')) {
      current.linesFound = Number(line.slice(3));
    } else if (line.startsWith('LH:')) {
      current.linesHit = Number(line.slice(3));
    } else if (line.startsWith('FNF:')) {
      current.functionsFound = Number(line.slice(4));
    } else if (line.startsWith('FNH:')) {
      current.functionsHit = Number(line.slice(4));
    }
  }
  flush();
  return files;
}

function percent(hit: number, found: number): number {
  return found === 0 ? 100 : (hit / found) * 100;
}

const report = readFileSafe(LCOV);
if (report === null) {
  console.error(`coverage gate: no lcov report at ${LCOV} — run \`bun run test:coverage\` first.`);
  process.exit(1);
}

const files = parseLcov(report);
if (files.size === 0) {
  console.error('coverage gate: the lcov report contains no files.');
  process.exit(1);
}

let failed = false;
const rows: string[] = [];

for (const floor of FLOORS) {
  const totals: Totals = { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };
  for (const [file, fileTotals] of files) {
    if (!floor.match(file)) continue;
    totals.linesFound += fileTotals.linesFound;
    totals.linesHit += fileTotals.linesHit;
    totals.functionsFound += fileTotals.functionsFound;
    totals.functionsHit += fileTotals.functionsHit;
  }

  const lines = percent(totals.linesHit, totals.linesFound);
  const functions = percent(totals.functionsHit, totals.functionsFound);
  if (totals.linesFound === 0) {
    console.error(`coverage gate: no measured files matched ${floor.area}.`);
    failed = true;
    continue;
  }
  const ok = lines >= floor.lines && functions >= floor.functions;
  if (!ok) failed = true;
  rows.push(
    `${ok ? 'ok  ' : 'FAIL'} ${floor.area.padEnd(24)} lines ${lines.toFixed(2).padStart(6)}% (min ${floor.lines}%)  functions ${functions.toFixed(2).padStart(6)}% (min ${floor.functions}%)`,
  );
}

const all = [...files.values()].reduce<Totals>(
  (sum, entry) => ({
    linesFound: sum.linesFound + entry.linesFound,
    linesHit: sum.linesHit + entry.linesHit,
    functionsFound: sum.functionsFound + entry.functionsFound,
    functionsHit: sum.functionsHit + entry.functionsHit,
  }),
  { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 },
);

console.log('Coverage gate');
for (const row of rows) console.log(`  ${row}`);
console.log(
  `  ${'overall'.padEnd(24)} lines ${percent(all.linesHit, all.linesFound).toFixed(2).padStart(6)}%           functions ${percent(all.functionsHit, all.functionsFound).toFixed(2).padStart(6)}%`,
);

if (failed) {
  console.error('coverage gate: at least one area is below its floor.');
  process.exit(1);
}
console.log('coverage gate: passed.');

function readFileSafe(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}
