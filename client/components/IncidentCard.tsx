import type { ReactElement } from 'react';
import type { IncidentSummary } from '../../src/shared/schemas';
import { bandTone, verificationTone } from '../lib/badges';
import {
  bandLabel,
  categoryLabel,
  confidencePercent,
  formatCount,
  formatRelative,
  severityLabel,
  verificationLabel,
} from '../lib/format';
import { Badge } from './ui';

export function IncidentCard({ incident }: { incident: IncidentSummary }): ReactElement {
  const pendingActions = incident.actions.filter((action) => action.status === 'proposed').length;

  return (
    <li className="incident-card">
      <div className="incident-card__main">
        <div className="incident-card__badges">
          <Badge tone={bandTone(incident.priorityBand)}>{bandLabel(incident.priorityBand)}</Badge>
          <Badge tone="neutral">{categoryLabel(incident.category)}</Badge>
          <Badge tone={verificationTone(incident.verificationStatus)}>
            {verificationLabel(incident.verificationStatus)}
          </Badge>
          {incident.status === 'resolved' ? <Badge tone="success">Resolved</Badge> : null}
          {incident.status === 'duplicate' ? <Badge tone="neutral">Duplicate</Badge> : null}
        </div>

        {/* h2: the card sits directly under the page h1, so h3 would skip a level. */}
        <h2 className="incident-card__title">
          <a href={`#/incidents/${incident.id}`}>{incident.title}</a>
        </h2>
        <p className="incident-card__summary">{incident.summary}</p>

        <dl className="incident-card__facts">
          <div>
            <dt>Location</dt>
            <dd>{incident.locationText}</dd>
          </div>
          <div>
            <dt>People</dt>
            <dd>{incident.peopleAffected === null ? 'unknown' : formatCount(incident.peopleAffected)}</dd>
          </div>
          <div>
            <dt>Severity</dt>
            <dd>{severityLabel(incident.severity)}</dd>
          </div>
          <div>
            <dt>Evidence</dt>
            <dd>{confidencePercent(incident.confidence)}</dd>
          </div>
        </dl>
      </div>

      <div className="incident-card__meta">
        <p className="incident-card__score">
          <span className="incident-card__score-value">{incident.priorityScore}</span>
          <span className="incident-card__score-label">priority score</span>
        </p>
        <p className="muted">
          {formatRelative(incident.createdAt)} · {incident.sourceType} report
        </p>
        <p className="muted">
          {pendingActions === 0
            ? 'No actions awaiting approval'
            : `${pendingActions} action${pendingActions === 1 ? '' : 's'} awaiting approval`}
        </p>
        <a className="link-arrow" href={`#/incidents/${incident.id}`}>
          Open incident
          <span aria-hidden="true"> →</span>
        </a>
      </div>
    </li>
  );
}
