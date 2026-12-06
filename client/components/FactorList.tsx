import type { ReactElement } from 'react';
import type { PriorityFactor } from '../../src/shared/schemas';

/**
 * The arithmetic behind a priority score. Rendered identically in the queue
 * detail page and inside the verification panel, so the two can never disagree
 * about how a report reached its band.
 */
export function FactorList({ factors }: { factors: PriorityFactor[] }): ReactElement {
  return (
    <ul className="factor-list">
      {factors.map((factor) => (
        <li key={factor.label}>
          <span>{factor.label}</span>
          <span className={factor.points >= 0 ? 'factor-list__positive' : 'factor-list__negative'}>
            {factor.points >= 0 ? '+' : ''}
            {factor.points}
          </span>
        </li>
      ))}
    </ul>
  );
}
