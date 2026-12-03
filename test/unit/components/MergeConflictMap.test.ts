// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConflictMap from '~/components/merge/ConflictMap.vue';
import { bingImageryStyle } from '~/util/map-style';
import { OsmElementLookup } from '~/util/osm';

import { osmNode, osmRelation, osmWay } from '../../mocks/osm-elements';

import type { FeatureCollection } from 'geojson';
import type { MergeConflict } from '~/services/merge';
import type { OsmElement } from '~/types/osm';

// maplibre-gl needs WebGL, so the map and its navigation control are fakes that
// record what the component asks of them. The map loads when the test says so.
const fakes = vi.hoisted(() => {
  type Bounds = [[number, number], [number, number]];

  const state = {
    maps: [] as FakeMap[],
    controls: [] as FakeNavigationControl[],
    // Thrown by `new Map()`, as MapLibre throws in a browser without WebGL2.
    mapCreationError: undefined as Error | undefined
  };

  class FakeMap {
    readonly listeners = new Map<string, Set<() => void>>();
    readonly sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    center = { lng: 0, lat: 0 };
    zoom = 0;

    readonly addControl = vi.fn();
    readonly addLayer = vi.fn();
    readonly resize = vi.fn();
    readonly remove = vi.fn();

    readonly addSource = vi.fn((id: string, _source: unknown) => {
      this.sources.set(id, { setData: vi.fn() });
    });

    readonly getSource = vi.fn((id: string) => this.sources.get(id));

    // Moves the camera to the middle of the bounds, as a fit does.
    readonly fitBounds = vi.fn(([[west, south], [east, north]]: Bounds, _options: unknown) => {
      this.center = { lng: (west + east) / 2, lat: (south + north) / 2 };
      this.zoom = 16;
    });

    constructor(readonly options: { container: HTMLElement; style: unknown }) {
      if (state.mapCreationError) {
        throw state.mapCreationError;
      }

      state.maps.push(this);
    }

    on(type: string, listener: () => void) {
      if (!this.listeners.has(type)) {
        this.listeners.set(type, new Set());
      }
      this.listeners.get(type)!.add(listener);
      return this;
    }

    fire(type: string) {
      for (const listener of this.listeners.get(type) ?? []) {
        listener();
      }
    }

    getCenter() {
      return { ...this.center };
    }

    getZoom() {
      return this.zoom;
    }
  }

  class FakeNavigationControl {
    constructor(readonly options: unknown) {
      state.controls.push(this);
    }
  }

  return { state, FakeMap, FakeNavigationControl };
});

// Also intercepts the component's dynamic import of maplibre-gl.
vi.mock('maplibre-gl', () => ({ Map: fakes.FakeMap, NavigationControl: fakes.FakeNavigationControl }));
// Points maplibre-gl at its worker through a ?worker&url import.
vi.mock('~/util/maplibre-worker', () => ({}));
// The API clients the Nuxt app's middleware imports, which this map never uses.
vi.mock('~/services/index', () => ({}));

type FakeMap = InstanceType<typeof fakes.FakeMap>;

const resizeObservers: FakeResizeObserver[] = [];

class FakeResizeObserver {
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();

  constructor(readonly callback: () => void) {
    resizeObservers.push(this);
  }
}

const RED = '#dc3545';
const BLUE = '#0d6efd';
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

// Binary-exact coordinates, so fitted centers compare exactly.
const A_POSITION = { lat: 47.5, lon: -122.5 };
const B_POSITION = { lat: 47.75, lon: -122.25 };

function point(lon: number, lat: number) {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: {} };
}

function line(...coordinates: [number, number][]) {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: {} };
}

function collection(...features: unknown[]) {
  return { type: 'FeatureCollection', features };
}

function conflictOf(a: OsmElement, b: OsmElement, number = 1): MergeConflict {
  return {
    number,
    kind: 'both-modified',
    type: a.type,
    elementId: a.id,
    a,
    b,
    geometryConflict: true,
    tagConflicts: [],
    mergedTags: {}
  };
}

