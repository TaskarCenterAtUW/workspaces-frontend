// @vitest-environment nuxt

import { createExpression, featureFilter, isExpression } from '@maplibre/maplibre-gl-style-spec';
import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { LngLatBounds } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectMap from '~/components/workspace-project-details/ProjectMap.vue';

import type { FilterSpecification } from '@maplibre/maplibre-gl-style-spec';
import type { Geometry, MultiPolygon, Polygon, Position } from 'geojson';
import type {
  ProjectWizardGeneratedTaskFeature,
  ProjectWizardGeneratedTaskFeatureCollection,
  ProjectWizardTaskPreviewFeatureCollection
} from '~/types/project-wizard';
import type { WorkspaceProjectAoiFeature, WorkspaceProjectTaskListItem } from '~/types/projects';

const mocks = vi.hoisted(() => ({ createMaplibreMap: vi.fn() }));

// maplibre-gl needs WebGL: the map is a fake whose creation and loading each test controls.
vi.mock('~/util/map-style', () => ({ createMaplibreMap: mocks.createMaplibreMap }));
vi.mock('~/services/index', () => ({}));

type Bounds = [[number, number], [number, number]];
type Listener = (event: Record<string, unknown>) => void;
type GeometryType = 'Polygon' | 'LineString';

interface FakeSource {
  spec: { type: string; data: unknown };
  setData: ReturnType<typeof vi.fn>;
}

interface FakeLayer {
  id: string;
  type: string;
  source: string;
  filter?: FilterSpecification;
  paint: Record<string, unknown>;
}

const SOURCES = {
  aoi: 'project-detail-aoi',
  aoiOutline: 'project-detail-aoi-outline',
  tasks: 'project-detail-tasks',
  grid: 'project-detail-task-grid'
};

const LAYERS = {
  aoiFill: 'project-detail-aoi-fill',
  gridFill: 'project-detail-task-grid-fill',
  gridLine: 'project-detail-task-grid-line',
  taskFill: 'project-detail-task-fill',
  taskLine: 'project-detail-task-line',
  aoiLine: 'project-detail-aoi-line',
  smallTaskLine: 'project-detail-small-task-grid-line'
};

class FakeMap {
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly #layerListeners = new Map<string, Listener[]>();
  readonly sources = new Map<string, FakeSource>();
  readonly layers: FakeLayer[] = [];
  readonly container = { clientWidth: 800, clientHeight: 600 };
  readonly canvas = { style: { cursor: '' } };
  /** What is in view, as getBounds() reports it: the whole world unless a test narrows it. */
  view: Bounds = [[-180, -85], [180, 85]];
  /** Where markers go: inside the element the map was created in, as with maplibre. */
  readonly markerPane = document.createElement('div');

  readonly addSource = vi.fn((id: string, spec: FakeSource['spec']) => {
    this.sources.set(id, { spec, setData: vi.fn() });
  });

  readonly getSource = vi.fn((id: string) => this.sources.get(id));

  readonly addLayer = vi.fn((layer: FakeLayer) => {
    this.layers.push({ ...layer, paint: { ...layer.paint } });
  });

  readonly setPaintProperty = vi.fn((layerId: string, property: string, value: unknown) => {
    this.layer(layerId).paint[property] = value;
  });

  readonly fitBounds = vi.fn();
  readonly easeTo = vi.fn();
  readonly resize = vi.fn();
  readonly remove = vi.fn();

  constructor(element: HTMLElement) {
    element.appendChild(this.markerPane);
  }

  getContainer() {
    return this.container;
  }

  getCanvas() {
    return this.canvas;
  }

  getBounds() {
    return new LngLatBounds(this.view);
  }

  layer(id: string): FakeLayer {
    const layer = this.layers.find(item => item.id === id);
    if (!layer) {
      throw new Error(`No layer ${id}`);
    }
    return layer;
  }

  on(type: string, layerIdOrListener: string | Listener, layerListener?: Listener) {
    if (typeof layerIdOrListener === 'string') {
      const key = `${type} ${layerIdOrListener}`;
      this.#layerListeners.set(key, [...this.#layerListeners.get(key) ?? [], layerListener!]);
      return this;
    }

    if (!this.#listeners.has(type)) {
      this.#listeners.set(type, new Set());
    }
    this.#listeners.get(type)!.add(layerIdOrListener);
    return this;
  }

  once(type: string, listener: Listener) {
    const once: Listener = (event) => {
      this.off(type, once);
      listener(event);
    };
    return this.on(type, once);
  }

  off(type: string, listener: Listener) {
    this.#listeners.get(type)?.delete(listener);
    return this;
  }

  fire(type: string, event: Record<string, unknown> = {}) {
    for (const listener of [...this.#listeners.get(type) ?? []]) {
      listener({ type, ...event });
    }
  }

  /** Fires an event on a layer, as maplibre does for the pointer on one of its features. */
  fireOnLayer(layerId: string, type: string, event: Record<string, unknown> = {}) {
    for (const listener of this.#layerListeners.get(`${type} ${layerId}`) ?? []) {
      listener({ type, ...event });
    }
  }

  /** Forgets the calls so far, so a test checks only what follows. */
  clearCalls() {
    for (const spy of [this.addSource, this.addLayer, this.setPaintProperty, this.fitBounds, this.easeTo, this.resize, this.remove]) {
      spy.mockClear();
    }
    for (const source of this.sources.values()) {
      source.setData.mockClear();
    }
  }
}

let markers: FakeMarker[] = [];

class FakeMarker {
  readonly element: HTMLElement;
  readonly anchor: string | undefined;
  lngLat: unknown = null;
  removed = false;

  readonly remove = vi.fn(() => {
    this.removed = true;
    this.element.remove();
    return this;
  });

  constructor(options: { element: HTMLElement; anchor?: string }) {
    this.element = options.element;
    this.anchor = options.anchor;
    markers.push(this);
  }

  setLngLat(lngLat: unknown) {
    this.lngLat = lngLat;
    return this;
  }

  addTo(map: FakeMap) {
    map.markerPane.appendChild(this.element);
    return this;
  }
}

function liveMarkers(): FakeMarker[] {
  return markers.filter(marker => !marker.removed);
}

let resizeObservers: FakeResizeObserver[] = [];

class FakeResizeObserver {
  // A browser throws for anything but an Element, e.g. the null a template ref becomes on unmount.
  readonly observe = vi.fn((target: unknown) => {
    if (!(target instanceof Element)) {
      throw new TypeError('Failed to execute \'observe\' on \'ResizeObserver\': parameter 1 is not of type \'Element\'.');
    }
  });

