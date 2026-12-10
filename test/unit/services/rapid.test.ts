import { afterEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { RapidManager } from '~/services/rapid';

import type { TdeiAuthStore } from '~/services/tdei';

// Rapid chooses its background for the workspace's extent, which loads the real clients otherwise.
vi.mock('~/services/index', () => ({
  workspacesClient: { getWorkspaceBbox: async () => undefined }
}));

const RAPID_URL = 'https://rapid.test/dist/';

/** Installs a fake `Rapid` global (Rapid is an external script) whose Context is `context`. */
function stubRapid(context: object) {
  const Rapid = {
    Context: vi.fn(function () {
      return context;
    })
  };
  vi.stubGlobal('Rapid', Rapid);
  return Rapid;
}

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

// Written to the @test unit outline in services/rapid.ts.
describe('RapidManager.load', () => {
  const newManager = () =>
    new RapidManager(RAPID_URL, 'https://www.openstreetmap.org/', { ok: true } as TdeiAuthStore, vi.fn(async () => {}));

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>rapid.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds Rapid\'s stylesheet to the head and its script to the body', () => {
    const head = vi.spyOn(document.head, 'appendChild').mockImplementation(node => node);
    const body = vi.spyOn(document.body, 'appendChild').mockImplementation(node => node);

    newManager().load();

    expect(head).toHaveBeenCalledOnce();
    const link = head.mock.calls[0]![0] as HTMLLinkElement;
    expect([link.tagName, link.getAttribute('rel'), link.getAttribute('type'), link.getAttribute('href')])
      .toEqual(['LINK', 'stylesheet', 'text/css', 'https://rapid.test/dist/rapid.css']);
    expect(body).toHaveBeenCalledOnce();
    const script = body.mock.calls[0]![0] as HTMLScriptElement;
    expect([script.tagName, script.src, script.async, script.getAttribute('crossorigin')])
      .toEqual(['SCRIPT', 'https://rapid.test/dist/rapid.js', true, 'anonymous']);
  });

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>rapid.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds them only once, even while the script is still loading', () => {
    const { added, script } = captureAppends();
    const Rapid = stubRapid({ embed: vi.fn() });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    manager.load(); // e.g. coming back to the editor before the script has arrived
    expect(added.map(el => el.tagName)).toEqual(['LINK', 'SCRIPT']);

    (script().onload as () => void)();
    manager.load();
    expect(added).toHaveLength(2);
    expect(Rapid.Context).toHaveBeenCalledOnce();
  });

  // @test unit: when the script loads, one Rapid Context is created and embedded (embed(true)) with the manager's container node and <base> as its asset path; it becomes rapidContext, and only then does loaded turn true
  it('creates and embeds one Rapid context once the script has loaded', () => {
    const { script } = captureAppends();
    const context: Record<string, any> = { embed: vi.fn() };
    const Rapid = stubRapid(context);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const manager = newManager();
    // What a page watching `loaded` finds the moment it turns true.
    const contextWhenLoaded: unknown[] = [];
    watch(manager.loaded, () => contextWhenLoaded.push(manager.rapidContext), { flush: 'sync' });

    manager.load();
    expect(manager.loaded.value).toBe(false);
    (script().onload as () => void)();

    expect(Rapid.Context).toHaveBeenCalledOnce();
    expect(context.embed).toHaveBeenCalledWith(true);
    expect(context.containerNode).toBe(manager.containerNode);
    expect(context.assetPath).toBe(RAPID_URL);
    expect(manager.rapidContext).toBe(context);
    expect(manager.loaded.value).toBe(true);
    expect(contextWhenLoaded).toHaveLength(1);
    expect(contextWhenLoaded[0]).toBe(context);
    expect(manager.loadError.value).toBeUndefined();
  });

  // @test unit: a script that fails to load logs "Failed to load Rapid script from:" with its URL, and loadError is "The Rapid script failed to load. Reload the page to try again."
  it('logs a script that fails to load, and gives that as the reason it can\'t start', () => {
    const { script } = captureAppends();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    expect(manager.loadError.value).toBeUndefined();
    const failure = new Event('error');
    (script().onerror as (e: Event) => void)(failure);

    expect(logged).toHaveBeenCalledWith('Failed to load Rapid script from:', 'https://rapid.test/dist/rapid.js', failure);
    expect(manager.loaded.value).toBe(false);
    expect(manager.loadError.value).toBe('The Rapid script failed to load. Reload the page to try again.');
  });

  // @test unit: a script that loads without defining Rapid logs "Rapid script loaded without defining Rapid:" with its URL, and loadError is "Rapid script was not loaded."; if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and rapidContext stays unset
  it('says the script was not loaded when it loads without defining Rapid', () => {
    const { script } = captureAppends();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    (script().onload as () => void)(); // e.g. the host served an empty file

    expect(logged).toHaveBeenCalledWith('Rapid script loaded without defining Rapid:', 'https://rapid.test/dist/rapid.js');
    expect(manager.loadError.value).toBe('Rapid script was not loaded.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.rapidContext).toBeNull();
  });

  // @test unit: a script that loads without defining Rapid logs "Rapid script loaded without defining Rapid:" with its URL, and loadError is "Rapid script was not loaded."; if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and rapidContext stays unset
  it('says Rapid couldn\'t be set up when embedding its context throws, and rethrows the error', () => {
    const { script } = captureAppends();
    const failure = new Error('embed failed');
    stubRapid({
      embed: vi.fn(() => {
        throw failure;
      })
    });
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('Rapid couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.rapidContext).toBeNull();
  });

  // @test unit: a script that loads without defining Rapid logs "Rapid script loaded without defining Rapid:" with its URL, and loadError is "Rapid script was not loaded."; if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and rapidContext stays unset
  it('says Rapid couldn\'t be set up when creating its context throws, and rethrows the error', () => {
    const { script } = captureAppends();
    const failure = new Error('context failed');
    vi.stubGlobal('Rapid', {
      Context: vi.fn(function () {
        throw failure;
      })
    });
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('Rapid couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.rapidContext).toBeNull();
  });
});

describe('RapidManager subscriptions', () => {
  // @test unit: once Rapid has started, each time its edits settle (the editor's stablechange) the onStateChange callback gets the number of unsaved edits (created + modified + deleted)
  it('reports the number of unsaved edits, counting created, modified and deleted ones', async () => {
    let stableChangeHandler: (() => void) | undefined;
    const manager = new RapidManager(
      '/rapid/',
      'https://www.openstreetmap.org/',
      { ok: true } as TdeiAuthStore,
      vi.fn().mockResolvedValue(undefined)
    );
    manager.rapidContext = {
      initAsync: vi.fn().mockResolvedValue(undefined),
      services: { osm: { _oauth: { authenticated: vi.fn(), fetch: vi.fn() }, userDetails: vi.fn() } },
      systems: {
        urlhash: { initialHashParams: new Map<string, string>() },
        editor: {
          changes: () => ({ created: [{}], deleted: [{}, {}], modified: [{}] }),
          on: (_event: string, handler: () => void) => {
            stableChangeHandler = handler;
          }
        },
        uploader: { on: vi.fn() }
      }
    };
    const counts: number[] = [];
    manager.onStateChange(count => counts.push(count));

    await manager.init(1763);
    stableChangeHandler?.();

    expect(counts).toEqual([4]);
  });

  it('stops notifying page callbacks after their cleanup functions run', async () => {
    let stableChangeHandler: (() => void) | undefined;
    let uploadResultHandler: ((result: unknown) => void) | undefined;
    const manager = new RapidManager(
      '/rapid/',
      'https://www.openstreetmap.org/',
      { ok: true } as TdeiAuthStore,
      vi.fn().mockResolvedValue(undefined)
    );
    manager.rapidContext = {
      initAsync: vi.fn().mockResolvedValue(undefined),
      resetAsync: vi.fn().mockResolvedValue(undefined),
      services: {
        osm: {
          _oauth: {
            authenticated: vi.fn(),
            fetch: vi.fn()
          },
          userDetails: vi.fn()
        }
      },
      systems: {
        urlhash: {
          initialHashParams: new Map<string, string>()
        },
        editor: {
          changes: () => ({ created: [], deleted: [], modified: [{}] }),
          on: (_event: string, handler: () => void) => {
            stableChangeHandler = handler;
          }
        },
        uploader: {
          on: (_event: string, handler: (result: unknown) => void) => {
            uploadResultHandler = handler;
          }
        }
      }
    };

    const stateCallback = vi.fn();
    const uploadCallback = vi.fn();
    const stopStateChanges = manager.onStateChange(stateCallback);
    const stopUploadResults = manager.onUploadResult(uploadCallback);

    await manager.init(1763);
    stableChangeHandler?.();
    uploadResultHandler?.({ id: 123 });

    expect(stateCallback).toHaveBeenCalledOnce();
    expect(uploadCallback).toHaveBeenCalledOnce();

    stopStateChanges();
    stopUploadResults();
    stableChangeHandler?.();
    uploadResultHandler?.({ id: 456 });

    expect(stateCallback).toHaveBeenCalledOnce();
    expect(uploadCallback).toHaveBeenCalledOnce();
  });

  it('replaces the initial changeset hashtag when initializing another task', async () => {
    const initialHashParams = new Map<string, string>([
      ['hashtags', '#tm-39-1']
    ]);
    const rapidContext = {
      initAsync: vi.fn(),
      resetAsync: vi.fn().mockImplementation(async () => {
        initialHashParams.delete('hashtags');
      }),
      services: {
        osm: {
          _oauth: {
            authenticated: vi.fn(),
            fetch: vi.fn()
          },
          userDetails: vi.fn()
        }
      },
      systems: {} as Record<string, unknown>
    };

    // On a fresh load, Rapid creates its hash settings during init.
    rapidContext.initAsync.mockImplementation(async () => {
      rapidContext.systems = {
        urlhash: { initialHashParams },
        editor: {
          changes: () => ({ created: [], deleted: [], modified: [] }),
          on: vi.fn()
        },
        uploader: { on: vi.fn() }
      };
    });

    const manager = new RapidManager(
      '/rapid/',
      'https://www.openstreetmap.org/',
      { ok: true } as TdeiAuthStore,
      vi.fn().mockResolvedValue(undefined)
    );
    manager.rapidContext = rapidContext;

    await manager.init(1763, null, '#tm-39-2');

    expect(initialHashParams.get('hashtags')).toBe('#tm-39-2');

    await manager.switchWorkspace(1763, null, '#tm-39-3');

    expect(initialHashParams.get('hashtags')).toBe('#tm-39-3');
  });
});

describe('RapidManager.started', () => {
  // @test unit: started is false until init() is called, and true from the call on, before init finishes (so a page that finds Rapid loaded can tell whether any page has started it)
  it('is false until init is called, and true from the call on, before init finishes', async () => {
    let finishInit!: () => void;
    const manager = new RapidManager(
      '/rapid/',
      'https://www.openstreetmap.org/',
      { ok: true } as TdeiAuthStore,
      vi.fn().mockResolvedValue(undefined)
    );
    manager.rapidContext = {
      initAsync: () => new Promise<void>((resolve) => {
        finishInit = resolve;
      }),
      services: { osm: { _oauth: { authenticated: vi.fn(), fetch: vi.fn() }, userDetails: vi.fn() } },
      systems: {
        urlhash: { initialHashParams: new Map<string, string>() },
        editor: { changes: () => ({ created: [], deleted: [], modified: [] }), on: vi.fn() },
        uploader: { on: vi.fn() }
      }
    };
    expect(manager.started).toBe(false);

    const starting = manager.init(1763);
    expect(manager.started).toBe(true);

    finishInit();
    await starting;
    expect(manager.started).toBe(true);
  });
});

describe('RapidManager OSM sign-in', () => {
  it('refreshes the TDEI token when Rapid logs out after an API auth error, instead of retrying forever', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const osm: any = {
      _oauth: { authenticated: vi.fn(), fetch: vi.fn() },
      userDetails: vi.fn(),
      logout: vi.fn()
    };
    const manager = new RapidManager('/rapid/', 'https://www.openstreetmap.org/', { ok: true } as TdeiAuthStore, refresh);
    manager.rapidContext = {
      initAsync: vi.fn().mockResolvedValue(undefined),
      services: { osm },
      systems: {
        urlhash: { initialHashParams: new Map<string, string>() },
        editor: { on: vi.fn() },
        uploader: { on: vi.fn() }
      }
    };

    await manager.init(1763);
    expect(osm._oauth.authenticated()).toBe(true);

    expect(osm.logout()).toBe(osm);
    expect(refresh).toHaveBeenCalledOnce();
    expect(osm._oauth.authenticated()).toBe(false); // Rapid's immediate retry goes out signed out
    await vi.waitFor(() => expect(osm._oauth.authenticated()).toBe(true));
  });
});
