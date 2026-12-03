import { afterEach, describe, expect, it, vi } from 'vitest';
import { Rapid3Manager } from '~/services/rapid3';

import type { TdeiAuthStore } from '~/services/tdei';

// Written to the @test unit outline in services/rapid3.ts. Rapid 3 is an external
// script, so a fake `Rapid` global and a fake Context stand in for it.

// The whole-workspace load looks up the workspace's bbox through the OSM client.
vi.mock('~/services/index', () => ({ osmClient: { getExportBbox: vi.fn() } }));
vi.mock('~/util/rapid-background', () => ({ chooseBackgroundForWorkspace: vi.fn(async () => {}) }));

const RAPID_URL = 'https://rapid.test/dist';
const OSM_URL = 'http://api.test/osm/';

/** A fake Rapid 3 Context: the systems and services the manager customizes. */
function fakeContext() {
  return {
    embed: vi.fn(),
    selectedIDs: () => ['n1'],
    prepareAsync: vi.fn(async () => {}),
    initAsync: vi.fn(async () => {}),
    startAsync: vi.fn(async () => {}),
    resetAsync: vi.fn(async () => {}),
    services: {
      osm: { _oauth: {} as Record<string, unknown>, preferJSON: true, _apiroot: 'http://api.test/osm', _connectionID: 1 } as Record<string, any>
    },
    systems: {
      network: { addRequestInterceptor: vi.fn(), fetchEnvelope: vi.fn() },
      l10n: { prependListener: vi.fn(), localeCode: 'en', _store: { set: vi.fn() } },
      imagery: { merge: vi.fn(), _overlayLayers: new Set(['mapbox_locator_overlay']) },
      styles: { merge: vi.fn() },
      schema: { merge: vi.fn() },
      editor: { merge: vi.fn() }
    }
  } as Record<string, any>;
}

/** Installs a fake `Rapid` global whose Context is `context`. */
function stubRapid(context: object) {
  const Rapid = {
    utilDetect: () => ({ isSupported: true }),
    services: { available: new Set(['geoscribble', 'keepright', 'mapwithai', 'nsi', 'osmose', 'osm']) },
    UiSuccess: function UiSuccess() {}, // a class: the manager patches its prototype
    Context: vi.fn(function () {
      return context;
    })
  };
  vi.stubGlobal('Rapid', Rapid);
  vi.stubGlobal('isSecureContext', true); // happy-dom leaves it undefined, which reads as insecure
  return Rapid;
}

/** A manager with a started Rapid context, as `init` leaves it. */
async function startedManager({ osmUrl = OSM_URL, datatype = 'osw' } = {}) {
  const context = fakeContext();
  stubRapid(context);
  const auth = { accessToken: 'token-1', ok: true } as TdeiAuthStore;
  const manager = new Rapid3Manager(RAPID_URL, osmUrl, auth, vi.fn(async () => {}));
  manager.rapidContext = context;
  await manager.init(7, datatype);
  return { manager, context, auth };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  delete (globalThis as any).rapidContext;
});

/**
 * Records what the manager adds to the head and body instead of adding it, so
 * the script never loads by itself: a test fires its onload or onerror.
 */
function captureAppends() {
  const added: Element[] = [];
  const record = <T extends Node>(node: T) => {
    added.push(node as unknown as Element);
    return node;
  };
  vi.spyOn(document.head, 'appendChild').mockImplementation(record);
  vi.spyOn(document.body, 'appendChild').mockImplementation(record);
  const script = () => added.find((el): el is HTMLScriptElement => el.tagName === 'SCRIPT')!;
  return { added, script };
}

