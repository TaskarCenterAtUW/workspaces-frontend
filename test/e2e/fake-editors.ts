// Fake editor scripts for the e2e tests of the pages that host an editor: the
// workspace edit page (edit.spec.ts) and the task editor page (project-detail.spec.ts).
//
// Each editor's manager (services/{rapid,rapid3,pathways}.ts) injects a <script>/<link>
// from VITE_RAPID_URL / VITE_RAPID3_URL / VITE_PATHWAYS_EDITOR_URL, all pointing at
// http://api.test/{rapid,rapid3,pathways}/ in E2E (playwright.config.ts). To get a
// *successfully loaded* editor, the stubbed script must define the global namespace the
// manager pokes at AND render some visible UI into the container node. The helpers below
// fulfill each script URL with exactly enough of a fake editor to make the manager's
// load+init path run to completion and paint a recognizable editor surface.
//
// Once a script has loaded, the manager has created its context: the Rapid 2 fake's is
// window.__fakeRapidContext, the Pathways fake's window.__fakePathwaysContext, and Rapid 3's
// manager puts its own on window.rapidContext.
//
// The Rapid fakes record the listeners the managers add to their editor and uploader systems, and
// the Pathways fake those on its history and uploader, so a test can play the editors' events (see
// emitEditorEvent); each reports window.__fakeChanges (when set) as the editor's unsaved changes.

import { aWorkspace, myWorkspaces } from '../mocks/fixtures';

import type { Page, Route } from '@playwright/test';

export const CSS = (route: Route) => route.fulfill({ body: '', contentType: 'text/css' });

/**
 * The fakes' on() for an event source: records each listener for emitEditorEvent, under its event
 * type (iD's listeners are namespaced, e.g. 'change.workspaces'). Chainable, as iD's is.
 */
const RECORD_LISTENER = (source: string) =>
  `function (event, listener) { (window.__editorListeners ||= []).push(['${source}', event.split('.')[0], listener]); return this; }`;

const FAKE_CHANGES = '() => window.__fakeChanges ?? { created: [], deleted: [], modified: [] }';

/**
 * Plays an editor event to its listeners: Rapid's ('editor', 'stablechange') or the Pathways
 * editor's ('history', 'change'), or either's ('uploader', 'resultSuccess', changeset).
 */
export async function emitEditorEvent(page: Page, source: 'editor' | 'history' | 'uploader', event: string, arg?: unknown) {
  await page.evaluate(([source, event, arg]) => {
    for (const [s, e, listener] of (window as any).__editorListeners ?? []) {
      if (s === source && e === event) {
        listener(arg);
      }
    }
  }, [source, event, arg] as const);
}

// A fake Rapid 2 global (services/rapid.ts). `#onLoaded` does `new Rapid.Context()`
// then sets containerNode/assetPath; `init` sets workspaceId/tdeiAuth/preauth,
// awaits `initAsync()`, then `#patchRapid` reads `services.osm._oauth`.
// A test can set `window.__holdEditorInit` (a promise) to keep `initAsync()`
// pending until it settles, or `window.__failEditorInit` to make it reject.
export const RAPID2_SCRIPT = (route: Route) => route.fulfill({
  contentType: 'application/javascript',
  headers: { 'Access-Control-Allow-Origin': '*' }, // the app loads editor scripts with CORS
  body: `
    window.Rapid = {
      Context: class {
        constructor() { window.__fakeRapidContext = this; window.__hashAtStart = location.hash; }
        embed() {}
        async resetAsync() {}
        async initAsync() {
          await window.__holdEditorInit;
          if (window.__failEditorInit) throw new Error('fake editor failed to start');
          this.containerNode.innerHTML =
            '<div class="fake-editor" role="application" aria-label="Rapid 2 editor">Rapid 2 editor</div>';
        }
        services = { osm: { _oauth: { fetch: () => {}, authenticated: () => true }, userDetails: () => {} } };
        systems = {
          urlhash: { initialHashParams: new Map() },
          editor: {
            changes: ${FAKE_CHANGES},
            on: ${RECORD_LISTENER('editor')}
          },
          uploader: { on: ${RECORD_LISTENER('uploader')} }
        };
      }
    };
  `
});

