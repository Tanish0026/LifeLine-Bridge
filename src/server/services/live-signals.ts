import { AUDIT_EVENTS } from '../../shared/audit-events';
import type { Category, Severity } from '../../shared/constants';
import type { LiveSyncReport } from '../../shared/schemas';
import { sanitizeText } from '../../shared/sanitize';
import type { AuditRepository } from '../db/audit.repository';
import type { SignalRepository } from '../db/signals.repository';

/**
 * Live signal connectors.
 *
 * Weather was already a real external source; traffic and humanitarian news
 * were operator-entered. These connectors close that gap with two keyless,
 * public feeds:
 *   - GDACS (EU Joint Research Centre) RSS: authoritative disaster alerts.
 *   - Transport for London road disruptions: live traffic incidents.
 *
 * Every connector is best-effort: one failing feed never blocks another, a
 * malformed entry is skipped, and nothing is written twice (dedupe by the
 * issuing authority's own URL). Items keep their source name and link so an
 * operator can always see where a corroborating fact came from.
 */

export interface LiveSignalDraft {
  kind: 'weather' | 'traffic' | 'news' | 'field';
  headline: string;
  body: string;
  area: string;
  category: Category;
  severity: Severity;
  observedAt: string;
  sourceName: string;
  sourceUrl: string;
}

export interface LiveFeed {
  id: string;
  label: string;
  load: (fetchImpl: typeof fetch, timeoutMs: number, now: () => Date) => Promise<LiveSignalDraft[]>;
}

const GDACS_URL = 'https://www.gdacs.org/xml/rss.xml';
const TFL_URL = 'https://api.tfl.gov.uk/Road/all/Disruption';
const MAX_PER_FEED = 15;

/** Decodes the five predefined entities and numeric references in feed text. */
export function decodeXmlEntities(value: string): string {
  return (
    value
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number.parseInt(decimal, 10)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      // Last, so `&amp;lt;` decodes to `&lt;` rather than to a tag delimiter.
      .replace(/&amp;/g, '&')
  );
}

function extractTag(item: string, name: string): string | null {
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const match = item.match(pattern);
  return match?.[1] === undefined ? null : decodeXmlEntities(match[1]).trim();
}

/** Splits an RSS document into raw `<item>` bodies without pulling in an XML parser. */
export function parseRssItems(xml: string, limit = MAX_PER_FEED): string[] {
  const items: string[] = [];
  const matcher = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(xml)) !== null && items.length < limit) {
    if (match[1]) items.push(match[1]);
  }
  return items;
}

function httpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function toIso(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed.toISOString();
}

const GDACS_CATEGORY: Record<string, Category> = {
  FL: 'flood',
  TC: 'flood',
  TS: 'flood',
  WF: 'fire',
  EQ: 'structural',
  VO: 'structural',
  DR: 'other',
};

const GDACS_SEVERITY: Record<string, Severity> = {
  Red: 'critical',
  Orange: 'high',
  Green: 'low',
};

