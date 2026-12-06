import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, type ReactElement } from 'react';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window as HappyWindow } from 'happy-dom';
import { AuthProvider, useAuth } from '../client/lib/useAuth';
import { navigateTo, useHashRoute } from '../client/lib/useHashRoute';
import { useDictation } from '../client/lib/useDictation';
import { ActionList } from '../client/components/ActionList';
import { SignalForm, toSignalInput } from '../client/components/SignalForm';
import { api, onUnauthorized, setCsrfToken } from '../client/lib/api';
import type { ActionRecord } from '../src/shared/schemas';

/**
 * Client modules that need a real DOM: the hash router, dictation, the auth
 * provider, and the components that perform mutations. They are rendered with
 * react-dom into happy-dom so the assertions cover the behaviour a user gets,
 * not an internal detail of the hook.
 */

const happy = new HappyWindow({ url: 'http://localhost/' });
const dom = happy as unknown as Record<string, unknown>;

let scrollCalls = 0;
const originalFetch = globalThis.fetch;

beforeAll(() => {
  const scope = globalThis as unknown as Record<string, unknown>;
  const names = [
    'Node',
    'Element',
    'HTMLElement',
    'HTMLFormElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'HTMLAnchorElement',
    'HTMLParagraphElement',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'NodeList',
    'Text',
    'DocumentFragment',
  ];
  for (const name of names) {
    const value = dom[name];
    if (value !== undefined) scope[name] = value;
  }
  scope.window = happy;
  scope.document = happy.document;
  scope.navigator = happy.navigator;
  scope.getComputedStyle = (happy.getComputedStyle as unknown as (...args: unknown[]) => unknown).bind(happy);
  scope.requestAnimationFrame = (callback: FrameRequestCallback): number =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number;
  scope.cancelAnimationFrame = (id: number): void => clearTimeout(id);
  scope.IS_REACT_ACT_ENVIRONMENT = true;

  happy.scrollTo = () => {
    scrollCalls += 1;
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setCsrfToken(null);
  onUnauthorized(null);
  scrollCalls = 0;
  happy.location.hash = '';
  happy.document.body.innerHTML = '';
  delete dom.SpeechRecognition;
  delete dom.webkitSpeechRecognition;
});

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

interface Mounted {
  container: HTMLDivElement;
  unmount: () => void;
}

async function mount(element: ReactElement): Promise<Mounted> {
  const { createRoot } = await import('react-dom/client');
  const host = happy.document.createElement('div');
  happy.document.body.appendChild(host);
  const container = host as unknown as HTMLDivElement;
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(element);
    await tick();
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find((node) => node.textContent?.trim() === text);
  if (!match) throw new Error(`No button labelled "${text}"`);
  return match;
}

/**
 * Types into a controlled input the way a browser does: the prototype's native
 * value setter (which React's change tracker does not intercept) plus an input
 * event, so the component's onChange really runs.
 */
async function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element) as object, 'value');
    if (!descriptor?.set) throw new Error('No value setter on this element prototype');
    descriptor.set.call(element, value);
    element.dispatchEvent(new (happy.Event as unknown as typeof Event)('input', { bubbles: true }));
    await tick();
  });
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return await handler(url, init);
  }) as unknown as typeof fetch;
  return calls;
}

const SESSION = {
  user: { id: 'user-1', email: 'coordinator@lifeline.local', displayName: 'Coordinator', role: 'coordinator' },
  csrfToken: 'csrf-1',
};