// A fake Rapid 3 global (services/rapid3.ts). `#onRapidLoaded` checks
// `Rapid.utilDetect().isSupported`, then builds a Context. `init` runs the sequence
// `#prePrepare()` -> `prepareAsync()` -> `#preInit()` -> `initAsync()` ->
// `#preStart()` -> `startAsync()`, customizing Rapid's services/systems along the
// way. The fake must expose every namespace those hooks poke at so init() runs to
// completion and initAsync() paints the editor surface:
//   - Rapid.services.available          (#prePrepare deletes optional services)
//   - context.systems.network           (#preInit adds a request interceptor)
//   - context.systems.l10n              (#preInit overrides OSM-specific strings)
//   - Rapid.UiSuccess                   (#preInit stubs the community index on its prototype)
//   - context.systems.imagery / .styles (#preStart merges overrides)
//   - context.systems.schema            (#preStart merges the pathways schema; the
//                                        fake records merged assetIDs on window.__schemaMerges)
//   - context.systems.editor / .filters (pathways level tools read the graph and wrap
//                                        the filter methods once Rapid has started)
//   - context.systems.editor / .uploader (the task editor's unsaved edits and uploads; the
//                                        uploader's hashtags are the upload form's)
//   - context.systems.imagery           (a task's custom imagery: merges are recorded on
//                                        window.__imageryMerges, the background's id on
//                                        window.__imagerySourceID)
//   - context.resetAsync                (wrapped to reload a pathways workspace after resets)
export const RAPID3_SCRIPT = (route: Route) => route.fulfill({
  contentType: 'application/javascript',
  headers: { 'Access-Control-Allow-Origin': '*' }, // the app loads editor scripts with CORS
  body: `
    window.Rapid = {
      utilDetect: () => ({ isSupported: true }),
      services: { available: new Set(['geoscribble', 'keepright', 'mapwithai', 'nsi', 'osmose']) },
      UiSuccess: class {},
      Context: class {
        embed() {}
        async prepareAsync() {}
        async initAsync() {
          this.containerNode.innerHTML =
            '<div class="fake-editor" role="application" aria-label="Rapid 3 editor">Rapid 3 editor</div>';
        }
        async resetAsync() {}
        async startAsync() {}
        services = { osm: { _oauth: { fetch: () => {}, authenticated: () => true }, userDetails: () => {} } };
        systems = {
          network: { addRequestInterceptor: () => {} },
          l10n: { prependListener: () => {}, localeCode: 'en', _store: new Map() },
          imagery: {
            merge: (input) => { (window.__imageryMerges ||= []).push(input); },
            setSourceByID: (id) => { window.__imagerySourceID = id; },
            _overlayLayers: new Set(['mapbox_locator_overlay'])
          },
          // Styles merge just before the schema step in #preStart; flag it so tests
          // can tell the schema step has run.
          styles: { merge: () => { window.__stylesMerged = true; } },
          schema: { merge: (input) => { (window.__schemaMerges ||= []).push(input.assetID); } },
          editor: {
            on: ${RECORD_LISTENER('editor')},
            changes: ${FAKE_CHANGES},
            staging: { graph: {
              base: { entities: new Map() },
              local: { entities: new Map() },
              hasEntity: () => undefined,
              parentWays: () => []
            } }
          },
          filters: { isHidden: () => null, filterScene: (entities) => entities, emit: () => {} },
          uploader: {
            hashtags: '',
            on: ${RECORD_LISTENER('uploader')},
            clearDraft() { this.hashtags = ''; }
          }
        };
      }
    };
  `
});

// Serves something else as an editor's script, e.g. one that can't run in this browser.
export const EDITOR_SCRIPT_WITH = (body: string) => (route: Route) => route.fulfill({
  contentType: 'application/javascript',
  headers: { 'Access-Control-Allow-Origin': '*' },
  body
});

// A fake Pathways (iD) global (services/pathways.ts). `#onLoaded` builds a
// coreContext via the fluent `window.iD` API; `init` wires the connection and
// calls `init()`; `#patchEditor` reads `connection().oauthClient.xhr`. For a
// project task, the manager listens to the history and uploader, sets the
// default changeset hashtags (window.__fakePathwaysContext.defaultChangesetHashtags())
// and the background (its source on window.__pathwaysBackground).
export const PATHWAYS_SCRIPT = (route: Route) => route.fulfill({
  contentType: 'application/javascript',
  headers: { 'Access-Control-Allow-Origin': '*' }, // the app loads editor scripts with CORS
  body: `
    (function () {
      var node = null;
      var conn = {
        apiConnections: function () { return conn; },
        switch: function () { return conn; },
        oauthClient: { xhr: function () {} },
        userDetails: function () {}
      };
      var ctx = {
        embed: function () { return ctx; },
        containerNode: function (n) { if (n) { node = n; return ctx; } return node; },
        assetPath: function () { return ctx; },
        setsDocumentTitle: function () { return ctx; },
        connection: function () { return conn; },
        init: function () {
          node.innerHTML =
            '<div class="fake-editor" role="application" aria-label="Pathways editor">Pathways editor</div>';
        },
        reset: function () {},
        history: function () { return history; },
        uploader: function () { return uploader; },
        background: function () { return background; },
        defaultChangesetHashtags: function (value) {
          if (!arguments.length) return hashtags;
          hashtags = value;
          return ctx;
        }
      };
      var hashtags;
      var history = { on: ${RECORD_LISTENER('history')}, changes: ${FAKE_CHANGES} };
      var uploader = { on: ${RECORD_LISTENER('uploader')} };
      var background = { baseLayerSource: function (source) { window.__pathwaysBackground = source; return background; } };
      var prefs = {};
      window.iD = {
        coreContext: function () { window.__fakePathwaysContext = ctx; return ctx; },
        prefs: function (key, value) {
          if (arguments.length < 2) return key in prefs ? prefs[key] : null;
          prefs[key] = value;
        },
        rendererBackgroundSource: function (data) { return Object.assign({ fakeSource: true }, data); }
      };
    })();
  `
});

// Stub all three editors' assets so any code path is inert and never 500s. The
// workspace edit page also checks the user can see the workspace, so it is
// answered too: one of the canned workspaces, or the first with the asked-for id.
export async function stubAllEditors(page: Page) {
  await page.route(/\/workspaces\/(\d+)$/, (route) => {
    const id = Number(new URL(route.request().url()).pathname.split('/').pop());
    return route.fulfill({ json: myWorkspaces.find(w => w.id === id) ?? { ...aWorkspace, id } });
  });
  await page.route('**/rapid/rapid.css', CSS);
  await page.route('**/rapid/rapid.js', RAPID2_SCRIPT);
  await page.route('**/rapid3/css/rapid.css', CSS);
  await page.route('**/rapid3/js/rapid-dev.min.js', RAPID3_SCRIPT);
  await page.route('**/pathways/iD.css', CSS);
  await page.route('**/pathways/iD.js', PATHWAYS_SCRIPT);
  // An empty workspace by default: the editor keeps its own starting location.
  await page.route(/\/workspaces\/\d+\/bbox/, route => route.fulfill({ status: 204 }));
}
