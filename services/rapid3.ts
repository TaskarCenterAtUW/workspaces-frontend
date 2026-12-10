// Test outline → generated in test/unit/services/rapid3.test.ts
// @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>css/rapid.css"> to the head and an async, crossorigin="anonymous" <script src="<base>js/rapid-dev.min.js"> to the body (<base> = the base URL with exactly one trailing slash), only once: a later call adds nothing, whether the script is still loading or has loaded
// @test unit: when the script loads, one Rapid Context is created and embedded (embed(true)) with the manager's container node and <base> as its asset path; it becomes rapidContext (and globalThis.rapidContext) and loaded turns true
// @test unit: with no Rapid global, outside a secure context, or when Rapid.utilDetect() reports the browser unsupported, no Context is created, loaded stays false, and loadError (also shown in the container) is "Rapid script was not loaded." / "Rapid requires a secure context (https: or localhost)." / "Your browser is currently unsupported."
// @test unit: if creating or embedding the Context throws, loadError is "Rapid couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); loaded stays false and rapidContext (and globalThis.rapidContext) stay unset
// @test unit: a script that fails to load logs "Failed to load Rapid3 script from:" with its URL, and loadError is "The Rapid script failed to load. Reload the page to try again."
// @test unit: init(workspaceId, datatype) records the datatype; sets the context's workspaceId, tdeiAuth and preauth { url, apiUrl } (the OSM URL without trailing slashes); drops the geoscribble, keepright, mapwithai, nsi and osmose services; then runs prepareAsync, the network/OSM/locale customizations, initAsync, the imagery/style/schema customizations, startAsync and chooseBackgroundForWorkspace(context) in that order, resolving after the last and rejecting if any step fails
// @test unit: started is false until init() is called, and true from the call on, before init finishes (so a page that finds Rapid loaded can tell whether any page has started it)
// @test unit: Rapid's requests to the workspace OSM API (URLs under <OSM URL>/api/0.6/, with a relative OSM URL such as /osm/ matched both as given and resolved against the page) get Authorization: Bearer <the TDEI access token at request time> and X-Workspace: <the context's current workspace id>, keeping their other headers (given as Headers, pairs or an object); every other request passes through unchanged, including one to another host whose URL merely contains /api/0.6 (e.g. custom map data from a data= link), so the TDEI token goes nowhere else
// @test unit: Rapid's OSM service counts as signed in while the TDEI session is ok; its logout() refreshes the TDEI session instead (one refresh for overlapping calls, signed out until it finishes) and returns the service; getUserDetailsAsync resolves null, getUserChangesetsAsync []; the post-save screen gets an empty community index and renders no community data
// @test unit: on each change to an English locale, the OSM-branded strings get workspace wording (e.g. core.commit.title "Upload Changes", core.map_data.layers.osm.title "Workspace Data", core.loading_auth "Connecting...") under 'en', and also under the locale's own code for en-* variants other than en-US; non-English locales keep Rapid's own strings
// @test unit: for a pathways workspace, every locale change (English or not) also writes the schema's field option labels (e.g. is_bidirectional 1 "Bidirectional") at [code, 'tagging', 'presets', 'fields', field, 'options', value] and the five GTFS validators' strings at [code, 'core', 'issues', validator id, key], under 'en' (Rapid's fallback for strings a locale lacks) and an English variant's own code; an osw workspace gets neither
// @test unit: before start, the Mapbox imagery and the Mapbox locator overlay are removed (an imagery override, and the overlay dropped from the active overlays) and the WA-Proviso style overrides for marked crossings, sidewalks and pedestrian streets are merged
// @test unit: for a pathways workspace, the GTFS Pathways schema is merged and the tag value labels and suggestions, single-choice dropdowns, combo descriptions, reference/required-fields/completeness/connectivity/levels validators, close-nodes filter, workspace revalidation and Issues-pane rules are installed; the suggestion and description lookups answer from the level tools' referenceChoices(key, first selected id) (nothing before the level tools exist), and the reference and levels validators get the current level tools; an osw workspace gets none of these
// @test unit: once a pathways workspace has started, levelTools holds a Rapid3LevelTools for the context, given fetchReference, and the whole workspace starts loading; an osw workspace gets no level tools and loads nothing more
// @test unit: the whole-workspace load sets the level tools' workspaceLoad to 'loading' and fetches <OSM apiroot>/api/0.6/map.json?bbox=<osmClient.getExportBbox(id)> (map, as XML, when Rapid doesn't prefer JSON) through Rapid's network and its generic OSM JSON (or XML) parser, network:fetchAndParseOsmJson / network:fetchAndParseOsmXml (skipSeen false), under a request ID starting osm-whole-workspace-<id>- (osm- requests are what a Rapid reset cancels), with a 5-minute timeout; on success it sets 'loaded', merges the parsed nodes, ways and relations (with its seenIDs) into the editor, leaving out the response's bounds and any other records (Rapid 3.0.0-pre.5 makes those untyped entities that its validators throw on), and outlines missing levels once settled (a result with no data merges nothing); a result whose entities come packed (as the OSM service's own parser returns them from Rapid 3.0.0-pre.5, which only Rapid can unpack) logs an error, merges nothing and sets 'failed'
// @test unit: a workspace with no bbox is 'loaded' without a request; a failed bbox lookup, an error envelope or a rejected fetch is retried after 2 s and again after 5 s, and a third failure logs an error and sets 'failed'; the level tools' retryWorkspaceLoad starts over from the first attempt
// @test unit: a whole-workspace load whose bbox, result or failure arrives after the workspace has changed or Rapid's OSM connection was reset is ignored (no request, merge, status change or retry), and a retry still waiting then is dropped (no further lookup or status change), so only the newest load sets the status
// @test unit: for a pathways workspace, each Rapid reset reloads the whole workspace (the context's current one) once the reset finishes, once for concurrent calls sharing a reset; a failed reset reloads nothing and the caller still gets its rejection
// @test unit: switchWorkspace(id) sets the context's workspaceId, dispatches a hashchange event whose old and new URL are the current URL (so Rapid re-reads the URL hash), resets Rapid, then chooses the background for the new workspace, resolving after both
// @test unit: once Rapid has started, each time its edits settle (the editor's stablechange) the onStateChange callback gets the number of unsaved edits (created + modified + deleted), and each successful upload (the uploader's resultSuccess) passes its changeset to the onUploadResult callback; a later registration replaces the callback, and the function each returns unregisters it (unless replaced)
// @test unit: given a task's options, init and switchWorkspace, after choosing the background, add the custom imagery (as convertToRapidImagerySource makes it) to Rapid's imagery under its id, as a new asset each time, and make it the background; and put the changeset hashtags in Rapid's upload form, which keeps them after Rapid clears the form following an upload; switching without hashtags clears a task's, and with no task's hashtags ever given the form is left alone

