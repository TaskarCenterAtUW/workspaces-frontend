// Test outline (PathwaysEditorManager) → generated in test/unit/services/pathways-editor.test.ts
// @test unit: load() adds <link rel="stylesheet" type="text/css" href="<base>iD.css"> to the head and an async, crossorigin="anonymous" <script src="<base>iD.js"> to the body (<base> = the base URL), only once: a later call adds nothing, whether the script is still loading or has loaded
// @test unit: when the script loads, one iD context is created (iD.coreContext()) and embedded (embed(true)) with the manager's container node and <base> as its asset path, without setting the document title; it becomes editorContext, and only then does loaded turn true
// @test unit: a script that fails to load logs "Failed to load Pathways editor script from:" with its URL, and loadError is "The Pathways editor script failed to load. Reload the page to try again."
// @test unit: a script that loads without defining iD logs "Pathways editor script loaded without defining iD:" with its URL, and loadError is "Pathways editor script was not loaded."; if creating or embedding the context throws, loadError is "The Pathways editor couldn't be set up. Reload the page to try again." and the same error is rethrown (left uncaught, so Sentry reports it as an issue); either way loaded stays false and editorContext stays unset
// @test unit: started is false until init() is called, and true from the call on (so a page that finds the editor loaded can tell whether any page has started it)
// @test unit: once started, each change to the editor's edit history (and each restore or reset) gives the onStateChange callback the number of unsaved edits (created + modified + deleted), and each successful upload (the uploader's resultSuccess) passes its changeset to the onUploadResult callback, without displacing the editor's own listeners; a later registration replaces the callback, and the function each returns unregisters it (unless replaced)
// @test unit: given a task's options, init and switchWorkspace make the custom imagery (as convertToRapidImagerySource makes it, built into an iD background source) the background, and make the changeset hashtags the upload form's default; switching without hashtags clears a task's default (and the upload form's saved hashtags, if still the task's), and with no task's hashtags ever given the default is left alone

import {
  BlobReader,
  BlobWriter,
  TextWriter,
  ZipReader
} from '@zip.js/zip.js';

import { parseCsv } from '~/util/csv';
import { pathwayIdGenerator, stopIdGenerator } from '~/services/gtfs-ids';
import { combineLevelOutlines, isLevelArea, isPathway, stopNodes } from '~/services/pathways-levels';
import { createEmptyGtfsDataset, createGtfsArchive } from '~/util/gtfs';
import { convertToRapidImagerySource } from '~/util/rapid-imagery';
import type { TdeiAuthStore, TdeiClient } from '~/services/tdei';
import type { ImagerySource } from '~/types/imagery';

const CHANGESET_FILE = 'changeset';

const PATHWAYS_FILES = new Set([
  'levels.txt',
  'pathways.txt',
  'stops.txt'
]);

export async function openTdeiPathwaysArchive(
  zip: Blob,
  parseObjects: boolean = true,
  filterPathways: boolean = true
) {
  const blobReader = new BlobReader(zip);
  const zipReader = new ZipReader(blobReader);
  let entries = await zipReader.getEntries();

  // if we are opening a TDEI archive then entries are zipped up,
  // otherwise the legacy Workspaces archive has everything in a single directory
  for (const x of entries) {
    if (!x.directory && !x.filename.startsWith(CHANGESET_FILE) && x.filename.endsWith('.zip')) {
      const subzipBlob = await x.getData(new BlobWriter());
      const subzipFileReader = new BlobReader(subzipBlob);
      const subzipReader = new ZipReader(subzipFileReader);
      entries = await subzipReader.getEntries();
      break;
    }
  }

  const filePromises = [];

  for (const e of entries) {
    if (e.directory) continue;
    if (!filterPathways || PATHWAYS_FILES.has(e.filename)) {
      const textWriter = new TextWriter();

      filePromises.push((async (): Promise<[string, any]> => {
        const csv = await e.getData(textWriter);

        if (parseObjects) {
          return [e.filename, await parseCsv(csv)];
        } else {
          return [e.filename, csv];
        }
      })());
    }
  }

  const map = new Map(await Promise.all(filePromises));

  return map;
}

