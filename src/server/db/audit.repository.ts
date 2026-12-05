import type { Db } from './client';
import { parseJsonColumn } from './json';
import type { AuditEntry } from '../../shared/schemas';

interface AuditRow {
  id: string;
  entity: string;
  entity_id: string;
  event: string;
  actor: string;
  detail: string;
  created_at: string;
}

export interface AuditAppendInput {
  entity: string;
  entityId: string;
  event: string;
  actor: string;
  detail?: Record<string, unknown>;
  at: string;
}

/** Rows per statement, kept well below D1's bound-parameter ceiling (7 columns). */
const AUDIT_ROWS_PER_INSERT = 12;

export class AuditRepository {
  constructor(private readonly db: Db) {}

  async append(input: AuditAppendInput): Promise<void> {
    await this.appendMany([input]);
  }

  /**
   * Writes a whole intake's audit entries in one (or a few) multi-row insert(s)
   * instead of one round trip per event. Rowid order still matches the order the
   * events were produced, so `list` keeps its newest-first guarantee.
   */
  async appendMany(inputs: AuditAppendInput[]): Promise<void> {
    for (let start = 0; start < inputs.length; start += AUDIT_ROWS_PER_INSERT) {
      const batch = inputs.slice(start, start + AUDIT_ROWS_PER_INSERT);
      const values = batch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
      const params: unknown[] = [];
      for (const input of batch) {
        params.push(
          crypto.randomUUID(),
          input.entity,
          input.entityId,
          input.event,
          input.actor,
          JSON.stringify(input.detail ?? {}),
          input.at,
        );
      }
      await this.db
        .query(
          `INSERT INTO audit_log (id, entity, entity_id, event, actor, detail, created_at)
           VALUES ${values}`,
        )
        .run(...params);
    }
  }

  async list(entityId: string, limit: number): Promise<AuditEntry[]> {
    const rows = await this.db
      .query<AuditRow>(`SELECT * FROM audit_log WHERE entity_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(entityId, limit);
    return rows.map((row) => ({
      id: row.id,
      entity: row.entity,
      entityId: row.entity_id,
      event: row.event,
      actor: row.actor,
      detail: safeParseObject(row.detail),
      createdAt: row.created_at,
    }));
  }
}

function safeParseObject(value: string): Record<string, unknown> {
  const parsed = parseJsonColumn<unknown>(value, {});
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}
