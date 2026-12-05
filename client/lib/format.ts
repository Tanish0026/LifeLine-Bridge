import type { Category, PriorityBand, Severity, VerificationStatus } from '../../src/shared/constants';
import { CATEGORY_LABELS, PRIORITY_LABELS, SEVERITY_LABELS, VERIFICATION_LABELS } from '../../src/shared/constants';

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelative(iso: string, now = Date.now()): string {
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return iso;
  const minutes = Math.round((now - timestamp) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}

export function categoryLabel(category: Category): string {
  return CATEGORY_LABELS[category];
}

export function severityLabel(severity: Severity): string {
  return SEVERITY_LABELS[severity];
}

/** Labels come from the shared vocabulary so client and server cannot drift. */
export function bandLabel(band: PriorityBand): string {
  return PRIORITY_LABELS[band];
}

export function verificationLabel(status: VerificationStatus): string {
  return VERIFICATION_LABELS[status];
}

export function confidencePercent(value: number): string {
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

/**
 * Document titles for the hash router. A screen reader announces the title on
 * navigation, and the browser history entry is meaningful instead of one title
 * for the whole SPA.
 */
export function pageTitle(path: string): string {
  const suffix = 'Lifeline Bridge';
  if (path === '/login') return `Operator sign in · ${suffix}`;
  if (path === '/report') return `Report a situation · ${suffix}`;
  if (path === '/signals') return `Live signals · ${suffix}`;
  if (path.startsWith('/incidents/')) return `Incident detail · ${suffix}`;
  if (path === '/' || path === '/incidents') return `Response queue · ${suffix}`;
  return `Page not found · ${suffix}`;
}

export function titleCase(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat().format(value);
}