// The stops.txt and pathways.txt columns from the GTFS reference, in spec order.
// Each is filled from the element's tag of the same name (IDs, coordinates and
// pathway endpoints are derived from the element instead).
const STOPS_COLUMNS = [
  'stop_id', 'stop_code', 'stop_name', 'tts_stop_name', 'stop_desc', 'stop_lat',
  'stop_lon', 'zone_id', 'stop_url', 'location_type', 'parent_station',
  'stop_timezone', 'wheelchair_boarding', 'level_id', 'platform_code', 'stop_access'
];
const LEVELS_COLUMNS = ['level_id', 'level_index', 'level_name'];
const PATHWAYS_COLUMNS = [
  'pathway_id', 'from_stop_id', 'to_stop_id', 'pathway_mode', 'is_bidirectional',
  'length', 'traversal_time', 'stair_count', 'max_slope', 'min_width',
  'signposted_as', 'reversed_signposted_as'
];

/** Formats one CSV field, quoting it if it contains a comma, quote or line break (RFC 4180). */
function csvField(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Builds a CSV file with the given columns, taking each row's value for each column. */
function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [columns.join(',')];
  for (const row of rows) {
    lines.push(columns.map(column => csvField(row[column])).join(','));
  }
  return lines.join('\n') + '\n';
}

// Prefixes for GTFS IDs generated from OSM element IDs, so they can't collide
// with an agency's own (often numeric) IDs and are recognizable in the feed.
export const GENERATED_STOP_ID_PREFIX = 'ws-n';
export const GENERATED_PATHWAY_ID_PREFIX = 'ws-w';
export const GENERATED_LEVEL_ID_PREFIX = 'ws-l';

/**
 * Picks a unique GTFS ID for each element, keyed by OSM element ID.
 *
 * An element keeps the ID in its `idTag` tag (as imported from GTFS) so that
 * other files in the feed, e.g. stop_times.txt, still resolve. Elements without
 * one (drawn in the editor), or whose tag duplicates an older element's (e.g.
 * copy-pasted), get the ID `generate` makes for them (unique among `used`),
 * or else `prefix` + their OSM ID. The oldest element (lowest OSM ID, so the
 * imported one rather than a later copy) keeps a duplicated ID. Generated IDs
 * also avoid `reserved` (e.g. an agency feed's IDs), which tagged IDs may match.
 */
function assignGtfsIds(
  elements: any[],
  idTag: string,
  prefix: string,
  generate?: (element: any, used: Set<string>) => string | undefined,
  reserved: Set<string> = new Set()
): Map<number, string> {
  const ids = new Map<number, string>();
  const used = new Set<string>();
  const needsId: any[] = [];

  // Tagged IDs first, so a generated ID can never take one an element already has.
  const oldestFirst = [...elements].sort((a, b) => Number(a.id) - Number(b.id));
  for (const element of oldestFirst) {
    const tagged = String(element.tags?.[idTag] ?? '').trim();
    if (tagged && !used.has(tagged)) {
      ids.set(element.id, tagged);
      used.add(tagged);
    } else {
      needsId.push(element);
    }
  }

  for (const id of reserved) used.add(id);

  for (const element of needsId) {
    let generated = generate?.(element, used) ?? `${prefix}${element.id}`;
    for (let n = 2; used.has(generated); n++) {
      generated = `${prefix}${element.id}-${n}`;
    }
    ids.set(element.id, generated);
    used.add(generated);
  }

  return ids;
}

/** A level's outlines disagree, so levels.txt can't be written without losing data. */
export class LevelOutlinesConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LevelOutlinesConflictError';
  }
}

/**
 * Builds levels.txt from the level areas drawn in the workspace, on top of the
 * dataset's original levels.txt (if any). Original levels are kept, since stops
 * may still reference them, unless a drawn level has the same level_id. Returns
 * undefined when there are no levels at all.
 */
