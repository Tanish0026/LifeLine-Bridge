import type { ReactElement } from 'react';
import type { AuditEntry } from '../../src/shared/schemas';
import { formatDateTime } from '../lib/format';
import { Card } from './ui';

/** The append-only decision record, rendered newest first by the API. */
export function AuditTrail({ entries }: { entries: AuditEntry[] }): ReactElement {
  return (
    <Card title="Audit trail" description="Append-only record of every extraction and decision.">
      {entries.length === 0 ? (
        <p className="muted">No audit entries yet.</p>
      ) : (
        <ol className="timeline">
          {entries.map((entry) => (
            <li key={entry.id}>
              <p className="timeline__event">{entry.event}</p>
              <p className="muted">
                {entry.actor} · <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
              </p>
              {Object.keys(entry.detail).length > 0 ? (
                <details>
                  <summary>Details</summary>
                  <pre>{JSON.stringify(entry.detail, null, 2)}</pre>
                </details>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