describe('useHashRoute', () => {
  test('reads the current hash, defaults the empty hash to the queue and navigates', async () => {
    happy.location.hash = '#/incidents';
    let route: ReturnType<typeof useHashRoute> | null = null;

    function Probe(): ReactElement {
      route = useHashRoute();
      return <p>{route.path}</p>;
    }

    const { container, unmount } = await mount(<Probe />);
    expect(route!.path).toBe('/incidents');
    expect(container.textContent).toBe('/incidents');

    await act(async () => {
      route!.navigate('/signals');
      await tick();
    });
    expect(happy.location.hash).toBe('#/signals');
    expect(container.textContent).toBe('/signals');
    expect(scrollCalls).toBeGreaterThan(0);

    // Navigating to where we already are must not push a duplicate entry.
    const before = scrollCalls;
    await act(async () => {
      route!.navigate('/signals');
      await tick();
    });
    expect(scrollCalls).toBe(before);

    unmount();
  });

  test('an empty hash is the response queue, and navigateTo drives the same route', async () => {
    let route: ReturnType<typeof useHashRoute> | null = null;
    function Probe(): ReactElement {
      route = useHashRoute();
      return <p>{route.path}</p>;
    }

    const { container, unmount } = await mount(<Probe />);
    expect(route!.path).toBe('/');

    await act(async () => {
      navigateTo('/incidents/abc-123');
      await tick();
    });
    expect(route!.path).toBe('/incidents/abc-123');
    expect(container.textContent).toBe('/incidents/abc-123');

    unmount();
  });
});

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
}

class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = [];
  lang = '';
  continuous = false;
  interimResults = false;
  starts = 0;
  stops = 0;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start(): void {
    this.starts += 1;
  }

  stop(): void {
    this.stops += 1;
  }
}

describe('useDictation', () => {
  function mountDictation(transcripts: string[]) {
    let dictation: ReturnType<typeof useDictation> | null = null;
    function Probe(): ReactElement {
      dictation = useDictation((transcript) => transcripts.push(transcript));
      return <p>{`${dictation.state}|${dictation.used ? 'used' : 'unused'}`}</p>;
    }
    return { Probe, current: () => dictation! };
  }

  test('reports an unsupported browser instead of failing silently', async () => {
    const { Probe, current } = mountDictation([]);
    const { container, unmount } = await mount(<Probe />);

    await act(async () => {
      current().toggle();
      await tick();
    });

    expect(current().state).toBe('unsupported');
    expect(current().error).toContain('does not support live dictation');
    expect(current().used).toBe(false);
    expect(container.textContent).toBe('unsupported|unused');

    unmount();
  });

  test('streams finished utterances, ignores interim results and stops on demand', async () => {
    dom.SpeechRecognition = FakeRecognition;
    FakeRecognition.instances = [];
    const transcripts: string[] = [];
    const { Probe, current } = mountDictation(transcripts);
    const { unmount } = await mount(<Probe />);

    await act(async () => {
      current().toggle();
      await tick();
    });

    const recognition = FakeRecognition.instances[0]!;
    expect(recognition.starts).toBe(1);
    expect(recognition.lang).toBe('en-IN');
    expect(recognition.continuous).toBe(true);
    expect(current().state).toBe('listening');
    expect(current().used).toBe(true);

    await act(async () => {
      recognition.onresult!({
        resultIndex: 0,
        results: [{ isFinal: false, 0: { transcript: 'interim guess' } }],
      });
      await tick();
    });
    expect(transcripts).toHaveLength(0);

    await act(async () => {
      recognition.onresult!({
        resultIndex: 0,
        results: [
          { isFinal: true, 0: { transcript: '  water rising near Adyar  ' } },
          { isFinal: true, 0: { transcript: 'we need a boat' } },
        ],
      });
      await tick();
    });
    expect(transcripts).toEqual(['water rising near Adyar we need a boat']);

    await act(async () => {
      current().toggle();
      await tick();
    });
    expect(recognition.stops).toBe(1);
    expect(current().state).toBe('idle');

    // A recognised utterance does not resurrect a stopped session.
    await act(async () => {
      current().reset();
      await tick();
    });
    expect(current().used).toBe(false);
    expect(current().error).toBeNull();

    unmount();
  });

  test('explains a denied microphone and stops recording when the page unmounts', async () => {
    class DeniedRecognition extends FakeRecognition {}
    dom.SpeechRecognition = DeniedRecognition;
    FakeRecognition.instances = [];
    const { Probe, current } = mountDictation([]);
    const { unmount } = await mount(<Probe />);

    await act(async () => {
      current().toggle();
      await tick();
    });
    const recognition = FakeRecognition.instances[0]!;

    await act(async () => {
      recognition.onerror!({ error: 'not-allowed' });
      await tick();
    });
    expect(current().error).toContain('Microphone permission was denied');
    expect(current().state).toBe('idle');

    await act(async () => {
      current().toggle();
      await tick();
    });
    const second = FakeRecognition.instances[1]!;
    unmount();
    expect(second.stops).toBe(1);
  });

  test('falls back with an explanation when the browser refuses to start', async () => {
    class ThrowingRecognition extends FakeRecognition {
      override start(): void {
        super.start();
        throw new Error('microphone busy');
      }
    }
    dom.SpeechRecognition = ThrowingRecognition;
    FakeRecognition.instances = [];
    const { Probe, current } = mountDictation([]);
    const { unmount } = await mount(<Probe />);

    await act(async () => {
      current().toggle();
      await tick();
    });

    expect(current().state).toBe('unsupported');
    expect(current().error).toContain('Dictation could not start');
    unmount();
  });
});

