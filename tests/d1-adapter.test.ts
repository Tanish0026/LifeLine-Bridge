import { describe, expect, test } from 'bun:test';
import { migrate, openDatabase } from '../src/server/db/client';

/**
 * Minimal stand-in for a Cloudflare D1 binding. The Worker only ever sees this
 * interface, so a fake is the honest way to exercise the deployed adapter
 * without a network or a Cloudflare account.
 */
class FakeStatement {
  constructor(
    private readonly db: FakeD1,
    private readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...params: unknown[]): FakeStatement {
    return new FakeStatement(this.db, this.sql, params);
  }

  // D1 is async over the wire; the fake resolves immediately so the adapter's
  // await paths are still exercised without a real network round trip.
  first(): Promise<unknown> {
    this.db.log.push({ sql: this.sql, params: this.params });
    if (this.sql.includes('FROM schema_migrations')) {
      return Promise.resolve(this.db.migrations.has('001_initial') ? { id: '001_initial' } : null);
    }
    if (this.sql.includes('FROM sqlite_master')) {
      return Promise.resolve(this.db.tables[0] ?? null);
    }
    return Promise.resolve(null);
  }

  all(): Promise<{ results: unknown[] }> {
    this.db.log.push({ sql: this.sql, params: this.params });
    if (this.sql.includes('FROM sqlite_master')) {
      return Promise.resolve({ results: this.db.tables });
    }
    return Promise.resolve({ results: [{ id: 'row-1' }] });
  }

  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }> {
    this.db.log.push({ sql: this.sql, params: this.params });
    if (this.sql.startsWith('INSERT INTO schema_migrations')) this.db.migrations.add('001_initial');
    return Promise.resolve({ meta: { changes: 1, last_row_id: 42 } });
  }
}

class FakeD1 {
  readonly log: { sql: string; params: unknown[] }[] = [];
  readonly migrations = new Set<string>();
  tables: { name: string; sql: string | null }[] = [];

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this, sql);
  }

  exec(sql: string): Promise<unknown> {
    this.log.push({ sql, params: [] });
    return Promise.resolve({ count: 1 });
  }
}

describe('D1 adapter', () => {
  test('forwards bound parameters and reports D1 metadata in the local shape', async () => {
    const fake = new FakeD1();
    const db = openDatabase(fake);

    expect(await db.query<{ id: string }>('SELECT id FROM things WHERE id = ?').get('thing-1')).toBeNull();
    expect(await db.query<{ id: string }>('SELECT id FROM things').all()).toEqual([{ id: 'row-1' }]);
    expect(await db.query('UPDATE things SET name = ? WHERE id = ?').run('New name', 'thing-1')).toEqual({
      changes: 1,
      lastInsertRowid: 42,
    });

    expect(fake.log[1]?.params).toEqual([]);
    expect(fake.log[2]?.params).toEqual(['New name', 'thing-1']);
    // The connection is owned by the runtime, so closing is a no-op that must not throw.
    expect(() => db.close()).not.toThrow();
  });

  test('migrate applies the schema once and records the version', async () => {
    const fake = new FakeD1();
    const db = openDatabase(fake);

    const first = await migrate(db);
    expect(first.applied).toEqual(['001_initial']);
    expect(fake.log.some((entry) => entry.sql.includes('CREATE TABLE'))).toBe(true);
    expect(fake.log.some((entry) => entry.sql.startsWith('INSERT INTO schema_migrations'))).toBe(true);

    const second = await migrate(db);
    expect(second.applied).toEqual([]);
  });

  test('a table from the pre-intake schema shape is rebuilt rather than silently kept', async () => {
    const fake = new FakeD1();
    fake.tables = [{ name: 'incidents', sql: 'CREATE TABLE incidents (id TEXT, title TEXT)' }];
    const db = openDatabase(fake);

    await migrate(db);

    const dropped = fake.log.filter((entry) => entry.sql.includes('DROP TABLE')).map((entry) => entry.sql);
    expect(dropped).toContain('DROP TABLE IF EXISTS incidents');
    // Children are dropped before parents so foreign keys never block the drop.
    expect(dropped.indexOf('DROP TABLE IF EXISTS actions')).toBeLessThan(
      dropped.indexOf('DROP TABLE IF EXISTS incidents'),
    );
  });
});