export async function fetchGdacs(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => Date,
): Promise<LiveSignalDraft[]> {
  const response = await fetchImpl(GDACS_URL, {
    headers: { accept: 'application/rss+xml, application/xml;q=0.9' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`GDACS responded with ${response.status}`);

  const fallbackTime = now().toISOString();
  const drafts: LiveSignalDraft[] = [];
  for (const item of parseRssItems(await response.text())) {
    const title = extractTag(item, 'title');
    const link = httpUrl(extractTag(item, 'link'));
    if (!title || !link) continue;

    const eventType = extractTag(item, 'gdacs:eventtype') ?? '';
    const alertLevel = extractTag(item, 'gdacs:alertlevel') ?? 'Green';
    const country = extractTag(item, 'gdacs:country');
    const eventName = extractTag(item, 'gdacs:eventname');
    const area = sanitizeText([eventName, country].filter(Boolean).join(' ') || 'Global', 120);

    drafts.push({
      kind: 'news',
      headline: sanitizeText(title, 160),
      body: sanitizeText(extractTag(item, 'description') ?? title, 900),
      area: area.length >= 2 ? area : 'Global',
      category: GDACS_CATEGORY[eventType] ?? 'other',
      severity: GDACS_SEVERITY[alertLevel] ?? 'low',
      observedAt: toIso(extractTag(item, 'gdacs:fromdate') ?? extractTag(item, 'pubDate'), fallbackTime),
      sourceName: 'GDACS (EU JRC)',
      sourceUrl: link,
    });
  }
  return drafts.slice(0, MAX_PER_FEED);
}

interface TflDisruption {
  id?: unknown;
  url?: unknown;
  severity?: unknown;
  category?: unknown;
  subCategory?: unknown;
  comments?: unknown;
  currentUpdate?: unknown;
  currentUpdateDateTime?: unknown;
  lastModifiedTime?: unknown;
  startDateTime?: unknown;
  location?: unknown;
}

const TFL_SEVERITY: Record<string, Severity> = {
  Severe: 'high',
  Moderate: 'moderate',
  Slight: 'low',
  Minimal: 'low',
};

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function fetchTfl(
  fetchImpl: typeof fetch,
  timeoutMs: number,
  now: () => Date,
): Promise<LiveSignalDraft[]> {
  const response = await fetchImpl(TFL_URL, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`TfL responded with ${response.status}`);

  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error('TfL returned an unexpected payload');

  const fallbackTime = now().toISOString();
  const drafts: LiveSignalDraft[] = [];
  for (const entry of payload.slice(0, MAX_PER_FEED * 3) as TflDisruption[]) {
    const relative = text(entry.url);
    const sourceUrl = httpUrl(relative.startsWith('http') ? relative : `https://api.tfl.gov.uk${relative}`);
    if (!sourceUrl) continue;

    const location = sanitizeText(text(entry.location) || 'London road network', 100);
    const description = sanitizeText([text(entry.comments), text(entry.currentUpdate)].filter(Boolean).join(' '), 900);
    const headline = sanitizeText(
      `${text(entry.subCategory) || text(entry.category) || 'Road disruption'} — ${location}`,
      160,
    );
    if (headline.length < 3) continue;

    drafts.push({
      kind: 'traffic',
      headline,
      body: description || headline,
      area: sanitizeText(`${location} London`, 120),
      category: 'traffic',
      severity: TFL_SEVERITY[text(entry.severity)] ?? 'moderate',
      observedAt: toIso(
        text(entry.currentUpdateDateTime) || text(entry.lastModifiedTime) || text(entry.startDateTime),
        fallbackTime,
      ),
      sourceName: 'Transport for London',
      sourceUrl,
    });
    if (drafts.length >= MAX_PER_FEED) break;
  }
  return drafts;
}

export const LIVE_FEEDS: readonly LiveFeed[] = [
  { id: 'gdacs', label: 'GDACS humanitarian alerts', load: fetchGdacs },
  { id: 'tfl', label: 'Transport for London road disruptions', load: fetchTfl },
];

export interface LiveSyncDeps {
  signals: SignalRepository;
  audit: AuditRepository;
  now: () => Date;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  enabled: boolean;
  actor?: string;
}

function isUsable(draft: LiveSignalDraft): boolean {
  return (
    draft.headline.trim().length >= 3 &&
    draft.area.trim().length >= 2 &&
    /^https?:\/\//.test(draft.sourceUrl) &&
    !Number.isNaN(Date.parse(draft.observedAt))
  );
}

export async function syncLiveSignals(
  deps: LiveSyncDeps,
  feeds: readonly LiveFeed[] = LIVE_FEEDS,
): Promise<LiveSyncReport> {
  const at = deps.now().toISOString();
  if (!deps.enabled) {
    return { enabled: false, at, inserted: 0, sources: [] };
  }

  const fetched = await Promise.all(
    feeds.map(async (feed) => {
      try {
        return { feed, drafts: (await feed.load(deps.fetchImpl, deps.timeoutMs, deps.now)).filter(isUsable) };
      } catch (error) {
        return { feed, drafts: [] as LiveSignalDraft[], error: error instanceof Error ? error.message : 'feed failed' };
      }
    }),
  );

  // First occurrence of a URL wins, so overlapping feeds cannot double-insert.
  const candidates = new Map<string, { draft: LiveSignalDraft; feedId: string }>();
  for (const result of fetched) {
    for (const draft of result.drafts) {
      if (!candidates.has(draft.sourceUrl)) candidates.set(draft.sourceUrl, { draft, feedId: result.feed.id });
    }
  }

  const urls = [...candidates.keys()];
  const existing = urls.length > 0 ? await deps.signals.existingSourceUrls(urls) : new Set<string>();
  const insertedByFeed = new Map<string, number>();
  let inserted = 0;

  for (const { draft, feedId } of candidates.values()) {
    if (existing.has(draft.sourceUrl)) continue;
    await deps.signals.create(
      {
        id: crypto.randomUUID(),
        kind: draft.kind,
        headline: draft.headline,
        body: draft.body,
        area: draft.area,
        category: draft.category,
        severity: draft.severity,
        observedAt: draft.observedAt,
        sourceName: draft.sourceName,
        sourceUrl: draft.sourceUrl,
      },
      at,
    );
    inserted += 1;
    insertedByFeed.set(feedId, (insertedByFeed.get(feedId) ?? 0) + 1);
  }

  const sources = fetched.map((result) => {
    const feedInserted = insertedByFeed.get(result.feed.id) ?? 0;
    return {
      id: result.feed.id,
      label: result.feed.label,
      fetched: result.drafts.length,
      inserted: feedInserted,
      skipped: result.drafts.length - feedInserted,
      error: result.error ?? null,
    };
  });

  await deps.audit.append({
    entity: 'signal',
    entityId: 'live-sync',
    event: AUDIT_EVENTS.signalsLiveSync,
    actor: deps.actor ?? 'system:connector',
    at,
    detail: {
      inserted,
      sources: sources.map((source) => ({
        id: source.id,
        fetched: source.fetched,
        inserted: source.inserted,
        error: source.error,
      })),
    },
  });

  return { enabled: true, at, inserted, sources };
}
