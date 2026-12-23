// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AoiGeometryMap from '~/components/project-wizard/AoiGeometryMap.vue';

import type { BoundingBox } from '~/types/bbox';
import type { ProjectWizardAreaFeature, ProjectWizardStepId } from '~/types/project-wizard';

// Written to the @test unit outline in components/project-wizard/AoiGeometryMap.vue.

const mocks = vi.hoisted(() => ({ createMaplibreMap: vi.fn() }));

// maplibre-gl needs WebGL: the map is a fake whose loading each test controls.
vi.mock('~/util/map-style', () => ({ createMaplibreMap: mocks.createMaplibreMap }));
// The Nuxt env loads services/index, whose clients open IndexedDB caches on import.
vi.mock('~/services/index', () => ({}));

type Position = [number, number];
type Bounds = [Position, Position];
type Listener = (event: Record<string, unknown>) => void;

interface LngLat {
  lng: number;
  lat: number;
}

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface FeatureCollectionData {
  type: 'FeatureCollection';
  features: { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> | null }[];
}

interface LayerSpec {
  id: string;
  type: string;
  source: string;
  filter: ['==', ['geometry-type'], string];
}

const AOI_SOURCE = 'project-wizard-aoi-feature';
const DRAFT_SOURCE = 'project-wizard-draft-feature';
const VERTEX_SOURCE = 'project-wizard-vertex-feature';
const VERTEX_LAYER = 'project-wizard-vertex-point';
const MIDPOINT_LAYER = 'project-wizard-midpoint';

const NO_PADDING: Padding = { top: 0, right: 0, bottom: 0, left: 0 };
const DEFAULT_PADDING: Padding = { top: 48, right: 48, bottom: 48, left: 48 };
// What the page passes at 992px and wider, where the side panel covers the map's left.
const WIDE_PADDING: Padding = { top: 56, right: 56, bottom: 56, left: 580 };
const NARROW_PADDING: Padding = { top: 28, right: 28, bottom: 28, left: 28 };
// The zoom the fake fits any bounds at, below the 11.5 cap unless a test raises it.
const FIT_ZOOM = 10;

class FakeSource {
  readonly setData = vi.fn((data: FeatureCollectionData) => {
    this.data = data;
  });

  constructor(public data: FeatureCollectionData) {}
}

class FakeMap {
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly sources = new Map<string, FakeSource>();
  readonly layers: LayerSpec[] = [];
  readonly canvas = { style: { cursor: '' } };
  readonly doubleClickZoom = { enable: vi.fn(), disable: vi.fn() };
  readonly dragPan = { enable: vi.fn(), disable: vi.fn() };
  readonly remove = vi.fn();
  readonly resize = vi.fn();
  // As maplibre's is: false while any source updates or a tile loads, which on a live map is
  // most of the time.
  readonly isStyleLoaded = vi.fn(() => false);
  /** The map's size, which the padding must leave room in for bounds to be framed. */
  size = { width: 1280, height: 720 };
  /** The zoom a fit asks for before maxZoom caps it. */
  fitZoom = FIT_ZOOM;
  center: LngLat;
  zoom: number;
  padding: Padding = { ...NO_PADDING };
  /** The padding the last fit left around the bounds, and the map size it fitted them in. */
  fitPadding: Padding | null = null;
  fitSize: { width: number; height: number } | null = null;

  constructor({ center, zoom }: { center: Position; zoom: number }) {
    this.center = { lng: center[0], lat: center[1] };
    this.zoom = zoom;
  }

  readonly addSource = vi.fn((id: string, { data }: { data: FeatureCollectionData }) => {
    this.sources.set(id, new FakeSource(data));
  });

  readonly getSource = vi.fn((id: string) => this.sources.get(id));

  readonly addLayer = vi.fn((layer: LayerSpec) => {
    this.layers.push(layer);
  });

  getCanvas() {
    return this.canvas;
  }

  getCenter() {
    return { ...this.center };
  }

  getZoom() {
    return this.zoom;
  }

  getPadding() {
    return { ...this.padding };
  }

  // As maplibre's: the padding given adds to the map's own unless absolutePadding is set, and
  // bounds that can't fit inside the padding give no camera.
  readonly cameraForBounds = vi.fn((
    [[west, south], [east, north]]: Bounds,
    options: { padding: Padding; maxZoom?: number; absolutePadding?: boolean }
  ) => {
    const own = options.absolutePadding ? NO_PADDING : this.padding;
    const padding = {
      top: own.top + options.padding.top,
      right: own.right + options.padding.right,
      bottom: own.bottom + options.padding.bottom,
      left: own.left + options.padding.left
    };
    this.fitPadding = padding;
    this.fitSize = { ...this.size };

    if (padding.left + padding.right >= this.size.width || padding.top + padding.bottom >= this.size.height) {
      return undefined;
    }

    return {
      center: { lng: (west + east) / 2, lat: (south + north) / 2 },
      zoom: Math.min(this.fitZoom, options.maxZoom ?? Infinity)
    };
  });

  // An ease starts with a movestart that has no originalEvent, as the map's own moves do.
  readonly easeTo = vi.fn((options: { center: Position | LngLat; zoom: number; padding: Padding }) => {
    this.center = Array.isArray(options.center)
      ? { lng: options.center[0], lat: options.center[1] }
      : { ...options.center };
    this.zoom = options.zoom;
    this.padding = { ...options.padding };
    this.fire('movestart');
  });

  on(type: string, layerOrListener: string | Listener, listener?: Listener) {
    const key = typeof layerOrListener === 'string' ? `${type}@${layerOrListener}` : type;

    if (!this.#listeners.has(key)) {
      this.#listeners.set(key, new Set());
    }
    this.#listeners.get(key)!.add(typeof layerOrListener === 'string' ? listener! : layerOrListener);
    return this;
  }