  readonly disconnect = vi.fn();
  readonly unobserve = vi.fn();

  constructor(readonly callback: () => void) {
    resizeObservers.push(this);
  }
}

function resizeContainer() {
  resizeObservers.at(-1)!.callback();
}

interface HeldMap {
  element: HTMLElement;
  map: FakeMap;
  /** maplibre-gl has loaded and created the map: createMaplibreMap resolves. */
  create(): Promise<void>;
  /** createMaplibreMap rejects, as it does when the browser has no WebGL2. */
  fail(): Promise<void>;
  /** The map loads: maplibre fires 'style.load', then 'load'. */
  load(): Promise<void>;
}

let heldMaps: HeldMap[] = [];

function holdMap(element: HTMLElement): Promise<unknown> {
  const map = new FakeMap(element);
  let loaded!: () => void;
  const ready = new Promise<void>((resolve) => {
    loaded = resolve;
  });

  return new Promise((resolve, reject) => {
    heldMaps.push({
      element,
      map,
      create: async () => {
        resolve({ maplibregl: { Marker: FakeMarker }, map, ready });
        await flushPromises();
      },
      fail: async () => {
        reject(new Error('Failed to initialize WebGL'));
        await flushPromises();
      },
      load: async () => {
        map.fire('style.load');
        loaded();
        await flushPromises();
      }
    });
  });
}

interface MapProps {
  aoi: WorkspaceProjectAoiFeature | null;
  tasks: WorkspaceProjectTaskListItem[];
  taskGrid?: ProjectWizardGeneratedTaskFeatureCollection | ProjectWizardTaskPreviewFeatureCollection | null;
  selectedTaskId?: string | null;
}

const mounted: { unmount(): void }[] = [];
let errors: unknown[] = [];

async function mountMap(props: Partial<MapProps> = {}) {
  const wrapper = await mountSuspended(ProjectMap, {
    props: { aoi: null, tasks: [], ...props },
    attachTo: document.body,
    global: {
      config: {
        errorHandler: (error: unknown) => {
          errors.push(error);
        }
      }
    }
  });
  mounted.push(wrapper);
  return wrapper;
}

type MapWrapper = Awaited<ReturnType<typeof mountMap>>;

function unmount(wrapper: MapWrapper) {
  mounted.splice(mounted.indexOf(wrapper), 1);
  wrapper.unmount();
}

/** Loads the map, past the re-sync 300 ms after it loads. */
async function loadPastResync(held: HeldMap) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await held.load();
    await vi.advanceTimersByTimeAsync(300);
  }
  finally {
    vi.useRealTimers();
  }
}

async function mountLoadedMap(props: Partial<MapProps> = {}) {
  const wrapper = await mountMap(props);
  const held = heldMaps.at(-1)!;
  await held.create();
  await loadPastResync(held);
  return { wrapper, map: held.map };
}

function lastData(map: FakeMap, sourceId: string): any {
  return map.sources.get(sourceId)!.setData.mock.lastCall?.[0];
}

/** A paint property's value for a feature, evaluating it as maplibre would. */
function paint(layer: FakeLayer, property: string, properties: Record<string, unknown> = {}, type: GeometryType = 'Polygon'): unknown {
  const value = layer.paint[property];

  if (!isExpression(value)) {
    return value;
  }

  const expression = createExpression(value, property);

  if (expression.result !== 'success') {
    throw new Error(expression.value.map(error => error.message).join('; '));
  }

  return expression.value.evaluate({ zoom: 12 }, { type, properties });
}

/** Whether a layer draws a feature: it has no filter, or its filter passes. */
function draws(layer: FakeLayer, properties: Record<string, unknown> = {}, type: GeometryType = 'Polygon'): boolean {
  return !layer.filter || featureFilter(layer.filter, 'filter').filter({ zoom: 12 }, { type, properties });
}

function square(west: number, south: number, size = 1): Polygon {
  const east = west + size;
  const north = south + size;
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]]
  };
}

const LOCK = {
  user_id: '44444444-4444-4444-4444-444444444444',
  user_name: 'Other Mapper',
  locked_at: '2026-01-16T12:00:00.000Z',
  expires_at: '2099-01-16T16:00:00.000Z'
};

/** Task #n has id 10n and is the 1x1 square at (10n, 0), so the tasks lie in a row. */
function task(taskNumber: number, overrides: Partial<WorkspaceProjectTaskListItem> = {}): WorkspaceProjectTaskListItem {
  return {
    id: String(100 + taskNumber),
    label: `Task #${taskNumber}`,
    status: 'ready_for_mapping',
    geometry: square(taskNumber * 10, 0),
    taskNumber,
    mapperName: 'Unassigned',
    updatedAt: '15 Jan 2026',
    updatedAtIso: '2026-01-15T12:00:00Z',
    lock: null,
    locked: false,
    lastMapperId: null,
    apiStatus: 'to_map',
    ...overrides
  };
}

function lockedTask(taskNumber: number, overrides: Partial<WorkspaceProjectTaskListItem> = {}) {
  return task(taskNumber, { lock: LOCK, locked: true, ...overrides });
}

// Positions maplibre can't place, which the API's types don't allow but bad data can hold.
const NOT_A_POSITION = [null, null] as unknown as Position;
const NO_USABLE_POSITION: Polygon = { type: 'Polygon', coordinates: [[NOT_A_POSITION]] };

const AOI_OUTER: Position[] = [[0, 0], [40, 0], [40, 10], [0, 10], [0, 0]];
const AOI_HOLE: Position[] = [[1, 1], [2, 1], [2, 2], [1, 1]];
const AOI_SECOND: Position[] = [[50, 0], [60, 0], [60, 10], [50, 0]];

// As the API returns it: the backend's AOI is always a MultiPolygon.
const AOI: WorkspaceProjectAoiFeature = {
  type: 'Feature',
  properties: {},
  geometry: { type: 'MultiPolygon', coordinates: [[AOI_OUTER, AOI_HOLE], [AOI_SECOND]] }
};
const AOI_BOUNDS: Bounds = [[0, 0], [60, 10]];

const OTHER_AOI: WorkspaceProjectAoiFeature = {
  type: 'Feature',
  properties: {},
  geometry: square(70, 70, 5)
};

// A preview grid's cells and lines, plus geometry that is never fitted.
const PREVIEW_GRID = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { featureKind: 'grid-fill', approximateAreaSquareKilometers: 1 }, geometry: square(100, 100, 5) },
    { type: 'Feature', properties: { featureKind: 'grid-line', approximateAreaSquareKilometers: 0 }, geometry: { type: 'LineString', coordinates: [[100, 100], [120, 110]] } },
    { type: 'Feature', properties: { featureKind: 'grid-line', approximateAreaSquareKilometers: 0 }, geometry: { type: 'Point', coordinates: [150, 150] } }
  ]
} as ProjectWizardTaskPreviewFeatureCollection;
const PREVIEW_GRID_BOUNDS: Bounds = [[100, 100], [120, 110]];

