// Opens our edit page with an editor build that is deployed now (Rapid 2 or
// Rapid 3, from the dev, stage or prod storage), on a stubbed workspace. The
// editors are deployed apart from this repo, so these tests check that what
// our code relies on in them is still there. See playwright.integrations.config.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import { seedAuthenticatedSession } from '../e2e/fixtures';
import { aWorkspace, projectGroups } from '../mocks/fixtures';

export { expect };

export type EditorEnv = 'dev' | 'stage' | 'prod';

/** Where the deployed editor builds are, by environment. */
export const EDITOR_BUILDS = 'https://wsrapid.blob.core.windows.net/editor';

/** Each Playwright project sets editorEnv to the environment whose builds it checks. */
export const test = base.extend<{ editorEnv: EditorEnv }>({
  editorEnv: ['dev', { option: true }]
});

// A GTFS Pathways station at Westlake, Seattle. Two outlined levels, Street (L0)
// and Concourse (L-1), plus L1, which has a stop but no outline yet. A
// platform and an entrance on Street, a generic node on Concourse, stairs
// from the platform down to the generic node, and a walkway from the entrance
// to the platform. Also an entrance 2 km east, in the workspace but far
// outside the view, which only loading the whole workspace brings in.
const LAT = 47.6115;
const LON = -122.3370;
const D = 0.0004;
const FAR = 0.03;
type Element = Record<string, unknown>;
const meta = { version: 1, changeset: 1, timestamp: '2026-11-01T00:00:00Z', user: 'tester', uid: 1 };
const node = (id: number, lat: number, lon: number, tags: Record<string, string> = {}): Element =>
  ({ type: 'node', id, lat, lon, ...meta, tags });
const way = (id: number, nodes: number[], tags: Record<string, string>): Element =>
  ({ type: 'way', id, nodes, ...meta, tags });

export const STATION: Element[] = [
  node(1, LAT, LON, { location_type: '1', stop_id: 'STN_WL', stop_name: 'Westlake' }),
  node(2, LAT + D / 4, LON + D / 4, { location_type: '0', parent_station: 'STN_WL', level_id: 'L0', stop_id: 'PLT_A', stop_name: 'Platform A' }),
  node(3, LAT - D / 4, LON - D / 4, { location_type: '3', parent_station: 'STN_WL', level_id: 'L-1', stop_id: 'GN_1' }),
  node(4, LAT + D / 2, LON - D / 2, { location_type: '2', parent_station: 'STN_WL', level_id: 'L0', stop_id: 'ENT_1', stop_name: 'Pine St entrance' }),
  node(5, LAT - D / 2, LON + D / 2, { location_type: '0', parent_station: 'STN_WL', level_id: 'L1', stop_id: 'PLT_B', stop_name: 'Platform B' }),
  node(6, LAT, LON + FAR, { location_type: '2', stop_id: 'ENT_FAR', stop_name: 'Far entrance' }),
  node(11, LAT - D, LON - D), node(12, LAT - D, LON + D), node(13, LAT + D, LON + D), node(14, LAT + D, LON - D),
  node(21, LAT - D, LON - D * 0.9), node(22, LAT - D, LON + D * 0.9), node(23, LAT + D * 0.9, LON + D * 0.9), node(24, LAT + D * 0.9, LON - D * 0.9),
  way(101, [11, 12, 13, 14, 11], { area: 'yes', level_id: 'L0', level_index: '0', level_name: 'Street' }),
  way(102, [21, 22, 23, 24, 21], { area: 'yes', level_id: 'L-1', level_index: '-1', level_name: 'Concourse' }),
  way(201, [2, 3], { pathway_mode: '2', is_bidirectional: '1', pathway_id: 'PW_1' }),
  way(202, [4, 2], { pathway_mode: '1', is_bidirectional: '1', pathway_id: 'PW_2' })
];

// A sidewalk for OSW workspaces.
export const SIDEWALK: Element[] = [
  node(31, LAT, LON - D), node(32, LAT, LON + D),
  way(301, [31, 32], { highway: 'footway', footway: 'sidewalk' })
];

const BBOX = { min_lat: LAT - D, min_lon: LON - D, max_lat: LAT + D, max_lon: LON + FAR + D };

/**
 * What the OSM API's map call returns for `bbox` (minLon,minLat,maxLon,maxLat):
 * the nodes in it, the ways with a node in it, and those ways' other nodes.
 */