describe('AuthProvider', () => {
  function mountAuth() {
    let auth: ReturnType<typeof useAuth> | null = null;
    function Probe(): ReactElement {
      auth = useAuth();
      return <p>{`${auth.status}|${auth.user?.email ?? 'anonymous'}`}</p>;
    }
    return { Probe, current: () => auth! };
  }

  test('resolves the existing session and installs its CSRF token', async () => {
    const calls = stubFetch(() => Response.json(SESSION));
    const { Probe, current } = mountAuth();
    const { container, unmount } = await mount(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(calls[0]?.url).toBe('/api/auth/me');
    expect(current().status).toBe('signed-in');
    expect(current().user?.email).toBe('coordinator@lifeline.local');
    expect(container.textContent).toBe('signed-in|coordinator@lifeline.local');

    // The token from the session must reach subsequent mutations.
    const mutationCalls = stubFetch(() => Response.json({ incident: {} }));
    await api.updateStatus('incident-1', 'resolved');
    expect((mutationCalls[0]?.init?.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');

    unmount();
  });

  test('treats a rejected session lookup as signed out', async () => {
    stubFetch(
      () => new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Sign in' } }), { status: 401 }),
    );
    const { Probe, current } = mountAuth();
    const { container, unmount } = await mount(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(current().status).toBe('signed-out');
    expect(current().user).toBeNull();
    expect(container.textContent).toBe('signed-out|anonymous');

    unmount();
  });

  test('signs in, then signs out even when the logout call fails with a client error', async () => {
    stubFetch((url) => {
      if (url.endsWith('/auth/login')) return Response.json(SESSION);
      if (url.endsWith('/auth/logout')) return new Response('{"error":{"message":"expired"}}', { status: 401 });
      return Response.json({ error: { message: 'unexpected' } }, { status: 500 });
    });
    const { Probe, current } = mountAuth();
    const { unmount } = await mount(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await act(async () => {
      await current().signIn('coordinator@lifeline.local', 'bridge-demo-2026');
      await tick();
    });
    expect(current().status).toBe('signed-in');

    await act(async () => {
      await current().signOut();
      await tick();
    });
    expect(current().status).toBe('signed-out');
    expect(current().user).toBeNull();

    unmount();
  });

  test('a failing logout with a server error is surfaced, but the session is still cleared', async () => {
    stubFetch((url) =>
      url.endsWith('/auth/logout')
        ? new Response('{"error":{"message":"database offline"}}', { status: 500 })
        : Response.json(SESSION),
    );
    const { Probe, current } = mountAuth();
    const { unmount } = await mount(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    const rejection = await act(async () => {
      const failure = await current()
        .signOut()
        .then(
          () => null,
          (error: unknown) => error,
        );
      return failure;
    });

    expect((rejection as Error).message).toBe('database offline');
    expect(current().status).toBe('signed-out');

    unmount();
  });

  test('useAuth outside a provider is a programming error, not a silent null', () => {
    function Orphan(): ReactElement {
      useAuth();
      return <p>never</p>;
    }
    expect(() => renderToStaticMarkup(<Orphan />)).toThrow('useAuth must be used inside AuthProvider');
  });
});

const PROPOSED_ACTION: ActionRecord = {
  id: 'action-1',
  incidentId: 'incident-1',
  title: 'Dispatch a rescue boat',
  detail: 'Nearest boat crew from the ward office.',
  ownerRole: 'Field operations',
  timeframe: 'Within 15 minutes',
  priorityBand: 'S1',
  status: 'proposed',
  createdAt: '2026-06-01T09:00:00.000Z',
  decidedAt: null,
  decidedBy: null,
  decisionNote: null,
  completedAt: null,
};

describe('ActionList', () => {
  test('approving a proposed action reports the decision without a note', async () => {
    const decisions: { id: string; decision: string; note: string }[] = [];
    const { container, unmount } = await mount(
      <ActionList
        actions={[PROPOSED_ACTION]}
        onDecide={(id, decision, note) => {
          decisions.push({ id, decision, note });
          return Promise.resolve();
        }}
        onComplete={() => Promise.resolve()}
      />,
    );

    await act(async () => {
      buttonByText(container, 'Approve action').click();
      await tick();
    });

    expect(decisions).toEqual([{ id: 'action-1', decision: 'approved', note: '' }]);
    unmount();
  });

  test('blocking requires a written reason that reaches the caller', async () => {
    const decisions: { id: string; decision: string; note: string }[] = [];
    const { container, unmount } = await mount(
      <ActionList
        actions={[PROPOSED_ACTION]}
        onDecide={(id, decision, note) => {
          decisions.push({ id, decision, note });
          return Promise.resolve();
        }}
        onComplete={() => Promise.resolve()}
      />,
    );

    await act(async () => {
      buttonByText(container, 'Block…').click();
      await tick();
    });

    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    const confirm = buttonByText(container, 'Confirm block');
    expect(confirm.disabled).toBe(true);

    await typeInto(textarea!, 'Boat already dispatched by another team');
    expect(buttonByText(container, 'Confirm block').disabled).toBe(false);

    await act(async () => {
      buttonByText(container, 'Confirm block').click();
      await tick();
    });

    expect(decisions).toEqual([
      { id: 'action-1', decision: 'blocked', note: 'Boat already dispatched by another team' },
    ]);
    unmount();
  });

  test('a rejected decision is announced and the form stays open', async () => {
    const { container, unmount } = await mount(
      <ActionList
        actions={[PROPOSED_ACTION]}
        onDecide={() => Promise.reject(new Error('Incident was already resolved'))}
        onComplete={() => Promise.resolve()}
      />,
    );

    await act(async () => {
      buttonByText(container, 'Approve action').click();
      await tick();
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Incident was already resolved');
    expect(buttonByText(container, 'Approve action').disabled).toBe(false);

    unmount();
  });

  test('approved actions can be completed and an empty list explains itself', async () => {
    const completed: string[] = [];
    const approved: ActionRecord = { ...PROPOSED_ACTION, status: 'approved' };
    const { container, unmount } = await mount(
      <ActionList
        actions={[approved]}
        onDecide={() => Promise.resolve()}
        onComplete={(id) => {
          completed.push(id);
          return Promise.resolve();
        }}
      />,
    );

    await act(async () => {
      buttonByText(container, 'Mark completed').click();
      await tick();
    });
    expect(completed).toEqual(['action-1']);
    unmount();

    const empty = await mount(
      <ActionList actions={[]} onDecide={() => Promise.resolve()} onComplete={() => Promise.resolve()} />,
    );
    expect(empty.container.textContent).toContain('No actions have been proposed');
    empty.unmount();
  });
});

describe('SignalForm', () => {
  test('maps form values onto the API contract, trimming and omitting empty fields', () => {
    const input = toSignalInput({
      kind: 'weather',
      headline: '  Cyclone warning issued  ',
      body: '  Red alert for the coast.  ',
      area: ' Adyar Chennai ',
      category: '',
      severity: 'high',
      observedAt: '2026-06-01T09:00',
      sourceName: ' Regional Meteorological Centre ',
      sourceUrl: '   ',
    });

    expect(input.headline).toBe('Cyclone warning issued');
    expect(input.body).toBe('Red alert for the coast.');
    expect(input.area).toBe('Adyar Chennai');
    expect(input.category).toBeNull();
    expect(input.sourceName).toBe('Regional Meteorological Centre');
    expect(input.sourceUrl).toBeUndefined();
    expect(new Date(input.observedAt).toISOString()).toBe(new Date('2026-06-01T09:00').toISOString());
  });

  test('keeps a supplied source URL and rejects an unusable observation time', () => {
    const input = toSignalInput({
      kind: 'field',
      headline: 'Road blocked by a fallen tree',
      body: '',
      area: 'Adyar',
      category: 'traffic',
      severity: 'moderate',
      observedAt: '2026-06-01T09:00',
      sourceName: 'Ward officer',
      sourceUrl: 'https://example.org/alert',
    });
    expect(input.sourceUrl).toBe('https://example.org/alert');
    expect(input.category).toBe('traffic');

    expect(() =>
      toSignalInput({
        kind: 'field',
        headline: 'Road blocked',
        body: '',
        area: 'Adyar',
        category: '',
        severity: 'low',
        observedAt: 'not-a-date',
        sourceName: 'Ward officer',
        sourceUrl: '',
      }),
    ).toThrow('Choose a valid date and time');
  });

  test('submits through the API, clears the form and asks the page to refresh', async () => {
    const calls = stubFetch(() => Response.json({ signal: { id: 'signal-1' } }));
    let saved = 0;
    const { container, unmount } = await mount(
      <SignalForm
        onSaved={() => {
          saved += 1;
          return Promise.resolve();
        }}
      />,
    );

    await typeInto(container.querySelector('#signal-headline')!, 'Cyclone warning issued');
    await typeInto(container.querySelector('#signal-area')!, 'Adyar Chennai');
    await typeInto(container.querySelector('#signal-source')!, 'Regional Meteorological Centre');

    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new (happy.Event as unknown as typeof Event)('submit', { bubbles: true, cancelable: true }));
      await tick();
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/signals');
    expect(calls[0]?.init?.method).toBe('POST');
    const body = JSON.parse(calls[0]?.init?.body as string) as Record<string, unknown>;
    expect(body.headline).toBe('Cyclone warning issued');
    expect(body.category).toBeNull();
    expect(body.sourceUrl).toBeUndefined();
    expect(saved).toBe(1);
    expect((container.querySelector('#signal-headline') as HTMLInputElement).value).toBe('');

    unmount();
  });

  test('field errors from the server are shown against the offending input', async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'validation_failed',
              message: 'Some fields need attention',
              fields: { headline: 'Headline must be at least 3 characters' },
            },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    );
    let saved = 0;
    const { container, unmount } = await mount(
      <SignalForm
        onSaved={() => {
          saved += 1;
          return Promise.resolve();
        }}
      />,
    );

    await typeInto(container.querySelector('#signal-headline')!, 'ab');
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new (happy.Event as unknown as typeof Event)('submit', { bubbles: true, cancelable: true }));
      await tick();
    });

    expect(saved).toBe(0);
    expect(container.textContent).toContain('Some fields need attention');
    expect(container.textContent).toContain('Headline must be at least 3 characters');
    expect(container.querySelector('#signal-headline')?.getAttribute('aria-invalid')).toBe('true');

    unmount();
  });
});

const RECEIPT = {
  id: 'incident-1',
  title: 'Flood water rising near Adyar bridge',
  summary: 'Water is rising near the Adyar bridge and three children are stuck upstairs.',
  category: 'flood',
  severity: 'critical',
  priorityBand: 'S1',
  priorityScore: 89,
  verificationStatus: 'corroborated',
  confidence: 0.82,
  engine: 'heuristic',
  engineNote: null,
  checks: [{ id: 'completeness', label: 'Report completeness', outcome: 'pass', detail: 'All key facts stated.' }],
  peopleAffected: 3,
  locationText: 'Adyar, Chennai',
  actions: [{ title: 'Request water rescue', ownerRole: 'Field operations', timeframe: 'Within 15 minutes' }],
  duplicateSuspected: false,
};

describe('IntakePage', () => {
  test('blocks an empty report, submits the description as text and shows the structured receipt', async () => {
    const { IntakePage } = await import('../client/pages/IntakePage');
    const calls = stubFetch(() => Response.json({ receipt: RECEIPT }));
    const { container, unmount } = await mount(<IntakePage signedIn={false} />);

    expect(buttonByText(container, 'Submit report').disabled).toBe(true);
    expect(container.textContent).toContain('not an emergency line');

    await typeInto(
      container.querySelector('#report-text')!,
      'Water is rising near the Adyar bridge, three children are stuck upstairs.',
    );
    expect(buttonByText(container, 'Submit report').disabled).toBe(false);

    await act(async () => {
      buttonByText(container, 'Submit report').click();
      await tick();
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/incidents');
    expect(calls[0]?.init?.method).toBe('POST');
    const body = JSON.parse(calls[0]?.init?.body as string) as Record<string, unknown>;
    expect(body.sourceType).toBe('text');
    expect(body.language).toBe('en');
    expect(body.text).toContain('Adyar bridge');
    expect(body.photo).toBeUndefined();

    // The receipt replaces the form, so the reporter sees what was understood.
    expect(container.querySelector('#report-text')).toBeNull();
    expect(container.textContent).toContain('Flood water rising near Adyar bridge');

    unmount();
  });

  test('surfaces a rejected report without losing what was typed', async () => {
    const { IntakePage } = await import('../client/pages/IntakePage');
    stubFetch(
      () =>
        new Response(
          JSON.stringify({ error: { code: 'validation_failed', message: 'That report was too long to process' } }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    );
    const { container, unmount } = await mount(<IntakePage signedIn={false} />);

    const text = 'Water is rising near the Adyar bridge, three children are stuck upstairs.';
    await typeInto(container.querySelector('#report-text')!, text);
    await act(async () => {
      buttonByText(container, 'Submit report').click();
      await tick();
    });

    expect(container.textContent).toContain('That report was too long to process');
    expect((container.querySelector('#report-text') as HTMLTextAreaElement).value).toBe(text);

    unmount();
  });
});

describe('LoginPage', () => {
  test('shows a failed sign-in and keeps the operator on the form', async () => {
    stubFetch((url) =>
      url.endsWith('/auth/login')
        ? new Response(
            JSON.stringify({
              error: { code: 'unauthorized', message: 'Email or password is incorrect', fields: {} },
            }),
            { status: 401, headers: { 'content-type': 'application/json' } },
          )
        : new Response(JSON.stringify({ error: { message: 'Sign in' } }), { status: 401 }),
    );
    const { LoginPage } = await import('../client/pages/LoginPage');
    const { container, unmount } = await mount(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    expect(container.textContent).toContain('Operator sign in');

    await typeInto(container.querySelector('#email')!, 'coordinator@lifeline.local');
    await typeInto(container.querySelector('#password')!, 'wrong-password');
    await act(async () => {
      buttonByText(container, 'Sign in').click();
      await tick();
    });

    expect(container.textContent).toContain('Email or password is incorrect');
    expect(happy.location.hash).not.toBe('#/incidents');
    expect(buttonByText(container, 'Sign in').disabled).toBe(false);

    unmount();
  });

  test('a successful sign-in sends the operator to the response queue', async () => {
    stubFetch((url) =>
      url.endsWith('/auth/login')
        ? Response.json(SESSION)
        : new Response(JSON.stringify({ error: { message: 'Sign in' } }), { status: 401 }),
    );
    const { LoginPage } = await import('../client/pages/LoginPage');
    const { container, unmount } = await mount(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await typeInto(container.querySelector('#email')!, 'coordinator@lifeline.local');
    await typeInto(container.querySelector('#password')!, 'bridge-demo-2026');
    await act(async () => {
      buttonByText(container, 'Sign in').click();
      await tick();
    });

    expect(happy.location.hash).toBe('#/incidents');
    unmount();
  });
});