function generatedCell(west: number, properties: Record<string, unknown>): ProjectWizardGeneratedTaskFeature {
  return { type: 'Feature', properties, geometry: square(west, 0) };
}

const GENERATED_GRID: ProjectWizardGeneratedTaskFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    generatedCell(0, { smallTask: true, smallTaskIndex: 0, smallTaskKept: false }),
    generatedCell(1, { smallTask: true, smallTaskIndex: 1, smallTaskKept: true }),
    generatedCell(2, {})
  ]
};

const FIT_OPTIONS = expect.objectContaining({ padding: { top: 64, right: 64, bottom: 64, left: 64 }, maxZoom: 14 });
const DEFAULT_VIEW = expect.objectContaining({ center: [-122.3321, 47.6062], zoom: 9 });
const ERROR_TEXT = 'The map could not be loaded.';

function shown(wrapper: MapWrapper, selector: string): boolean {
  const element = wrapper.find(selector);
  return element.exists() && (element.element as HTMLElement).style.display !== 'none';
}

function spinnerShown(wrapper: MapWrapper): boolean {
  return shown(wrapper, '.project-detail-map-notice') && wrapper.find('.project-detail-map-notice .spinner-border').exists();
}

function surfaceShown(wrapper: MapWrapper): boolean {
  return shown(wrapper, '.project-detail-map');
}

function legendShown(wrapper: MapWrapper): boolean {
  return wrapper.find('[aria-label="Task legend"]').exists();
}

function markerButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Locked task"]')];
}

beforeEach(() => {
  heldMaps = [];
  markers = [];
  resizeObservers = [];
  errors = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  mocks.createMaplibreMap.mockReset().mockImplementation(holdMap);
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(errors).toEqual([]);
});