function inBbox(elements: Element[], bbox: string | null): Element[] {
  const [minLon, minLat, maxLon, maxLat] = (bbox ?? '').split(',').map(Number);
  const inside = (e: Element) => e.type === 'node'
    && (e.lon as number) >= minLon! && (e.lon as number) <= maxLon!
    && (e.lat as number) >= minLat! && (e.lat as number) <= maxLat!;
  const ids = new Set(elements.filter(inside).map(e => e.id));
  const ways = elements.filter(e => e.type === 'way' && (e.nodes as number[]).some(id => ids.has(id)));
  for (const w of ways) (w.nodes as number[]).forEach(id => ids.add(id));
  return elements.filter(e => (e.type === 'node' && ids.has(e.id as number)) || ways.includes(e));
}

const CAPABILITIES_XML = '<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"><api>'
  + '<version minimum="0.6" maximum="0.6"/><area maximum="0.25"/><tracepoints per_page="5000"/>'
  + '<waynodes maximum="2000"/><changesets maximum_elements="10000"/><timeout seconds="300"/>'
  + '<status database="online" api="online" gpx="online"/></api><policy><imagery></imagery></policy></osm>';
const CAPABILITIES_JSON = {
  version: '0.6',
  api: {
    version: { minimum: '0.6', maximum: '0.6' }, area: { maximum: 0.25 }, tracepoints: { per_page: 5000 },
    waynodes: { maximum: 2000 }, changesets: { maximum_elements: 10000 }, timeout: { seconds: 300 },
    status: { database: 'online', api: 'online', gpx: 'online' }
  },
  policy: { imagery: { blacklist: [] } }
};

/**
 * What util/rapid-background.ts, which picks the background imagery for both
 * Rapid 2 and Rapid 3, reads from the editor's context. A path with "|" needs
 * only one of its alternatives.
 */
export const BACKGROUND_PATHS = [
  'systems.imagery._whichPolygon|systems.imagery._imageryIndex.query', 'systems.imagery._baseLayer',
  'systems.imagery.visibleSources', 'systems.imagery.getSourceByID', 'systems.imagery.baseLayerSource',
  'systems.imagery.setSourceByID', 'systems.settings.set|systems.storage', 'viewport.centerLoc'
];

/** The map view the tests open at: the whole station, close up. */
export const STATION_VIEW = `#map=20.30/${LAT}/${LON}`;

export interface EditorSession {
  /**
   * Uncaught errors in the page, each with the top of its stack, and the
   * validator failures Rapid catches and logs.
   */
  errors: string[];
  /** The editor's requests for the workspace's map data. */
  mapRequests: Request[];
  /** Workspace API calls the stubs below don't answer (answered 404). */
  unhandled: string[];
}

/**
 * Opens workspace 1 (a `datatype` workspace holding `elements`) in `editor`,
 * loading that editor from the `env` storage. Resolves once the page is
 * navigated; the caller waits for the editor.
 */
