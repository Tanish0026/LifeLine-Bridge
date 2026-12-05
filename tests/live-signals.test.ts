import { afterEach, describe, expect, test } from 'bun:test';
import { AuditRepository } from '../src/server/db/audit.repository';
import { SignalRepository } from '../src/server/db/signals.repository';
import {
  decodeXmlEntities,
  fetchGdacs,
  fetchTfl,
  parseRssItems,
  syncLiveSignals,
  type LiveFeed,
} from '../src/server/services/live-signals';
import type { LiveSyncReport } from '../src/shared/schemas';
import { createHarness, expectRejects, json, request, signIn, type Harness } from './helpers';

const NOW = new Date('2026-06-01T09:00:00.000Z');
const now = (): Date => NOW;

const GDACS_XML = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <title>GDACS RSS information</title>
    <item>
      <title>Red flood alert in India</title>
      <description>Severe flooding reported in Tamil Nadu, 20,000 people potentially affected.</description>
      <link>http://www.gdacs.org/report.aspx?eventtype=FL&amp;eventid=1</link>
      <pubDate>Sun, 31 May 2026 09:00:00 GMT</pubDate>
      <gdacs:eventtype>FL</gdacs:eventtype>
      <gdacs:alertlevel>Red</gdacs:alertlevel>
      <gdacs:country>India</gdacs:country>
      <gdacs:eventname>Tamil Nadu</gdacs:eventname>
    </item>
    <item>
      <title>Green earthquake in Fiji</title>
      <description>Magnitude 6.4 earthquake.</description>
      <link>http://www.gdacs.org/report.aspx?eventtype=EQ&amp;eventid=2</link>
      <pubDate>Sun, 31 May 2026 10:00:00 GMT</pubDate>
      <gdacs:eventtype>EQ</gdacs:eventtype>
      <gdacs:alertlevel>Green</gdacs:alertlevel>
      <gdacs:country>Fiji</gdacs:country>
    </item>
    <item>
      <title>Broken entry with no link</title>
      <gdacs:eventtype>FL</gdacs:eventtype>
    </item>
  </channel>
