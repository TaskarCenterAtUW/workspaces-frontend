// Test outline → generated in test/unit/services/rapid.test.ts
// @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>rapid.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
// @test unit: when the script loads, one Rapid Context is created and embedded (embed(true)) with the manager's container node and <base> as its asset path; it becomes rapidContext, and only then does loaded turn true
// @test unit: a script that fails to load logs "Failed to load Rapid script from:" with its URL, and loadError is "The Rapid script failed to load. Reload the page to try again."
// @test unit: a script that loads without defining Rapid logs "Rapid script loaded without defining Rapid:" with its URL, and loadError is "Rapid script was not loaded."; if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and rapidContext stays unset
// @test unit: started is false until init() is called, and true from the call on, before init finishes (so a page that finds Rapid loaded can tell whether any page has started it)
// @test unit: once Rapid has started, each time its edits settle (the editor's stablechange) the onStateChange callback gets the number of unsaved edits (created + modified + deleted)

import { ref } from 'vue';
import { tdeiOsmAuth } from '~/services/osm-auth';
import type { TdeiAuthStore } from '~/services/tdei';
import type { ImagerySource } from '~/types/imagery';
import { convertToRapidImagerySource } from '~/util/rapid-imagery';
import { chooseBackgroundForWorkspace } from '~/util/rapid-background';

/** Global `Rapid` namespace injected by the Rapid script at runtime. */
declare const Rapid: any;

type RapidInitialHashParams = Pick<Map<string, string>, 'delete' | 'set'>;

function isRapidInitialHashParams(value: unknown): value is RapidInitialHashParams {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return typeof candidate.delete === 'function' && typeof candidate.set === 'function';
}

export class RapidManager {
  #baseUrl: string;
  #osmUrl: string;
  #tdeiAuth: TdeiAuthStore;
  #refreshAuth: () => Promise<void>;
  #stateCallback: ((state: any) => void) | null = null;
  #uploadCallback: ((result: any) => void) | null = null;
  /** Whether {@link load} has added the script and stylesheet, which it does once. */
  #loadStarted = false;

  /** Reactive flag indicating whether the Rapid script has loaded and is ready. */
  loaded: ReturnType<typeof ref<boolean>>;

  /**
   * Whether {@link init} has been called, so Rapid has started or is starting. The script can
   * finish loading after the page that added it was left, before the next page waits for it;
   * then no page has started Rapid, and the page that finds it {@link loaded} has to.
   */
  started = false;

  /** Why Rapid can't start, when its script couldn't load or set it up (for the edit page to show); undefined otherwise. */
  loadError = ref<string>();

  /** The DOM element that the Rapid editor mounts into. */
  containerNode: HTMLDivElement;

  /** The Rapid `Context` instance, available after loading completes. */
  rapidContext: any;

  /**
   * @param refreshAuth - Refreshes the TDEI access token (see services/osm-auth.ts).
   */
  constructor(baseUrl: string, osmUrl: string, tdeiAuth: TdeiAuthStore, refreshAuth: () => Promise<void>) {
    this.#baseUrl = baseUrl;
    this.#osmUrl = osmUrl.replace(/\/+$/, '');
    this.#tdeiAuth = tdeiAuth;
    this.#refreshAuth = refreshAuth;

    this.loaded = ref(false);
    this.containerNode = document.createElement('div');
    this.rapidContext = null;
  }

  onStateChange(callback: (state: any) => void): () => void {
    this.#stateCallback = callback;

    return () => {
      if (this.#stateCallback === callback) {
        this.#stateCallback = null;
      }
    };
  }

