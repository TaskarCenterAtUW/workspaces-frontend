import { afterEach, describe, expect, it, vi } from 'vitest';
import { osmClient } from '~/services/index';
import { Rapid3Manager } from '~/services/rapid3';
import {
  COMPLETENESS_VALIDATOR_ID,
  COMPLETENESS_VALIDATOR_STRINGS,
  CONNECTIVITY_VALIDATOR_ID,
  CONNECTIVITY_VALIDATOR_STRINGS,
  LEVELS_VALIDATOR_ID,
  LEVELS_VALIDATOR_STRINGS,
  REFERENCE_VALIDATOR_ID,
  REFERENCE_VALIDATOR_STRINGS,
  REQUIRED_FIELDS_VALIDATOR_ID,
  REQUIRED_FIELDS_VALIDATOR_STRINGS
} from '~/services/rapid3-validation';

import type { TdeiAuthStore } from '~/services/tdei';

// Written to the @test unit outline in services/rapid3.ts. Rapid 3 is an external
// script, so a fake `Rapid` global and a fake Context stand in for it.

// The whole-workspace load looks up the workspace's bbox through the OSM client.
vi.mock('~/services/index', () => ({ osmClient: { getExportBbox: vi.fn() } }));
vi.mock('~/util/rapid-background', () => ({ chooseBackgroundForWorkspace: vi.fn(async () => {}) }));
// The level tools need Rapid's graph: a stand-in records what the manager does with them.
vi.mock('~/services/rapid3-levels', async (importOriginal) => {
  const { ref } = await import('vue');
  return {
    ...await importOriginal<typeof import('~/services/rapid3-levels')>(),
    Rapid3LevelTools: vi.fn(function (this: Record<string, unknown>) {
      this.workspaceLoad = ref<string>();
      this.retryWorkspaceLoad = undefined;
      this.outlineMissingLevelsWhenSettled = vi.fn();
      this.referenceChoices = vi.fn(() => [{ value: 'L0', label: 'Street' }]);
    })
  };
});
vi.mock('~/services/rapid3-tag-labels');
// The pathways rules, without their IDs and strings.
vi.mock('~/services/rapid3-validation', async importOriginal => ({
  ...await importOriginal<typeof import('~/services/rapid3-validation')>(),
  installReferenceValidator: vi.fn(),
  installRequiredFieldsValidator: vi.fn(),
  installCompletenessValidator: vi.fn(),
  installConnectivityValidator: vi.fn(),
  installLevelsValidator: vi.fn(),
  installCloseNodesFilter: vi.fn(),
  installWorkspaceRevalidation: vi.fn(),
  showRulesInIssuesPane: vi.fn()
}));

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

/** A manager whose Rapid script has loaded `context`, ready for `init`. */
function loadedManager(context: Record<string, any>, osmUrl = OSM_URL) {
  stubRapid(context);
  const auth = { accessToken: 'token-1', ok: true } as TdeiAuthStore;
  const refresh = vi.fn(async () => {});
  const fetchReference = vi.fn(async () => ({}));
  const manager = new Rapid3Manager(RAPID_URL, osmUrl, auth, refresh, fetchReference);
  manager.rapidContext = context;
  return { manager, context, auth, refresh, fetchReference };
}

/** A manager with a started Rapid context for workspace 7, as `init` leaves it. */
async function startedManager({ osmUrl = OSM_URL, datatype = 'osw', context = fakeContext() } = {}) {
  const loaded = loadedManager(context, osmUrl);
  await loaded.manager.init(7, datatype);
  return loaded;
}

const getExportBbox = vi.mocked(osmClient.getExportBbox);

