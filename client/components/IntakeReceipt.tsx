import { useEffect, useRef, type ReactElement } from 'react';
import { CATEGORY_LABELS } from '../../src/shared/constants';
import type { IntakeReceipt } from '../../src/shared/schemas';
import { OUTCOME_LABELS, bandTone, outcomeTone, verificationTone } from '../lib/badges';
import { confidencePercent, verificationLabel } from '../lib/format';
import { Alert, Badge, Button, Card } from './ui';

/**
 * The receipt shown to the person who reported.
 *
 * It states what was understood, what could not be confirmed and what a
 * coordinator may do — never that anything has already been dispatched.
 */
export function IntakeReceiptCard({
  receipt,
  signedIn,
  onReset,
}: {
  receipt: IntakeReceipt;
  signedIn: boolean;
  onReset: () => void;
}): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Submitting replaces the form with this receipt; the focused submit button
  // is gone, so focus moves to the new heading instead of falling to <body>.
  useEffect(() => headingRef.current?.focus(), []);

  return (
    <div className="stack intake">
      <header className="page-heading">
        <div>
          <p className="eyebrow">Report received</p>
          <h1 ref={headingRef} tabIndex={-1}>
            Your report is in the response queue
          </h1>
          <p className="page-heading__lede">
            Reference <code>{receipt.id.slice(0, 8)}</code>. A coordinator reviews every report before any action is
            dispatched. If this is a life-threatening emergency, call your local emergency number now.
          </p>
        </div>
      </header>

      <Card title="What we understood">
        <div className="badge-row">
          <Badge tone={bandTone(receipt.priorityBand)}>{receipt.priorityBand}</Badge>
          <Badge tone="neutral">{CATEGORY_LABELS[receipt.category]}</Badge>
          <Badge tone={verificationTone(receipt.verificationStatus)}>
            {verificationLabel(receipt.verificationStatus)}
          </Badge>
          <Badge tone="neutral">{confidencePercent(receipt.confidence)} evidence</Badge>
        </div>

        <h2 className="receipt-title">{receipt.title}</h2>
        <p>{receipt.summary}</p>
        <dl className="fact-grid fact-grid--two">
          <div>
            <dt>Location</dt>
            <dd>{receipt.locationText}</dd>
          </div>
          <div>
            <dt>People affected</dt>
            <dd>{receipt.peopleAffected === null ? 'unknown' : String(receipt.peopleAffected)}</dd>
          </div>
        </dl>

        {receipt.engineNote ? (
          <Alert tone="warning" title="How this was processed">
            {receipt.engineNote}
          </Alert>
        ) : (
          <Alert tone="success" title="Extracted with Gemini">
            The report was parsed by the configured Gemini model and validated against the extraction schema.
          </Alert>
        )}

        <h3>What was checked</h3>
        <ul className="check-list">
          {receipt.checks.map((check) => (
            <li key={check.id}>
              <div className="check-list__head">
                <span className="check-list__label">{check.label}</span>
                <Badge tone={outcomeTone(check.outcome)}>{OUTCOME_LABELS[check.outcome]}</Badge>
              </div>
              <p className="check-list__detail">{check.detail}</p>
            </li>
          ))}
        </ul>

        {receipt.duplicateSuspected ? (
          <Alert tone="warning" title="Possible duplicate">
            A similar report was received recently. Coordinators will merge them if they describe the same situation.
          </Alert>
        ) : null}

        <h3>Actions proposed for a coordinator</h3>
        <ol className="action-list">
          {receipt.actions.map((action) => (
            <li key={action.title} className="action">
              <h4>{action.title}</h4>
              <p className="action__meta">
                {action.ownerRole} · {action.timeframe}
              </p>
            </li>
          ))}
        </ol>

        <div className="button-row">
          <Button variant="primary" onClick={onReset}>
            Report another situation
          </Button>
          {signedIn ? (
            <a className="btn btn--secondary" href={`#/incidents/${receipt.id}`}>
              Open in console
            </a>
          ) : (
            <a className="btn btn--secondary" href="#/login">
              Operator sign in
            </a>
          )}
        </div>
      </Card>
    </div>
  );
}