  #notifyStateChange(state: any) {
    if (this.#stateCallback) {
      this.#stateCallback(state);
    }
  }

  onUploadResult(callback: (result: any) => void): () => void {
    this.#uploadCallback = callback;

    return () => {
      if (this.#uploadCallback === callback) {
        this.#uploadCallback = null;
      }
    };
  }

  #notifyUploadResult(result: any) {
    if (this.#uploadCallback) {
      this.#uploadCallback(result);
    }
  }

  /**
   * Adds the Rapid script and stylesheet to the document, once: later calls do
   * nothing, including while the script is still loading (a second copy would
   * replace the context that `init` is starting), so a returning page waits on
   * the same load. If the script fails to load, the failure is logged and
   * {@link loadError} says so, as it does when Rapid can't be set up from it.
   */
  load() {
    if (this.#loadStarted) {
      return;
    }
    this.#loadStarted = true;

    const style = document.createElement('link');
    style.setAttribute('href', this.#baseUrl + 'rapid.css');
    style.setAttribute('type', 'text/css');
    style.setAttribute('rel', 'stylesheet');
    document.head.appendChild(style);

    const script = document.createElement('script');
    script.src = this.#baseUrl + 'rapid.js';
    // Loaded with CORS so the editor's errors reach Sentry with their details (wsrapid serves `Access-Control-Allow-Origin: *`)
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => this.#onLoaded(script.src);
    script.onerror = (e) => {
      console.error('Failed to load Rapid script from:', script.src, e);
      this.loadError.value = 'The Rapid script failed to load. Reload the page to try again.';
    };
    document.body.appendChild(script);
  }

  async init(
    workspaceId: number,
    customImagerySource: ImagerySource | null = null,
    changesetHashtags?: string,
  ): Promise<void> {
    this.started = true;
    this.rapidContext.workspaceId = workspaceId;
    this.rapidContext.tdeiAuth = this.#tdeiAuth;
    this.rapidContext.preauth = { url: this.#osmUrl, apiUrl: this.#osmUrl };
    this.#setInitialChangesetHashtags(changesetHashtags);
    const initPromise = this.rapidContext.initAsync();
    this.#patchRapidAuth();
    await initPromise;

    // Rapid creates its hash settings during init, so add the task hashtag again.
    this.#setInitialChangesetHashtags(changesetHashtags);
    await chooseBackgroundForWorkspace(this.rapidContext);
    this.#addCustomImagerySource(customImagerySource);
    this.#bindRapidEvents();
  }

  #addCustomImagerySource(customImagerySource: ImagerySource | null) {
    if (!customImagerySource) {
      return;
    }

    const imagerySystem = this.rapidContext.systems.imagery;

    const newCustomSourceData = convertToRapidImagerySource(customImagerySource as unknown as ImagerySource | null);
    console.log('Custom Imagery Source Converted', newCustomSourceData);
    if (!newCustomSourceData) {
      return;
    }
    const newCustomSource = new Rapid.ImagerySource(this.rapidContext, newCustomSourceData);
    imagerySystem._imageryIndex.sources.set(newCustomSourceData.id, newCustomSource);
    imagerySystem.setSourceByID(newCustomSourceData.id);
  }

  async switchWorkspace(
    workspaceId: number,
    customImagerySource: ImagerySource | null = null,
    changesetHashtags?: string,
  ): Promise<void> {
    this.rapidContext.workspaceId = workspaceId;
    this.#setInitialChangesetHashtags(changesetHashtags);

    // Induce the editor to re-read the configuration from the URL hash:
    window.dispatchEvent(new HashChangeEvent('hashchange', {
      newURL: window.location.href,
      oldURL: window.location.href
    }));

    await this.rapidContext.resetAsync();
    // Reset can clear the hashtag, so add it back for the current task.
    this.#setInitialChangesetHashtags(changesetHashtags);
    await chooseBackgroundForWorkspace(this.rapidContext);
    this.#addCustomImagerySource(customImagerySource);
  }

  #setInitialChangesetHashtags(changesetHashtags?: string): void {
    const initialHashParams: unknown = this.rapidContext.systems?.urlhash?.initialHashParams
      ?? this.rapidContext.initialHashParams;

    if (!isRapidInitialHashParams(initialHashParams)) {
      return;
    }

    if (changesetHashtags) {
      initialHashParams.set('hashtags', changesetHashtags);
    } else {
      initialHashParams.delete('hashtags');
    }
  }

  /**
   * Script onload handler: creates and embeds the Rapid `Context`, then sets
   * {@link loaded}. If the script at `src` didn't define `Rapid`, logs that and
   * sets {@link loadError} instead; if setting Rapid up throws, sets
   * {@link loadError} and rethrows. Either way the page says so rather than
   * waiting for Rapid forever.
   */
  #onLoaded(src: string) {
    if (typeof Rapid === 'undefined') {
      console.error('Rapid script loaded without defining Rapid:', src);
      this.loadError.value = 'Rapid script was not loaded.';
      return;
    }

    let context;
    try {
      context = new Rapid.Context();
      context.embed(true);
      context.containerNode = this.containerNode;
      context.assetPath = this.#baseUrl;
    }
    catch (err) {
      this.loadError.value = 'Rapid couldn\'t be set up. Reload the page to try again.';
      // Left uncaught so it reaches Sentry as an issue, with Rapid's details (a
      // console.error would only reach its logs).
      throw err;
    }

    this.rapidContext = context;
    console.log('Rapid loaded', context);
    // Tell the page Rapid is loaded only after its context is ready.
    this.loaded.value = true;
  }

  #patchRapidAuth() {
    const rapidOsmService = this.rapidContext.services.osm;
    const rapidOsmClient = rapidOsmService._oauth;

    rapidOsmClient.fetch = this.#wrapFetch(rapidOsmClient.fetch);

    // Sign in with TDEI. Rapid logs out and retries on an API auth error; refresh
    // the TDEI token instead, so the retry fails once rather than looping
    // forever (see services/osm-auth.ts).
    const auth = tdeiOsmAuth(() => this.#tdeiAuth.ok, this.#refreshAuth);
    rapidOsmClient.authenticated = auth.authenticated;
    rapidOsmService.logout = () => {
      auth.logout();
      return rapidOsmService;
    };

    // Don't bother to fetch user details when uploading changesets:
    rapidOsmService.userDetails = (callback: (error: string) => void) => {
      callback('dummy error')
    };
  }

  #bindRapidEvents() {
    console.log('Rapid editor ', this.rapidContext);
    const editSystem = this.rapidContext.systems.editor;
    editSystem.on('stablechange', (_state: any) => {
      // this.#notifyStateChange(_state);
      const changes = editSystem.changes();
      console.log('Rapid editor changes', changes);
      const changesLength = changes.created.length + changes.modified.length + changes.deleted.length;

      this.#notifyStateChange(changesLength);
    });

    const uploader = this.rapidContext.systems.uploader;
    uploader.on('resultSuccess', (result: any) => {
      console.log('Rapid uploader resultSuccess', result);
      this.#notifyUploadResult(result);
    });

    // editSystem.on('reset', () => {
    //   console.log('Rapid editor reset');
    // });
  }

  #wrapFetch(innerFetch: typeof fetch) {
    return (resource: RequestInfo | URL, options: RequestInit & { headers?: HeadersInit | Record<string, string> }) => {
      if (!options.headers) {
        options.headers = new Headers();
      }

      const tokenHeader = 'Bearer ' + this.#tdeiAuth.accessToken;

      if (options.headers instanceof Headers) {
        options.headers.set('X-Workspace', this.rapidContext.workspaceId);
        options.headers.set('Authorization', tokenHeader);
      } else if (Array.isArray(options.headers)) {
        options.headers.push(['X-Workspace', this.rapidContext.workspaceId]);
        options.headers.push(['Authorization', tokenHeader]);
      } else {
        options.headers['X-Workspace'] = this.rapidContext.workspaceId;

        // Don't let osm-auth overwrite our auth header:
        Object.defineProperty(options.headers, 'Authorization', {
          value: tokenHeader,
          writable: false,
          enumerable: true
        });
      }

      return innerFetch(resource, options);
    };
  }
}