</rss>`;

const TFL_JSON = [
  {
    id: 'TIMS-1',
    url: '/Road/All/Disruption/TIMS-1',
    severity: 'Severe',
    category: 'Traffic',
    subCategory: 'Collision',
    comments: '[A2] New Cross Road is closed after a collision.',
    currentUpdate: 'Avoid the area.',
    currentUpdateDateTime: '2026-06-01T08:30:00Z',
    location: '[A2] NEW CROSS ROAD (Lewisham)',
  },
  {
    id: 'TIMS-2',
    url: '/Road/All/Disruption/TIMS-2',
    severity: 'Moderate',
    category: 'Works',
    subCategory: 'TfL works',
    comments: 'Lane closure for roadworks.',
    location: '[A40] WESTWAY (Westminster)',
    startDateTime: '2026-06-01T06:00:00Z',
  },
];

function stubFetch(body: string, status = 200): typeof fetch {
  return (() =>
    Promise.resolve(
      new Response(body, { status, headers: { 'content-type': 'text/plain' } }),
    )) as unknown as typeof fetch;
}

const harnesses: Harness[] = [];
afterEach(() => {
  while (harnesses.length > 0) harnesses.pop()?.close();
});

function deps(harness: Harness, fetchImpl: typeof fetch, enabled = true) {
  return {
    signals: new SignalRepository(harness.context.db),
    audit: new AuditRepository(harness.context.db),
    now,
    fetchImpl,
    timeoutMs: 500,
    enabled,
    actor: 'coordinator@example.org',
  };
}

describe('feed parsing', () => {
  test('decodes predefined and numeric XML entities', () => {
    expect(decodeXmlEntities('a &amp; b &lt;c&gt; &#39;d&#39; &#x2192;')).toBe("a & b <c> 'd' →");
  });

  test('splits RSS items and honours the limit', () => {
    expect(parseRssItems(GDACS_XML)).toHaveLength(3);
    expect(parseRssItems(GDACS_XML, 1)).toHaveLength(1);
  });

  test('maps GDACS alerts to typed, attributed signals', async () => {
    const drafts = await fetchGdacs(stubFetch(GDACS_XML), 500, now);

    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      kind: 'news',
      category: 'flood',
      severity: 'critical',
      area: 'Tamil Nadu India',
      sourceName: 'GDACS (EU JRC)',
      observedAt: '2026-05-31T09:00:00.000Z',
    });
    expect(drafts[0]?.sourceUrl).toBe('http://www.gdacs.org/report.aspx?eventtype=FL&eventid=1');
    expect(drafts[1]).toMatchObject({ category: 'structural', severity: 'low' });
  });

  test('maps TfL disruptions, including severity and absolute provenance links', async () => {
    const drafts = await fetchTfl(stubFetch(JSON.stringify(TFL_JSON)), 500, now);

    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      kind: 'traffic',
      category: 'traffic',
      severity: 'high',
      sourceName: 'Transport for London',
      observedAt: '2026-06-01T08:30:00.000Z',
    });
    expect(drafts[0]?.area).toContain('London');
    expect(drafts[0]?.sourceUrl).toBe('https://api.tfl.gov.uk/Road/All/Disruption/TIMS-1');
  });

  test('surfaces a provider error instead of returning partial garbage', async () => {
    await expectRejects(fetchGdacs(stubFetch('down', 503), 500, now), /503/);
    await expectRejects(fetchTfl(stubFetch('{"not":"an array"}'), 500, now), /unexpected payload/);
  });
});

describe('live synchronisation', () => {
  const firstFeed: LiveFeed = {
    id: 'first',
    label: 'First feed',
    load: () =>
      Promise.resolve([
        {
          kind: 'news',
          headline: 'Flood alert in Chennai',
          body: 'Heavy rainfall expected.',
          area: 'Chennai Tamil Nadu',
          category: 'flood',
          severity: 'high',
          observedAt: '2026-06-01T08:00:00.000Z',
          sourceName: 'GDACS (EU JRC)',
          sourceUrl: 'https://example.org/alerts/1',
        },
      ]),
  };
  const overlappingFeed: LiveFeed = {
    id: 'second',
    label: 'Second feed',
    load: () =>
      Promise.resolve([
        {
          kind: 'traffic',
          headline: 'Road closed in Chennai',
          body: 'Closure.',
          area: 'Chennai',
          category: 'traffic',
          severity: 'moderate',
          observedAt: '2026-06-01T08:10:00.000Z',
          sourceName: 'Transport for London',
          sourceUrl: 'https://example.org/alerts/1',
        },
      ]),
  };
  const failingFeed: LiveFeed = {
    id: 'broken',
    label: 'Broken feed',
    load: () => Promise.reject(new Error('feed offline')),
  };

  test('writes new rows once, deduplicates overlapping feeds and reports failures in isolation', async () => {
    const harness = await createHarness();
    harnesses.push(harness);
    const repository = new SignalRepository(harness.context.db);

    const report = await syncLiveSignals(deps(harness, stubFetch('')), [firstFeed, overlappingFeed, failingFeed]);

    expect(report.inserted).toBe(1);
    expect(report.sources.map((source) => source.id)).toEqual(['first', 'second', 'broken']);
    expect(report.sources.find((source) => source.id === 'broken')?.error).toBe('feed offline');
    expect(await repository.count('2026-01-01T00:00:00.000Z')).toBe(1);

    const second = await syncLiveSignals(deps(harness, stubFetch('')), [firstFeed, overlappingFeed]);
    expect(second.inserted).toBe(0);
    expect(await repository.count('2026-01-01T00:00:00.000Z')).toBe(1);
  });

  test('is a no-op when disabled', async () => {
    const harness = await createHarness();
    harnesses.push(harness);

    const report = await syncLiveSignals({ ...deps(harness, stubFetch(''), false), enabled: false }, [firstFeed]);
    expect(report).toEqual({ enabled: false, at: NOW.toISOString(), inserted: 0, sources: [] });
  });

  test('the sync endpoint requires an operator session and CSRF token', async () => {
    const harness = await createHarness({}, { fetchImpl: stubFetch(GDACS_XML) });
    harnesses.push(harness);

    const anonymous = await request(harness.context, '/api/signals/sync', { method: 'POST' });
    expect(anonymous.status).toBe(401);

    const session = await signIn(harness.context);
    const withoutToken = await request(harness.context, '/api/signals/sync', {
      method: 'POST',
      cookie: session.cookie,
    });
    expect(withoutToken.status).toBe(403);

    const response = await request(harness.context, '/api/signals/sync', {
      method: 'POST',
      cookie: session.cookie,
      csrf: session.csrfToken,
    });
    expect(response.status).toBe(200);
    const report = await json<LiveSyncReport>(response);
    expect(report.inserted).toBe(2);
    expect(report.sources.find((source) => source.id === 'gdacs')?.inserted).toBe(2);
    // The same stub returns XML for TfL, so that connector must fail alone.
    expect(report.sources.find((source) => source.id === 'tfl')?.error).toBeTruthy();

    const list = await request(harness.context, '/api/signals', { cookie: session.cookie });
    const items = (await json<{ items: { sourceName: string; sourceUrl: string }[] }>(list)).items;
    expect(items.some((signal) => signal.sourceName === 'GDACS (EU JRC)')).toBe(true);
  });
});
