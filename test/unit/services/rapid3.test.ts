import { afterEach, describe, expect, it, vi } from 'vitest';
import { osmClient } from '~/services/index';
import { Rapid3Manager } from '~/services/rapid3';
import { Rapid3LevelTools } from '~/services/rapid3-levels';
import pathwaysSchema from '~/services/rapid3-pathways-schema.json';
import {
  installComboDescriptions,
  installSingleChoiceDropdowns,
  installTagValueLabels,
  installTagValueSuggestions
} from '~/services/rapid3-tag-labels';
import {
  COMPLETENESS_VALIDATOR_ID,
  COMPLETENESS_VALIDATOR_STRINGS,
  CONNECTIVITY_VALIDATOR_ID,
  CONNECTIVITY_VALIDATOR_STRINGS,
  installCloseNodesFilter,
  installCompletenessValidator,
  installConnectivityValidator,
  installLevelsValidator,
  installReferenceValidator,
  installRequiredFieldsValidator,
  installWorkspaceRevalidation,
  LEVELS_VALIDATOR_ID,
  LEVELS_VALIDATOR_STRINGS,
  REFERENCE_VALIDATOR_ID,
  REFERENCE_VALIDATOR_STRINGS,
  REQUIRED_FIELDS_VALIDATOR_ID,
  REQUIRED_FIELDS_VALIDATOR_STRINGS,
  showRulesInIssuesPane
} from '~/services/rapid3-validation';
import { chooseBackgroundForWorkspace } from '~/util/rapid-background';

import type { TdeiAuthStore } from '~/services/tdei';
import type { ImagerySource } from '~/types/imagery';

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

/** A fake Rapid system's event emitting: on() records listeners, which emit() calls. */
function fakeEmitter() {
  const listeners = new Map<string, ((arg?: unknown) => void)[]>();
  return {
    on: vi.fn((event: string, listener: (arg?: unknown) => void) => {
      listeners.set(event, [...listeners.get(event) ?? [], listener]);
    }),
    emit: (event: string, arg?: unknown) => listeners.get(event)?.forEach(listener => listener(arg))
  };
}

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
      imagery: { merge: vi.fn(), setSourceByID: vi.fn(), _overlayLayers: new Set(['mapbox_locator_overlay']) },
      styles: { merge: vi.fn() },
      schema: { merge: vi.fn() },
      editor: { merge: vi.fn(), changes: vi.fn(() => ({ created: [], modified: [], deleted: [] })), ...fakeEmitter() },
      // Rapid's upload form: its comment, source and hashtags, which clearDraft() empties.
      uploader: {
        comment: '',
        hashtags: '',
        clearDraft: vi.fn(function (this: Record<string, unknown>) {
          this.comment = '';
          this.hashtags = '';
        }),
        ...fakeEmitter()
      }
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
  const auth = { accessToken: 'token-1', ok: true };
  const refresh = vi.fn(async () => {});
  const fetchReference = vi.fn(async () => ({}));
  const manager = new Rapid3Manager(RAPID_URL, osmUrl, auth as TdeiAuthStore, refresh, fetchReference);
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