async function buildLevelsCsv(levelAreas: any[], originalCsv?: string): Promise<string | undefined> {
  const rows = new Map<string, Record<string, unknown>>();

  if (originalCsv?.trim()) {
    for (const row of await parseCsv(originalCsv) as Record<string, string>[]) {
      const levelId = row.level_id?.trim();
      if (levelId) rows.set(levelId, row);
    }
  }

  // Areas sharing a level_id are the same level.
  const levelIds = new Map<string, any[]>();
  for (const area of levelAreas) {
    const levelId = String(area.tags.level_id ?? '').trim();
    if (levelId) levelIds.set(levelId, [...(levelIds.get(levelId) ?? []), area]);
  }
  const untagged = levelAreas.filter(area => !String(area.tags.level_id ?? '').trim());
  const generatedIds = assignGtfsIds(untagged, 'level_id', GENERATED_LEVEL_ID_PREFIX);

  const drawn: [string, any[]][] = [
    ...levelIds.entries(),
    ...untagged.map(area => [generatedIds.get(area.id)!, [area]] as [string, any[]])
  ];

  // Choosing between outlines that disagree would lose data, so that's up to the user.
  const conflicts = drawn.flatMap(([levelId, areas]) => combineLevelOutlines(areas).conflicts
    .map(({ field, values }) => `${levelId} has outlines with different ${field} (${values.join(', ')})`));
  if (conflicts.length) {
    throw new LevelOutlinesConflictError(`Can't export until these levels are fixed: ${conflicts.join('; ')}.`);
  }

  for (const [levelId, areas] of drawn) {
    // A value no outline has keeps the original's.
    const original = rows.get(levelId);
    const { level_index, level_name } = combineLevelOutlines(areas);
    rows.set(levelId, {
      level_id: levelId,
      level_index: level_index || String(original?.level_index ?? '').trim(),
      level_name: level_name || String(original?.level_name ?? '').trim()
    });
  }

  return rows.size ? toCsv(LEVELS_COLUMNS, [...rows.values()]) : undefined;
}

/**
 * The TDEI dataset a pathways workspace was made from, if it still exists:
 * its ID, and all of its GTFS files as text (not just stops, pathways and
 * levels, so an export keeps agency.txt, routes.txt, stop_times.txt, ...).
 * Both exports (Download and Export to TDEI) build on it, so they match.
 */
export async function fetchDerivedPathwaysDataset(
  tdeiClient: TdeiClient,
  tdeiRecordId: string | undefined
): Promise<{ datasetId?: string; files?: Map<string, string> }> {
  if (!tdeiRecordId || typeof await tdeiClient.getDatasetInfo(tdeiRecordId) !== 'object') {
    return {};
  }

  const zip = await tdeiClient.downloadPathwaysDataset(tdeiRecordId);
  const { dataset } = await tdeiClient.openDatasetArchive(zip);
  const files = dataset ? await openTdeiPathwaysArchive(dataset, false, false) as Map<string, string> : undefined;
  return { datasetId: tdeiRecordId, files };
}