/** Node 1, moved to a different place on each side. */
const NODE_CONFLICT = conflictOf(
  osmNode(1, { version: 2, ...A_POSITION }),
  osmNode(1, { version: 2, ...B_POSITION })
);

/** Node 2, moved on each side, somewhere else entirely. */
const OTHER_NODE_CONFLICT = conflictOf(
  osmNode(2, { version: 2, lat: 42.25, lon: -71.5 }),
  osmNode(2, { version: 2, lat: 42.5, lon: -71.25 }),
  2
);

/** A way that has a node in neither set on each side, so nothing to draw. */
const UNDRAWABLE_CONFLICT = conflictOf(osmWay(30, [1, 98]), osmWay(30, [1, 99]), 3);

interface Props {
  conflict?: MergeConflict;
  lookup?: OsmElementLookup;
  fallback?: OsmElementLookup;
}

const mounted = new Set<{ unmount(): void }>();

/** Mounts the map, and waits for maplibre to be imported and the map built. */
async function mountMap({ conflict, lookup = new OsmElementLookup(), fallback }: Props = {}) {
  const wrapper = await mountSuspended(ConflictMap, { props: { conflict, lookup, fallback } });
  mounted.add(wrapper);
  await vi.dynamicImportSettled();
  await flushPromises();
  return wrapper;
}

type MapWrapper = Awaited<ReturnType<typeof mountMap>>;

interface ConflictMapApi {
  getLatLonZoom(): { lat: number; lon: number; zoom: number } | undefined;
}

function api(wrapper: MapWrapper): ConflictMapApi {
  return wrapper.vm as unknown as ConflictMapApi;
}

function unmount(wrapper: MapWrapper) {
  mounted.delete(wrapper);
  wrapper.unmount();
}

function theMap(): FakeMap {
  expect(fakes.state.maps).toHaveLength(1);
  return fakes.state.maps[0]!;
}

/** What the map last drew for a side, or undefined if it has drawn nothing. */
function drawn(map: FakeMap, side: 'a' | 'b') {
  return map.sources.get(`conflict-${side}`)?.setData.mock.calls.at(-1)?.[0];
}

/** Mounts the map, loads it, and returns both. */
async function loadedMap(props: Props = {}) {
  const wrapper = await mountMap(props);
  const map = theMap();
  map.fire('load');
  return { wrapper, map };
}

beforeEach(() => {
  fakes.state.maps.length = 0;
  fakes.state.controls.length = 0;
  fakes.state.mapCreationError = undefined;
  resizeObservers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  for (const wrapper of mounted) {
    wrapper.unmount();
  }
  mounted.clear();
  vi.unstubAllGlobals();
});