describe('Rapid3Manager.load', () => {
  const newManager = (baseUrl = RAPID_URL) =>
    new Rapid3Manager(baseUrl, OSM_URL, { accessToken: 'token-1', ok: true } as TdeiAuthStore, vi.fn(async () => {}));

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>css/rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>js/rapid-dev.min.js"> to the body (<base> = the base URL with exactly one trailing slash), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds Rapid\'s stylesheet to the head and its script to the body', async () => {
    const head = vi.spyOn(document.head, 'appendChild').mockImplementation(node => node);
    const body = vi.spyOn(document.body, 'appendChild').mockImplementation(node => node);

    newManager('https://rapid.test/dist//').load();

    const link = head.mock.calls[0]![0] as HTMLLinkElement;
    expect([link.tagName, link.getAttribute('rel'), link.getAttribute('type'), link.getAttribute('href')])
      .toEqual(['LINK', 'stylesheet', 'text/css', 'https://rapid.test/dist/css/rapid.css']);
    const script = body.mock.calls[0]![0] as HTMLScriptElement;
    expect([script.tagName, script.src, script.async, script.getAttribute('crossorigin')])
      .toEqual(['SCRIPT', 'https://rapid.test/dist/js/rapid-dev.min.js', true, 'anonymous']);
  });

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>css/rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>js/rapid-dev.min.js"> to the body (<base> = the base URL with exactly one trailing slash), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds them only once, even while the script is still loading', async () => {
    const { added, script } = captureAppends();
    stubRapid(fakeContext());
    const manager = newManager();

    manager.load();
    manager.load(); // e.g. coming back to the editor before the script has arrived
    expect(added.map(el => el.tagName)).toEqual(['LINK', 'SCRIPT']);

    (script().onload as () => void)();
    manager.load();
    expect(added).toHaveLength(2);
    expect((globalThis as any).Rapid.Context).toHaveBeenCalledOnce();
  });

  // @test unit: when the script loads, one Rapid Context is created and embedded (embed(true)) with the manager's container node and <base> as its asset path; it becomes rapidContext (and globalThis.rapidContext) and loaded turns true
  it('creates and embeds one Rapid context once the script has loaded', async () => {
    const { script } = captureAppends();
    const context = fakeContext();
    stubRapid(context);
    const manager = newManager();

    manager.load();
    expect(manager.loaded.value).toBe(false);
    (script().onload as () => void)();

    expect((globalThis as any).Rapid.Context).toHaveBeenCalledOnce();
    expect(context.embed).toHaveBeenCalledWith(true);
    expect(context.containerNode).toBe(manager.containerNode);
    expect(context.assetPath).toBe('https://rapid.test/dist/');
    expect(manager.rapidContext).toBe(context);
    expect((globalThis as any).rapidContext).toBe(context);
    expect(manager.loaded.value).toBe(true);
    expect(manager.loadError.value).toBeUndefined();
  });

  // @test unit: with no Rapid global, outside a secure context, or when Rapid.utilDetect() reports the browser unsupported, no Context is created, loaded stays false, and loadError (also shown in the container) is "Rapid script was not loaded." / "Rapid requires a secure context (https: or localhost)." / "Your browser is currently unsupported."
  for (const [when, refuse, reason] of [
    ['the script defines no Rapid global', () => vi.stubGlobal('Rapid', undefined), 'Rapid script was not loaded.'],
    ['the page isn\'t a secure context', () => vi.stubGlobal('isSecureContext', false),
      'Rapid requires a secure context (https: or localhost).'],
    ['Rapid doesn\'t support the browser', () => {
      (globalThis as any).Rapid.utilDetect = () => ({ isSupported: false });
    }, 'Your browser is currently unsupported.']
  ] as const) {
    it(`gives the reason it can't start when ${when}`, async () => {
      const { script } = captureAppends();
      const Rapid = stubRapid(fakeContext());
      refuse();
      const manager = newManager();

      manager.load();
      (script().onload as () => void)();

      expect(Rapid.Context).not.toHaveBeenCalled();
      expect(manager.rapidContext).toBeNull();
      expect(manager.loaded.value).toBe(false);
      expect(manager.loadError.value).toBe(reason);
      expect(manager.containerNode.textContent).toBe(reason);
    });
  }

  // @test unit: a script that fails to load logs "Failed to load Rapid3 script from:" with its URL, and loadError is "The Rapid script failed to load. Reload the page to try again."
  it('logs a script that fails to load, and gives that as the reason it can\'t start', async () => {
    const { script } = captureAppends();
    stubRapid(fakeContext());
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    const failure = new Event('error');
    (script().onerror as (e: Event) => void)(failure);

    expect(logged).toHaveBeenCalledWith('Failed to load Rapid3 script from:', 'https://rapid.test/dist/js/rapid-dev.min.js', failure);
    expect(manager.loaded.value).toBe(false);
    expect(manager.loadError.value).toBe('The Rapid script failed to load. Reload the page to try again.');
  });
});