import { ref, shallowRef } from 'vue'
import { tdeiOsmAuth } from '~/services/osm-auth'
import type { TdeiAuthStore } from '~/services/tdei'
import pathwaysSchema from '~/services/rapid3-pathways-schema.json'
import { Rapid3LevelTools } from '~/services/rapid3-levels'
import { chooseBackgroundForWorkspace } from '~/util/rapid-background'
import { convertToRapidImagerySource } from '~/util/rapid-imagery'
import type { ImagerySource } from '~/types/imagery'
import { installComboDescriptions, installSingleChoiceDropdowns, installTagValueLabels, installTagValueSuggestions } from '~/services/rapid3-tag-labels'
import {
  COMPLETENESS_VALIDATOR_ID,
  COMPLETENESS_VALIDATOR_STRINGS,
  CONNECTIVITY_VALIDATOR_ID,
  CONNECTIVITY_VALIDATOR_STRINGS,
  installCloseNodesFilter,
  installCompletenessValidator,
  installConnectivityValidator,
  installReferenceValidator,
  installRequiredFieldsValidator,
  installLevelsValidator,
  installWorkspaceRevalidation,
  showRulesInIssuesPane,
  LEVELS_VALIDATOR_ID,
  LEVELS_VALIDATOR_STRINGS,
  REFERENCE_VALIDATOR_ID,
  REFERENCE_VALIDATOR_STRINGS,
  REQUIRED_FIELDS_VALIDATOR_ID,
  REQUIRED_FIELDS_VALIDATOR_STRINGS
} from '~/services/rapid3-validation'

/** Global `Rapid` namespace injected by the Rapid v3.x script at runtime. */
declare const Rapid: any

/** How long to wait before each retry of a failed whole-workspace load. */
const WHOLE_LOAD_RETRY_DELAYS_MS = [2000, 5000]

/** How long the whole-workspace request may take (Rapid's default is 30 s, too short for a big workspace). */
const WHOLE_LOAD_TIMEOUT_MS = 5 * 60 * 1000

/** What the whole-workspace load merges, of what Rapid's OSM parsers return. */
const OSM_ENTITY_TYPES = new Set(['node', 'way', 'relation'])

/** What a project task's editor gives Rapid 3 (see `init` and `switchWorkspace`). */
export interface Rapid3TaskOptions {
  /** The project's own imagery, made the background. */
  customImagery?: ImagerySource | null;

  /** The task's changeset hashtags (e.g. "#tm-18-3"), filled into the upload form. */
  changesetHashtags?: string;
}

/**
 * Manages the lifecycle of an embedded Rapid v3.x editor instance.
 *
 * Handles loading the Rapid v3.x script and stylesheet into the DOM, initializing
 * the editor context for a given workspace, switching between workspaces, and
 * patching Rapid's network layer to inject TDEI auth and workspace headers.
 *
 * Instantiated conditionally in `services/index.ts` — only when the
 * `VITE_RAPID3_URL` environment variable is set.
 */