describe('ProjectMap', () => {
  describe('on mount', () => {
    it('creates the map inside the "Project tasks map" region, centred on Seattle at zoom 9 with its controls bottom-right', async () => {
      const wrapper = await mountMap({ aoi: AOI });

      expect(mocks.createMaplibreMap).toHaveBeenCalledTimes(1);
      const [element, options] = mocks.createMaplibreMap.mock.calls[0]!;
      expect(wrapper.get('section[aria-label="Project tasks map"]').element.contains(element)).toBe(true);
      expect(options).toEqual({ center: [-122.3321, 47.6062], zoom: 9, controlPosition: 'bottom-right' });
    });

    it('adds no sources, layers or lock markers until the map has loaded', async () => {
      await mountMap({ aoi: AOI, tasks: [lockedTask(1)] });
      const held = heldMaps[0]!;
      await held.create();

      expect(held.map.addSource).not.toHaveBeenCalled();
      expect(held.map.addLayer).not.toHaveBeenCalled();
      expect(markers).toHaveLength(0);

      await held.load();

      expect(held.map.addSource).toHaveBeenCalled();
      expect(held.map.addLayer).toHaveBeenCalled();
      expect(liveMarkers()).toHaveLength(1);
    });
  });

  describe('while loading', () => {
    it('shows a spinner, not the map surface, until the map has loaded', async () => {
      const wrapper = await mountMap({ aoi: AOI });
      const held = heldMaps[0]!;

      expect(spinnerShown(wrapper)).toBe(true);
      expect(surfaceShown(wrapper)).toBe(false);

      await held.create();

      expect(spinnerShown(wrapper)).toBe(true);
      expect(surfaceShown(wrapper)).toBe(false);

      await held.load();

      expect(spinnerShown(wrapper)).toBe(false);
      expect(surfaceShown(wrapper)).toBe(true);
      expect(wrapper.text()).not.toContain(ERROR_TEXT);
    });

    it('shows "The map could not be loaded." in its place, with no legend, when the map can\'t be created', async () => {
      const wrapper = await mountMap({ aoi: AOI, tasks: [task(1)] });

      await heldMaps[0]!.fail();

      expect(wrapper.text()).toContain(ERROR_TEXT);
      expect(spinnerShown(wrapper)).toBe(false);
      expect(surfaceShown(wrapper)).toBe(false);
      expect(legendShown(wrapper)).toBe(false);
      expect(resizeObservers).toHaveLength(0);
    });

    it('shows the message, and removes the map, when it reports an error before its style has loaded', async () => {
      const wrapper = await mountMap({ aoi: AOI, tasks: [lockedTask(1)] });
      const held = heldMaps[0]!;
      await held.create();

      held.map.fire('error', { error: new Error('Failed to fetch the style') });
      await flushPromises();

      expect(wrapper.text()).toContain(ERROR_TEXT);
      expect(spinnerShown(wrapper)).toBe(false);
      expect(surfaceShown(wrapper)).toBe(false);
      expect(legendShown(wrapper)).toBe(false);
      expect(held.map.remove).toHaveBeenCalledTimes(1);
      expect(resizeObservers[0]!.disconnect).toHaveBeenCalled();
      expect(held.map.addSource).not.toHaveBeenCalled();
      expect(markers).toHaveLength(0);
    });

    it('still loads the map after an error once its style has loaded, such as a tile failing', async () => {
      const wrapper = await mountMap({ aoi: AOI });
      const held = heldMaps[0]!;
      await held.create();

      held.map.fire('style.load');
      held.map.fire('error', { error: new Error('Tile 14/2620/5718 failed') });
      await held.load();

      expect(wrapper.text()).not.toContain(ERROR_TEXT);
      expect(surfaceShown(wrapper)).toBe(true);
      expect(held.map.addSource).toHaveBeenCalled();
    });

    it('keeps the map after an error once it has loaded', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: AOI });

      map.fire('error', { error: new Error('Tile 14/2620/5718 failed') });
      await flushPromises();

      expect(wrapper.text()).not.toContain(ERROR_TEXT);
      expect(surfaceShown(wrapper)).toBe(true);
      expect(legendShown(wrapper)).toBe(true);
      expect(map.remove).not.toHaveBeenCalled();
    });
  });

  describe('the legend', () => {
    it('lists the task statuses with their swatch colours, then Locked', async () => {
      const wrapper = await mountMap({ aoi: AOI });

      const items = wrapper.get('[aria-label="Task legend"]').findAll('li');

      expect(items.map(item => item.text())).toEqual([
        'Ready for mapping',
        'Ready for validation',
        'More mapping required',
        'Completed',
        'Locked'
      ]);
      expect(items.slice(0, 4).map(item => item.get('.project-detail-map-legend-swatch').attributes('style'))).toEqual([
        'background-color: #fde9aa;',
        'background-color: #a8d8f8;',
        'background-color: #f8be90;',
        'background-color: #aae8cd;'
      ]);
    });

    it.each<[string, Partial<MapProps>]>([
      ['an AOI', { aoi: AOI }],
      ['a task', { tasks: [task(1, { geometry: undefined })] }],
      ['a task grid with features', { taskGrid: PREVIEW_GRID }]
    ])('shows when there is %s', async (_, props) => {
      const wrapper = await mountMap(props);

      expect(legendShown(wrapper)).toBe(true);
    });

    it('is hidden when there is no AOI, task or task grid feature', async () => {
      const wrapper = await mountMap({ taskGrid: { type: 'FeatureCollection', features: [] } });

      expect(legendShown(wrapper)).toBe(false);

      await wrapper.setProps({ taskGrid: null });

      expect(legendShown(wrapper)).toBe(false);
    });
  });

  describe('sources and layers', () => {
    it('adds GeoJSON sources for the AOI, its outline, the tasks and the task grid', async () => {
      const { map } = await mountLoadedMap();

      expect([...map.sources.keys()].sort()).toEqual(Object.values(SOURCES).sort());
      expect([...map.sources.values()].map(source => source.spec.type)).toEqual(['geojson', 'geojson', 'geojson', 'geojson']);
    });

    it('stacks the layers so neither the grey grid lines nor the AOI\'s dashes cover a task\'s outline', async () => {
      const { map } = await mountLoadedMap();

      expect(map.layers.map(layer => [layer.id, layer.type, layer.source])).toEqual([
        [LAYERS.aoiFill, 'fill', SOURCES.aoi],
        [LAYERS.gridFill, 'fill', SOURCES.grid],
        [LAYERS.gridLine, 'line', SOURCES.grid],
        [LAYERS.taskFill, 'fill', SOURCES.tasks],
        [LAYERS.aoiLine, 'line', SOURCES.aoiOutline],
        [LAYERS.taskLine, 'line', SOURCES.tasks],
        [LAYERS.smallTaskLine, 'line', SOURCES.grid]
      ]);
      expect(paint(map.layer(LAYERS.aoiLine), 'line-dasharray')).toEqual([2.2, 1.8]);
    });

    it('fills only the grid\'s polygons, and outlines only its smallTask cells on top', async () => {
      const { map } = await mountLoadedMap();

      expect(draws(map.layer(LAYERS.gridFill), {}, 'Polygon')).toBe(true);
      expect(draws(map.layer(LAYERS.gridFill), {}, 'LineString')).toBe(false);
      expect(draws(map.layer(LAYERS.smallTaskLine), { smallTask: true })).toBe(true);
      expect(draws(map.layer(LAYERS.smallTaskLine), { smallTask: false })).toBe(false);
      expect(draws(map.layer(LAYERS.smallTaskLine), {})).toBe(false);
    });
  });

  describe('task styling', () => {
    it.each([
      ['ready_for_mapping', '#fde9aa', '#d0b24f'],
      ['ready_for_validation', '#a8d8f8', '#5f98cc'],
      ['needs_more_mapping', '#f8be90', '#d08f57'],
      ['completed', '#aae8cd', '#69b28d'],
      [undefined, '#fde9aa', '#d0b24f'],
      ['unknown', '#fde9aa', '#d0b24f']
    ])('fills a %s task with %s at 0.45 inside a 1.5px %s outline', async (status, fill, outline) => {
      const { map } = await mountLoadedMap();
      const properties = { status, selected: false };

      expect(paint(map.layer(LAYERS.taskFill), 'fill-color', properties)).toBe(fill);
      expect(paint(map.layer(LAYERS.taskFill), 'fill-opacity', properties)).toBe(0.45);
      expect(paint(map.layer(LAYERS.taskLine), 'line-color', properties)).toBe(outline);
      expect(paint(map.layer(LAYERS.taskLine), 'line-width', properties)).toBe(1.5);
    });

    it('fills the selected task at 0.9 inside a 4.5px #2f3661 outline', async () => {
      const { map } = await mountLoadedMap();
      const properties = { status: 'completed', selected: true };

      expect(paint(map.layer(LAYERS.taskFill), 'fill-color', properties)).toBe('#aae8cd');
      expect(paint(map.layer(LAYERS.taskFill), 'fill-opacity', properties)).toBe(0.9);
      expect(paint(map.layer(LAYERS.taskLine), 'line-color', properties)).toBe('#2f3661');
      expect(paint(map.layer(LAYERS.taskLine), 'line-width', properties)).toBe(4.5);
    });
  });

  describe('grid styling', () => {
    it('draws a 2px #6f7c99 line for every grid feature', async () => {
      const { map } = await mountLoadedMap();
      const gridLine = map.layer(LAYERS.gridLine);

      for (const type of ['Polygon', 'LineString'] as const) {
        expect(draws(gridLine, {}, type)).toBe(true);
        expect(paint(gridLine, 'line-color', {}, type)).toBe('#6f7c99');
        expect(paint(gridLine, 'line-width', {}, type)).toBe(2);
      }
    });

    it.each([
      ['a smallTask cell red at 0.7 inside a 6px #d83b3b outline', { smallTask: true }, '#e05b5b', 0.7, '#d83b3b'],
      ['a kept smallTask cell green inside a #347c5b outline', { smallTask: true, smallTaskKept: true }, '#69b28d', 0.7, '#347c5b']
    ])('fills %s', async (_, properties, fill, opacity, outline) => {
      const { map } = await mountLoadedMap();

      expect(paint(map.layer(LAYERS.gridFill), 'fill-color', properties)).toBe(fill);
      expect(paint(map.layer(LAYERS.gridFill), 'fill-opacity', properties)).toBe(opacity);
      expect(draws(map.layer(LAYERS.smallTaskLine), properties)).toBe(true);
      expect(paint(map.layer(LAYERS.smallTaskLine), 'line-color', properties)).toBe(outline);
      expect(paint(map.layer(LAYERS.smallTaskLine), 'line-width', properties)).toBe(6);
    });

    it('fills other cells pale yellow at 0.4', async () => {
      const { map } = await mountLoadedMap();

      expect(paint(map.layer(LAYERS.gridFill), 'fill-color', {})).toBe('#fde9aa');
      expect(paint(map.layer(LAYERS.gridFill), 'fill-opacity', {})).toBe(0.4);
    });
  });

  describe('the AOI', () => {
    it('is sent as is, and its outline as one MultiLineString of every polygon\'s rings', async () => {
      const { map } = await mountLoadedMap({ aoi: AOI });

      expect(lastData(map, SOURCES.aoi)).toEqual(AOI);
      expect(lastData(map, SOURCES.aoiOutline)).toEqual({
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          properties: {},
          geometry: { type: 'MultiLineString', coordinates: [AOI_OUTER, AOI_HOLE, AOI_SECOND] }
        }]
      });
    });

    it('outlines a Polygon\'s rings, leaving out rings under 2 positions', async () => {
      const aoi: WorkspaceProjectAoiFeature = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [AOI_OUTER, AOI_HOLE, [[5, 5]]] }
      };

      const { map } = await mountLoadedMap({ aoi });

      expect(lastData(map, SOURCES.aoiOutline).features[0].geometry).toEqual({
        type: 'MultiLineString',
        coordinates: [AOI_OUTER, AOI_HOLE]
      });
    });

    it.each<[string, Polygon | MultiPolygon]>([
      ['a Polygon', { type: 'Polygon', coordinates: [[[5, 5]]] }],
      ['a MultiPolygon', { type: 'MultiPolygon', coordinates: [[[[5, 5]]], [[]]] }]
    ])('has no outline feature when no ring of %s has 2 positions', async (_, geometry) => {
      const { map } = await mountLoadedMap({ aoi: { type: 'Feature', properties: {}, geometry } });

      expect(lastData(map, SOURCES.aoiOutline)).toEqual({ type: 'FeatureCollection', features: [] });
    });

    it('sends an empty FeatureCollection to both sources when there is none', async () => {
      const { map } = await mountLoadedMap();

      expect(lastData(map, SOURCES.aoi)).toEqual({ type: 'FeatureCollection', features: [] });
      expect(lastData(map, SOURCES.aoiOutline)).toEqual({ type: 'FeatureCollection', features: [] });
    });

    it.each<[string, Partial<MapProps>, number]>([
      ['nothing covers it', {}, 0.3],
      ['the only task has no geometry', { tasks: [task(1, { geometry: undefined })] }, 0.3],
      ['a task with geometry is shown', { tasks: [task(1)] }, 0.08],
      ['a grid feature is shown', { taskGrid: GENERATED_GRID }, 0.08]
    ])('is filled at the right opacity when %s', async (_, props, opacity) => {
      const { map } = await mountLoadedMap({ aoi: AOI, ...props });

      expect(paint(map.layer(LAYERS.aoiFill), 'fill-opacity')).toBe(opacity);
    });

    it('is filled at 0.08 once tasks are shown, and at 0.3 again once they are gone', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: AOI });

      await wrapper.setProps({ tasks: [task(1)] });
      expect(paint(map.layer(LAYERS.aoiFill), 'fill-opacity')).toBe(0.08);

      await wrapper.setProps({ tasks: [] });
      expect(paint(map.layer(LAYERS.aoiFill), 'fill-opacity')).toBe(0.3);
    });
  });

  describe('the task and grid sources', () => {
    it('get a feature per task with geometry, carrying its id, status and selection, the selected task last', async () => {
      const tasks = [task(1, { status: 'completed' }), task(2), task(3, { geometry: undefined })];

      const { map } = await mountLoadedMap({ tasks, selectedTaskId: '101' });

      const data = lastData(map, SOURCES.tasks);
      expect(data.type).toBe('FeatureCollection');
      expect(data.features).toEqual([
        {
          type: 'Feature',
          geometry: square(20, 0),
          properties: expect.objectContaining({ id: '102', status: 'ready_for_mapping', selected: false })
        },
        {
          type: 'Feature',
          geometry: square(10, 0),
          properties: expect.objectContaining({ id: '101', status: 'completed', selected: true })
        }
      ]);
    });

    it('get the task grid, or an empty FeatureCollection when it is null', async () => {
      const { wrapper, map } = await mountLoadedMap({ taskGrid: GENERATED_GRID });

      expect(lastData(map, SOURCES.grid)).toEqual(GENERATED_GRID);

      await wrapper.setProps({ taskGrid: null });

      expect(lastData(map, SOURCES.grid)).toEqual({ type: 'FeatureCollection', features: [] });
    });
  });

  describe('fitting the view', () => {
    it('fits the tasks, with 64px padding and at most zoom 14', async () => {
      const { map } = await mountLoadedMap({ aoi: AOI, tasks: [task(1), task(3)], taskGrid: PREVIEW_GRID });

      expect(map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [31, 1]], FIT_OPTIONS);
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('fits the task grid\'s polygon and line features when there are no tasks, ignoring other geometry', async () => {
      const taskGrid = {
        type: 'FeatureCollection',
        features: [
          ...PREVIEW_GRID.features,
          { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [square(90, 105).coordinates] } },
          { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: [[[110, 95], [111, 96]]] } },
          { type: 'Feature', properties: {}, geometry: null }
        ]
      } as unknown as ProjectWizardTaskPreviewFeatureCollection;

      const { map } = await mountLoadedMap({ aoi: AOI, taskGrid });

      expect(map.fitBounds).toHaveBeenLastCalledWith([[90, 95], [120, 110]], FIT_OPTIONS);
    });

    it('fits the AOI when there are no tasks or grid', async () => {
      const { map } = await mountLoadedMap({ aoi: AOI });

      expect(map.fitBounds).toHaveBeenLastCalledWith(AOI_BOUNDS, FIT_OPTIONS);
    });

    it('skips positions that are not numbers', async () => {
      const geometry = square(10, 0);
      geometry.coordinates[0]!.splice(2, 0, NOT_A_POSITION);

      const { map } = await mountLoadedMap({ tasks: [task(1, { geometry })] });

      expect(map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [11, 1]], FIT_OPTIONS);
    });

    it('treats tasks and a grid with no usable position as absent, and fits the AOI', async () => {
      const taskGrid = {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
          { type: 'Feature', properties: {}, geometry: NO_USABLE_POSITION }
        ]
      } as unknown as ProjectWizardTaskPreviewFeatureCollection;

      const { map } = await mountLoadedMap({ aoi: AOI, tasks: [task(1, { geometry: NO_USABLE_POSITION })], taskGrid });

      expect(map.fitBounds).toHaveBeenLastCalledWith(AOI_BOUNDS, FIT_OPTIONS);
    });

    it('eases to the default centre at zoom 9 when there is nothing to fit', async () => {
      const aoi: WorkspaceProjectAoiFeature = { type: 'Feature', properties: {}, geometry: NO_USABLE_POSITION };

      const { map } = await mountLoadedMap({ aoi, tasks: [task(1, { geometry: undefined })] });

      expect(map.easeTo).toHaveBeenLastCalledWith(DEFAULT_VIEW);
      expect(map.fitBounds).not.toHaveBeenCalled();
    });
  });

  describe('when the container resizes', () => {
    it('fits nothing while the container has no size, then fits on the first resize that sizes it, and only resizes after', async () => {
      await mountMap({ tasks: [task(1)] });
      const held = heldMaps[0]!;
      held.map.container.clientWidth = 0;
      held.map.container.clientHeight = 0;
      await held.create();
      await loadPastResync(held);

      resizeContainer();
      held.map.container.clientWidth = 800;
      resizeContainer();

      expect(held.map.fitBounds).not.toHaveBeenCalled();
      expect(held.map.easeTo).not.toHaveBeenCalled();

      held.map.container.clientHeight = 600;
      resizeContainer();

      expect(held.map.fitBounds).toHaveBeenCalledTimes(1);
      expect(held.map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [11, 1]], FIT_OPTIONS);

      held.map.clearCalls();
      resizeContainer();
      resizeContainer();

      expect(held.map.resize).toHaveBeenCalledTimes(2);
      expect(held.map.fitBounds).not.toHaveBeenCalled();
    });

    it('only resizes the map after the view was eased to the default centre, with nothing to fit', async () => {
      const { map } = await mountLoadedMap();
      expect(map.easeTo).toHaveBeenLastCalledWith(DEFAULT_VIEW);
      map.clearCalls();

      resizeContainer();
      resizeContainer();

      expect(map.resize).toHaveBeenCalledTimes(2);
      expect(map.easeTo).not.toHaveBeenCalled();
      expect(map.fitBounds).not.toHaveBeenCalled();
    });

    it('does nothing before the map has loaded', async () => {
      await mountMap({ tasks: [task(1)] });
      const held = heldMaps[0]!;
      await held.create();

      resizeContainer();

      expect(held.map.resize).toHaveBeenCalledTimes(1);
      expect(held.map.fitBounds).not.toHaveBeenCalled();
    });
  });

  describe('300 ms after load', () => {
    const TASKS = [task(1), task(3)];

    /** Loads the map, holding back the refresh 300 ms later until the test advances the clock. */
    async function loadBeforeRefresh(props: Partial<MapProps>) {
      await mountMap(props);
      const held = heldMaps[0]!;
      await held.create();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await held.load();
      return held.map;
    }

    it('sends the sources and fits the view again', async () => {
      const map = await loadBeforeRefresh({ aoi: AOI, tasks: TASKS });
      map.clearCalls();

      await vi.advanceTimersByTimeAsync(300);

      for (const source of map.sources.values()) {
        expect(source.setData).toHaveBeenCalledTimes(1);
      }
      expect(map.fitBounds).toHaveBeenCalledTimes(1);
      expect(map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [31, 1]], FIT_OPTIONS);
    });

    it.each<[string, () => Event]>([
      ['dragged', () => new MouseEvent('mousedown')],
      ['scrolled', () => new WheelEvent('wheel')],
      ['pressed a key on', () => new KeyboardEvent('keydown', { key: '+' })],
      ['clicked a zoom button on', () => new MouseEvent('click')]
    ])('sends the sources but keeps the view once the user has %s the map', async (_, originalEvent) => {
      const map = await loadBeforeRefresh({ aoi: AOI, tasks: TASKS });
      map.fire('movestart', { originalEvent: originalEvent() });
      map.clearCalls();

      await vi.advanceTimersByTimeAsync(300);

      for (const source of map.sources.values()) {
        expect(source.setData).toHaveBeenCalledTimes(1);
      }
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('keeps the view the user moved to when there was nothing to fit', async () => {
      const map = await loadBeforeRefresh({});
      expect(map.easeTo).toHaveBeenLastCalledWith(DEFAULT_VIEW);
      map.fire('movestart', { originalEvent: new MouseEvent('mousedown') });
      map.clearCalls();

      await vi.advanceTimersByTimeAsync(300);

      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('fits the view again after a move of the map\'s own', async () => {
      const map = await loadBeforeRefresh({ aoi: AOI, tasks: TASKS });
      map.fire('movestart');
      map.clearCalls();

      await vi.advanceTimersByTimeAsync(300);

      expect(map.fitBounds).toHaveBeenCalledTimes(1);
      expect(map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [31, 1]], FIT_OPTIONS);
    });
  });

  describe('when the data changes', () => {
    it.each<[string, Partial<MapProps>, Partial<MapProps>, Bounds]>([
      ['a task is added', { tasks: [task(1)] }, { tasks: [task(1), task(2)] }, [[10, 0], [21, 1]]],
      ['a task is removed', { tasks: [task(1), task(2)] }, { tasks: [task(2)] }, [[20, 0], [21, 1]]],
      ['a task moves', { tasks: [task(1)] }, { tasks: [task(1, { geometry: square(50, 50) })] }, [[50, 50], [51, 51]]],
      ['the task grid changes', { taskGrid: GENERATED_GRID }, { taskGrid: PREVIEW_GRID }, PREVIEW_GRID_BOUNDS],
      ['an AOI arrives', { aoi: null }, { aoi: AOI }, AOI_BOUNDS],
      ['the AOI\'s outline changes', { aoi: AOI }, { aoi: OTHER_AOI }, [[70, 70], [75, 75]]]
    ])('updates the sources and re-fits the view when %s', async (_, before, after, bounds) => {
      const { wrapper, map } = await mountLoadedMap(before);
      map.clearCalls();

      await wrapper.setProps(after);

      expect(lastData(map, SOURCES.aoi)).toEqual(after.aoi ?? before.aoi ?? { type: 'FeatureCollection', features: [] });
      expect(lastData(map, SOURCES.grid)).toEqual(after.taskGrid ?? before.taskGrid ?? { type: 'FeatureCollection', features: [] });
      expect(lastData(map, SOURCES.tasks).features.map((feature: { geometry: Geometry }) => feature.geometry))
        .toEqual((after.tasks ?? before.tasks ?? []).map(item => item.geometry));
      expect(map.fitBounds).toHaveBeenCalledTimes(1);
      expect(map.fitBounds).toHaveBeenLastCalledWith(bounds, FIT_OPTIONS);
    });

    it('draws values that arrive before the map loads once it does', async () => {
      const wrapper = await mountMap();
      const held = heldMaps[0]!;
      await held.create();

      await wrapper.setProps({ aoi: AOI, tasks: [task(1)], taskGrid: GENERATED_GRID });
      expect(held.map.fitBounds).not.toHaveBeenCalled();

      await held.load();

      expect(lastData(held.map, SOURCES.aoi)).toEqual(AOI);
      expect(lastData(held.map, SOURCES.tasks).features).toHaveLength(1);
      expect(lastData(held.map, SOURCES.grid)).toEqual(GENERATED_GRID);
      expect(held.map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [11, 1]], FIT_OPTIONS);
    });

    it.each<[string, Partial<MapProps>, () => Partial<MapProps>]>([
      [
        'the task list is refreshed after an unlock',
        { aoi: AOI, tasks: [lockedTask(1), task(2)] },
        () => ({ tasks: [task(1), task(2)] })
      ],
      [
        'the same AOI is fetched again',
        { aoi: AOI, tasks: [task(1)] },
        () => ({ aoi: structuredClone(AOI) })
      ],
      [
        'a small task is kept',
        { taskGrid: GENERATED_GRID },
        () => ({
          taskGrid: {
            ...GENERATED_GRID,
            features: GENERATED_GRID.features.map(cell => ({ ...cell, properties: { ...cell.properties, smallTaskKept: true } }))
          }
        })
      ]
    ])('updates the sources but leaves the view where it was when %s', async (_, before, after) => {
      const { wrapper, map } = await mountLoadedMap(before);
      map.clearCalls();
      const update = after();

      await wrapper.setProps(update);

      const [sourceId, sent] = update.tasks
        ? [SOURCES.tasks, expect.objectContaining({ features: expect.any(Array) })]
        : update.aoi ? [SOURCES.aoi, update.aoi] : [SOURCES.grid, update.taskGrid];
      expect(map.sources.get(sourceId)!.setData).toHaveBeenCalledWith(sent);
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(map.easeTo).not.toHaveBeenCalled();
    });
  });

  describe('selecting a task', () => {
    const TASKS = [task(1), task(2), task(3)];

    it('re-sends only the tasks, the selected one last, and leaves the view where it was when the task is in view', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: AOI, tasks: TASKS, taskGrid: GENERATED_GRID });
      map.view = [[0, -5], [40, 5]];
      map.clearCalls();

      await wrapper.setProps({ selectedTaskId: '101' });

      const sent = map.sources.get(SOURCES.tasks)!.setData;
      expect(sent).toHaveBeenCalledTimes(1);
      expect(sent.mock.lastCall![0].features.map((feature: { properties: { id: string; selected: boolean } }) =>
        [feature.properties.id, feature.properties.selected]
      )).toEqual([['102', false], ['103', false], ['101', true]]);
      for (const sourceId of [SOURCES.aoi, SOURCES.aoiOutline, SOURCES.grid]) {
        expect(map.sources.get(sourceId)!.setData).not.toHaveBeenCalled();
      }
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('leaves the view where it was when the task is only partly in view', async () => {
      const { wrapper, map } = await mountLoadedMap({ tasks: TASKS });
      map.view = [[10.5, 0.5], [25, 5]];
      map.clearCalls();

      await wrapper.setProps({ selectedTaskId: '101' });

      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('fits a task entirely outside the view into view on its own, not with all the tasks', async () => {
      const { wrapper, map } = await mountLoadedMap({ tasks: TASKS });
      map.view = [[25, -5], [35, 5]];
      map.clearCalls();

      await wrapper.setProps({ selectedTaskId: '101' });

      expect(map.fitBounds).toHaveBeenCalledTimes(1);
      expect(map.fitBounds).toHaveBeenLastCalledWith([[10, 0], [11, 1]], FIT_OPTIONS);
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('leaves the view where it was when the selection is cleared, or the task has no geometry', async () => {
      const { wrapper, map } = await mountLoadedMap({ tasks: [...TASKS, task(4, { geometry: undefined })], selectedTaskId: '101' });
      map.view = [[25, -5], [35, 5]];
      map.clearCalls();

      await wrapper.setProps({ selectedTaskId: null });
      await wrapper.setProps({ selectedTaskId: '104' });

      expect(map.sources.get(SOURCES.tasks)!.setData).toHaveBeenCalledTimes(2);
      expect(lastData(map, SOURCES.tasks).features.every((feature: { properties: { selected: boolean } }) => !feature.properties.selected)).toBe(true);
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('is drawn once the map loads when it happens before', async () => {
      const wrapper = await mountMap({ tasks: TASKS });
      const held = heldMaps[0]!;
      await held.create();

      await wrapper.setProps({ selectedTaskId: '102' });
      await held.load();

      expect(lastData(held.map, SOURCES.tasks).features.at(-1).properties).toEqual(expect.objectContaining({ id: '102', selected: true }));
    });
  });

  describe('clicking and hovering', () => {
    it.each([LAYERS.taskFill, LAYERS.taskLine])('emits select-task with the id of the task clicked on %s', async (layerId) => {
      const { wrapper, map } = await mountLoadedMap({ tasks: [task(1), task(2)] });

      map.fireOnLayer(layerId, 'click', { features: [{ properties: { id: '102' } }] });

      expect(wrapper.emitted('select-task')).toEqual([['102']]);
    });

    it.each<[string, unknown]>([
      ['an empty id', [{ properties: { id: '' } }]],
      ['a numeric id', [{ properties: { id: 102 } }]],
      ['no properties', [{}]],
      ['no feature', []],
      ['no features at all', undefined]
    ])('emits nothing for a feature with %s', async (_, features) => {
      const { wrapper, map } = await mountLoadedMap({ tasks: [task(1)] });

      map.fireOnLayer(LAYERS.taskFill, 'click', { features });

      expect(wrapper.emitted('select-task')).toBeUndefined();
    });

    it.each([LAYERS.taskFill, LAYERS.taskLine])('shows the pointer cursor over a task on %s, and resets it on leaving', async (layerId) => {
      const { map } = await mountLoadedMap({ tasks: [task(1)] });

      map.fireOnLayer(layerId, 'mouseenter');
      expect(map.canvas.style.cursor).toBe('pointer');

      map.fireOnLayer(layerId, 'mouseleave');
      expect(map.canvas.style.cursor).toBe('');
    });
  });

  describe('lock markers', () => {
    it('puts a "Locked task #<number>" button at the centre of each locked task with usable geometry', async () => {
      await mountLoadedMap({
        tasks: [
          lockedTask(1),
          task(2),
          lockedTask(3),
          lockedTask(4, { geometry: undefined }),
          lockedTask(5, { geometry: NO_USABLE_POSITION })
        ]
      });

      expect(liveMarkers().map(marker => [marker.element.getAttribute('aria-label'), marker.lngLat, marker.anchor])).toEqual([
        ['Locked task #1', [10.5, 0.5], 'center'],
        ['Locked task #3', [30.5, 0.5], 'center']
      ]);
      expect(markerButtons()).toEqual(liveMarkers().map(marker => marker.element));
      expect(markerButtons().every(button => button.type === 'button')).toBe(true);
    });

    it('emits select-task with the task\'s id when one is clicked', async () => {
      const { wrapper } = await mountLoadedMap({ tasks: [lockedTask(1), lockedTask(3)] });

      markerButtons()[1]!.click();

      expect(wrapper.emitted('select-task')).toEqual([['103']]);
    });

    it('takes the marker off a task that unlocks and puts one on a newly locked task', async () => {
      const { wrapper } = await mountLoadedMap({ tasks: [lockedTask(1), task(2), lockedTask(3)] });

      await wrapper.setProps({ tasks: [task(1), lockedTask(2), lockedTask(3)] });

      expect(markerButtons().map(button => button.getAttribute('aria-label'))).toEqual(['Locked task #2', 'Locked task #3']);
      expect(liveMarkers().map(marker => marker.lngLat)).toEqual([[20.5, 0.5], [30.5, 0.5]]);
    });

    it('leaves the markers in place on a selection, so one activated from the keyboard keeps focus', async () => {
      const { wrapper } = await mountLoadedMap({ tasks: [lockedTask(1), lockedTask(2), task(3)] });
      const before = markerButtons();
      const activated = before[1]!;

      // Enter or Space on a focused button clicks it; the page then selects the task.
      activated.focus();
      activated.click();
      const [[taskId]] = wrapper.emitted('select-task') as [[string]];
      await wrapper.setProps({ selectedTaskId: taskId });

      expect(taskId).toBe('102');
      expect(markerButtons()).toEqual(before);
      expect(activated.isConnected).toBe(true);
      expect(document.activeElement).toBe(activated);
    });

    it('leaves the markers in place when the tasks reload with the same locks', async () => {
      const { wrapper } = await mountLoadedMap({ tasks: [lockedTask(1), task(2)] });
      const before = markerButtons();

      await wrapper.setProps({ tasks: [lockedTask(1), task(2, { status: 'completed' })] });

      expect(markerButtons()).toEqual(before);
      expect(markers).toHaveLength(1);
    });
  });

  describe('focusSmallTask', () => {
    const cell = GENERATED_GRID.features[0]!;

    it('fits the view to the task with 96px padding, up to zoom 18', async () => {
      const { wrapper, map } = await mountLoadedMap({ taskGrid: GENERATED_GRID });
      map.clearCalls();

      wrapper.vm.focusSmallTask(cell);

      expect(map.fitBounds).toHaveBeenCalledWith([[0, 0], [1, 1]], expect.objectContaining({ padding: 96, maxZoom: 18 }));
    });

    it('does nothing before the map has been created', async () => {
      const wrapper = await mountMap({ taskGrid: GENERATED_GRID });

      wrapper.vm.focusSmallTask(cell);

      const held = heldMaps[0]!;
      await held.create();
      await loadPastResync(held);
      expect(held.map.fitBounds).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ padding: 96 }));
    });

    it('does nothing when the geometry has no coordinates', async () => {
      const { wrapper, map } = await mountLoadedMap({ taskGrid: GENERATED_GRID });
      map.clearCalls();

      wrapper.vm.focusSmallTask({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [] } });

      expect(map.fitBounds).not.toHaveBeenCalled();
    });
  });

  describe('unmounting', () => {
    it('removes the lock markers, stops observing resizes and removes the map', async () => {
      const { wrapper, map } = await mountLoadedMap({ tasks: [lockedTask(1)] });
      const [marker] = liveMarkers();

      unmount(wrapper);

      expect(marker!.remove).toHaveBeenCalled();
      expect(marker!.element.isConnected).toBe(false);
      expect(resizeObservers[0]!.disconnect).toHaveBeenCalled();
      expect(map.remove).toHaveBeenCalledTimes(1);
    });

    it('draws and fits nothing afterwards, even when the map loaded moments before', async () => {
      const wrapper = await mountMap({ aoi: AOI, tasks: [task(1)] });
      const held = heldMaps[0]!;
      await held.create();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await held.load();
      held.map.clearCalls();

      unmount(wrapper);
      await vi.advanceTimersByTimeAsync(300);
      // A resize the browser had already queued.
      resizeContainer();

      expect(held.map.fitBounds).not.toHaveBeenCalled();
      expect(held.map.easeTo).not.toHaveBeenCalled();
      expect(held.map.resize).not.toHaveBeenCalled();
      for (const source of held.map.sources.values()) {
        expect(source.setData).not.toHaveBeenCalled();
      }
    });

    it('removes a map created after it, setting up no observer, layers or markers, without an error', async () => {
      const wrapper = await mountMap({ aoi: AOI, tasks: [lockedTask(1)] });
      const held = heldMaps[0]!;

      unmount(wrapper);
      await held.create();
      await held.load();

      expect(held.map.remove).toHaveBeenCalledTimes(1);
      expect(resizeObservers).toHaveLength(0);
      expect(held.map.addSource).not.toHaveBeenCalled();
      expect(held.map.addLayer).not.toHaveBeenCalled();
      expect(markers).toHaveLength(0);
    });

    it('removes a map that was still loading, and sets nothing up when it loads', async () => {
      const wrapper = await mountMap({ aoi: AOI, tasks: [lockedTask(1)] });
      const held = heldMaps[0]!;
      await held.create();

      unmount(wrapper);
      await held.load();

      expect(held.map.remove).toHaveBeenCalledTimes(1);
      expect(resizeObservers[0]!.disconnect).toHaveBeenCalled();
      expect(held.map.addSource).not.toHaveBeenCalled();
      expect(markers).toHaveLength(0);
    });

    it('stays quiet when a map that was still loading reports an error after it', async () => {
      const wrapper = await mountMap({ aoi: AOI });
      const held = heldMaps[0]!;
      await held.create();

      unmount(wrapper);
      held.map.fire('error', { error: new Error('The style request was aborted') });
      await flushPromises();

      expect(held.map.remove).toHaveBeenCalledTimes(1);
      expect(held.map.addSource).not.toHaveBeenCalled();
    });

    it('stays quiet when the map can\'t be created after it', async () => {
      const wrapper = await mountMap({ aoi: AOI });

      unmount(wrapper);
      await heldMaps[0]!.fail();

      expect(resizeObservers).toHaveLength(0);
    });
  });
});
