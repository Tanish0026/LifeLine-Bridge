import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider, useAuth } from '../client/lib/useAuth';
import { navigateTo, useHashRoute } from '../client/lib/useHashRoute';
import { useDictation } from '../client/lib/useDictation';
import { api } from '../client/lib/api';
import {
  happy,
  installDom,
  installFetchStub,
  mount,
  resetDom,
  scrollCount,
  SESSION_FIXTURE,
  setSpeechRecognition,
  tick,
} from './support';

/**
 * Client hooks that need a real DOM: the hash router, dictation, and the auth
 * provider. They are rendered with react-dom into happy-dom so the assertions
 * cover the behaviour a user gets, not an internal detail of the hook.
 */

beforeAll(installDom);
afterEach(resetDom);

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
    expect(scrollCount()).toBeGreaterThan(0);

    // Navigating to where we already are must not push a duplicate entry.
    const before = scrollCount();
    await act(async () => {
      route!.navigate('/signals');
      await tick();
    });
    expect(scrollCount()).toBe(before);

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
    setSpeechRecognition(FakeRecognition);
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
    setSpeechRecognition(FakeRecognition);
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
    setSpeechRecognition(ThrowingRecognition);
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
    const calls = installFetchStub(() => Response.json(SESSION_FIXTURE));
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
    const mutationCalls = installFetchStub(() => Response.json({ incident: {} }));
    await api.updateStatus('incident-1', 'resolved');
    expect((mutationCalls[0]?.init?.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-1');

    unmount();
  });

  test('treats a rejected session lookup as signed out', async () => {
    installFetchStub(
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
    installFetchStub((url) => {
      if (url.endsWith('/auth/login')) return Response.json(SESSION_FIXTURE);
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
    installFetchStub((url) =>
      url.endsWith('/auth/logout')
        ? new Response('{"error":{"message":"database offline"}}', { status: 500 })
        : Response.json(SESSION_FIXTURE),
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