  fire(type: string, event: Record<string, unknown> = {}, layer?: string) {
    const key = layer ? `${type}@${layer}` : type;

    for (const listener of [...this.#listeners.get(key) ?? []]) {
      listener({ type, ...event });
    }
  }

  listenerCount() {
    return [...this.#listeners.values()].reduce((count, listeners) => count + listeners.size, 0);
  }

  data(source: string) {
    return this.sources.get(source)!.data;
  }

  /** The user pans: a move with an originalEvent, from a drag. */
  pan(to: Position) {
    this.fire('movestart', { originalEvent: new MouseEvent('mousedown') });
    this.center = { lng: to[0], lat: to[1] };
  }

  click([lng, lat]: Position) {
    this.fire('click', { lngLat: { lng, lat } });
  }

  doubleClick([lng, lat]: Position) {
    const preventDefault = vi.fn();
    this.fire('dblclick', { lngLat: { lng, lat }, preventDefault });
    return preventDefault;
  }

  pointerAt([lng, lat]: Position) {
    this.fire('mousemove', { lngLat: { lng, lat } });
  }

  mouseUp() {
    this.fire('mouseup');
  }

  grabHandle(vertexIndex: unknown) {
    this.fire('mousedown', { features: [{ properties: { vertexIndex } }] }, VERTEX_LAYER);
  }

  grabMidpoint(insertionIndex: unknown, [lng, lat]: Position) {
    this.fire('mousedown', {
      features: [{ properties: { insertionIndex } }],
      lngLat: { lng, lat },
      preventDefault: vi.fn()
    }, MIDPOINT_LAYER);
  }

  removeHandle(vertexIndex: unknown) {
    const preventDefault = vi.fn();
    this.fire('dblclick', { features: [{ properties: { vertexIndex } }], preventDefault }, VERTEX_LAYER);
    return preventDefault;
  }
}

interface CreatedMap {
  map: FakeMap;
  container: HTMLElement;
  options: { center: Position; zoom: number };
  load(): void;
}

let createdMaps: CreatedMap[] = [];
let loadMapsOnTheirOwn = true;

function createFakeMap(container: HTMLElement, options: { center: Position; zoom: number }) {
  const map = new FakeMap(options);
  let ready!: () => void;
  const created: CreatedMap = { map, container, options, load: () => ready() };
  createdMaps.push(created);

  if (loadMapsOnTheirOwn) {
    setTimeout(created.load);
  }

  return {
    maplibregl: {},
    map,
    ready: new Promise<void>((resolve) => {
      ready = resolve;
    })
  };
}

function polygon(corners: Position[]): ProjectWizardAreaFeature {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]!]] }
  };
}

// Binary-exact coordinates, so the framed centres compare exactly.
const SQUARE_CORNERS: Position[] = [[-122.5, 47.5], [-122.25, 47.5], [-122.25, 47.75], [-122.5, 47.75]];
const SQUARE = polygon(SQUARE_CORNERS);
const SQUARE_CENTER: LngLat = { lng: -122.375, lat: 47.625 };
const SQUARE_BOUNDS: Bounds = [[-122.5, 47.5], [-122.25, 47.75]];
const OTHER_AREA = polygon([[-71.25, 42.25], [-71, 42.25], [-71, 42.5]]);
const OTHER_AREA_CENTER: LngLat = { lng: -71.125, lat: 42.375 };
const EXTENT: BoundingBox = { min_lon: -84.5, min_lat: 33.5, max_lon: -84.25, max_lat: 33.75 };
const EXTENT_BOUNDS: Bounds = [[-84.5, 33.5], [-84.25, 33.75]];
const EXTENT_CENTER: LngLat = { lng: -84.375, lat: 33.625 };
const WORLD_CENTER: LngLat = { lng: 0, lat: 0 };

// Three corners clicked on the map, and a fourth.
const A: Position = [-122.5, 47.5];
const B: Position = [-122.25, 47.5];
const C: Position = [-122.25, 47.75];
const D: Position = [-122.5, 47.75];

interface MapProps {
  aoi?: ProjectWizardAreaFeature | null;
  cameraPadding?: Partial<Padding>;
  drawMode?: boolean;
  drawSession?: number;
  editable?: boolean;
  extent?: BoundingBox | null;
  step?: ProjectWizardStepId;
}

const mounted: { unmount(): void }[] = [];

/** Mounts the map as the page does, with v-model on aoi and drawMode, recording what it emits. */
async function mountMap(props: MapProps = {}) {
  const emitted = { aoi: [] as (ProjectWizardAreaFeature | null)[], drawMode: [] as boolean[] };
  const wrapper = await mountSuspended(AoiGeometryMap, {
    props: {
      ...props,
      'onUpdate:aoi': (aoi: ProjectWizardAreaFeature | null) => {
        emitted.aoi.push(aoi);
        void wrapper.setProps({ aoi });
      },
      'onUpdate:drawMode': (drawMode: boolean) => {
        emitted.drawMode.push(drawMode);
        void wrapper.setProps({ drawMode });
      }
    }
  });
  mounted.push(wrapper);

  return { wrapper, emitted };
}

function unmount(wrapper: { unmount(): void }) {
  mounted.splice(mounted.indexOf(wrapper), 1);
  wrapper.unmount();
}

/** Mounts the map and lets it load. */
async function mountLoadedMap(props: MapProps = {}) {
  const mountedMap = await mountMap(props);
  await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
  await settle();

  return { ...mountedMap, map: createdMaps[0]!.map };
}

/** Runs pending timers' and promises' callbacks. */
async function settle() {
  await flushPromises();
  await new Promise(resolve => setTimeout(resolve));
  await flushPromises();
}

function featureTypes(map: FakeMap, source: string) {
  return map.data(source).features.map(feature => feature.geometry.type);
}

function coordinatesOf(map: FakeMap, source: string, type: string) {
  return map.data(source).features
    .filter(feature => feature.geometry.type === type)
    .map(feature => feature.geometry.coordinates);
}

function handles(map: FakeMap) {
  return map.data(VERTEX_SOURCE).features
    .filter(feature => feature.properties?.kind === 'corner')
    .map(feature => ({
      at: feature.geometry.coordinates,
      vertexIndex: feature.properties?.vertexIndex
    }));
}

