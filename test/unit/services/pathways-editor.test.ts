import { afterEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { PathwaysEditorManager } from '~/services/pathways';

import type { TdeiAuthStore } from '~/services/tdei';
import type { ImagerySource } from '~/types/imagery';

// Written to the @test unit outline (PathwaysEditorManager) in services/pathways.ts.
// The Pathways editor is an external iD build, so a fake `iD` global and a fake
// context stand in for it.

const EDITOR_URL = 'https://pathways.test/dist/';

/** A fake iD context: the chainable setters the manager calls once the script loads. */
function fakeContext() {
  const context: Record<string, any> = {};
  for (const method of ['embed', 'containerNode', 'assetPath', 'setsDocumentTitle']) {
    context[method] = vi.fn(() => context);
  }
  return context;
}

/** Installs a fake `iD` global whose coreContext() is `context`. */
function stubID(context: object) {
  const iD = { coreContext: vi.fn(() => context) };
  vi.stubGlobal('iD', iD);
  return iD;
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

describe('PathwaysEditorManager.load', () => {
  const newManager = () =>
    new PathwaysEditorManager(EDITOR_URL, 'http://api.test/osm/', { accessToken: 'token-1', ok: true } as TdeiAuthStore);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>iD.css"> to the head and an async, crossorigin="anonymous" <script src="<base>iD.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds the editor\'s stylesheet to the head and its script to the body', () => {
    const head = vi.spyOn(document.head, 'appendChild').mockImplementation(node => node);
    const body = vi.spyOn(document.body, 'appendChild').mockImplementation(node => node);

    newManager().load();

    expect(head).toHaveBeenCalledOnce();
    const link = head.mock.calls[0]![0] as HTMLLinkElement;
    expect([link.tagName, link.getAttribute('rel'), link.getAttribute('type'), link.getAttribute('href')])
      .toEqual(['LINK', 'stylesheet', 'text/css', 'https://pathways.test/dist/iD.css']);
    expect(body).toHaveBeenCalledOnce();
    const script = body.mock.calls[0]![0] as HTMLScriptElement;
    expect([script.tagName, script.src, script.async, script.getAttribute('crossorigin')])
      .toEqual(['SCRIPT', 'https://pathways.test/dist/iD.js', true, 'anonymous']);
  });

  // @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>iD.css"> to the head and an async, crossorigin="anonymous" <script src="<base>iD.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
  it('adds them only once, even while the script is still loading', () => {
    const { added, script } = captureAppends();
    const iD = stubID(fakeContext());
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    manager.load(); // e.g. coming back to the editor before the script has arrived
    expect(added.map(el => el.tagName)).toEqual(['LINK', 'SCRIPT']);

    (script().onload as () => void)();
    manager.load();
    expect(added).toHaveLength(2);
    expect(iD.coreContext).toHaveBeenCalledOnce();
  });

  // @test unit: when the script loads, one iD context is created (iD.coreContext()) and embedded (embed(true)) with the manager's container node and <base> as its asset path, without setting the document title; it becomes editorContext, and only then does loaded turn true
  it('creates and embeds one editor context once the script has loaded', () => {
    const { script } = captureAppends();
    const context = fakeContext();
    const iD = stubID(context);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const manager = newManager();
    // What a page watching `loaded` finds the moment it turns true.
    const contextWhenLoaded: unknown[] = [];
    watch(manager.loaded, () => contextWhenLoaded.push(manager.editorContext), { flush: 'sync' });

    manager.load();
    expect(manager.loaded.value).toBe(false);
    (script().onload as () => void)();

    expect(iD.coreContext).toHaveBeenCalledOnce();
    expect(context.embed).toHaveBeenCalledWith(true);
    expect(context.containerNode).toHaveBeenCalledWith(manager.containerNode);
    expect(context.assetPath).toHaveBeenCalledWith(EDITOR_URL);
    expect(context.setsDocumentTitle).toHaveBeenCalledWith(false);
    expect(manager.editorContext).toBe(context);
    expect(manager.loaded.value).toBe(true);
    expect(contextWhenLoaded).toHaveLength(1);
    expect(contextWhenLoaded[0]).toBe(context);
    expect(manager.loadError.value).toBeUndefined();
  });

  // @test unit: a script that fails to load logs "Failed to load Pathways editor script from:" with its URL, and loadError is "The Pathways editor script failed to load. Reload the page to try again."
  it('logs a script that fails to load, and gives that as the reason it can\'t start', () => {
    const { script } = captureAppends();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    expect(manager.loadError.value).toBeUndefined();
    const failure = new Event('error');
    (script().onerror as (e: Event) => void)(failure);

    expect(logged).toHaveBeenCalledWith('Failed to load Pathways editor script from:', 'https://pathways.test/dist/iD.js', failure);
    expect(manager.loaded.value).toBe(false);
    expect(manager.loadError.value).toBe('The Pathways editor script failed to load. Reload the page to try again.');
  });

  // @test unit: a script that loads without defining iD logs "Pathways editor script loaded without defining iD:" with its URL, and loadError is "Pathways editor script was not loaded."; if creating or embedding the context throws, loadError is "The Pathways editor couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and editorContext stays unset
  it('says the script was not loaded when it loads without defining iD', () => {
    const { script } = captureAppends();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const manager = newManager();

    manager.load();
    (script().onload as () => void)(); // e.g. the host served an empty file

    expect(logged).toHaveBeenCalledWith('Pathways editor script loaded without defining iD:', 'https://pathways.test/dist/iD.js');
    expect(manager.loadError.value).toBe('Pathways editor script was not loaded.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.editorContext).toBeNull();
  });

  // @test unit: a script that loads without defining iD logs "Pathways editor script loaded without defining iD:" with its URL, and loadError is "Pathways editor script was not loaded."; if creating or embedding the context throws, loadError is "The Pathways editor couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and editorContext stays unset
  it('says the editor couldn\'t be set up when embedding its context throws, and rethrows the error', () => {
    const { script } = captureAppends();
    const failure = new Error('embed failed');
    const context = fakeContext();
    context.embed = vi.fn(() => {
      throw failure;
    });
    stubID(context);
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('The Pathways editor couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.editorContext).toBeNull();
  });

  // @test unit: a script that loads without defining iD logs "Pathways editor script loaded without defining iD:" with its URL, and loadError is "Pathways editor script was not loaded."; if creating or embedding the context throws, loadError is "The Pathways editor couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and editorContext stays unset
  it('says the editor couldn\'t be set up when creating its context throws, and rethrows the error', () => {
    const { script } = captureAppends();
    const failure = new TypeError('iD.coreContext is not a function');
    vi.stubGlobal('iD', {
      coreContext: vi.fn(() => {
        throw failure;
      })
    });
    const manager = newManager();

    manager.load();

    expect(thrownBy(script().onload as () => void)).toBe(failure);
    expect(manager.loadError.value).toBe('The Pathways editor couldn\'t be set up. Reload the page to try again.');
    expect(manager.loaded.value).toBe(false);
    expect(manager.editorContext).toBeNull();
  });
});

describe('PathwaysEditorManager.started', () => {
  // @test unit: started is false until init() is called, and true from the call on (so a page that finds the editor loaded can tell whether any page has started it)
  it('is false until init is called, and true from the call on', async () => {
    const connection = { apiConnections: vi.fn(), switch: vi.fn(), oauthClient: { xhr: vi.fn() } };
    const manager = new PathwaysEditorManager(EDITOR_URL, 'http://api.test/osm/', { accessToken: 'token-1', ok: true } as TdeiAuthStore);
    const events = { on: vi.fn() };
    manager.editorContext = { connection: () => connection, init: vi.fn(), history: () => events, uploader: () => events };
    expect(manager.started).toBe(false);

    await manager.init(7);

    expect(manager.started).toBe(true);
    expect(manager.editorContext.init).toHaveBeenCalledOnce();
  });
});

/** A fake iD event source: on('type.name') records listeners by type and name, which emit() calls. */
function fakeDispatch() {
  const listeners = new Map<string, (arg?: unknown) => void>();
  const source = {
    on: vi.fn((typeName: string, listener: (arg?: unknown) => void) => {
      listeners.set(typeName, listener);
      return source;
    }),
    emit: (type: string, arg?: unknown) => {
      for (const [typeName, listener] of listeners) {
        if (typeName.split('.')[0] === type) {
          listener(arg);
        }
      }
    }
  };
  return source;
}

/** A started manager's fake context: what init() and the task options use. */
function startableContext() {
  let hashtags: string | undefined;
  return {
    connection: () => ({ apiConnections: vi.fn(), switch: vi.fn(), oauthClient: { xhr: vi.fn() } }),
    init: vi.fn(),
    reset: vi.fn(),
    history: Object.assign(fakeDispatch(), {
      changes: vi.fn((): Record<'created' | 'modified' | 'deleted', unknown[]> => ({ created: [], modified: [], deleted: [] }))
    }),
    uploader: fakeDispatch(),
    background: { baseLayerSource: vi.fn() },
    defaultChangesetHashtags: vi.fn(function (value?: string) {
      if (!arguments.length) return hashtags;
      hashtags = value;
    })
  };
}

/** A manager whose fake context is ready for init(), with iD's prefs and background sources. */
function loadedManager() {
  const context = startableContext();
  const saved = new Map<string, string | null>();
  const prefs = vi.fn((key: string, value?: string | null) => {
    if (value === undefined) return saved.get(key) ?? null;
    saved.set(key, value);
  });
  const rendererBackgroundSource = vi.fn((data: object) => ({ ...data, isBackgroundSource: true }));
  vi.stubGlobal('iD', { prefs, rendererBackgroundSource });
  const manager = new PathwaysEditorManager(EDITOR_URL, 'http://api.test/osm/', { accessToken: 'token-1', ok: true } as TdeiAuthStore);
  manager.editorContext = {
    ...context,
    history: () => context.history,
    uploader: () => context.uploader,
    background: () => context.background
  };
  return { manager, context, prefs, rendererBackgroundSource };
}

// @test unit: once started, each change to the editor's edit history (and each restore or reset) gives the onStateChange callback the number of unsaved edits (created + modified + deleted), and each successful upload (the uploader's resultSuccess) passes its changeset to the onUploadResult callback, without displacing the editor's own listeners; a later registration replaces the callback, and the function each returns unregisters it (unless replaced)
describe('PathwaysEditorManager edits and uploads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports the number of unsaved edits on each history change, restore and reset, once started', async () => {
    const { manager, context } = loadedManager();
    const counts: number[] = [];
    manager.onStateChange(count => counts.push(count));
    expect(context.history.on).not.toHaveBeenCalled();

    await manager.init(7);
    context.history.changes.mockReturnValue({ created: [{}], modified: [{}, {}], deleted: [{}] });
    context.history.emit('change');
    context.history.emit('restore');
    context.history.changes.mockReturnValue({ created: [], modified: [], deleted: [] });
    context.history.emit('reset');

    expect(counts).toEqual([4, 4, 0]);
    // Namespaced, so the editor's own listeners for these events stay.
    expect(context.history.on.mock.calls.map(([typeName]) => typeName))
      .toEqual(['change.workspaces', 'restore.workspaces', 'reset.workspaces']);
    expect(context.uploader.on.mock.calls.map(([typeName]) => typeName)).toEqual(['resultSuccess.workspaces']);
  });

  it('passes each successful upload\'s changeset on', async () => {
    const { manager, context } = loadedManager();
    const changesets: unknown[] = [];
    manager.onUploadResult(changeset => changesets.push(changeset));
    await manager.init(7);
    const changeset = { id: '777', tags: {} };

    context.uploader.emit('resultSuccess', changeset);

    expect(changesets).toEqual([changeset]);
  });

  it('replaces a callback with a later one, and unregisters each unless replaced', async () => {
    const { manager, context } = loadedManager();
    await manager.init(7);
    const [firstState, secondState, firstUpload, secondUpload] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const stopFirstState = manager.onStateChange(firstState);
    const stopSecondState = manager.onStateChange(secondState);
    const stopFirstUpload = manager.onUploadResult(firstUpload);
    const stopSecondUpload = manager.onUploadResult(secondUpload);

    stopFirstState(); // already replaced: the second stays
    stopFirstUpload();
    context.history.emit('change');
    context.uploader.emit('resultSuccess', { id: '1' });
    expect([firstState, firstUpload].map(callback => callback.mock.calls)).toEqual([[], []]);
    expect(secondState).toHaveBeenCalledExactlyOnceWith(0);
    expect(secondUpload).toHaveBeenCalledExactlyOnceWith({ id: '1' });

    stopSecondState();
    stopSecondUpload();
    context.history.emit('change');
    context.uploader.emit('resultSuccess', { id: '2' });
    expect(secondState).toHaveBeenCalledOnce();
    expect(secondUpload).toHaveBeenCalledOnce();
  });
});

// @test unit: given a task's options, init and switchWorkspace make the custom imagery (as convertToRapidImagerySource makes it, built into an iD background source) the background, and make the changeset hashtags the upload form's default; switching without hashtags clears a task's default (and the upload form's saved hashtags, if still the task's), and with no task's hashtags ever given the default is left alone
describe('PathwaysEditorManager task options', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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
  const SOURCE = {
    id: 'county-2024',
    name: 'County 2024',
    description: 'Leaf-off aerials',
    template: 'https://tiles.example/{z}/{x}/{y}.png',
    projection: 'EPSG:3857',
    zoomExtent: [12, 20],
    overlay: false
  };

  it('starts with the task\'s imagery as the background and its hashtags as the upload form\'s default', async () => {
    const { manager, context, rendererBackgroundSource } = loadedManager();

    await manager.init(7, { customImagery: IMAGERY, changesetHashtags: '#tm-18-3' });

    expect(rendererBackgroundSource).toHaveBeenCalledExactlyOnceWith(SOURCE);
    expect(context.background.baseLayerSource).toHaveBeenCalledExactlyOnceWith({ ...SOURCE, isBackgroundSource: true });
    expect(context.defaultChangesetHashtags()).toBe('#tm-18-3');
  });

  it('switches to the next task\'s imagery and hashtags after resetting the editor', async () => {
    const { manager, context } = loadedManager();
    await manager.init(7, { customImagery: IMAGERY, changesetHashtags: '#tm-18-3' });
    context.background.baseLayerSource.mockClear();
    context.reset.mockImplementation(() => {
      expect(context.background.baseLayerSource).not.toHaveBeenCalled();
    });

    await manager.switchWorkspace(8, { customImagery: IMAGERY, changesetHashtags: '#tm-18-4' });

    expect(context.reset).toHaveBeenCalledOnce();
    expect(context.background.baseLayerSource).toHaveBeenCalledOnce();
    expect(context.defaultChangesetHashtags()).toBe('#tm-18-4');
  });

  it('clears a task\'s hashtags, and the upload form\'s saved ones if still the task\'s, on switching to a workspace without any', async () => {
    const { manager, context, prefs } = loadedManager();
    await manager.init(7, { changesetHashtags: '#tm-18-3' });
    prefs('hashtags', '#tm-18-3'); // the upload form was opened in the task

    await manager.switchWorkspace(8);

    expect(context.defaultChangesetHashtags()).toBeUndefined();
    expect(prefs('hashtags')).toBeNull();
  });

  it('keeps hashtags the user typed in the upload form', async () => {
    const { manager, prefs } = loadedManager();
    await manager.init(7, { changesetHashtags: '#tm-18-3' });
    prefs('hashtags', '#tm-18-3;#curbs');

    await manager.switchWorkspace(8);

    expect(prefs('hashtags')).toBe('#tm-18-3;#curbs');
  });

  it('leaves the default hashtags and the background alone without a task\'s options', async () => {
    const { manager, context } = loadedManager();
    context.defaultChangesetHashtags('#from-the-url');

    await manager.init(7);
    await manager.switchWorkspace(8);

    expect(context.defaultChangesetHashtags()).toBe('#from-the-url');
    expect(context.background.baseLayerSource).not.toHaveBeenCalled();
  });
});