// @test unit: Rapid's requests to the workspace OSM API (URLs under <OSM URL>/api/0.6/, with a relative OSM URL such as /osm/ matched both as given and resolved against the page) get Authorization: Bearer <the TDEI access token at request time> and X-Workspace: <the context's current workspace id>, keeping their other headers (given as Headers, pairs or an object); every other request passes through unchanged, including one to another host whose URL merely contains /api/0.6 (e.g. custom map data from a data= link), so the TDEI token goes nowhere else
describe('Rapid3Manager request interceptor', () => {
  type Interceptor = (url: string, init: RequestInit) => RequestInit;

  async function interceptorFor(osmUrl?: string) {
    const started = await startedManager({ osmUrl });
    const interceptor: Interceptor = started.context.systems.network.addRequestInterceptor.mock.calls[0][0];
    return { ...started, interceptor };
  }

  const headersOf = (init: RequestInit) => new Headers(init.headers);

  it('adds the TDEI token and workspace to the workspace OSM API\'s requests, keeping their other headers', async () => {
    const { interceptor } = await interceptorFor();
    const url = 'http://api.test/osm/api/0.6/map.json?bbox=1,2,3,4';

    for (const headers of [
      new Headers({ Accept: 'application/json' }),
      [['Accept', 'application/json']] as [string, string][],
      { Accept: 'application/json' }
    ]) {
      const init = interceptor(url, { method: 'GET', headers });

      expect(init.method).toBe('GET');
      expect(headersOf(init).get('authorization')).toBe('Bearer token-1');
      expect(headersOf(init).get('x-workspace')).toBe('7');
      expect(headersOf(init).get('accept')).toBe('application/json');
    }
  });

  it('uses the token and workspace current at request time', async () => {
    const { interceptor, auth, context } = await interceptorFor();

    auth.accessToken = 'token-2';
    context.workspaceId = 8;
    const init = interceptor('http://api.test/osm/api/0.6/changeset/create', {});

    expect(headersOf(init).get('authorization')).toBe('Bearer token-2');
    expect(headersOf(init).get('x-workspace')).toBe('8');
  });

  it('leaves every other request unchanged, even one whose URL contains /api/0.6', async () => {
    const { interceptor } = await interceptorFor();

    for (const url of [
      'https://elsewhere.example/api/0.6/x.geojson', // another host, e.g. a data= link
      'https://elsewhere.example/x.geojson?q=/api/0.6', // only in the query
      'https://elsewhere.example/osm/api/0.6/map.json', // the same path on another host
      'http://api.test/osm/api/0.6/../../tiles/1/2/3.png', // resolves outside the API
      'http://api.test/osm/api/capabilities' // the OSM host, outside /api/0.6/
    ]) {
      const init = { headers: { Accept: 'application/json' } };
      expect(interceptor(url, init)).toBe(init);
    }
  });

  it('matches a relative OSM URL both as given and resolved against the page', async () => {
    const { interceptor } = await interceptorFor('/osm/');

    // As given (main-thread fetches), and resolved (worker fetches).
    for (const url of ['/osm/api/0.6/map.json', `${window.location.origin}/osm/api/0.6/map.json`]) {
      expect(headersOf(interceptor(url, {})).get('authorization')).toBe('Bearer token-1');
    }
    const init = {};
    expect(interceptor('https://elsewhere.example/osm/api/0.6/map.json', init)).toBe(init);
  });
});