/** Files a GTFS feed needs, besides its calendar, to pass TDEI's validation (MobilityData's validator). */
const REQUIRED_FEED_FILES = ['agency.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'stops.txt'];

/** GTFS files that aren't .txt: GTFS-Flex's locations, which stop_times.txt may refer to. */
const OTHER_FEED_FILES = new Set(['locations.geojson']);

/**
 * An agency's GTFS feed, read from its zip: each GTFS file's text (the .txt
 * files and locations.geojson), by file name. A feed zipped inside a folder
 * (e.g. "google_transit/stops.txt") reads the same.
 */
export async function openAgencyFeed(zip: Blob): Promise<Map<string, string>> {
  const files = await openTdeiPathwaysArchive(zip, false, false) as Map<string, string>;
  const feed = new Map<string, string>();
  for (const [path, content] of files) {
    const name = path.split('/').at(-1)!;
    const isGtfsFile = name.toLowerCase().endsWith('.txt') || OTHER_FEED_FILES.has(name);
    if (isGtfsFile && !feed.has(name)) feed.set(name, content);
  }
  return feed;
}

/** The files a feed lacks to pass TDEI's validation, e.g. ["trips.txt", "calendar.txt or calendar_dates.txt"]. */
export function missingFeedFiles(feed: Map<string, string>): string[] {
  const missing = REQUIRED_FEED_FILES.filter(name => !feed.has(name));
  if (!feed.has('calendar.txt') && !feed.has('calendar_dates.txt')) {
    missing.push('calendar.txt or calendar_dates.txt');
  }
  return missing;
}

type CsvRow = Record<string, unknown>;

const text = (value: unknown) => String(value ?? '').trim();

/**
 * Merges a workspace's stops and pathways into an agency's feed, for a
 * workspace that wasn't made from that feed (so the feed's other files, e.g.
 * stop_times.txt, still find the stops they use):
 * - The workspace's stops replace the agency's with the same stop_id. In the
 *   stations the workspace covers, its entrances, generic nodes and boarding
 *   areas replace all of the agency's. Every other agency stop is kept, e.g.
 *   other stations', and platforms trips stop at.
 * - The agency's pathways that touch a replaced stop, or share a pathway_id
 *   with the workspace's, are dropped; the rest are kept.
 */
export function mergeIntoAgencyFeed(
  agencyStops: CsvRow[],
  agencyPathways: CsvRow[],
  stopRows: CsvRow[],
  pathwayRows: CsvRow[]
): { stops: CsvRow[]; pathways: CsvRow[] } {
  const agencyById = new Map(agencyStops.map(stop => [text(stop.stop_id), stop]));
  const workspaceStopIds = new Set(stopRows.map(stop => text(stop.stop_id)));

  // A stop's station: its parent_station, or for a boarding area, its platform's.
  const stationOf = (stop: CsvRow, byId: Map<string, CsvRow>) => {
    const parent = text(stop.parent_station);
    return text(stop.location_type) === '4' ? text(byId.get(parent)?.parent_station) || parent : parent;
  };
  const workspaceById = new Map(stopRows.map(stop => [text(stop.stop_id), stop]));
  const lookup = new Map([...agencyById, ...workspaceById]);
  const coveredStations = new Set(stopRows.flatMap(stop =>
    text(stop.location_type) === '1' ? [text(stop.stop_id)] : [stationOf(stop, lookup)]).filter(Boolean));

  const replaced = new Set<string>(workspaceStopIds);
  const keptStops = agencyStops.filter((stop) => {
    const id = text(stop.stop_id);
    const inCoveredStation = ['2', '3', '4'].includes(text(stop.location_type)) && coveredStations.has(stationOf(stop, agencyById));
    if (workspaceStopIds.has(id) || inCoveredStation) {
      replaced.add(id);
      return false;
    }
    return true;
  });

  const workspacePathwayIds = new Set(pathwayRows.map(pathway => text(pathway.pathway_id)));
  const keptPathways = agencyPathways.filter(pathway => !workspacePathwayIds.has(text(pathway.pathway_id))
    && !replaced.has(text(pathway.from_stop_id)) && !replaced.has(text(pathway.to_stop_id)));

  return { stops: [...keptStops, ...stopRows], pathways: [...keptPathways, ...pathwayRows] };
}

/**
 * The workspace as a GTFS Pathways archive, built on `gtfsFiles`: the dataset
 * it was made from (its stops and pathways replaced by the workspace's), or,
 * with `mergeWithFeed`, an agency feed it wasn't made from (see
 * `mergeIntoAgencyFeed`). Without either, placeholder files fill in the rest of
 * the feed (fine for a Download, not for TDEI).
 */
export async function buildPathwaysCsvArchive(
  elements: any[],
  gtfsFiles?: Map<string, string>,
  { mergeWithFeed = false }: { mergeWithFeed?: boolean } = {}
): Promise<Blob> {
  if (!gtfsFiles) {
    gtfsFiles = createEmptyGtfsDataset();
  }

  // A GTFS pathway runs between two stops and has no geometry of its own, so only
  // a way's first and last nodes are its endpoints. Untagged nodes that only
  // shape a line or a level box aren't stops. Level boxes aren't pathways.
  const ways = elements.filter(isPathway);
  const stops = stopNodes(elements);

  // An agency feed's own stops and pathways, which the workspace's are merged into.
  const feedRows = async (name: string) => (mergeWithFeed && gtfsFiles!.get(name)?.trim()
    ? await parseCsv(gtfsFiles!.get(name)!) as CsvRow[]
    : []);
  const agencyStops = await feedRows('stops.txt');
  const agencyPathways = await feedRows('pathways.txt');

  // Stops and pathways in a station follow the workspace's ID pattern (see
  // gtfs-ids.ts); ones outside any station get ws-n<id> / ws-w<id>. Generated
  // IDs avoid the agency's, so a new feature can't replace an agency stop by
  // accident (a tagged ID still replaces its stop on purpose).
  const stopIds = assignGtfsIds(stops, 'stop_id', GENERATED_STOP_ID_PREFIX, stopIdGenerator(elements),
    new Set(agencyStops.map(stop => text(stop.stop_id))));
  const pathwayIds = assignGtfsIds(ways, 'pathway_id', GENERATED_PATHWAY_ID_PREFIX, pathwayIdGenerator(elements),
    new Set(agencyPathways.map(pathway => text(pathway.pathway_id))));

  const stopRows = stops.map(element => ({
    ...element.tags,
    stop_id: stopIds.get(element.id)!,
    stop_lat: element.lat,
    stop_lon: element.lon
  }));
  const pathwayRows = ways.map(element => ({
    ...element.tags,
    pathway_id: pathwayIds.get(element.id)!,
    from_stop_id: stopIds.get(element.nodes[0]) ?? '',
    to_stop_id: stopIds.get(element.nodes.at(-1)) ?? ''
  }));

  let stopsOut: CsvRow[] = stopRows;
  let pathwaysOut: CsvRow[] = pathwayRows;
  if (mergeWithFeed) {
    ({ stops: stopsOut, pathways: pathwaysOut } = mergeIntoAgencyFeed(agencyStops, agencyPathways, stopRows, pathwayRows));
  }

  const stopsCsv = toCsv(STOPS_COLUMNS, stopsOut);
  const pathwaysCsv = toCsv(PATHWAYS_COLUMNS, pathwaysOut);

  gtfsFiles.set('pathways.txt', pathwaysCsv);
  gtfsFiles.set('stops.txt', stopsCsv);

  const levelsCsv = await buildLevelsCsv(elements.filter(isLevelArea), gtfsFiles.get('levels.txt'));
  if (levelsCsv) {
    gtfsFiles.set('levels.txt', levelsCsv);
  }

  return await createGtfsArchive(gtfsFiles);
}

/** What a project task's editor gives the Pathways editor (see `init` and `switchWorkspace`). */
export interface PathwaysTaskOptions {
  /** The project's own imagery, made the background. */
  customImagery?: ImagerySource | null;

  /** The task's changeset hashtags (e.g. "#tm-18-3"), the upload form's default. */
  changesetHashtags?: string;
}

export class PathwaysEditorManager {
  #baseUrl: string;
  #osmUrl: string;
  #tdeiAuth: TdeiAuthStore;
  /** Whether {@link load} has added the script and stylesheet, which it does once. */
  #loadStarted = false;
  #stateCallback: ((pendingEdits: number) => void) | null = null;
  #uploadCallback: ((changeset: unknown) => void) | null = null;
  /** The current task's changeset hashtags (see #setTaskHashtags). */
  #taskHashtags: string | undefined;

  /** Reactive flag indicating whether the editor script has loaded and is ready. */
  loaded: ReturnType<typeof ref<boolean>>;

  /**
   * Whether {@link init} has been called, so the editor has started. The script can finish
   * loading after the page that added it was left, before the next page waits for it; then no
   * page has started the editor, and the page that finds it {@link loaded} has to.
   */
  started = false;

  /** Why the editor can't start, when its script couldn't load or set it up (for the edit page to show); undefined otherwise. */
  loadError = ref<string>();

  /** The DOM element that the editor mounts into. */
  containerNode: HTMLDivElement;

  /** The iD editor context instance, available after loading completes. */
  editorContext: any;

  constructor(baseUrl: string, osmUrl: string, tdeiAuth: TdeiAuthStore) {
    this.#baseUrl = baseUrl;
    this.#osmUrl = osmUrl.replace(/\/+$/, '');
    this.#tdeiAuth = tdeiAuth;

    this.loaded = ref(false);
    this.containerNode = document.createElement('div');
    this.editorContext = null;
  }

  /**
   * Calls `callback` with the number of unsaved edits each time the editor's
   * edit history changes, until the returned function is called or another
   * callback replaces it.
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
   * Adds the editor's script and stylesheet to the document, once: later calls
   * do nothing, including while the script is still loading (a second copy
   * would replace the context that `init` is starting), so a returning page
   * waits on the same load. If the script fails to load, the failure is logged
   * and {@link loadError} says so, as it does when the editor can't be set up
   * from it.
   */
  load() {
    if (this.#loadStarted) {
      return;
    }
    this.#loadStarted = true;

    const style = document.createElement('link');
    style.setAttribute('href', this.#baseUrl + 'iD.css');
    style.setAttribute('type', 'text/css');
    style.setAttribute('rel', 'stylesheet');
    document.head.appendChild(style);

    const script = document.createElement('script');
    script.src = this.#baseUrl + 'iD.js';
    // Loaded with CORS so the editor's errors reach Sentry with their details (wsrapid serves `Access-Control-Allow-Origin: *`)
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => this.#onLoaded(script.src);
    script.onerror = (e) => {
      console.error('Failed to load Pathways editor script from:', script.src, e);
      this.loadError.value = 'The Pathways editor script failed to load. Reload the page to try again.';
    };
    document.body.appendChild(script);
  }

  /**
   * Starts the editor for a workspace.
   *
   * @param options - A project task's imagery and changeset hashtags.
   */
  init(workspaceId: number, options: PathwaysTaskOptions = {}) {
    this.started = true;
    const osmConnection = { url: this.#osmUrl, apiUrl: this.#osmUrl };

    this.editorContext.workspaceId = workspaceId;
    this.editorContext.connection().apiConnections([osmConnection]);
    this.editorContext.init();
    this.editorContext.connection().switch(osmConnection);
    this.#patchEditor();
    this.#bindEditorEvents();
    this.#applyTaskOptions(options);

    return Promise.resolve();
  }

  /**
   * Switches the started editor to another workspace.
   *
   * @param options - A project task's imagery and changeset hashtags.
   */
  switchWorkspace(workspaceId: number, options: PathwaysTaskOptions = {}) {
    this.editorContext.workspaceId = workspaceId;

    // Induce the editor to re-read the configuration from the URL hash:
    window.dispatchEvent(new HashChangeEvent('hashchange', {
      newURL: window.location.href,
      oldURL: window.location.href
    }));

    this.editorContext.reset();
    this.#applyTaskOptions(options);

    return Promise.resolve();
  }

  /**
   * Reports unsaved edits and uploads to the page's callbacks. The listeners are
   * namespaced so they don't replace the editor's own (d3 events keep one
   * listener per name).
   */
  #bindEditorEvents() {
    const history = this.editorContext.history();
    const reportEdits = () => {
      if (!this.#stateCallback) {
        return;
      }
      const { created, modified, deleted } = history.changes();
      this.#stateCallback(created.length + modified.length + deleted.length);
    };
    history.on('change.workspaces', reportEdits);
    history.on('restore.workspaces', reportEdits);
    history.on('reset.workspaces', reportEdits);

    this.editorContext.uploader().on('resultSuccess.workspaces', (changeset: unknown) => {
      this.#uploadCallback?.(changeset);
    });
  }

  #applyTaskOptions({ customImagery = null, changesetHashtags }: PathwaysTaskOptions) {
    this.#setTaskHashtags(changesetHashtags);
    this.#useCustomImagery(customImagery);
  }

  /**
   * Makes a task's hashtags the upload form's default. Without them, clears a
   * task's default, and the form's saved hashtags if they're still the task's,
   * so later uploads outside the task don't carry them; with no task's ever
   * given, the default is left alone.
   */
  #setTaskHashtags(hashtags?: string) {
    if (hashtags || this.#taskHashtags) {
      const prefs = window.iD.prefs;
      if (this.#taskHashtags && prefs('hashtags') === this.#taskHashtags) {
        prefs('hashtags', null);
      }
      this.editorContext.defaultChangesetHashtags(hashtags);
    }
    this.#taskHashtags = hashtags;
  }

  /** Makes a project's imagery the background. */
  #useCustomImagery(customImagery: ImagerySource | null) {
    const source = convertToRapidImagerySource(customImagery);
    if (source) {
      this.editorContext.background().baseLayerSource(window.iD.rendererBackgroundSource(source));
    }
  }

  /**
   * Script onload handler: creates and embeds the editor's iD context, then
   * sets {@link loaded}. If the script at `src` didn't define `iD`, logs that
   * and sets {@link loadError} instead; if setting the editor up throws, sets
   * {@link loadError} and rethrows. Either way the page says so rather than
   * waiting for the editor forever.
   */
  #onLoaded(src: string) {
    if (!window.iD) {
      console.error('Pathways editor script loaded without defining iD:', src);
      this.loadError.value = 'Pathways editor script was not loaded.';
      return;
    }

    let context;
    try {
      context = window.iD.coreContext();
      context.embed(true);
      context.containerNode(this.containerNode);
      context.assetPath(this.#baseUrl);
      context.setsDocumentTitle(false);
    }
    catch (err) {
      this.loadError.value = 'The Pathways editor couldn\'t be set up. Reload the page to try again.';
      // Left uncaught so it reaches Sentry as an issue, with the editor's details
      // (a console.error would only reach its logs).
      throw err;
    }

    this.editorContext = context;
    console.info('Pathways editor loaded', window.iD);
    // Tell the page the editor is loaded only after its context is ready.
    this.loaded.value = true;
  }

  #patchEditor() {
    const pathwaysOsmService = this.editorContext.connection();
    const pathwaysOsmClient = pathwaysOsmService.oauthClient;

    pathwaysOsmClient.xhr = this.#wrapXhr(pathwaysOsmClient.xhr);
    pathwaysOsmClient.authenticated = () => this.#tdeiAuth.ok;

    // Don't bother to fetch user details when uploading changesets:
    pathwaysOsmService.userDetails = (callback: (err: string) => void) => {
      callback('dummy error')
    };
  }

  #wrapXhr(innerXhr: (options: any, callback: any) => any) {
    return (options: any, callback: any) => {
      if (!options.headers) {
        options.headers = {};
      }

      const tokenHeader = 'Bearer ' + this.#tdeiAuth.accessToken;

      if (options.headers instanceof Headers) {
        options.headers.set('X-Workspace', this.editorContext.workspaceId);
        options.headers.set('Authorization', tokenHeader);
      } else if (options.headers instanceof Array) {
        options.headers.push(['X-Workspace', this.editorContext.workspaceId]);
        options.headers.push('Authorization', tokenHeader);
      } else {
        options.headers['X-Workspace'] = this.editorContext.workspaceId;

        // Don't let osm-auth overwrite our auth header:
        Object.defineProperty(options.headers, 'Authorization', {
          value: tokenHeader,
          writable: false,
          enumerable: true
        });
      }

      return innerXhr(options, callback);
    };
  }
}
