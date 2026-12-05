/**
 * Cloudflare D1 database adapter.
 * Wraps D1Database to provide a bun:sqlite-like interface, but async.
 * All methods return Promises since D1 is async.
 */
import schemaSql from './schema.sql' with { type: 'text' };
import { logger } from '../logger';

export interface DbStatement<T = unknown> {
  get(...params: unknown[]): Promise<T | null>;
  all(...params: unknown[]): Promise<T[]>;
  run(...params: unknown[]): Promise<{ changes: number; lastInsertRowid: number }>;
}

export interface Db {
  query<T = unknown>(sql: string): DbStatement<T>;
  close(): void;
}

export interface MigrationResult {
  applied: string[];
}

export function openDatabase(db: unknown): Db {
  return new D1Adapter(db as D1Like);
}

interface D1Like {
  prepare(sql: string): D1StatementLike;
  exec(sql: string): Promise<unknown>;
}

interface D1StatementLike {
  bind(...params: unknown[]): D1StatementLike;
  first<T = unknown>(): Promise<T | null>;
  all(): Promise<{ results: unknown[] }>;
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }>;
}

class D1Adapter implements Db {
  constructor(private readonly d1: D1Like) {}

  query<T = unknown>(sql: string): DbStatement<T> {
    const d1 = this.d1;
    return {
      async get(...params: unknown[]): Promise<T | null> {
        const stmt = d1.prepare(sql);
        const bound = params.length > 0 ? stmt.bind(...params) : stmt;
        const result = await bound.first<T>();
        return result ?? null;
      },
      async all(...params: unknown[]): Promise<T[]> {
        const stmt = d1.prepare(sql);
        const bound = params.length > 0 ? stmt.bind(...params) : stmt;
        const result = await bound.all();
        return (result.results as T[]) ?? [];
      },
      async run(...params: unknown[]): Promise<{ changes: number; lastInsertRowid: number }> {
        const stmt = d1.prepare(sql);
        const bound = params.length > 0 ? stmt.bind(...params) : stmt;
        const result = await bound.run();
        return {
          changes: result.meta?.changes ?? 0,
          lastInsertRowid: result.meta?.last_row_id ?? 0,
        };
      },
    };
  }

  close(): void {
    // D1 connections are managed by the runtime
  }
}

/**
 * Databases provisioned against an earlier revision used a different table
 * shape. `CREATE TABLE IF NOT EXISTS` cannot add columns, so detect that shape
 * and rebuild the affected tables. They hold no durable data (intake and signal
 * intake were broken against the old shape), while `users` and `sessions` are
 * preserved so existing logins keep working.
 */
async function rebuildStaleTables(db: Db): Promise<void> {
  let rows: { name: string; sql: string | null }[];
  try {
    rows = await db
      .query<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_master WHERE type = 'table'")
      .all();
  } catch {
    return;
  }

  const definitions = new Map(rows.map((row) => [row.name, row.sql ?? '']));
  const isStale = (table: string, marker: string): boolean => {
    const sql = definitions.get(table);
    return sql !== undefined && !sql.includes(marker);
  };

  const stale =
    isStale('incidents', 'location_text') ||
    isStale('signals', 'source_name') ||
    isStale('actions', 'priority_band') ||
    isStale('audit_log', 'created_at') ||
    isStale('incident_signals', 'note');
  if (!stale) return;

  // Children before parents so foreign keys never block the drop.
  for (const table of ['incident_signals', 'actions', 'signals', 'incidents', 'audit_log']) {
    await db.query(`DROP TABLE IF EXISTS ${table}`).run();
  }
}

export async function migrate(db: Db): Promise<MigrationResult> {
  const applied: string[] = [];
  const version = '001_initial';

  await rebuildStaleTables(db);

  const statements = schemaSql
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

  for (const statement of statements) {
    try {
      await db.query(statement).run();
    } catch (error) {
      // Idempotent DDL can legitimately fail on an older database. It is logged
      // (debug level) rather than silently discarded, so a schema problem leaves
      // a trace instead of surfacing later as an unexplained 500.
      logger.debug('schema_statement_skipped', {
        statement: statement.slice(0, 80),
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  try {
    const existing = await db.query<{ id: string }>('SELECT id FROM schema_migrations WHERE id = ?').get(version);
    if (!existing) {
      await db
        .query('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
      applied.push(version);
    }
  } catch {
    // Table may not exist yet
  }
  return { applied };
}