function midpoints(map: FakeMap) {
  return map.data(VERTEX_SOURCE).features
    .filter(feature => feature.properties?.kind === 'midpoint')
    .map(feature => ({
      at: feature.geometry.coordinates,
      insertionIndex: feature.properties?.insertionIndex
    }));
}

function ringOf(feature: ProjectWizardAreaFeature | null | undefined) {
  return feature?.geometry.coordinates[0];
}

function lastEase(map: FakeMap) {
  return map.easeTo.mock.lastCall?.[0];
}

beforeEach(() => {
  createdMaps = [];
  loadMapsOnTheirOwn = true;
  mocks.createMaplibreMap.mockReset().mockImplementation(
    async (container: HTMLElement, options: { center: Position; zoom: number }) => createFakeMap(container, options)
  );
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  vi.restoreAllMocks();
});

describe('ProjectWizardAoiGeometryMap', () => {
  // @test unit: on mount, opens a map in its root element (class project-wizard-map, which the page sizes) on a zoomed-out world view: center (0, 0), zoom 1
  it('opens a map in its root element on a zoomed-out world view', async () => {
    const { wrapper } = await mountMap();
    await vi.waitFor(() => expect(createdMaps).toHaveLength(1));

    expect(createdMaps[0]!.container).toBe(wrapper.get('.project-wizard-map').element);
    expect(createdMaps[0]!.options).toEqual({ center: [0, 0], zoom: 1 });
  });

  // @test unit: once the map has loaded it draws only these, bottom to top: the AOI fill, the AOI outline, the drawing in progress (its shaded polygon and outline, the guide line, its corners), then the corner handles; no task grid and no per-step overlay
  it('draws only the area, the drawing in progress and the corner handles, in that order', async () => {
    loadMapsOnTheirOwn = false;
    await mountMap({ aoi: SQUARE, editable: true });
    await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
    await settle();
    const { map } = createdMaps[0]!;

    expect(map.layers).toEqual([]);

    createdMaps[0]!.load();
    await settle();

    expect(map.layers.map(({ type, source, filter }) => [type, source, filter[2]])).toEqual([
      ['fill', AOI_SOURCE, 'Polygon'],
      ['line', AOI_SOURCE, 'Polygon'],
      ['fill', DRAFT_SOURCE, 'Polygon'],
      ['line', DRAFT_SOURCE, 'Polygon'],
      ['line', DRAFT_SOURCE, 'LineString'],
      ['circle', DRAFT_SOURCE, 'Point'],
      ['circle', VERTEX_SOURCE, 'midpoint'],
      ['circle', VERTEX_SOURCE, 'corner']
    ]);
    expect([...map.sources.keys()]).toEqual([AOI_SOURCE, DRAFT_SOURCE, VERTEX_SOURCE]);
    expect(map.layers.map(layer => layer.id).filter(id => /task|overlay/i.test(id))).toEqual([]);
  });

  // @test unit: on load and after every change to aoi, editable or drawMode (including changes made before it loaded), the map shows the current AOI, drawing and corner handles, each empty when absent; no update is dropped because the map is still loading tiles or an earlier update
  describe('keeping the map in step', () => {
    it('shows on load the area and handles set before it loaded', async () => {
      loadMapsOnTheirOwn = false;
      const { wrapper } = await mountMap();
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      await wrapper.setProps({ aoi: SQUARE, editable: true });
      await settle();

      createdMaps[0]!.load();
      await settle();
      const { map } = createdMaps[0]!;

      expect(map.data(AOI_SOURCE).features).toEqual([SQUARE]);
      expect(handles(map)).toHaveLength(4);
      expect(map.data(DRAFT_SOURCE).features).toEqual([]);
    });

    it('shows every change, though the map reports it is still loading', async () => {
      const { wrapper, map } = await mountLoadedMap();

      expect(map.data(AOI_SOURCE).features).toEqual([]);
      expect(map.data(DRAFT_SOURCE).features).toEqual([]);
      expect(map.data(VERTEX_SOURCE).features).toEqual([]);

      await wrapper.setProps({ aoi: SQUARE });
      expect(map.isStyleLoaded()).toBe(false);
      expect(map.data(AOI_SOURCE).features).toEqual([SQUARE]);
      expect(handles(map)).toEqual([]);

      await wrapper.setProps({ editable: true });
      expect(handles(map)).toHaveLength(4);

      // Two changes in a row, the second before the map could have finished the first.
      await wrapper.setProps({ aoi: OTHER_AREA });
      await wrapper.setProps({ aoi: SQUARE });
      expect(map.data(AOI_SOURCE).features).toEqual([SQUARE]);

      await wrapper.setProps({ drawMode: true });
      map.click(A);
      await flushPromises();
      expect(featureTypes(map, DRAFT_SOURCE)).toEqual(['Point', 'LineString']);

      await wrapper.setProps({ drawMode: false });
      expect(map.data(DRAFT_SOURCE).features).toEqual([]);

      await wrapper.setProps({ aoi: null });
      expect(map.data(AOI_SOURCE).features).toEqual([]);
      expect(map.data(VERTEX_SOURCE).features).toEqual([]);
    });
  });

  // @test unit: on load and whenever a step opens, frames the area if there is one, else the starting view: the workspace's extent, or a world view while the extent is unknown and when the workspace has none (no data, or its lookup failed); so with no area the map stays on the workspace's data from step to step
  describe('framing when it loads and when a step opens', () => {
    it('frames the workspace\'s extent, and stays on it from step to step', async () => {
      const { wrapper, map } = await mountLoadedMap({ extent: EXTENT, step: 'details' });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(EXTENT_BOUNDS, expect.anything());
      expect(map.easeTo).toHaveBeenCalledTimes(1);
      expect(map.center).toEqual(EXTENT_CENTER);

      await wrapper.setProps({ step: 'area' });

      expect(map.cameraForBounds).toHaveBeenCalledTimes(2);
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(EXTENT_BOUNDS, expect.anything());
      expect(map.easeTo).toHaveBeenCalledTimes(1);
      expect(map.center).toEqual(EXTENT_CENTER);
    });

    it('opens on the world view while the extent is unknown, and when the workspace has none', async () => {
      const { wrapper, map } = await mountLoadedMap({ step: 'details' });

      expect(map.cameraForBounds).not.toHaveBeenCalled();
      expect(lastEase(map)).toMatchObject({ center: [0, 0], zoom: 1 });

      await wrapper.setProps({ extent: null });
      await wrapper.setProps({ step: 'area' });

      expect(map.cameraForBounds).not.toHaveBeenCalled();
      expect(map.easeTo).toHaveBeenCalledTimes(1);
      expect(map.center).toEqual(WORLD_CENTER);
      expect(map.zoom).toBe(1);
    });

    it('frames the area when there is one, also when a step opens after the user moved the map', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, extent: EXTENT, step: 'area' });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(SQUARE_BOUNDS, expect.anything());
      expect(map.center).toEqual(SQUARE_CENTER);

      map.pan([-100, 40]);
      await wrapper.setProps({ step: 'settings' });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(SQUARE_BOUNDS, expect.anything());
      expect(map.center).toEqual(SQUARE_CENTER);
    });
  });

  // @test unit: an extent that arrives after the map has framed its starting view moves the map there, unless the user has moved the map, an area exists or a drawing is under way
  describe('an extent arriving late', () => {
    it('moves the map from the world view to the extent', async () => {
      const { wrapper, map } = await mountLoadedMap({ step: 'details' });
      expect(map.center).toEqual(WORLD_CENTER);

      await wrapper.setProps({ extent: EXTENT });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(EXTENT_BOUNDS, expect.anything());
      expect(map.center).toEqual(EXTENT_CENTER);
    });

    it('leaves the map where the user moved it', async () => {
      const { wrapper, map } = await mountLoadedMap({ step: 'area' });
      map.pan([10, 20]);

      await wrapper.setProps({ extent: EXTENT });

      expect(map.cameraForBounds).not.toHaveBeenCalled();
      expect(map.center).toEqual({ lng: 10, lat: 20 });
    });

    it('leaves the map on the area when there is one', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, step: 'area' });

      await wrapper.setProps({ extent: EXTENT });

      expect(map.center).toEqual(SQUARE_CENTER);
      expect(map.easeTo).toHaveBeenCalledTimes(1);
    });

    it('leaves the map alone while a drawing is under way', async () => {
      const { wrapper, map } = await mountLoadedMap({ drawMode: true, editable: true, step: 'area' });
      map.click(A);

      await wrapper.setProps({ extent: EXTENT });

      expect(map.center).toEqual(WORLD_CENTER);
      expect(map.easeTo).toHaveBeenCalledTimes(1);
    });

    it('leaves the map on the area the user cleared', async () => {
      const { wrapper, map } = await mountLoadedMap({ step: 'area' });
      await wrapper.setProps({ aoi: SQUARE });
      await wrapper.setProps({ aoi: null });

      await wrapper.setProps({ extent: EXTENT });

      expect(map.center).toEqual(SQUARE_CENTER);
    });
  });

  // @test unit: framing eases over 500ms to fit the bounds inside cameraPadding (48px for any side not given) at zoom 11.5 at most, counting that padding once even after an earlier ease has left it set on the map; the world view eases to its center and zoom with that padding
  describe('framing', () => {
    it('eases over 500ms to fit the bounds inside the padding, 48px for any side not given', async () => {
      const { map } = await mountLoadedMap({ aoi: SQUARE, cameraPadding: { left: 300 } });
      const padding = { ...DEFAULT_PADDING, left: 300 };

      expect(map.cameraForBounds).toHaveBeenCalledWith(SQUARE_BOUNDS, expect.objectContaining({ padding, maxZoom: 11.5 }));
      expect(map.fitPadding).toEqual(padding);
      expect(map.easeTo).toHaveBeenCalledWith({
        center: SQUARE_CENTER,
        zoom: FIT_ZOOM,
        padding,
        duration: 500,
        essential: true
      });
    });

    it('zooms in no further than 11.5 on a small area', async () => {
      loadMapsOnTheirOwn = false;
      await mountMap({ aoi: SQUARE });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      createdMaps[0]!.map.fitZoom = 16;
      createdMaps[0]!.load();
      await settle();

      expect(createdMaps[0]!.map.zoom).toBe(11.5);
    });

    it('counts the padding once after an earlier ease has left it set on the map', async () => {
      // 1100px wide: the side panel's padding counted twice (1272px) leaves no room at all.
      loadMapsOnTheirOwn = false;
      const { wrapper } = await mountMap({ cameraPadding: WIDE_PADDING, step: 'area' });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      const { map } = createdMaps[0]!;
      map.size = { width: 1100, height: 720 };
      createdMaps[0]!.load();
      await settle();
      expect(map.padding).toEqual(WIDE_PADDING);

      await wrapper.setProps({ aoi: SQUARE });

      expect(map.fitPadding).toEqual(WIDE_PADDING);
      expect(map.center).toEqual(SQUARE_CENTER);
      expect(lastEase(map)).toMatchObject({ center: SQUARE_CENTER, padding: WIDE_PADDING });
    });

    it('eases to the world view\'s center and zoom with the padding', async () => {
      const { map } = await mountLoadedMap({ cameraPadding: { top: 10 } });

      expect(map.easeTo).toHaveBeenCalledWith({
        center: [0, 0],
        zoom: 1,
        padding: { ...DEFAULT_PADDING, top: 10 },
        duration: 500,
        essential: true
      });
    });
  });

  // @test unit: no ease when the camera is already there (within 0.0001° and 0.01 zoom, with the same padding) or the bounds can't be framed; so a change in cameraPadding's values re-applies the view with the new padding, even at the same center and zoom
  describe('when the camera is already there', () => {
    it('doesn\'t ease within 0.0001° and 0.01 zoom of the view, with the same padding', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, step: 'area' });
      expect(map.easeTo).toHaveBeenCalledTimes(1);

      map.center = { lng: SQUARE_CENTER.lng + 0.00009, lat: SQUARE_CENTER.lat - 0.00009 };
      map.zoom = FIT_ZOOM + 0.009;
      await wrapper.setProps({ step: 'settings' });
      expect(map.easeTo).toHaveBeenCalledTimes(1);

      map.center = { lng: SQUARE_CENTER.lng + 0.0002, lat: SQUARE_CENTER.lat };
      await wrapper.setProps({ step: 'review' });
      expect(map.easeTo).toHaveBeenCalledTimes(2);

      map.zoom = FIT_ZOOM + 0.02;
      await wrapper.setProps({ step: 'area' });
      expect(map.easeTo).toHaveBeenCalledTimes(3);
    });

    it('doesn\'t ease when the bounds can\'t be framed', async () => {
      loadMapsOnTheirOwn = false;
      await mountMap({ aoi: SQUARE, cameraPadding: WIDE_PADDING });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      const { map } = createdMaps[0]!;
      map.size = { width: 600, height: 720 };
      createdMaps[0]!.load();
      await settle();

      expect(map.cameraForBounds).toHaveBeenCalledTimes(1);
      expect(map.easeTo).not.toHaveBeenCalled();
    });

    it('applies new padding values even at the same center and zoom', async () => {
      const { wrapper, map } = await mountLoadedMap({ cameraPadding: WIDE_PADDING, step: 'area' });
      expect(map.easeTo).toHaveBeenCalledTimes(1);

      // A resize that gives the same values again: nothing to change.
      await wrapper.setProps({ cameraPadding: { ...WIDE_PADDING } });
      expect(map.easeTo).toHaveBeenCalledTimes(1);

      await wrapper.setProps({ cameraPadding: NARROW_PADDING });

      expect(map.easeTo).toHaveBeenCalledTimes(2);
      expect(lastEase(map)).toMatchObject({ center: [0, 0], zoom: 1, padding: NARROW_PADDING });
    });
  });

  // @test unit: a new area from outside the map (an upload, a restored draft) is framed; an area drawn or dragged on the map doesn't move the camera, and clearing the area (Draw, Reset, removing or failing an upload) keeps the map where it is
  describe('when the area changes', () => {
    it('frames a new area from outside the map', async () => {
      const { wrapper, map } = await mountLoadedMap({ extent: EXTENT, step: 'area' });

      await wrapper.setProps({ aoi: SQUARE });
      expect(map.center).toEqual(SQUARE_CENTER);

      await wrapper.setProps({ aoi: OTHER_AREA });
      expect(map.center).toEqual(OTHER_AREA_CENTER);
    });

    it('doesn\'t move the camera for an area drawn on the map', async () => {
      const { wrapper, emitted, map } = await mountLoadedMap({ editable: true, extent: EXTENT, step: 'area' });
      await wrapper.setProps({ drawMode: true });
      const eases = map.easeTo.mock.calls.length;

      map.click(A);
      map.click(B);
      map.click(C);
      await flushPromises();
      map.doubleClick(C);
      await flushPromises();

      expect(emitted.aoi).toHaveLength(2);
      expect(map.easeTo).toHaveBeenCalledTimes(eases);
      expect(map.center).toEqual(EXTENT_CENTER);
    });

    it('doesn\'t move the camera for a corner dragged on the map', async () => {
      const { emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true, step: 'area' });
      map.pan([-122, 47]);

      map.grabHandle(2);
      map.pointerAt([-122.125, 47.875]);
      map.mouseUp();
      await flushPromises();

      expect(emitted.aoi).toHaveLength(1);
      expect(map.easeTo).toHaveBeenCalledTimes(1);
      expect(map.center).toEqual({ lng: -122, lat: 47 });
    });

    it('keeps the map where it is when the area is cleared', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, extent: EXTENT, step: 'area' });
      map.pan([-122.4, 47.6]);

      await wrapper.setProps({ aoi: null });

      expect(map.easeTo).toHaveBeenCalledTimes(1);
      expect(map.center).toEqual({ lng: -122.4, lat: 47.6 });
    });
  });

  // @test unit: until the user pans or zooms, a resize (each gives new cameraPadding) frames the area again for the map's new size, or without one what the map last framed (so after clearing an area the map stays on it); once they have, a resize never moves the map, until the map next frames a view on its own (a step opening, a new area from outside the map)
  describe('on resize', () => {
    it('frames the area again for the map\'s new size until the user pans', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, cameraPadding: WIDE_PADDING, step: 'area' });
      map.resize.mockImplementation(() => {
        map.size = { width: 900, height: 416 };
      });

      await wrapper.setProps({ cameraPadding: NARROW_PADDING });

      expect(map.fitSize).toEqual({ width: 900, height: 416 });
      expect(lastEase(map)).toMatchObject({ center: SQUARE_CENTER, padding: NARROW_PADDING });
    });

    it('frames the area as it is now, after a corner was dragged', async () => {
      const { wrapper, emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true, step: 'area' });
      map.grabHandle(2);
      map.pointerAt([-122.125, 47.875]);
      map.mouseUp();
      await flushPromises();

      await wrapper.setProps({ cameraPadding: NARROW_PADDING });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(
        [[-122.5, 47.5], [-122.125, 47.875]],
        expect.anything()
      );
      expect(ringOf(emitted.aoi.at(-1))).toContainEqual([-122.125, 47.875]);
    });

    it('frames again the starting view, or the area that was cleared, when there is no area', async () => {
      const { wrapper, map } = await mountLoadedMap({ extent: EXTENT, step: 'area' });

      await wrapper.setProps({ cameraPadding: NARROW_PADDING });
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(EXTENT_BOUNDS, expect.anything());
      expect(lastEase(map)).toMatchObject({ center: EXTENT_CENTER, padding: NARROW_PADDING });

      await wrapper.setProps({ aoi: SQUARE });
      await wrapper.setProps({ aoi: null });
      await wrapper.setProps({ cameraPadding: WIDE_PADDING });

      expect(map.cameraForBounds).toHaveBeenLastCalledWith(SQUARE_BOUNDS, expect.anything());
      expect(lastEase(map)).toMatchObject({ center: SQUARE_CENTER, padding: WIDE_PADDING });
    });

    it('never moves the map once the user has panned or zoomed, until it frames a view on its own', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, cameraPadding: WIDE_PADDING, step: 'area' });
      map.pan([-122, 47]);
      const eases = map.easeTo.mock.calls.length;

      await wrapper.setProps({ cameraPadding: NARROW_PADDING });
      await wrapper.setProps({ cameraPadding: WIDE_PADDING });

      expect(map.easeTo).toHaveBeenCalledTimes(eases);
      expect(map.resize).not.toHaveBeenCalled();
      expect(map.center).toEqual({ lng: -122, lat: 47 });

      // A step opening frames the area, and resizes frame it again.
      await wrapper.setProps({ step: 'settings' });
      await wrapper.setProps({ cameraPadding: NARROW_PADDING });
      expect(lastEase(map)).toMatchObject({ center: SQUARE_CENTER, padding: NARROW_PADDING });

      // As does a new area from outside the map.
      map.pan([-121, 46]);
      await wrapper.setProps({ aoi: OTHER_AREA });
      await wrapper.setProps({ cameraPadding: WIDE_PADDING });
      expect(lastEase(map)).toMatchObject({ center: OTHER_AREA_CENTER, padding: WIDE_PADDING });
    });

    it('counts a zoom by the user as moving the map, but not the map\'s own eases', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, cameraPadding: WIDE_PADDING, step: 'area' });
      map.fire('movestart');
      await wrapper.setProps({ cameraPadding: NARROW_PADDING });
      expect(lastEase(map)).toMatchObject({ padding: NARROW_PADDING });

      map.fire('movestart', { originalEvent: new WheelEvent('wheel') });
      map.zoom = 14;
      await wrapper.setProps({ cameraPadding: WIDE_PADDING });

      expect(map.zoom).toBe(14);
      expect(lastEase(map)).toMatchObject({ padding: NARROW_PADDING });
    });
  });

  // @test unit: in draw mode the cursor is a crosshair and double-click zoom is off; out of it double-click zoom is on and the cursor is "grab" when editable, the default when not
  it('sets the cursor and double-click zoom for drawing, editing and viewing', async () => {
    const { wrapper, map } = await mountLoadedMap({ editable: true });

    expect(map.canvas.style.cursor).toBe('grab');
    expect(map.doubleClickZoom.enable).toHaveBeenCalled();

    await wrapper.setProps({ drawMode: true });
    expect(map.canvas.style.cursor).toBe('crosshair');
    expect(map.doubleClickZoom.disable).toHaveBeenCalled();

    map.doubleClickZoom.enable.mockClear();
    await wrapper.setProps({ drawMode: false });
    expect(map.canvas.style.cursor).toBe('grab');
    expect(map.doubleClickZoom.enable).toHaveBeenCalled();

    await wrapper.setProps({ editable: false });
    expect(map.canvas.style.cursor).toBe('');
  });

  // @test unit: while drawing on an editable map, each click adds a corner (a click on the same spot as the last corner is ignored) and the draft layer shows the corners, a guide line through them to the pointer and, once the corners and the pointer make three points, the shaded polygon; clicks do nothing when not editable or not drawing
  describe('drawing', () => {
    it('shows the clicked corners, a guide line to the pointer and the shaded polygon', async () => {
      const { map } = await mountLoadedMap({ drawMode: true, editable: true });

      // The pointer is on the corner just clicked, where the guide line starts.
      map.click(A);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([A]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'LineString')).toEqual([[A, A]]);

      map.click(A);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([A]);

      map.pointerAt(B);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'LineString')).toEqual([[A, B]]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Polygon')).toEqual([]);

      map.click(B);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([A, B]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'LineString')).toEqual([[A, B, B]]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Polygon')).toEqual([]);

      // Two corners and the pointer make three points.
      map.pointerAt(C);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'LineString')).toEqual([[A, B, C]]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Polygon')).toEqual([[[A, B, C, A]]]);
    });

    it('ignores clicks when not editable or not drawing', async () => {
      const { wrapper, emitted, map } = await mountLoadedMap({ drawMode: false, editable: true });
      map.click(A);
      expect(map.data(DRAFT_SOURCE).features).toEqual([]);

      await wrapper.setProps({ drawMode: true, editable: false });
      map.click(A);
      map.click(B);
      map.click(C);
      map.doubleClick(C);
      await flushPromises();

      expect(map.data(DRAFT_SOURCE).features).toEqual([]);
      expect(emitted.aoi).toEqual([]);
      expect(emitted.drawMode).toEqual([]);
    });
  });

  // @test unit: from the third clicked corner on, each click emits update:aoi with the closed polygon of the clicked corners only; moving the pointer moves the guide but emits nothing, so the pointer's position is never a corner of the area
  it('emits the area of the clicked corners from the third on, never the pointer\'s position', async () => {
    const { emitted, map } = await mountLoadedMap({ drawMode: true, editable: true });

    map.click(A);
    map.click(B);
    expect(emitted.aoi).toEqual([]);

    map.click(C);
    await flushPromises();
    expect(emitted.aoi.map(ringOf)).toEqual([[A, B, C, A]]);

    map.pointerAt(D);
    await flushPromises();
    expect(emitted.aoi).toHaveLength(1);
    expect(coordinatesOf(map, DRAFT_SOURCE, 'LineString')).toEqual([[A, B, C, D]]);

    map.click(D);
    await flushPromises();
    expect(emitted.aoi.map(ringOf)).toEqual([[A, B, C, A], [A, B, C, D, A]]);
  });

  // @test unit: a double-click while drawing never zooms the map; with three or more corners it emits update:aoi with the closed polygon of the clicked corners, then update:draw-mode false, and clears the draft; with fewer it emits nothing and keeps drawing
  describe('double-click', () => {
    it('finishes a drawing of three or more corners', async () => {
      const { emitted, map } = await mountLoadedMap({ drawMode: true, editable: true });
      map.click(A);
      map.click(B);
      // A double-click's clicks land on the last corner, and the second is ignored.
      map.click(C);
      map.click(C);
      await flushPromises();
      map.pointerAt([-122.3, 47.7]);

      const preventDefault = map.doubleClick(C);
      await flushPromises();

      expect(preventDefault).toHaveBeenCalled();
      expect(emitted.aoi.map(ringOf)).toEqual([[A, B, C, A], [A, B, C, A]]);
      expect(emitted.drawMode).toEqual([false]);
      expect(map.data(DRAFT_SOURCE).features).toEqual([]);
      expect(map.canvas.style.cursor).toBe('grab');
    });

    it('keeps drawing with fewer than three corners, without zooming', async () => {
      const { emitted, map } = await mountLoadedMap({ drawMode: true, editable: true });
      map.click(A);
      map.click(B);

      const preventDefault = map.doubleClick(B);
      await flushPromises();

      expect(preventDefault).toHaveBeenCalled();
      expect(map.doubleClickZoom.disable).toHaveBeenCalled();
      expect(emitted.aoi).toEqual([]);
      expect(emitted.drawMode).toEqual([]);
      expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([A, B]);

      map.click(C);
      await flushPromises();
      expect(emitted.aoi.map(ringOf)).toEqual([[A, B, C, A]]);
    });

    it('does nothing when not drawing', async () => {
      const { emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

      const preventDefault = map.doubleClick(A);

      expect(preventDefault).not.toHaveBeenCalled();
      expect(emitted.aoi).toEqual([]);
    });
  });

  // @test unit: when drawMode turns off (finishing, Reset, leaving the step) the unfinished corners are discarded: the draft layer empties and the next drawing starts from scratch
  it('discards the unfinished corners when drawMode turns off', async () => {
    const { wrapper, emitted, map } = await mountLoadedMap({ drawMode: true, editable: true });
    map.click(A);
    map.click(B);

    await wrapper.setProps({ drawMode: false });
    expect(map.data(DRAFT_SOURCE).features).toEqual([]);

    await wrapper.setProps({ drawMode: true });
    map.click(C);
    map.click(D);
    expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([C, D]);
    map.click(A);
    await flushPromises();

    expect(emitted.aoi.map(ringOf)).toEqual([[C, D, A, C]]);
  });

  // @test unit: a new drawSession (Draw pressed again while drawing, when drawMode stays on) also discards the corners clicked so far, so the next click starts a fresh drawing
  it('starts the drawing over for a new drawSession while drawMode stays on', async () => {
    const { wrapper, emitted, map } = await mountLoadedMap({ drawMode: true, drawSession: 1, editable: true });
    map.click(A);
    map.click(B);

    await wrapper.setProps({ drawSession: 2 });
    expect(map.data(DRAFT_SOURCE).features).toEqual([]);
    expect(map.data(VERTEX_SOURCE).features).toEqual([]);

    map.click(C);
    map.click(D);
    expect(coordinatesOf(map, DRAFT_SOURCE, 'Point')).toEqual([C, D]);
    map.click(B);
    await flushPromises();

    expect(emitted.aoi.map(ringOf)).toEqual([[C, D, B, C]]);
  });

  // @test unit: the vertex layer holds one handle per AOI corner (closing point excluded, each with its vertexIndex) when editable and not drawing, the clicked corners while drawing, and nothing when not editable
  it('puts a handle on each corner of the area when editable, on the clicked corners while drawing', async () => {
    const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

    expect(handles(map)).toEqual(SQUARE_CORNERS.map((at, vertexIndex) => ({ at, vertexIndex })));
    expect(midpoints(map)).toEqual([
      { at: [-122.375, 47.5], insertionIndex: 1 },
      { at: [-122.25, 47.625], insertionIndex: 2 },
      { at: [-122.375, 47.75], insertionIndex: 3 },
      { at: [-122.5, 47.625], insertionIndex: 4 }
    ]);

    await wrapper.setProps({ aoi: null, drawMode: true });
    map.click(A);
    map.click(B);
    expect(handles(map)).toEqual([{ at: A, vertexIndex: 0 }, { at: B, vertexIndex: 1 }]);

    await wrapper.setProps({ aoi: SQUARE, drawMode: false, editable: false });
    expect(handles(map)).toEqual([]);
    expect(midpoints(map)).toEqual([]);
  });

  it('adds a corner by dragging a midpoint and removes a corner by double-clicking it', async () => {
    const { wrapper, emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

    map.grabMidpoint(1, [-122.375, 47.5]);
    await flushPromises();
    expect(ringOf(emitted.aoi[0])).toEqual([A, [-122.375, 47.5], B, C, D, A]);
    expect(map.dragPan.disable).toHaveBeenCalled();

    map.mouseUp();
    const prevented = map.removeHandle(1);
    await flushPromises();
    expect(prevented).toHaveBeenCalled();
    expect(ringOf(emitted.aoi.at(-1))).toEqual([A, B, C, D, A]);

    await wrapper.setProps({ aoi: polygon([A, B, C]) });
    map.removeHandle(0);
    await flushPromises();
    expect(ringOf(emitted.aoi.at(-1))).toEqual([A, B, C, D, A]);
  });

  // @test unit: mousedown on a handle (editable, not drawing) starts a drag: panning is off and the cursor stays "grabbing" until release, even as the AOI updates and the pointer crosses handles; each mouse move emits update:aoi with that corner at the pointer and the ring still closed (moving corner 0 moves the closing point too); mouseup on the map or anywhere in the window ends it, with panning back on and the cursor "grab"; a mouseup with no drag in progress changes nothing
  describe('dragging a corner', () => {
    it('moves the corner with the pointer, keeping the cursor and the ring closed', async () => {
      const { emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

      map.grabHandle(0);
      expect(map.dragPan.disable).toHaveBeenCalled();
      expect(map.canvas.style.cursor).toBe('grabbing');

      map.pointerAt([-122.625, 47.375]);
      await flushPromises();
      map.fire('mouseenter', {}, VERTEX_LAYER);
      map.fire('mouseleave', {}, VERTEX_LAYER);
      map.pointerAt([-122.75, 47.25]);
      await flushPromises();

      expect(map.canvas.style.cursor).toBe('grabbing');
      expect(emitted.aoi.map(ringOf)).toEqual([
        [[-122.625, 47.375], B, C, D, [-122.625, 47.375]],
        [[-122.75, 47.25], B, C, D, [-122.75, 47.25]]
      ]);
      expect(map.data(AOI_SOURCE).features).toEqual([emitted.aoi.at(-1)]);

      map.mouseUp();
      expect(map.dragPan.enable).toHaveBeenCalled();
      expect(map.canvas.style.cursor).toBe('grab');

      map.pointerAt([-123, 47]);
      await flushPromises();
      expect(emitted.aoi).toHaveLength(2);
    });

    it('ends on a mouseup anywhere in the window', async () => {
      const { emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });
      map.grabHandle(1);

      window.dispatchEvent(new MouseEvent('mouseup'));

      expect(map.dragPan.enable).toHaveBeenCalled();
      expect(map.canvas.style.cursor).toBe('grab');
      map.pointerAt([-122, 47]);
      await flushPromises();
      expect(emitted.aoi).toEqual([]);
    });

    it('changes nothing on a mouseup with no drag in progress', async () => {
      const { map } = await mountLoadedMap({ aoi: SQUARE, editable: true });
      map.canvas.style.cursor = 'pointer';

      map.mouseUp();
      window.dispatchEvent(new MouseEvent('mouseup'));

      expect(map.dragPan.enable).not.toHaveBeenCalled();
      expect(map.canvas.style.cursor).toBe('pointer');
    });
  });

  // @test unit: a handle mousedown is ignored when not editable, while drawing, or without a numeric vertexIndex; outside a drag, hovering or leaving a handle leaves the crosshair while drawing and "grab" otherwise
  describe('handles', () => {
    it('ignores a mousedown when not editable, while drawing, or without a numeric vertexIndex', async () => {
      const { wrapper, emitted, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

      map.grabHandle('0');
      map.grabHandle(undefined);
      map.fire('mousedown', {}, VERTEX_LAYER);

      await wrapper.setProps({ drawMode: true });
      map.grabHandle(0);

      await wrapper.setProps({ drawMode: false, editable: false });
      map.grabHandle(0);

      map.pointerAt([-122, 47]);
      await flushPromises();
      expect(map.dragPan.disable).not.toHaveBeenCalled();
      expect(emitted.aoi).toEqual([]);
    });

    it('keeps the crosshair while drawing and "grab" otherwise as the pointer crosses a handle', async () => {
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });

      map.fire('mouseenter', {}, VERTEX_LAYER);
      expect(map.canvas.style.cursor).toBe('grab');
      map.fire('mouseleave', {}, VERTEX_LAYER);
      expect(map.canvas.style.cursor).toBe('grab');

      await wrapper.setProps({ drawMode: true });
      map.fire('mouseenter', {}, VERTEX_LAYER);
      expect(map.canvas.style.cursor).toBe('crosshair');
      map.fire('mouseleave', {}, VERTEX_LAYER);
      expect(map.canvas.style.cursor).toBe('crosshair');

      await wrapper.setProps({ drawMode: false, editable: false });
      map.fire('mouseenter', {}, VERTEX_LAYER);
      map.fire('mouseleave', {}, VERTEX_LAYER);
      expect(map.canvas.style.cursor).toBe('');
    });
  });

  // @test unit: unmounting removes the map and the window mouseup listener; a map that arrives after unmount (the wizard closed while maplibre loads) is removed at once and gets no layers or listeners
  describe('unmounting', () => {
    it('removes the map and the window mouseup listener', async () => {
      const addEventListener = vi.spyOn(window, 'addEventListener');
      const removeEventListener = vi.spyOn(window, 'removeEventListener');
      const { wrapper, map } = await mountLoadedMap({ aoi: SQUARE, editable: true });
      const windowMouseUp = addEventListener.mock.calls.find(([type]) => String(type) === 'mouseup')?.[1];
      expect(windowMouseUp).toBeTypeOf('function');

      unmount(wrapper);

      expect(map.remove).toHaveBeenCalledTimes(1);
      expect(removeEventListener).toHaveBeenCalledWith('mouseup', windowMouseUp);
    });

    it('removes a map that arrives after unmount, without setting it up', async () => {
      let resolveMap!: () => void;
      mocks.createMaplibreMap.mockImplementation(
        (container: HTMLElement, options: { center: Position; zoom: number }) =>
          new Promise((resolve) => {
            resolveMap = () => resolve(createFakeMap(container, options));
          })
      );
      const { wrapper } = await mountMap({ aoi: SQUARE, editable: true });
      await vi.waitFor(() => expect(mocks.createMaplibreMap).toHaveBeenCalled());

      unmount(wrapper);
      resolveMap();
      await settle();
      const { map } = createdMaps[0]!;

      expect(map.remove).toHaveBeenCalledTimes(1);
      expect(map.layers).toEqual([]);
      expect(map.listenerCount()).toBe(0);
    });

    it('stops setting up a map whose loading ends after unmount', async () => {
      loadMapsOnTheirOwn = false;
      const { wrapper } = await mountMap({ aoi: SQUARE, editable: true });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      await settle();
      const { map } = createdMaps[0]!;

      unmount(wrapper);
      createdMaps[0]!.load();
      await settle();

      expect(map.remove).toHaveBeenCalledTimes(1);
      expect(map.layers).toEqual([]);
      expect(map.listenerCount()).toBe(0);
    });
  });
});
