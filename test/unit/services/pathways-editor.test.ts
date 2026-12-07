import { afterEach, describe, expect, it, vi } from 'vitest';
import { watch } from 'vue';
import { PathwaysEditorManager } from '~/services/pathways';

import type { TdeiAuthStore } from '~/services/tdei';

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
    manager.editorContext = { connection: () => connection, init: vi.fn() };
    expect(manager.started).toBe(false);

    await manager.init(7);

    expect(manager.started).toBe(true);
    expect(manager.editorContext.init).toHaveBeenCalledOnce();
  });
});