export class Rapid3Manager {
  #baseUrl: string
  #osmUrl: string
  #tdeiAuth: TdeiAuthStore
  #refreshAuth: () => Promise<void>
  #fetchReference: ((url: string) => Promise<unknown>) | undefined
  /** Whether {@link load} has added the script and stylesheet, which it does once. */
  #loadStarted = false
  #stateCallback: ((pendingEdits: number) => void) | null = null;
  #uploadCallback: ((changeset: unknown) => void) | null = null;
  /** The current task's changeset hashtags, which the upload form keeps (see #setTaskHashtags). */
  #taskHashtags: string | undefined;
  /** How many custom imagery sources have been added: each is a new asset, as Rapid merges an asset once. */
  #customImageryCount = 0;

  /** Reactive flag indicating whether the Rapid 3 script has loaded and is ready. */
  loaded: ReturnType<typeof ref<boolean>>

  /**
   * Whether {@link init} has been called, so Rapid has started or is starting. The script can
   * finish loading after the page that added it was left, before the next page waits for it;
   * then no page has started Rapid, and the page that finds it {@link loaded} has to.
   */
  started = false

  /**
   * Why Rapid 3 can't start, when its script couldn't load or this browser
   * can't run it (for the edit page to show); undefined otherwise.
   */
  loadError = ref<string>()

  /** The DOM element that the Rapid editor mounts into. */
  containerNode: HTMLDivElement

  /** The Rapid `Context` instance, available after loading completes. */
  rapidContext: any

  /**
   * The workspace datatype Rapid was initialized for (e.g. 'osw', 'pathways').
   * Schema customizations are applied once at init and can't be undone, so the
   * edit page reloads rather than reusing a Rapid instance across datatypes.
   */
  datatype: string | undefined

  /** GTFS level tools, set once a pathways workspace has started (see `init`). */
  levelTools = shallowRef<Rapid3LevelTools | undefined>()

  /**
   * @constructor
   * @param baseUrl - Base URL where Rapid static assets are served
   *                  A trailing slash is enforced automatically.
   * @param osmUrl  - Base URL of the OSM-compatible API backend.
   * @param tdeiAuth - Reactive auth store providing access tokens and auth state.
   * @param refreshAuth - Refreshes the TDEI access token (see services/osm-auth.ts).
   * @param fetchReference - Fetches a level's reference drawing (its outline's
   *                  `ext:reference_url`), for the pathways level tools.
   */
  constructor(
    baseUrl: string,
    osmUrl: string,
    tdeiAuth: TdeiAuthStore,
    refreshAuth: () => Promise<void>,
    fetchReference?: (url: string) => Promise<unknown>
  ) {
    this.#baseUrl = baseUrl.replace(/\/*$/, '/')
    this.#osmUrl = osmUrl.replace(/\/+$/, '')
    this.#refreshAuth = refreshAuth
    this.#fetchReference = fetchReference
    this.#tdeiAuth = tdeiAuth

    this.loaded = ref(false)
    this.containerNode = document.createElement('div')
    this.rapidContext = null
  }

  /**
   * Calls `callback` with the number of unsaved edits each time Rapid's edits
   * settle, until the returned function is called or another callback replaces it.
   */
  onStateChange(callback: (pendingEdits: number) => void): () => void {
    this.#stateCallback = callback;

    return () => {
      if (this.#stateCallback === callback) {
        this.#stateCallback = null;
      }
    };
  }

  /**
   * Calls `callback` with the changeset of each successful upload, until the
   * returned function is called or another callback replaces it.
   */
  onUploadResult(callback: (changeset: unknown) => void): () => void {
    this.#uploadCallback = callback;

    return () => {
      if (this.#uploadCallback === callback) {
        this.#uploadCallback = null;
      }
    };
  }

  /**
   * Injects the Rapid v3.x JavaScript and CSS into the document.
   *
   * This is a one-time operation — subsequent calls are no-ops, including while
   * the script is still loading (a second copy would replace the context that
   * `init` is starting), so a returning page waits on the same load. Once the
   * script loads, {@link #onRapidLoaded} is called to prepare the Rapid
   * context. If the script fails to load, an error is logged to the console
   * and {@link loadError} says so.
   */
  load() {
    if (this.#loadStarted) {
      return
    }
    this.#loadStarted = true

    const style = document.createElement('link')
    style.setAttribute('href', this.#baseUrl + 'css/rapid.css')
    style.setAttribute('type', 'text/css')
    style.setAttribute('rel', 'stylesheet')
    document.head.appendChild(style)

    const script = document.createElement('script')
    // Minified dev build: still sets the PIXI and Rapid.sdk globals we use, at ~60% of the size
    script.src = this.#baseUrl + 'js/rapid-dev.min.js'
    // Loaded with CORS so the editor's errors reach Sentry with their details (wsrapid serves `Access-Control-Allow-Origin: *`)
    script.crossOrigin = 'anonymous'
    script.async = true
    script.onload = this.#onRapidLoaded.bind(this)
    script.onerror = (e) => {
      console.error('Failed to load Rapid3 script from:', script.src, e)
      this.loadError.value = 'The Rapid script failed to load. Reload the page to try again.'
    }
    document.body.appendChild(script)
  }

  /**
   * Script onload handler. Creates the Rapid `Context`, configures it for
   * embedded mode, and runs `prepareAsync()`. Sets {@link loaded} to `true`
   * once preparation is complete, signaling to the edit page that
   * {@link init} can be called; if Rapid can't run here, sets
   * {@link loadError} to the reason instead, and if setting Rapid up throws,
   * sets {@link loadError} and rethrows.
   */
  #onRapidLoaded() {
    const container = this.containerNode;

    let error;
    if (typeof Rapid === 'undefined') {
      error = 'Rapid script was not loaded.';
    } else if (!globalThis.isSecureContext) {
      error = 'Rapid requires a secure context (https: or localhost).';
    } else if (!Rapid.utilDetect().isSupported) {
      error = 'Your browser is currently unsupported.';
    }

    if (error) {
      container.innerHTML = error
      container.style.padding = '20px'
      this.loadError.value = error
    } else {
      let context;
      try {
        context = new Rapid.Context();
        context.embed(true); // hide the account management control
        context.containerNode = container;
        context.assetPath = this.#baseUrl;
      }
      catch (err) {
        this.loadError.value = 'Rapid couldn\'t be set up. Reload the page to try again.';
        // Left uncaught so it reaches Sentry as an issue, with Rapid's details.
        throw err;
      }

      this.rapidContext = context;
      (globalThis as any).rapidContext = context;

      this.loaded.value = true
    }
  }