export async function openEditor(page: Page, opts: {
  editor: 'rapid2' | 'rapid3';
  env: EditorEnv;
  datatype: 'osw' | 'pathways';
  elements: Element[];
  hash?: string;
}): Promise<EditorSession> {
  const session: EditorSession = { errors: [], mapRequests: [], unhandled: [] };
  page.on('pageerror', (e) => {
    // Our session seeding (seedAuthenticatedSession) runs in every frame, and
    // can't use localStorage in a sandboxed one.
    if (e.name === 'SecurityError' && /localStorage.*sandboxed/.test(e.message)) return;
    session.errors.push(`${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').slice(1, 5).join('\n')}`);
  });
  // Rapid catches a validator that throws, logs it and carries on, so it never
  // reaches 'pageerror'.
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /validator '[^']*' failed/.test(msg.text())) {
      session.errors.push(msg.text().split('\n').slice(0, 3).join('\n'));
    }
  });

  await seedAuthenticatedSession(page);
  if (opts.editor === 'rapid2') {
    // Our Rapid 3 manager puts its context on window.rapidContext; for Rapid 2,
    // catch the one our page embeds. The script's load event reaches this
    // capturing listener before our page's own handler creates the context.
    await page.addInitScript(() => {
      document.addEventListener('load', () => {
        const proto = (window as any).Rapid?.Context?.prototype;
        if (!proto?.embed || proto.__integrationTest) return;
        proto.__integrationTest = true;
        const embed = proto.embed;
        proto.embed = function (this: unknown, ...args: unknown[]) {
          (window as any).rapidContext ??= this;
          return embed.apply(this, args);
        };
      }, true);
    });
  }
  // Registered first, so it only answers what nothing below does.
  await page.route('http://api.test/**', (route) => {
    session.unhandled.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({ status: 404, json: { detail: 'not stubbed' } });
  });

  // The editor build, from the environment's storage (the page loads it from
  // VITE_RAPID_URL / VITE_RAPID3_URL, which point here).
  const builds = { rapid2: 'rapid', rapid3: 'rapid3' } as const;
  const from = `http://api.test/${builds[opts.editor]}/`;
  const to = `${EDITOR_BUILDS}/${opts.env}/${opts.editor}/`;
  await page.route(`${from}**`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(from, to) });
    return route.fulfill({ response });
  });

  await page.route('**/tdei-user/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route(/api\.test\/workspaces\/1$/, route => route.fulfill({ json: { ...aWorkspace, id: 1, type: opts.datatype } }));
  await page.route(/api\.test\/workspaces\/1\/bbox/, route => route.fulfill({ json: BBOX }));
  await page.route(/api\.test\/osm\/api\/(0\.6\/)?capabilities/, route => (route.request().url().includes('.json')
    ? route.fulfill({ json: CAPABILITIES_JSON })
    : route.fulfill({ body: CAPABILITIES_XML, contentType: 'text/xml' })));
  await page.route(/api\.test\/osm\/api\/0\.6\/map/, (route) => {
    session.mapRequests.push(route.request());
    const bbox = new URL(route.request().url()).searchParams.get('bbox');
    // Like the OSM API, with the requested bounds ahead of the elements.
    const [minlon, minlat, maxlon, maxlat] = (bbox ?? '').split(',').map(Number);
    return route.fulfill({ json: {
      version: '0.6', generator: 'integration test',
      bounds: { minlat, minlon, maxlat, maxlon },
      elements: inBbox(opts.elements, bbox)
    } });
  });
  await page.route(/api\.test\/osm\/api\/0\.6\/changesets/, route => route.fulfill({ json: { version: '0.6', changesets: [] } }));
  await page.route(/api\.test\/osm\/api\/0\.6\/user\/preferences/, route => route.fulfill({ json: { version: '0.6', preferences: {} } }));

  const query = opts.editor === 'rapid3' ? `datatype=${opts.datatype}&editor=rapid3` : `datatype=${opts.datatype}`;
  await page.goto(`/workspace/1/edit?${query}${opts.hash ?? STATION_VIEW}`);
  return session;
}

/** Waits for the editor to start: its loading cover gone, without an error. */
export async function waitForEditor(page: Page) {
  const cover = page.locator('.edit-page .editor-loading');
  // Once the page is up, its spinner gives way to the editor or to an error.
  await page.waitForFunction(() => document.querySelector('.edit-page')
    && !document.querySelector('.edit-page .editor-loading-spinner'), null, { timeout: 120_000 });
  await expect(cover.getByRole('alert'), 'the editor failed to start').toHaveCount(0);
  await expect(cover).toHaveCount(0);
}

/**
 * The paths in `paths` (dotted, from `root`: a global like `Rapid`, or
 * `context` for the editor's context) that are missing, i.e. undefined. A
 * path like "a.b|a.c" is there if either alternative is.
 */
export async function missingPaths(page: Page, root: 'Rapid' | 'context', paths: string[]): Promise<string[]> {
  return page.evaluate(({ root, paths }) => {
    const w = window as unknown as Record<string, unknown>;
    const start = root === 'context' ? w.rapidContext : w.Rapid;
    const has = (path: string) => path.split('.').reduce<unknown>(
      (value, key) => (value as Record<string, unknown> | undefined)?.[key], start) !== undefined;
    return paths.filter(path => !path.split('|').some(has));
  }, { root, paths });
}

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The names our code reads from Rapid's global (`Rapid.X`) in `files`, from the repo root. */
export function rapidNamesUsedIn(files: string[]): string[] {
  const names = new Set<string>();
  for (const file of files) {
    for (const match of readFileSync(ROOT + file, 'utf8').matchAll(/\bRapid\??\.([A-Za-z_$][\w$]*)/g)) {
      names.add(match[1]!);
    }
  }
  return [...names].sort();
}

/**
 * Notes in the report the workspace API calls nothing here answered (a new
 * call from Rapid that our backend may need to support), then stops routing
 * (the build proxy may still be fetching) before the page closes.
 */
export async function closeEditor(page: Page, session: EditorSession) {
  if (session.unhandled.length) {
    test.info().annotations.push({ type: 'Unanswered API calls', description: [...new Set(session.unhandled)].join('\n') });
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}