/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets the whole-workspace load get as far as it can without time passing. */
async function settle() {
  await vi.dynamicImportSettled();
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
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

describe('Rapid3Manager strings', () => {
  async function localeChange(datatype: string) {
    const { context } = await startedManager({ datatype });
    const l10n = context.systems.l10n;
    expect(l10n.prependListener.mock.calls[0][0]).toBe('localechange');
    const listener: () => void = l10n.prependListener.mock.calls[0][1];
    // Switches to a locale, returning what Rapid's string store was given.
    return (localeCode: string) => {
      l10n.localeCode = localeCode;
      l10n._store.set.mockClear();
      listener();
      return l10n._store.set.mock.calls as [string | string[], string][];
    };
  }

  const BRANDED = { 'core.commit.title': 'Upload Changes', 'core.map_data.layers.osm.title': 'Workspace Data', 'core.loading_auth': 'Connecting...' };
  const brandedFor = (written: [string | string[], string][]) => written.filter(([key]) => typeof key === 'string');
  const gtfsFor = (written: [string | string[], string][]) => written.filter(([key]) => Array.isArray(key)) as [string[], string][];

  // @test unit: on each change to an English locale, the OSM-branded strings get workspace wording (e.g. core.commit.title "Upload Changes", core.map_data.layers.osm.title "Workspace Data", core.loading_auth "Connecting...") under 'en', and also under the locale's own code for en-* variants other than en-US; non-English locales keep Rapid's own strings
  it('words the OSM-branded strings for the workspace in English locales only', async () => {
    const switchTo = await localeChange('osw');

    for (const [localeCode, codes] of [['en', ['en']], ['en-US', ['en']], ['en-GB', ['en', 'en-GB']]] as const) {
      const branded = new Map(brandedFor(switchTo(localeCode)));
      for (const code of codes) {
        for (const [key, text] of Object.entries(BRANDED)) {
          expect(branded.get(`${code}.${key}`)).toBe(text);
        }
      }
      expect(new Set([...branded.keys()].map(key => String(key).split('.')[0]))).toEqual(new Set(codes));
    }

    expect(switchTo('fr')).toEqual([]);
  });

  // @test unit: for a pathways workspace, every locale change (English or not) also writes the schema's field option labels (e.g. is_bidirectional 1 "Bidirectional") at [code, 'tagging', 'presets', 'fields', field, 'options', value] and the five GTFS validators' strings at [code, 'core', 'issues', validator id, key], under 'en' (Rapid's fallback for strings a locale lacks) and an English variant's own code; an osw workspace gets neither
  it('writes a pathways workspace\'s GTFS strings in English for every locale', async () => {
    const switchTo = await localeChange('pathways');
    const validators = [
      [REFERENCE_VALIDATOR_ID, REFERENCE_VALIDATOR_STRINGS],
      [REQUIRED_FIELDS_VALIDATOR_ID, REQUIRED_FIELDS_VALIDATOR_STRINGS],
      [COMPLETENESS_VALIDATOR_ID, COMPLETENESS_VALIDATOR_STRINGS],
      [CONNECTIVITY_VALIDATOR_ID, CONNECTIVITY_VALIDATOR_STRINGS],
      [LEVELS_VALIDATOR_ID, LEVELS_VALIDATOR_STRINGS]
    ] as const;

    for (const [localeCode, codes] of [['en', ['en']], ['en-US', ['en']], ['en-GB', ['en', 'en-GB']], ['de', ['en']], ['fr-CA', ['en']]] as const) {
      const written = switchTo(localeCode);
      const gtfs = gtfsFor(written);
      for (const code of codes) {
        expect(gtfs).toContainEqual([[code, 'tagging', 'presets', 'fields', 'is_bidirectional', 'options', '1'], 'Bidirectional']);
        expect(gtfs).toContainEqual([[code, 'tagging', 'presets', 'fields', 'wheelchair_boarding', 'options', '1'], 'Wheelchair accessible']);
        for (const [id, strings] of validators) {
          for (const [key, text] of Object.entries(strings)) {
            expect(gtfs).toContainEqual([[code, 'core', 'issues', id, key], text]);
          }
        }
      }
      expect(new Set(gtfs.map(([key]) => key[0]))).toEqual(new Set(codes));
      // The OSM-branded wording stays English-only.
      expect(brandedFor(written).length > 0).toBe(localeCode.startsWith('en'));
    }
  });

  // @test unit: for a pathways workspace, every locale change (English or not) also writes the schema's field option labels (e.g. is_bidirectional 1 "Bidirectional") at [code, 'tagging', 'presets', 'fields', field, 'options', value] and the five GTFS validators' strings at [code, 'core', 'issues', validator id, key], under 'en' (Rapid's fallback for strings a locale lacks) and an English variant's own code; an osw workspace gets neither
  it('writes no GTFS strings for an osw workspace', async () => {
    const switchTo = await localeChange('osw');

    expect(gtfsFor(switchTo('en'))).toEqual([]);
    expect(gtfsFor(switchTo('de'))).toEqual([]);
  });
});

describe('Rapid3Manager whole-workspace load', () => {
  /** A context whose resets start a new OSM connection, as Rapid's do. */
  function resettingContext() {
    const context = fakeContext();
    context.resetAsync = vi.fn(async () => {
      context.services.osm._connectionID++;
    });
    return context;
  }

  const status = (manager: Rapid3Manager) => manager.levelTools.value!.workspaceLoad.value;
  const LOADED = { ok: true, value: { data: [{ id: 'n1' }], seenIDs: new Set(['n1']) } };

  // @test unit: a whole-workspace load whose bbox, result or failure arrives after the workspace has changed or Rapid's OSM connection was reset is ignored (no request, merge, status change or retry), and a retry still waiting then is dropped (no further lookup or status change), so only the newest load sets the status
  it('drops a retry still waiting when Rapid resets, so the reset\'s own load sets the status', async () => {
    vi.useFakeTimers();
    const context = resettingContext();
    getExportBbox.mockResolvedValue('1,2,3,4');
    context.systems.network.fetchEnvelope
      .mockResolvedValueOnce({ ok: false }) // e.g. a 502: a retry is due in 2 s
      .mockResolvedValueOnce(LOADED);
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();
    expect(status(manager)).toBe('loading');

    await context.resetAsync(); // e.g. restoring unsaved edits
    await settle();
    expect(status(manager)).toBe('loaded');
    expect(getExportBbox).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(getExportBbox).toHaveBeenCalledTimes(2);
    expect(status(manager)).toBe('loaded');
  });

  // @test unit: a whole-workspace load whose bbox, result or failure arrives after the workspace has changed or Rapid's OSM connection was reset is ignored (no request, merge, status change or retry), and a retry still waiting then is dropped (no further lookup or status change), so only the newest load sets the status
  it('drops a retry still waiting when the workspace changes', async () => {
    vi.useFakeTimers();
    const context = resettingContext();
    getExportBbox.mockResolvedValue('1,2,3,4');
    context.systems.network.fetchEnvelope
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue(LOADED);
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();

    await manager.switchWorkspace(8);
    await settle();
    expect(status(manager)).toBe('loaded');

    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(getExportBbox.mock.calls).toEqual([[7], [8]]);
    expect(status(manager)).toBe('loaded');
    // Retry loads the workspace now open.
    manager.levelTools.value!.retryWorkspaceLoad!();
    expect(getExportBbox).toHaveBeenLastCalledWith(8);
  });

  // @test unit: a whole-workspace load whose bbox, result or failure arrives after the workspace has changed or Rapid's OSM connection was reset is ignored (no request, merge, status change or retry), and a retry still waiting then is dropped (no further lookup or status change), so only the newest load sets the status
  it('ignores a bbox that arrives after Rapid resets: no request, and no retry if the lookup fails', async () => {
    vi.useFakeTimers();
    for (const settleLookup of [
      (lookup: ReturnType<typeof deferred<string>>) => lookup.resolve('1,2,3,4'),
      (lookup: ReturnType<typeof deferred<string>>) => lookup.reject(new Error('offline'))
    ]) {
      const context = fakeContext();
      const lookup = deferred<string>();
      getExportBbox.mockReset().mockReturnValueOnce(lookup.promise);
      const { manager } = await startedManager({ datatype: 'pathways', context });
      await settle();

      context.services.osm._connectionID++; // Rapid has reset
      settleLookup(lookup);
      await settle();
      await vi.advanceTimersByTimeAsync(10_000);
      await settle();

      expect(context.systems.network.fetchEnvelope).not.toHaveBeenCalled();
      expect(getExportBbox).toHaveBeenCalledOnce();
      expect(status(manager)).toBe('loading'); // set by this load; the reset's load takes it from here
    }
  });

  // @test unit: a whole-workspace load whose bbox, result or failure arrives after the workspace has changed or Rapid's OSM connection was reset is ignored (no request, merge, status change or retry), and a retry still waiting then is dropped (no further lookup or status change), so only the newest load sets the status
  it('ignores a result or failure that arrives after Rapid resets or the workspace changes', async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [change, outcome] of [
      [(context: Record<string, any>) => context.services.osm._connectionID++, (fetch: ReturnType<typeof deferred<unknown>>) => fetch.resolve(LOADED)],
      [(context: Record<string, any>) => context.services.osm._connectionID++, (fetch: ReturnType<typeof deferred<unknown>>) => fetch.reject(new Error('timeout'))],
      [(context: Record<string, any>) => (context.workspaceId = 8), (fetch: ReturnType<typeof deferred<unknown>>) => fetch.resolve({ ok: false })],
      [(context: Record<string, any>) => (context.workspaceId = 8), (fetch: ReturnType<typeof deferred<unknown>>) => fetch.resolve(LOADED)]
    ] as const) {
      const context = fakeContext();
      const fetch = deferred<unknown>();
      context.systems.network.fetchEnvelope.mockReturnValueOnce(fetch.promise);
      getExportBbox.mockReset().mockResolvedValue('1,2,3,4');
      const { manager } = await startedManager({ datatype: 'pathways', context });
      await settle();

      change(context);
      outcome(fetch);
      await settle();
      await vi.advanceTimersByTimeAsync(10_000);
      await settle();

      expect(context.systems.editor.merge).not.toHaveBeenCalled();
      expect(getExportBbox).toHaveBeenCalledOnce();
      expect(status(manager)).toBe('loading');
    }
    expect(logged).not.toHaveBeenCalled();
  });
});