  /**
   * Initializes the Rapid editor for a specific workspace.
   *
   * Configures the workspace ID, TDEI auth, and OSM API connection, then runs
   * Rapid's async init and start sequence. Must be called after {@link loaded}
   * becomes `true`.
   *
   * @param workspaceId - The numeric ID of the workspace to open for editing.
   * @param datatype - The workspace datatype; 'pathways' swaps in the GTFS Pathways schema.
   * @param options - A project task's imagery and changeset hashtags.
   * @returns A promise that resolves once the editor is fully started.
   */
  init(workspaceId: number, datatype?: string, options: Rapid3TaskOptions = {}) {
    this.started = true
    const context = this.rapidContext
    this.datatype = datatype
    context.workspaceId = workspaceId
    context.tdeiAuth = this.#tdeiAuth
    context.preauth = { url: this.#osmUrl, apiUrl: this.#osmUrl }

    this.#prePrepare()

    return context.prepareAsync()
      .then(() => this.#preInit())
      .then(() => context.initAsync())
      .then(() => this.#preStart())
      .then(() => context.startAsync())
      .then(() => {
        this.#bindEditorEvents()
        return chooseBackgroundForWorkspace(context)
      })
      .then(() => this.#applyTaskOptions(options))
      .then(() => {
        if (datatype === 'pathways') {
          this.levelTools.value = new Rapid3LevelTools(context, { fetchReference: this.#fetchReference })
          this.#loadWholeWorkspace(workspaceId)
          this.#reloadWholeWorkspaceAfterResets()
        }
      })
  }

  /**
   * Loads all of a workspace's data into the editor at once, instead of only
   * the tiles the map has shown, so lists drawn from the data (the level_id
   * and parent_station choices, the level panel) cover the whole dataset.
   * Used for pathways workspaces, which are small; OSW ones can be too big.
   * Tiles loaded later skip what's already here.
   */
  /**
   * Reloads the whole workspace after each Rapid reset. A reset drops all
   * loaded data: restoring unsaved edits resets and then brings back only the
   * edited features (and what they need), and switching workspaces resets too.
   * Without this, stations outside the view would be missing afterward, so
   * their stops and levels would lose their station in the level panel.
   */
  #reloadWholeWorkspaceAfterResets() {
    const context = this.rapidContext
    const reset = context.resetAsync.bind(context)
    let lastReset: Promise<void> | undefined
    context.resetAsync = () => {
      const resetting = reset()
      // Concurrent calls share one reset (Rapid memoizes it): reload once.
      if (resetting !== lastReset) {
        lastReset = resetting
        resetting
          .then(() => this.#loadWholeWorkspace(context.workspaceId))
          .catch(() => {}) // the caller sees the reset's own failure
      }
      return resetting
    }
  }

  /**
   * Once loaded, outlines the levels that have stops but no outline, unless
   * that has to wait for a restore (see `outlineMissingLevelsWhenSettled`).
   */
  async #loadWholeWorkspace(workspaceId: number, attempt = 0, connection = this.rapidContext.services.osm._connectionID) {
    const context = this.rapidContext
    const osm = context.services.osm
    // Rapid reset since this load began (e.g. restoring edits, or switching
    // workspaces), which starts a new load, or the workspace changed: only the
    // newest load, retries included, may change anything.
    const stale = () => osm._connectionID !== connection || context.workspaceId !== workspaceId
    if (stale()) return // a retry that was still waiting
    const tools = this.levelTools.value
    const setStatus = (status: 'loading' | 'loaded' | 'failed') => {
      if (tools && this.rapidContext.workspaceId === workspaceId) tools.workspaceLoad.value = status
    }
    if (tools) tools.retryWorkspaceLoad = () => this.#loadWholeWorkspace(workspaceId)
    setStatus('loading')

    // A failed load (e.g. a timeout on a big workspace) is retried after 2 s and 5 s.
    const retryOrFail = (err: unknown) => {
      const delay = WHOLE_LOAD_RETRY_DELAYS_MS[attempt]
      if (delay === undefined || this.rapidContext.workspaceId !== workspaceId) {
        console.error('Failed to load the whole workspace into Rapid3:', err)
        setStatus('failed')
        return
      }
      setTimeout(() => this.#loadWholeWorkspace(workspaceId, attempt + 1, connection), delay)
    }

    let bbox: string | undefined
    try {
      const { osmClient } = await import('~/services/index')
      bbox = await osmClient.getExportBbox(workspaceId)
    } catch (err) {
      if (!stale()) retryOrFail(err)
      return
    }
    if (stale()) return
    if (!bbox) {
      setStatus('loaded') // no bbox: nothing to load beyond what's viewed
      return
    }

    // Requested through Rapid's network system and OSM parser worker, like
    // `osm.loadFromAPI`, but (1) with a longer timeout, and (2) without
    // skipping features the parser has "seen". Before 3.0.0-pre.5, Rapid marks
    // features seen as it parses a response, even one whose request was then
    // cancelled (panning cancels tile requests) or timed out, so they're
    // dropped from every later response and never load until the page reloads.
    // Loading everything here (merging what's already loaded is harmless)
    // brings those back too. This uses Rapid's generic OSM parser rather than
    // the OSM service's: from 3.0.0-pre.5 the service's packs the entities into
    // arrays that only `osm.loadFromAPI` unpacks.
    const json = osm.preferJSON ? '.json' : ''
    context.systems.network.fetchEnvelope(`${osm._apiroot}/api/0.6/map${json}?bbox=${bbox}`, {
      requestID: `osm-whole-workspace-${workspaceId}-${Date.now()}`,
      listenerID: json ? 'network:fetchAndParseOsmJson' : 'network:fetchAndParseOsmXml',
      listenerData: { parserOptions: { skipSeen: false } },
      resultPriority: 'normal',
      timeout: WHOLE_LOAD_TIMEOUT_MS
    }).then((envelope: any) => {
      if (stale()) return
      if (!envelope.ok) {
        retryOrFail(envelope)
        return
      }
      const results = envelope.value
      if (results?.packed) {
        // Retrying would get the same: say so, rather than load nothing quietly.
        console.error('Failed to load the whole workspace into Rapid3: Rapid returned its entities packed, which this page can\'t read')
        setStatus('failed')
        return
      }
      setStatus('loaded')
      if (Array.isArray(results?.data)) {
        // The parser also returns the response's bounds (and would return any
        // notes, users and so on). Merged, Rapid 3.0.0-pre.5 makes each an
        // untyped OsmEntity that its validators throw on.
        const entities = results.data.filter((d: any) => OSM_ENTITY_TYPES.has(d?.type))
        context.systems.editor.merge(entities, results.seenIDs)
        this.levelTools.value?.outlineMissingLevelsWhenSettled()
      }
    }).catch((err: any) => {
      if (stale()) return
      retryOrFail(err)
    })
  }

  /**
   * Customizations to run before Rapid instantiates anything.
   * This is a good time to get rid of systems or services that we will never need.
   */
  #prePrepare() {
    const services = Rapid.services.available;
    services.delete('geoscribble');
    services.delete('keepright');
    services.delete('mapwithai');
    services.delete('nsi');
    services.delete('osmose');
  }

  /**
   * Customizations to run after `prepareAsync` but before `initAsync`.
   * The core objects have been instantiated but `initAsync` has not run yet.
   */
  #preInit() {
    const context = this.rapidContext

    //
    // Customize Network system
    // - Add request interceptor to apply TDEI headers to the workspace's OSM API
    //   requests only, never to another host (e.g. custom map data from a link's
    //   `data=`). URLs are compared resolved against the page, as fetch resolves
    //   them: Rapid passes a relative OSM URL (dev's `/osm/`) as given on the main
    //   thread, but resolved for worker fetches.
    //
    const network = context.systems.network
    const apiRoot = new URL(`${this.#osmUrl}/api/0.6/`, window.location.href).href
    const isWorkspaceApi = (url: string) => {
      try {
        return new URL(url, window.location.href).href.startsWith(apiRoot)
      } catch {
        return false // not a URL fetch could request either
      }
    }
    const interceptor = (url: string, init: RequestInit): RequestInit => {
      if (isWorkspaceApi(url)) {
        const headers = Object.fromEntries(new Headers(init.headers).entries())
        headers['Authorization'] = 'Bearer ' + this.#tdeiAuth.accessToken
        headers['X-Workspace'] = context.workspaceId
        return { ...init, headers }
      }
      return init // by default, no change
    };
    network.addRequestInterceptor(interceptor);

    //
    // Customize OSM service
    // - Override the `authenticated` check to use TDEI auth state, and `logout`
    //   (which Rapid calls on an API auth error, then retries) to refresh the
    //   TDEI token instead of retrying forever (see services/osm-auth.ts)
    // - Stub out`getUserDetailsAsync` (not needed for workspace-based changeset uploads).
    // - Stub out `getUserChangesetsAsync` too: with no user it rejects ("No user"), and
    //   the save panel calls it (for recent-comment suggestions) without catching.
    //
    const osm = context.services.osm
    const auth = tdeiOsmAuth(() => this.#tdeiAuth.ok, this.#refreshAuth)
    osm._oauth.authenticated = auth.authenticated
    osm.logout = () => {
      auth.logout()
      return osm
    }
    osm.getUserDetailsAsync = () => Promise.resolve(null)
    osm.getUserChangesetsAsync = () => Promise.resolve([])

    //
    // Customize UiSuccess screen (post-save)
    // Remove the functions that load and render the community index
    //
    const empty_oci = { resources: [], defaults: {} };
    Rapid.UiSuccess.prototype._getCommunityIndexAsync = () => Promise.resolve(empty_oci);
    Rapid.UiSuccess.prototype._renderCommunityData = () => null;

    //
    // Customize Localization System
    // When changing or setting up initial locale, override some strings with our own.
    //
    const l10n = context.systems.l10n;
    l10n.prependListener('localechange', () => {
      const code = String(l10n.localeCode ?? '').toLowerCase();
      const english = code === 'en' || code.startsWith('en-');
      // Internally 'en-US' is stored under 'en'; other English variants (e.g. 'en-GB')
      // fall back to 'en', so write the overrides there and under the variant itself.
      // Every other locale falls back to 'en' too, for strings it lacks.
      const codes = !english || code === 'en' || code === 'en-us' ? ['en'] : ['en', l10n.localeCode];
      // Change strings
      const replacements = {
        'loading_auth': 'Connecting...', // was: "Connecting to OpenStreetMap..."
        'status.message.error': 'Unable to reach the API. Your edits are safe locally. Check your network connection.',
        'status.message.offline': 'The API is offline. Your edits are safe locally. Please come back later.',
        'status.message.readonly': 'The API is currently read-only. You can continue editing, but must wait to save your changes.',
        'status.message.ratelimit': 'You have downloaded too much data. Please try again in {seconds} seconds or switch accounts.',
        'save.help': 'Review and upload your changes.',
        'save.uploading': 'Uploading Changes...', // was: 'Uploading changes to OpenStreetMap...
        'commit.title': 'Upload Changes', // was: "Upload to OpenStreetMap"
        'success.just_edited': 'Changes Saved!', // was: "You just edited OpenStreetMap!"
        'success.view_on_osm': 'View Changes', // was: "View changes on OSM"
        'map_data.layers.osm.tooltip': 'Existing data in this Workspace', // was: "Map data from OpenStreetMap"
        'map_data.layers.osm.title': 'Workspace Data', // was: "OpenStreetMap Data"
        'map_data.layers.osm.feature': 'Workspace Data', // was: "OpenStreetMap Feature"
        'map_data.layers.notes.tooltip': 'Notes in this Workspace', // was: "Note data from OpenStreetMap"
        'map_data.layers.notes.title': 'Workspace Notes', // was: "OpenStreetMap Notes"
        'map_data.osmhidden': 'These features have been automatically hidden because the Workspace layer is hidden.',
        'shortcuts.command.toggle_osm_data.label': 'Toggle Workspace data', // was: "Toggle OpenStreetMap data"
        'shortcuts.command.toggle_osm_notes.label': 'Toggle Workspace notes' // was: "Toggle OpenStreetMap notes"
      };
      // The replacements are English, so only apply them to English locales.
      // Other locales keep Rapid's own translations.
      if (english) {
        for (const c of codes) {
          for (const [k, v] of Object.entries(replacements)) {
            l10n._store.set(`${c}.core.${k}`, v);
          }
        }
      }

      // Rapid reads field option labels only from its translation strings, so copy
      // the pathways schema's `strings.options` labels (e.g. is_bidirectional 0/1)
      // into the tagging strings that its radio/combo fields look up. Rapid has no
      // translations of these or of the GTFS validators' strings, so every locale
      // gets them, in English: under 'en', which it falls back to.
      if (this.datatype === 'pathways') {
        type LabeledField = { strings?: { options?: Record<string, string> } };
        const fields = pathwaysSchema.scopes[0]!.fields as Record<string, LabeledField>;
        for (const c of codes) {
          for (const [fieldID, field] of Object.entries(fields)) {
            for (const [value, label] of Object.entries(field.strings?.options ?? {})) {
              // Array path: a dotted string would parse values like '0' as array indexes.
              l10n._store.set([c, 'tagging', 'presets', 'fields', fieldID, 'options', value], label);
            }
          }
          // Name the GTFS reference validator in Rapid's Issues panel (rule list).
          for (const [key, text] of Object.entries(REFERENCE_VALIDATOR_STRINGS)) {
            l10n._store.set([c, 'core', 'issues', REFERENCE_VALIDATOR_ID, key], text);
          }
          for (const [key, text] of Object.entries(REQUIRED_FIELDS_VALIDATOR_STRINGS)) {
            l10n._store.set([c, 'core', 'issues', REQUIRED_FIELDS_VALIDATOR_ID, key], text);
          }
          for (const [key, text] of Object.entries(COMPLETENESS_VALIDATOR_STRINGS)) {
            l10n._store.set([c, 'core', 'issues', COMPLETENESS_VALIDATOR_ID, key], text);
          }
          for (const [key, text] of Object.entries(CONNECTIVITY_VALIDATOR_STRINGS)) {
            l10n._store.set([c, 'core', 'issues', CONNECTIVITY_VALIDATOR_ID, key], text);
          }
          for (const [key, text] of Object.entries(LEVELS_VALIDATOR_STRINGS)) {
            l10n._store.set([c, 'core', 'issues', LEVELS_VALIDATOR_ID, key], text);
          }
        }
      }
    });
  }

  /**
   * Customizations to run after `initAsync` but before `startAsync`.
   * The systems have been initted, but Rapid hasn't started doing anything yet.
   */
  #preStart() {
    const context = this.rapidContext

    //
    // Customize Imagery system
    // - Remove unapproved imagery sources
    //
    const imagery = context.systems.imagery
    const imageryOverrides = {
      assetID: 'tdei-imagery',
      scopes: [{
        scope: 'osm',
        imagery: {
          Mapbox: null,
          mapbox_locator_overlay: null
        }
      }]
    };
    // Apply these overrides over the imagery already loaded during `init`
    imagery.merge(imageryOverrides)
    imagery._overlayLayers.delete('mapbox_locator_overlay')

    //
    // Customize Style system
    // - apply Gaussian overrides for WA-Proviso
    //
    const styles = context.systems.styles
    const styleOverrides = {
      assetID: 'WA-Proviso-style',
      scopes: [{
        scope: 'osm',
        styles: {
          'override-crossing-marked': {
            label: { color: 0xffffff },
            casing: { color: 0xffffff },
            stroke: { color: 0x6c6f77 }
          },
          'override-footway-sidewalk': {
            label: { color: 0xffffff },
            casing: { color: 0xffffff },
            stroke: { color: 0xd196b1 }
          },
          'override-highway-pedestrian': {
            label: { color: 0xffffff },
            casing: { color: 0x464d50 },
            stroke: { color: 0xffffff }
          },
        },
        selectors: {
          'crossing-marked': {
            weight: 10,
            styleIDs: ['override-crossing-marked', 'line_narrow'],
            match: {
              geometry: 'line',
              tags: [{ key: 'crossing', value: 'marked' }]
            },
          },
          'footway-sidewalk': {
            weight: 10,
            styleIDs: ['override-footway-sidewalk', 'line_narrow'],
            match: {
              geometry: 'line',
              tags: [{ key: 'footway', value: 'sidewalk' }]
            },
          },
          'highway-pedestrian': {
            weight: 10,
            styleIDs: ['override-highway-pedestrian', 'line_wide'],
            match: {
              geometry: 'line',
              tags: [{ key: 'highway', value: 'pedestrian' }]
            },
          }
        }
      }]
    };
    // Apply these overrides over the styles already loaded during `init`
    styles.merge(styleOverrides)

    //
    // Customize Schema system (pathways workspaces only)
    // - Replace the OSM presets and categories with the GTFS Pathways ones, ported
    //   from the Pathways editor (TaskarCenterAtUW/workspaces-pathways-editor,
    //   data/pathways*.json). OSM fields are kept, since Rapid's own UI (e.g. the
    //   changeset comment/source/hashtags fields) relies on them.
    //
    if (this.datatype === 'pathways') {
      context.systems.schema.merge(pathwaysSchema)
      // Label coded GTFS values (e.g. pathway_mode 5 = Elevator) in the tag editor,
      // both next to the value and in its dropdown.
      installTagValueLabels()
      installTagValueSuggestions(context, (key: string) =>
        this.levelTools.value?.referenceChoices(key, context.selectedIDs?.()[0]))
      installSingleChoiceDropdowns()
      // Show levels' stations (and names) in the Fields section's level_id dropdown too.
      installComboDescriptions((key: string) =>
        this.levelTools.value?.referenceChoices(key, context.selectedIDs?.()[0]))
      // Flag parent_station / level_id / stop_id values that don't resolve.
      installReferenceValidator(context, () => this.levelTools.value)
      // Flag stops, pathways and levels missing a field GTFS requires.
      installRequiredFieldsValidator(context)
      // Flag pathways whose ends aren't stops, empty levels and empty stations.
      installCompletenessValidator(context)
      // Flag platforms riders can't reach or leave, missing step-free routes and pathway mistakes.
      installConnectivityValidator(context)
      // Level problems (formerly the Stations panel's warnings), with fixes.
      installLevelsValidator(context, () => this.levelTools.value)
      // Allow stops on different levels, or of different types, at the same spot.
      installCloseNodesFilter(context)
      // Re-run those workspace-spanning checks everywhere after each edit, not just near it.
      installWorkspaceRevalidation(context)
      // List those rules in Rapid's Issues pane, and show their issues on existing data.
      showRulesInIssuesPane(context)
    }
  }

  /**
   * Reports unsaved edits and uploads to the page's callbacks, and keeps a
   * task's hashtags in the upload form after Rapid clears it following an upload.
   */
  #bindEditorEvents() {
    const { editor, uploader } = this.rapidContext.systems;

    editor.on('stablechange', () => {
      if (!this.#stateCallback) {
        return;
      }
      const { created, modified, deleted } = editor.changes();
      this.#stateCallback(created.length + modified.length + deleted.length);
    });
    uploader.on('resultSuccess', (changeset: unknown) => this.#uploadCallback?.(changeset));

    const clearDraft = uploader.clearDraft.bind(uploader);
    uploader.clearDraft = () => {
      clearDraft();
      if (this.#taskHashtags) {
        uploader.hashtags = this.#taskHashtags;
      }
    };
  }

  #applyTaskOptions({ customImagery = null, changesetHashtags }: Rapid3TaskOptions) {
    this.#setTaskHashtags(changesetHashtags);
    this.#useCustomImagery(customImagery);
  }

  /**
   * Puts a task's hashtags in the upload form, which Rapid fills from the URL
   * only as it starts. Without them, clears a task's from the form, so later
   * uploads outside the task don't carry them; with no task's ever given, the
   * form is left alone.
   */
  #setTaskHashtags(hashtags?: string) {
    if (hashtags || this.#taskHashtags) {
      this.rapidContext.systems.uploader.hashtags = hashtags ?? '';
    }
    this.#taskHashtags = hashtags;
  }

  /**
   * Adds a project's imagery to Rapid's sources, under its id, and makes it
   * the background. Rapid merges each asset once, so each is a new asset,
   * replacing any earlier source with that id.
   */
  #useCustomImagery(customImagery: ImagerySource | null) {
    const source = convertToRapidImagerySource(customImagery);
    if (!source) {
      return;
    }

    const imagery = this.rapidContext.systems.imagery;
    const { id, ...definition } = source;
    imagery.merge({
      assetID: `tdei-custom-imagery-${++this.#customImageryCount}`,
      scopes: [{ scope: 'osm', imagery: { [id]: definition } }]
    });
    imagery.setSourceByID(id);
  }

  /**
   * Switches the editor to a different workspace without a full reload.
   *
   * Updates the workspace ID and dispatches a synthetic `hashchange` event to
   * make Rapid re-read its configuration from the URL hash, then resets the
   * editor state.
   *
   * @param workspaceId - The numeric ID of the workspace to switch to.
   * @param options - A project task's imagery and changeset hashtags.
   * @returns A promise that resolves once the editor has reset.
   */
  switchWorkspace(workspaceId: number, options: Rapid3TaskOptions = {}) {
    this.rapidContext.workspaceId = workspaceId

    window.dispatchEvent(new HashChangeEvent('hashchange', {
      newURL: window.location.href,
      oldURL: window.location.href,
    }))

    // For pathways, the reset reloads the whole new workspace (see #reloadWholeWorkspaceAfterResets).
    return this.rapidContext.resetAsync()
      .then(() => chooseBackgroundForWorkspace(this.rapidContext))
      .then(() => this.#applyTaskOptions(options))
  }

//
//  /**
//   * Wraps a fetch function to inject `X-Workspace` and `Authorization` headers
//   * on every request Rapid makes to the OSM API.
//   *
//   * Handles all three header formats that Rapid/osm-auth may use: `Headers`
//   * instance, array of tuples, or plain object. When headers are a plain object,
//   * `Authorization` is defined as non-writable to prevent osm-auth from
//   * overwriting it with its own OAuth token.
//   *
//   * @param innerFetch - The original fetch function from Rapid's OAuth client.
//   * @returns A wrapped fetch function with workspace/auth headers injected.
//   */
//  #wrapFetch(innerFetch: typeof fetch) {
//    return (resource: RequestInfo | URL, options: RequestInit & { headers?: HeadersInit | Record<string, string> }) => {
//      if (!options.headers) {
//        options.headers = new Headers()
//      }
//
//      const tokenHeader = 'Bearer ' + this.#tdeiAuth.accessToken
//
//      if (options.headers instanceof Headers) {
//        options.headers.set('X-Workspace', this.rapidContext.workspaceId)
//        options.headers.set('Authorization', tokenHeader)
//      }
//      else if (Array.isArray(options.headers)) {
//        options.headers.push(['X-Workspace', this.rapidContext.workspaceId])
//        options.headers.push(['Authorization', tokenHeader])
//      }
//      else {
//        options.headers['X-Workspace'] = this.rapidContext.workspaceId
//
//        Object.defineProperty(options.headers, 'Authorization', {
//          value: tokenHeader,
//          writable: false,
//          enumerable: true,
//        })
//      }
//
//      return innerFetch(resource, options)
//    }
//  }
}