describe('ConflictMap', () => {
  it('shows a legend over the map naming side A and side B', async () => {
    const wrapper = await mountMap();

    const swatches = wrapper.findAll('.conflict-map > .conflict-map-legend > span');
    expect(swatches.map(swatch => swatch.text())).toEqual(['A', 'B']);
    expect(swatches[0]!.find('.legend-swatch').classes()).toContain('legend-a');
    expect(swatches[1]!.find('.legend-swatch').classes()).toContain('legend-b');
  });

  it('creates a map with the Bing imagery style and a zoom-only control that resizes with its container, and removes both on unmount', async () => {
    const wrapper = await mountMap();
    const map = theMap();
    const container = wrapper.find('.conflict-map').element;

    expect(map.options).toEqual({ container, style: bingImageryStyle() });

    const [control] = fakes.state.controls;
    expect(control!.options).toEqual({ showCompass: false });
    expect(map.addControl).toHaveBeenCalledWith(control, 'top-right');

    const [observer] = resizeObservers;
    expect(observer!.observe).toHaveBeenCalledWith(container);
    observer!.callback();
    expect(map.resize).toHaveBeenCalledTimes(1);

    unmount(wrapper);

    expect(observer!.disconnect).toHaveBeenCalled();
    expect(map.remove).toHaveBeenCalled();
  });

  describe('unmounted before maplibre has loaded', () => {
    afterEach(() => {
      vi.doMock('~/util/maplibre-worker', () => ({}));
    });

    it('creates no map, and has no view to report', async () => {
      let finishLoading!: () => void;
      const loaded = new Promise<void>((resolve) => {
        finishLoading = resolve;
      });
      // Holds maplibre's import open until the test lets it finish.
      vi.doMock('~/util/maplibre-worker', async () => {
        await loaded;
        return {};
      });

      const wrapper = await mountSuspended(ConflictMap, {
        props: { conflict: NODE_CONFLICT, lookup: new OsmElementLookup() }
      });
      const { getLatLonZoom } = api(wrapper);

      expect(getLatLonZoom()).toBeUndefined();

      wrapper.unmount();
      finishLoading();
      await vi.dynamicImportSettled();
      await flushPromises();

      expect(fakes.state.maps).toHaveLength(0);
      expect(resizeObservers).toHaveLength(0);
      expect(getLatLonZoom()).toBeUndefined();
    });
  });

  describe('when the map can\'t be created', () => {
    afterEach(() => {
      vi.mocked(console.error).mockRestore();
    });

    it('says so in its place, without the legend, and a conflict selected draws nothing and has no view to report', async () => {
      const error = new Error('WebGL2 is required to display this map.');
      fakes.state.mapCreationError = error;
      vi.spyOn(console, 'error').mockImplementation(() => {});

      const wrapper = await mountMap({ conflict: NODE_CONFLICT });

      expect(wrapper.find('.conflict-map-failed').text()).toBe('The map could not be loaded.');
      expect(wrapper.find('.conflict-map-legend').exists()).toBe(false);
      expect(console.error).toHaveBeenCalledWith('Could not create the merge conflict map.', error);
      expect(fakes.state.maps).toHaveLength(0);
      expect(fakes.state.controls).toHaveLength(0);
      expect(resizeObservers).toHaveLength(0);

      await wrapper.setProps({ conflict: OTHER_NODE_CONFLICT });
      await flushPromises();

      expect(wrapper.find('.conflict-map-failed').exists()).toBe(true);
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();
    });
  });

  describe('when the map loads', () => {
    it('adds a red source and layers for side A and a blue one for side B, then draws the selected conflict', async () => {
      const wrapper = await mountMap({ conflict: NODE_CONFLICT });
      const map = theMap();

      expect(map.addSource).not.toHaveBeenCalled();

      map.fire('load');

      expect(map.addSource.mock.calls).toEqual([
        ['conflict-a', { type: 'geojson', data: EMPTY }],
        ['conflict-b', { type: 'geojson', data: EMPTY }]
      ]);
      expect(map.addLayer.mock.calls.map(([layer]) => layer)).toEqual([
        {
          id: 'conflict-a-line',
          type: 'line',
          source: 'conflict-a',
          filter: ['==', '$type', 'LineString'],
          paint: { 'line-color': RED, 'line-width': 3 }
        },
        {
          id: 'conflict-a-circle',
          type: 'circle',
          source: 'conflict-a',
          filter: ['==', '$type', 'Point'],
          paint: { 'circle-color': RED, 'circle-radius': 8, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
        },
        {
          id: 'conflict-b-line',
          type: 'line',
          source: 'conflict-b',
          filter: ['==', '$type', 'LineString'],
          paint: { 'line-color': BLUE, 'line-width': 3 }
        },
        {
          id: 'conflict-b-circle',
          type: 'circle',
          source: 'conflict-b',
          filter: ['==', '$type', 'Point'],
          paint: { 'circle-color': BLUE, 'circle-radius': 8, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
        }
      ]);
      expect(drawn(map, 'a')).toEqual(collection(point(A_POSITION.lon, A_POSITION.lat)));
      expect(drawn(map, 'b')).toEqual(collection(point(B_POSITION.lon, B_POSITION.lat)));
      expect(api(wrapper).getLatLonZoom()).toBeDefined();
    });

    it('draws nothing when no conflict is selected', async () => {
      const { wrapper, map } = await loadedMap();

      expect(map.addSource).toHaveBeenCalledTimes(2);
      expect(drawn(map, 'a')).toBeUndefined();
      expect(drawn(map, 'b')).toBeUndefined();
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();
    });
  });

  describe('a selection made before the map loads', () => {
    it('is drawn on load', async () => {
      const wrapper = await mountMap();
      const map = theMap();

      await wrapper.setProps({ conflict: NODE_CONFLICT });
      map.fire('load');

      expect(drawn(map, 'a')).toEqual(collection(point(A_POSITION.lon, A_POSITION.lat)));
      expect(map.fitBounds).toHaveBeenCalledTimes(1);
    });

    it('is drawn on load as it was last changed', async () => {
      const wrapper = await mountMap({ conflict: NODE_CONFLICT });
      const map = theMap();

      await wrapper.setProps({ conflict: OTHER_NODE_CONFLICT });
      map.fire('load');

      expect(drawn(map, 'a')).toEqual(collection(point(-71.5, 42.25)));
      expect(drawn(map, 'b')).toEqual(collection(point(-71.25, 42.5)));
      expect(map.fitBounds).toHaveBeenCalledTimes(1);
    });

    it('is kept even before maplibre has loaded', async () => {
      const wrapper = await mountSuspended(ConflictMap, {
        props: { conflict: NODE_CONFLICT, lookup: new OsmElementLookup() }
      });
      mounted.add(wrapper);
      await wrapper.setProps({ conflict: OTHER_NODE_CONFLICT });
      await vi.dynamicImportSettled();
      await flushPromises();
      const map = theMap();

      map.fire('load');

      expect(drawn(map, 'a')).toEqual(collection(point(-71.5, 42.25)));
    });

    it('draws nothing on load once it has been cleared', async () => {
      const wrapper = await mountMap({ conflict: NODE_CONFLICT });
      const map = theMap();

      await wrapper.setProps({ conflict: undefined });
      map.fire('load');

      expect(drawn(map, 'a')).toBeUndefined();
      expect(drawn(map, 'b')).toBeUndefined();
      expect(map.fitBounds).not.toHaveBeenCalled();
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();
    });
  });

  describe('a node conflict', () => {
    it('draws A\'s and B\'s positions as points and fits the view to both, jumping the first time and animating after', async () => {
      const { wrapper, map } = await loadedMap({ conflict: NODE_CONFLICT });

      expect(drawn(map, 'a')).toEqual(collection(point(-122.5, 47.5)));
      expect(drawn(map, 'b')).toEqual(collection(point(-122.25, 47.75)));
      expect(map.fitBounds).toHaveBeenCalledWith([[-122.5, 47.5], [-122.25, 47.75]], { padding: 80, maxZoom: 18, animate: false });

      await wrapper.setProps({ conflict: OTHER_NODE_CONFLICT });

      expect(map.fitBounds).toHaveBeenLastCalledWith([[-71.5, 42.25], [-71.25, 42.5]], { padding: 80, maxZoom: 18, animate: true });
    });
  });

  describe('a way conflict', () => {
    // Node 1 is in both sets at different places, so the merged set must win.
    const lookup = new OsmElementLookup([
      osmNode(1, { lat: 47.5, lon: -122.5 }),
      osmNode(2, { lat: 47.5, lon: -122.25 })
    ]);
    const fallback = new OsmElementLookup([
      osmNode(1, { lat: 40, lon: -100 }),
      osmNode(3, { lat: 47.75, lon: -122.25 })
    ]);
    const conflict = conflictOf(osmWay(10, [1, 2], { version: 2 }), osmWay(10, [1, 3], { version: 2 }));

    it('draws each side as a line through its nodes, from the merged set first and the ancestor where it lacks one', async () => {
      const { map } = await loadedMap({ conflict, lookup, fallback });

      expect(drawn(map, 'a')).toEqual(collection(line([-122.5, 47.5], [-122.25, 47.5])));
      expect(drawn(map, 'b')).toEqual(collection(line([-122.5, 47.5], [-122.25, 47.75])));
      expect(map.fitBounds).toHaveBeenCalledWith([[-122.5, 47.5], [-122.25, 47.75]], expect.anything());
    });

    it('uses only the merged set without an ancestor', async () => {
      const { map } = await loadedMap({ conflict, lookup });

      expect(drawn(map, 'a')).toEqual(collection(line([-122.5, 47.5], [-122.25, 47.5])));
      expect(drawn(map, 'b')).toEqual(EMPTY);
    });

    it.each([
      ['a node in neither set', [1, 99]],
      ['fewer than two nodes', [1]]
    ])('draws nothing for a side whose way has %s', async (_, nodes) => {
      const { map } = await loadedMap({
        conflict: conflictOf(osmWay(10, [1, 2]), osmWay(10, nodes)),
        lookup,
        fallback
      });

      expect(drawn(map, 'a')).toEqual(collection(line([-122.5, 47.5], [-122.25, 47.5])));
      expect(drawn(map, 'b')).toEqual(EMPTY);
    });
  });

  describe('a relation conflict', () => {
    it('draws its member nodes and ways, skipping members in neither set and member relations', async () => {
      const lookup = new OsmElementLookup([
        osmNode(1, { lat: 47.5, lon: -122.5 }),
        osmWay(10, [1, 3]),
        osmRelation(50, [{ type: 'node', ref: 1, role: '' }])
      ]);
      const fallback = new OsmElementLookup([osmNode(3, { lat: 47.75, lon: -122.25 })]);
      const relation = (members: [OsmElement['type'], number][]) => osmRelation(
        40,
        members.map(([type, ref]) => ({ type, ref, role: '' })),
        { version: 2 }
      );

      const { map } = await loadedMap({
        conflict: conflictOf(
          relation([['node', 1], ['way', 10], ['node', 999], ['way', 999], ['relation', 50]]),
          relation([['way', 10], ['relation', 50]])
        ),
        lookup,
        fallback
      });

      const way = line([-122.5, 47.5], [-122.25, 47.75]);
      expect(drawn(map, 'a')).toEqual(collection(point(-122.5, 47.5), way));
      expect(drawn(map, 'b')).toEqual(collection(way));
    });
  });

  describe('selecting another conflict', () => {
    it('replaces both sides\' drawings and fits the view to it', async () => {
      const { wrapper, map } = await loadedMap({ conflict: NODE_CONFLICT });

      await wrapper.setProps({ conflict: OTHER_NODE_CONFLICT });

      expect(drawn(map, 'a')).toEqual(collection(point(-71.5, 42.25)));
      expect(drawn(map, 'b')).toEqual(collection(point(-71.25, 42.5)));
      expect(map.fitBounds).toHaveBeenCalledTimes(2);
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 42.375, lon: -71.375, zoom: 16 });
    });

    it('empties both sides and keeps the view when the conflict has nothing to draw', async () => {
      const { wrapper, map } = await loadedMap({ conflict: NODE_CONFLICT });
      const view = api(wrapper).getLatLonZoom();

      await wrapper.setProps({ conflict: UNDRAWABLE_CONFLICT });

      expect(drawn(map, 'a')).toEqual(EMPTY);
      expect(drawn(map, 'b')).toEqual(EMPTY);
      expect(map.fitBounds).toHaveBeenCalledTimes(1);
      expect(api(wrapper).getLatLonZoom()).toEqual(view);
    });

    it('empties both sides when the selection is cleared', async () => {
      const { wrapper, map } = await loadedMap({ conflict: NODE_CONFLICT });

      await wrapper.setProps({ conflict: undefined });

      expect(drawn(map, 'a')).toEqual(EMPTY);
      expect(drawn(map, 'b')).toEqual(EMPTY);
    });
  });

  describe('getLatLonZoom()', () => {
    it('is undefined until a conflict has been fitted, then the map\'s view, and undefined after unmount', async () => {
      const { wrapper } = await loadedMap({ conflict: UNDRAWABLE_CONFLICT });
      const { getLatLonZoom } = api(wrapper);

      expect(getLatLonZoom()).toBeUndefined();

      await wrapper.setProps({ conflict: NODE_CONFLICT });

      expect(getLatLonZoom()).toEqual({ lat: 47.625, lon: -122.375, zoom: 16 });

      unmount(wrapper);

      expect(getLatLonZoom()).toBeUndefined();
    });
  });
});