/** What `fn` throws, or undefined if it returns. */
function thrownBy(fn: () => void): unknown {
  try {
    fn();
  }
  catch (err) {
    return err;
  }
  return undefined;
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

  // @test unit: if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); loaded stays false and rapidContext (and globalThis.rapidContext) stay unset
  it('says Rapid couldn\'t be set up when creating its context throws, and rethrows the error', async () => {
    const { script } = captureAppends();
    const failure = new Error('context failed');
    const Rapid = stubRapid(fakeContext());
    Rapid.Context.mockImplementation(function () {
      throw failure;
    });
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('Rapid couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.rapidContext).toBeNull();
    expect((globalThis as any).rapidContext).toBeUndefined();
  });

  // @test unit: if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); loaded stays false and rapidContext (and globalThis.rapidContext) stay unset
  it('says Rapid couldn\'t be set up when embedding its context throws, and rethrows the error', async () => {
    const { script } = captureAppends();
    const failure = new Error('embed failed');
    const context = fakeContext();
    context.embed.mockImplementation(() => {
      throw failure;
    });
    stubRapid(context);
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('Rapid couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.rapidContext).toBeNull();
    expect((globalThis as any).rapidContext).toBeUndefined();
  });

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

// @test unit: init(workspaceId, datatype) records the datatype; sets the context's workspaceId, tdeiAuth and preauth { url, apiUrl } (the OSM URL without trailing slashes); drops the geoscribble, keepright, mapwithai, nsi and osmose services; then runs prepareAsync, the network/OSM/locale customizations, initAsync, the imagery/style/schema customizations, startAsync and chooseBackgroundForWorkspace(context) in that order, resolving after the last and rejecting if any step fails
describe('Rapid3Manager.init', () => {
  // @test unit: started is false until init() is called, and true from the call on, before init finishes (so a page that finds Rapid loaded can tell whether any page has started it)
  it('is started from the moment init is called, before it finishes', async () => {
    const { manager, context } = loadedManager(fakeContext());
    const preparing = deferred<undefined>();
    context.prepareAsync.mockImplementation(() => preparing.promise);
    expect(manager.started).toBe(false);

    const starting = manager.init(7, 'osw');
    expect(manager.started).toBe(true);

    preparing.resolve(undefined);
    await starting;
    expect(manager.started).toBe(true);
  });

  it('sets Rapid up for the workspace, then prepares, inits and starts it, customizing it in between', async () => {
    const context = fakeContext();
    const { manager, auth } = loadedManager(context, 'http://api.test/osm//');
    const Rapid = (globalThis as any).Rapid;
    const { network, l10n, imagery, styles } = context.systems;
    const steps: string[] = [];
    context.prepareAsync.mockImplementation(async () => {
      steps.push('prepareAsync');
      expect([context.workspaceId, context.tdeiAuth, context.preauth]).toEqual([7, auth, { url: 'http://api.test/osm', apiUrl: 'http://api.test/osm' }]);
      expect([...Rapid.services.available]).toEqual(['osm']);
      expect(network.addRequestInterceptor).not.toHaveBeenCalled();
    });
    context.initAsync.mockImplementation(async () => {
      steps.push('initAsync');
      // The network, OSM and locale customizations are in; the imagery and style ones aren't yet.
      expect(network.addRequestInterceptor).toHaveBeenCalledOnce();
      expect(context.services.osm.logout).toBeTypeOf('function');
      expect(l10n.prependListener).toHaveBeenCalledOnce();
      expect(imagery.merge).not.toHaveBeenCalled();
    });
    context.startAsync.mockImplementation(async () => {
      steps.push('startAsync');
      expect(imagery.merge).toHaveBeenCalledOnce();
      expect(styles.merge).toHaveBeenCalledOnce();
    });
    const background = deferred<undefined>();
    vi.mocked(chooseBackgroundForWorkspace).mockImplementation(() => {
      steps.push('chooseBackgroundForWorkspace');
      return background.promise;
    });

    let started = false;
    const starting = manager.init(7, 'osw').then(() => {
      started = true;
    });
    await settle();
    expect(steps).toEqual(['prepareAsync', 'initAsync', 'startAsync', 'chooseBackgroundForWorkspace']);
    expect(chooseBackgroundForWorkspace).toHaveBeenCalledWith(context);
    expect(manager.datatype).toBe('osw');
    expect(started).toBe(false); // until the background is chosen

    background.resolve(undefined);
    await starting;
    expect(started).toBe(true);
  });

  for (const step of ['prepareAsync', 'initAsync', 'startAsync', 'chooseBackgroundForWorkspace'] as const) {
    it(`rejects when ${step} fails, going no further`, async () => {
      const context = fakeContext();
      const { manager } = loadedManager(context);
      const failure = new Error(`${step} failed`);
      if (step === 'chooseBackgroundForWorkspace') {
        vi.mocked(chooseBackgroundForWorkspace).mockRejectedValue(failure);
      }
      else {
        context[step].mockRejectedValue(failure);
      }

      await expect(manager.init(7, 'pathways')).rejects.toBe(failure);
      expect(manager.levelTools.value).toBeUndefined();
      expect(getExportBbox).not.toHaveBeenCalled();
      if (step === 'prepareAsync') {
        expect(context.initAsync).not.toHaveBeenCalled();
      }
      if (step !== 'chooseBackgroundForWorkspace') {
        expect(chooseBackgroundForWorkspace).not.toHaveBeenCalled();
      }
    });
  }
});

// @test unit: Rapid's OSM service counts as signed in while the TDEI session is ok; its logout() refreshes the TDEI session instead (one refresh for overlapping calls, signed out until it finishes) and returns the service; getUserDetailsAsync resolves null, getUserChangesetsAsync []; the post-save screen gets an empty community index and renders no community data
describe('Rapid3Manager OSM sign-in', () => {
  it('signs Rapid\'s OSM service in with the TDEI session, and refreshes it in place of logging out', async () => {
    const { context, auth, refresh } = await startedManager();
    const osm = context.services.osm;

    expect(osm._oauth.authenticated()).toBe(true);
    auth.ok = false;
    expect(osm._oauth.authenticated()).toBe(false);
    auth.ok = true;

    const refreshing = deferred<undefined>();
    refresh.mockReturnValue(refreshing.promise);
    expect(osm.logout()).toBe(osm);
    expect(osm.logout()).toBe(osm); // e.g. several requests failing at once
    expect(refresh).toHaveBeenCalledOnce();
    expect(osm._oauth.authenticated()).toBe(false); // until the session is back

    refreshing.resolve(undefined);
    await settle();
    expect(osm._oauth.authenticated()).toBe(true);
  });

  it('needs no OSM account for Rapid\'s user lookups, and shows no community index after saving', async () => {
    const { context } = await startedManager();
    const osm = context.services.osm;
    const success = (globalThis as any).Rapid.UiSuccess.prototype;

    await expect(osm.getUserDetailsAsync()).resolves.toBeNull();
    await expect(osm.getUserChangesetsAsync()).resolves.toEqual([]);
    await expect(success._getCommunityIndexAsync()).resolves.toEqual({ resources: [], defaults: {} });
    expect(success._renderCommunityData()).toBeNull();
  });
});

// @test unit: before start, the Mapbox imagery and the Mapbox locator overlay are removed (an imagery override, and the overlay dropped from the active overlays) and the WA-Proviso style overrides for marked crossings, sidewalks and pedestrian streets are merged
describe('Rapid3Manager imagery and styles', () => {
  it('removes the Mapbox imagery and overlay, and merges the WA-Proviso styles', async () => {
    const { context } = await startedManager();
    const { imagery, styles } = context.systems;

    expect(imagery.merge).toHaveBeenCalledWith({
      assetID: 'tdei-imagery',
      scopes: [{ scope: 'osm', imagery: { Mapbox: null, mapbox_locator_overlay: null } }]
    });
    expect([...imagery._overlayLayers]).toEqual([]);

    const [{ assetID, scopes: [scope] }] = styles.merge.mock.calls[0];
    expect(assetID).toBe('WA-Proviso-style');
    expect(Object.fromEntries(Object.entries(scope.selectors).map(([id, selector]: [string, any]) => [id, selector.match]))).toEqual({
      'crossing-marked': { geometry: 'line', tags: [{ key: 'crossing', value: 'marked' }] },
      'footway-sidewalk': { geometry: 'line', tags: [{ key: 'footway', value: 'sidewalk' }] },
      'highway-pedestrian': { geometry: 'line', tags: [{ key: 'highway', value: 'pedestrian' }] }
    });
    expect(Object.keys(scope.styles)).toEqual(['override-crossing-marked', 'override-footway-sidewalk', 'override-highway-pedestrian']);
  });
});

// @test unit: for a pathways workspace, the GTFS Pathways schema is merged and the tag value labels and suggestions, single-choice dropdowns, combo descriptions, reference/required-fields/completeness/connectivity/levels validators, close-nodes filter, workspace revalidation and Issues-pane rules are installed; the suggestion and description lookups answer from the level tools' referenceChoices(key, first selected id) (nothing before the level tools exist), and the reference and levels validators get the current level tools; an osw workspace gets none of these
describe('Rapid3Manager pathways customizations', () => {
  const contextRules = [installRequiredFieldsValidator, installCompletenessValidator, installConnectivityValidator,
    installCloseNodesFilter, installWorkspaceRevalidation, showRulesInIssuesPane];

  it('installs the GTFS Pathways schema and rules for a pathways workspace', async () => {
    getExportBbox.mockResolvedValue(undefined);
    const context = fakeContext();
    let beforeTools: unknown[] = [];
    context.startAsync.mockImplementation(async () => {
      const suggest = vi.mocked(installTagValueSuggestions).mock.calls[0]![1]!;
      const describeChoices = vi.mocked(installComboDescriptions).mock.calls[0]![0];
      beforeTools = [suggest('level_id'), describeChoices('level_id'),
        vi.mocked(installReferenceValidator).mock.calls[0]![1]!(), vi.mocked(installLevelsValidator).mock.calls[0]![1]()];
    });
    const { manager } = await startedManager({ datatype: 'pathways', context });

    expect(context.systems.schema.merge).toHaveBeenCalledWith(pathwaysSchema);
    expect(installTagValueLabels).toHaveBeenCalledOnce();
    expect(installSingleChoiceDropdowns).toHaveBeenCalledOnce();
    for (const install of contextRules) {
      expect(install).toHaveBeenCalledWith(context);
    }
    expect(beforeTools).toEqual([undefined, undefined, undefined, undefined]);

    // Once started, the lookups ask the level tools about the first selected feature.
    const tools = manager.levelTools.value!;
    const [suggestContext, suggest] = vi.mocked(installTagValueSuggestions).mock.calls[0]!;
    const describeChoices = vi.mocked(installComboDescriptions).mock.calls[0]![0];
    expect(suggestContext).toBe(context);
    expect(suggest!('level_id')).toEqual([{ value: 'L0', label: 'Street' }]);
    expect(describeChoices('parent_station')).toEqual([{ value: 'L0', label: 'Street' }]);
    expect(vi.mocked(tools.referenceChoices).mock.calls).toEqual([['level_id', 'n1'], ['parent_station', 'n1']]);
    for (const install of [installReferenceValidator, installLevelsValidator]) {
      const [validatorContext, currentTools] = vi.mocked(install).mock.calls[0]!;
      expect(validatorContext).toBe(context);
      expect(currentTools!()).toBe(tools);
    }
  });

  it('installs none of them for an osw workspace', async () => {
    const { context } = await startedManager({ datatype: 'osw' });

    expect(context.systems.schema.merge).not.toHaveBeenCalled();
    for (const install of [installTagValueLabels, installTagValueSuggestions, installSingleChoiceDropdowns, installComboDescriptions,
      installReferenceValidator, installLevelsValidator, ...contextRules]) {
      expect(install).not.toHaveBeenCalled();
    }
  });
});

// @test unit: once a pathways workspace has started, levelTools holds a Rapid3LevelTools for the context, given fetchReference, and the whole workspace starts loading; an osw workspace gets no level tools and loads nothing more
describe('Rapid3Manager level tools', () => {
  it('gives a started pathways workspace level tools, and loads the whole workspace', async () => {
    getExportBbox.mockResolvedValue(undefined);
    const { manager, context, fetchReference } = await startedManager({ datatype: 'pathways' });

    expect(Rapid3LevelTools).toHaveBeenCalledExactlyOnceWith(context, { fetchReference });
    expect(manager.levelTools.value).toBe(vi.mocked(Rapid3LevelTools).mock.instances[0]);
    await settle();
    expect(getExportBbox).toHaveBeenCalledWith(7);
  });

  it('gives an osw workspace no level tools, and loads nothing more', async () => {
    const { manager } = await startedManager({ datatype: 'osw' });
    await settle();

    expect(Rapid3LevelTools).not.toHaveBeenCalled();
    expect(manager.levelTools.value).toBeUndefined();
    expect(getExportBbox).not.toHaveBeenCalled();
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
      'http://api.test/osm/api/capabilities', // the OSM host, outside /api/0.6/
      'http://[not-a-host]/osm/api/0.6/map.json' // not a URL fetch could request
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
  const LOADED = { ok: true, value: { data: [{ type: 'node', id: 'n1' }], seenIDs: new Set(['n1']) } };

  // @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
  it('fetches the whole workspace through Rapid\'s network and parser, and merges it into the editor', async () => {
    getExportBbox.mockResolvedValue('1,2,3,4');
    const context = fakeContext();
    const fetch = deferred<unknown>();
    context.systems.network.fetchEnvelope.mockReturnValueOnce(fetch.promise);
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();

    expect(status(manager)).toBe('loading');
    expect(context.systems.network.fetchEnvelope.mock.calls).toEqual([[
      'http://api.test/osm/api/0.6/map.json?bbox=1,2,3,4',
      {
        requestID: expect.stringMatching(/^osm-whole-workspace-7-/),
        listenerID: 'network:fetchAndParseOsmJson',
        listenerData: { parserOptions: { skipSeen: false } },
        resultPriority: 'normal',
        timeout: 5 * 60 * 1000
      }
    ]]);

    fetch.resolve(LOADED);
    await settle();
    expect(status(manager)).toBe('loaded');
    expect(context.systems.editor.merge).toHaveBeenCalledExactlyOnceWith(LOADED.value.data, LOADED.value.seenIDs);
    expect(manager.levelTools.value!.outlineMissingLevelsWhenSettled).toHaveBeenCalledOnce();
  });

  // @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
  it('merges only the nodes, ways and relations, not the response\'s bounds', async () => {
    getExportBbox.mockResolvedValue('1,2,3,4');
    const context = fakeContext();
    const entities = [{ type: 'node', id: 'n1' }, { type: 'way', id: 'w1' }, { type: 'relation', id: 'r1' }];
    const data = [{ type: 'bounds', minlat: 2, minlon: 1, maxlat: 4, maxlon: 3 }, ...entities, { type: 'note', id: 5 }];
    context.systems.network.fetchEnvelope.mockResolvedValue({ ok: true, value: { data, seenIDs: new Set(['n1', 'w1', 'r1']) } });
    await startedManager({ datatype: 'pathways', context });
    await settle();

    expect(context.systems.editor.merge).toHaveBeenCalledExactlyOnceWith(entities, new Set(['n1', 'w1', 'r1']));
  });

  // @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
  it('asks for XML when Rapid doesn\'t prefer JSON', async () => {
    getExportBbox.mockResolvedValue('1,2,3,4');
    const context = fakeContext();
    context.services.osm.preferJSON = false;
    context.systems.network.fetchEnvelope.mockResolvedValue(LOADED);
    await startedManager({ datatype: 'pathways', context });
    await settle();

    const [url, { listenerID }] = context.systems.network.fetchEnvelope.mock.calls[0];
    expect([url, listenerID]).toEqual(['http://api.test/osm/api/0.6/map?bbox=1,2,3,4', 'network:fetchAndParseOsmXml']);
  });

  // @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
  it('fails, without merging, if Rapid returns the entities packed', async () => {
    getExportBbox.mockResolvedValue('1,2,3,4');
    const context = fakeContext();
    context.systems.network.fetchEnvelope.mockResolvedValue({ ok: true, value: { data: [], packed: { ids: new Uint32Array(1) } } });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();

    expect(status(manager)).toBe('failed');
    expect(context.systems.editor.merge).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('Rapid returned its entities packed'));
    expect(context.systems.network.fetchEnvelope).toHaveBeenCalledOnce(); // not retried
  });

  // @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
  it('merges nothing from a result with no data', async () => {
    getExportBbox.mockResolvedValue('1,2,3,4');
    const context = fakeContext();
    context.systems.network.fetchEnvelope.mockResolvedValue({ ok: true, value: {} });
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();

    expect(status(manager)).toBe('loaded');
    expect(context.systems.editor.merge).not.toHaveBeenCalled();
    expect(manager.levelTools.value!.outlineMissingLevelsWhenSettled).not.toHaveBeenCalled();
  });

  // @test unit: a workspace with no bbox is 'loaded' without a request; a failed bbox lookup, an error envelope or a rejected fetch is retried after 2 s and again after 5 s, and a third failure logs an error and sets 'failed'; the level tools' retryWorkspaceLoad starts over from the first attempt
  it('marks a workspace with no bbox loaded, without a request', async () => {
    getExportBbox.mockResolvedValue(undefined);
    const context = fakeContext();
    const { manager } = await startedManager({ datatype: 'pathways', context });
    await settle();

    expect(status(manager)).toBe('loaded');
    expect(context.systems.network.fetchEnvelope).not.toHaveBeenCalled();
  });

  for (const [failure, fail] of [
    ['a failed bbox lookup', () => {
      getExportBbox.mockRejectedValue(new Error('offline'));
    }],
    ['an error envelope', (context: Record<string, any>) => {
      getExportBbox.mockResolvedValue('1,2,3,4');
      context.systems.network.fetchEnvelope.mockResolvedValue({ ok: false });
    }],
    ['a rejected fetch', (context: Record<string, any>) => {
      getExportBbox.mockResolvedValue('1,2,3,4');
      context.systems.network.fetchEnvelope.mockRejectedValue(new Error('timeout'));
    }]
  ] as const) {
    // @test unit: a workspace with no bbox is 'loaded' without a request; a failed bbox lookup, an error envelope or a rejected fetch is retried after 2 s and again after 5 s, and a third failure logs an error and sets 'failed'; the level tools' retryWorkspaceLoad starts over from the first attempt
    it(`retries ${failure} after 2 s and 5 s, then gives up until Retry`, async () => {
      vi.useFakeTimers();
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const context = fakeContext();
      fail(context);
      const { manager } = await startedManager({ datatype: 'pathways', context });
      const attemptsAfter = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms);
        await settle();
        return getExportBbox.mock.calls.length;
      };
      await settle();
      expect(getExportBbox).toHaveBeenCalledOnce();
      expect(status(manager)).toBe('loading');

      expect([await attemptsAfter(1999), await attemptsAfter(1), await attemptsAfter(4999), await attemptsAfter(1)]).toEqual([1, 2, 2, 3]);
      expect(logged).toHaveBeenCalledOnce();
      expect(logged.mock.calls[0]![0]).toBe('Failed to load the whole workspace into Rapid3:');
      expect(status(manager)).toBe('failed');
      expect(await attemptsAfter(60_000)).toBe(3);

      // Retry starts over, with both retries again.
      manager.levelTools.value!.retryWorkspaceLoad!();
      await settle();
      expect(status(manager)).toBe('loading');
      expect([getExportBbox.mock.calls.length, await attemptsAfter(2000), await attemptsAfter(5000)]).toEqual([4, 5, 6]);
      expect(status(manager)).toBe('failed');
    });
  }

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

// @test unit: for a pathways workspace, each Rapid reset reloads the whole workspace (the context's current one) once the reset finishes, once for concurrent calls sharing a reset; a failed reset reloads nothing and the caller still gets its rejection
describe('Rapid3Manager resets', () => {
  it('reloads the whole workspace after each reset, once for concurrent calls sharing it', async () => {
    getExportBbox.mockResolvedValue(undefined);
    const context = fakeContext();
    const reset = deferred<undefined>();
    // Rapid shares one reset among calls made while it runs.
    const rapidReset = vi.fn(() => reset.promise);
    context.resetAsync = rapidReset;
    await startedManager({ datatype: 'pathways', context });
    await settle();
    expect(getExportBbox.mock.calls).toEqual([[7]]);

    context.workspaceId = 8;
    const resets = [context.resetAsync(), context.resetAsync()];
    await settle();
    expect(getExportBbox.mock.calls).toEqual([[7]]); // not before the reset has finished

    reset.resolve(undefined);
    await Promise.all(resets);
    await settle();
    expect(getExportBbox.mock.calls).toEqual([[7], [8]]);

    rapidReset.mockReturnValue(Promise.resolve(undefined)); // a later reset of its own
    await context.resetAsync();
    await settle();
    expect(getExportBbox.mock.calls).toEqual([[7], [8], [8]]);
  });

  it('reloads nothing after a failed reset, which still rejects', async () => {
    getExportBbox.mockResolvedValue(undefined);
    const context = fakeContext();
    const failure = new Error('reset failed');
    context.resetAsync = vi.fn(() => Promise.reject(failure));
    await startedManager({ datatype: 'pathways', context });
    await settle();

    await expect(context.resetAsync()).rejects.toBe(failure);
    await settle();
    expect(getExportBbox).toHaveBeenCalledOnce();
  });

  it('reloads nothing after a reset for an osw workspace', async () => {
    const { context } = await startedManager({ datatype: 'osw' });

    await context.resetAsync();
    await settle();
    expect(getExportBbox).not.toHaveBeenCalled();
  });
});

// @test unit: switchWorkspace(id) sets the context's workspaceId, dispatches a hashchange event whose old and new URL are the current URL (so Rapid re-reads the URL hash), resets Rapid, then chooses the background for the new workspace, resolving after both
describe('Rapid3Manager.switchWorkspace', () => {
  it('points Rapid at the new workspace, has it re-read the URL, resets it, then chooses the background', async () => {
    const { manager, context } = await startedManager();
    vi.mocked(chooseBackgroundForWorkspace).mockClear();
    const steps: string[] = [];
    const hashChanges: HashChangeEvent[] = [];
    const onHashChange = (event: Event) => {
      hashChanges.push(event as HashChangeEvent);
      steps.push(`hashchange in workspace ${context.workspaceId}`);
    };
    window.addEventListener('hashchange', onHashChange);
    const reset = deferred<undefined>();
    context.resetAsync.mockImplementation(() => {
      steps.push('reset');
      return reset.promise;
    });
    const background = deferred<undefined>();
    vi.mocked(chooseBackgroundForWorkspace).mockImplementation(() => {
      steps.push('background');
      return background.promise;
    });

    try {
      let switched = false;
      const switching = manager.switchWorkspace(8).then(() => {
        switched = true;
      });
      expect(context.workspaceId).toBe(8);
      expect(steps).toEqual(['hashchange in workspace 8', 'reset']);
      expect(hashChanges[0]).toBeInstanceOf(HashChangeEvent);
      expect([hashChanges[0]!.oldURL, hashChanges[0]!.newURL]).toEqual([window.location.href, window.location.href]);

      reset.resolve(undefined);
      await settle();
      expect(steps).toEqual(['hashchange in workspace 8', 'reset', 'background']);
      expect(chooseBackgroundForWorkspace).toHaveBeenCalledExactlyOnceWith(context);
      expect(switched).toBe(false);

      background.resolve(undefined);
      await switching;
      expect(switched).toBe(true);
    }
    finally {
      window.removeEventListener('hashchange', onHashChange);
    }
  });
});

// @test unit: once Rapid has started, each time its edits settle (the editor's stablechange) the onStateChange callback gets the number of unsaved edits (created + modified + deleted), and each successful upload (the uploader's resultSuccess) passes its changeset to the onUploadResult callback; a later registration replaces the callback, and the function each returns unregisters it (unless replaced)
describe('Rapid3Manager edits and uploads', () => {
  it('reports the number of unsaved edits each time Rapid\'s edits settle, once started', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const counts: number[] = [];
    manager.onStateChange(count => counts.push(count));
    expect(context.systems.editor.on).not.toHaveBeenCalled();

    await manager.init(7, 'osw');
    context.systems.editor.changes.mockReturnValue({ created: [{}], modified: [{}, {}], deleted: [{}] });
    context.systems.editor.emit('stablechange');
    context.systems.editor.changes.mockReturnValue({ created: [], modified: [], deleted: [] });
    context.systems.editor.emit('stablechange');

    expect(counts).toEqual([4, 0]);
  });

  it('passes each successful upload\'s changeset on', async () => {
    const { manager, context } = await startedManager();
    const changesets: unknown[] = [];
    manager.onUploadResult(changeset => changesets.push(changeset));
    const changeset = { id: '777', tags: { comment: 'Sidewalks' } };

    context.systems.uploader.emit('resultSuccess', changeset);

    expect(changesets).toEqual([changeset]);
  });

  it('replaces a callback with a later one, and unregisters each unless replaced', async () => {
    const { manager, context } = await startedManager();
    const { editor, uploader } = context.systems;
    const [firstState, secondState, firstUpload, secondUpload] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const stopFirstState = manager.onStateChange(firstState);
    const stopSecondState = manager.onStateChange(secondState);
    const stopFirstUpload = manager.onUploadResult(firstUpload);
    const stopSecondUpload = manager.onUploadResult(secondUpload);

    stopFirstState(); // already replaced: the second stays
    stopFirstUpload();
    editor.emit('stablechange');
    uploader.emit('resultSuccess', { id: '1' });
    expect([firstState, firstUpload].map(callback => callback.mock.calls)).toEqual([[], []]);
    expect(secondState).toHaveBeenCalledExactlyOnceWith(0);
    expect(secondUpload).toHaveBeenCalledExactlyOnceWith({ id: '1' });

    stopSecondState();
    stopSecondUpload();
    editor.emit('stablechange');
    uploader.emit('resultSuccess', { id: '2' });
    expect(secondState).toHaveBeenCalledOnce();
    expect(secondUpload).toHaveBeenCalledOnce();
  });
});

// @test unit: given a task's options, init and switchWorkspace, after choosing the background, add the custom imagery (as convertToRapidImagerySource makes it) to Rapid's imagery under its id, as a new asset each time, and make it the background; and put the changeset hashtags in Rapid's upload form, which keeps them after Rapid clears the form following an upload; switching without hashtags clears a task's, and with no task's hashtags ever given the form is left alone
describe('Rapid3Manager task options', () => {
  const IMAGERY: ImagerySource = {
    id: 'county-2024',
    name: 'County 2024',
    description: 'Leaf-off aerials',
    url: 'https://tiles.example/{z}/{x}/{y}.png',
    type: 'xyz',
    icon: '',
    attribution: { required: true, text: '© County', url: 'https://county.example' },
    extent: { max_zoom: 20, polygon: [] }
  };
  /** IMAGERY as Rapid's imagery merges it, under its id. */
  const RAPID_IMAGERY = {
    name: 'County 2024',
    description: 'Leaf-off aerials',
    template: 'https://tiles.example/{z}/{x}/{y}.png',
    projection: 'EPSG:3857',
    zoomExtent: [12, 20],
    overlay: false
  };

  it('starts with the task\'s imagery as the background, after choosing one, and its hashtags in the upload form', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const { imagery, uploader } = context.systems;
    vi.mocked(chooseBackgroundForWorkspace).mockImplementation(async () => {
      expect(imagery.setSourceByID).not.toHaveBeenCalled();
      expect(uploader.hashtags).toBe('');
    });

    await manager.init(7, 'osw', { customImagery: IMAGERY, changesetHashtags: '#tm-18-3' });

    expect(chooseBackgroundForWorkspace).toHaveBeenCalledOnce();
    expect(imagery.merge).toHaveBeenLastCalledWith({
      assetID: 'tdei-custom-imagery-1',
      scopes: [{ scope: 'osm', imagery: { 'county-2024': RAPID_IMAGERY } }]
    });
    expect(imagery.setSourceByID).toHaveBeenCalledExactlyOnceWith('county-2024');
    expect(uploader.hashtags).toBe('#tm-18-3');
  });

  it('switches to the next task\'s imagery and hashtags, merging the imagery as a new asset', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const { imagery, uploader } = context.systems;
    await manager.init(7, 'osw', { customImagery: IMAGERY, changesetHashtags: '#tm-18-3' });
    vi.mocked(chooseBackgroundForWorkspace).mockClear();
    imagery.setSourceByID.mockClear();
    vi.mocked(chooseBackgroundForWorkspace).mockImplementation(async () => {
      expect(imagery.setSourceByID).not.toHaveBeenCalled();
    });

    await manager.switchWorkspace(8, { customImagery: IMAGERY, changesetHashtags: '#tm-18-4' });

    expect(chooseBackgroundForWorkspace).toHaveBeenCalledOnce();
    expect(imagery.merge).toHaveBeenLastCalledWith({
      assetID: 'tdei-custom-imagery-2',
      scopes: [{ scope: 'osm', imagery: { 'county-2024': RAPID_IMAGERY } }]
    });
    expect(imagery.setSourceByID).toHaveBeenCalledExactlyOnceWith('county-2024');
    expect(uploader.hashtags).toBe('#tm-18-4');
  });

  it('keeps the task\'s hashtags in the upload form after Rapid clears it following an upload', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const { uploader } = context.systems;
    const clearDraft = uploader.clearDraft;
    await manager.init(7, 'osw', { changesetHashtags: '#tm-18-3' });
    uploader.comment = 'Added curb ramps';

    uploader.clearDraft();

    expect(clearDraft).toHaveBeenCalledOnce();
    expect([uploader.comment, uploader.hashtags]).toEqual(['', '#tm-18-3']);
  });

  it('clears a task\'s hashtags on switching to a workspace without any, for later uploads too', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const { uploader } = context.systems;
    await manager.init(7, 'osw', { changesetHashtags: '#tm-18-3' });

    await manager.switchWorkspace(8);
    expect(uploader.hashtags).toBe('');

    uploader.hashtags = '#mine';
    uploader.clearDraft();
    expect(uploader.hashtags).toBe('');
  });

  it('leaves the upload form and background alone without a task\'s options', async () => {
    const context = fakeContext();
    const { manager } = loadedManager(context);
    const { imagery, uploader } = context.systems;
    uploader.hashtags = '#from-the-url';

    await manager.init(7, 'osw');
    await manager.switchWorkspace(8);

    expect(uploader.hashtags).toBe('#from-the-url');
    expect(imagery.merge).toHaveBeenCalledOnce(); // only the imagery overrides, before start
    expect(imagery.setSourceByID).not.toHaveBeenCalled();
  });
});
