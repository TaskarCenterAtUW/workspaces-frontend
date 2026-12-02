// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import DashboardMap from '~/components/dashboard/Map.vue';

import type { BoundingBox } from '~/types/bbox';
import type { Workspace } from '~/types/workspaces';

const mocks = vi.hoisted(() => ({
  createMaplibreMap: vi.fn(),
  getWorkspaceBbox: vi.fn(),
  loadWorkspaceMetadata: vi.fn()
}));

// maplibre-gl needs WebGL: the map is a fake whose loading each test controls.
vi.mock('~/util/map-style', () => ({ createMaplibreMap: mocks.createMaplibreMap }));
vi.mock('~/services/index', () => ({
  workspacesClient: {
    clone: (signal?: AbortSignal) => ({
      getWorkspaceBbox: (id: number) => mocks.getWorkspaceBbox(id, signal)
    })
  }
}));
vi.mock('~/services/workspace-metadata', () => ({ loadWorkspaceMetadata: mocks.loadWorkspaceMetadata }));

type Bounds = [[number, number], [number, number]];
type Listener = (event: Record<string, unknown>) => void;

class FakeMap {
  readonly #listeners = new Map<string, Set<Listener>>();
  readonly areaSource = { setData: vi.fn() };
  readonly addSource = vi.fn();
  readonly addLayer = vi.fn();
  readonly getSource = vi.fn(() => this.areaSource);
  readonly resize = vi.fn();
  readonly jumpTo = vi.fn();
  readonly remove = vi.fn();
  readonly cameraForBounds = vi.fn(([[west, south], [east, north]]: Bounds) => ({
    center: [(west + east) / 2, (south + north) / 2] as [number, number],
    zoom: 12
  }));

  on(type: string, listener: Listener) {
    if (!this.#listeners.has(type)) {
      this.#listeners.set(type, new Set());
    }
    this.#listeners.get(type)!.add(listener);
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
}

interface CreatedMap {
  map: FakeMap;
  /** Loads the style, then the map, as maplibre fires 'style.load' then 'load'. */
  load(): void;
}

const fakeMaplibre = {
  LngLat: { convert: ([lng, lat]: [number, number]) => ({ lng, lat }) }
};

let createdMaps: CreatedMap[] = [];
let loadMapsOnTheirOwn = true;

function createFakeMap() {
  const map = new FakeMap();
  let ready!: () => void;
  const created: CreatedMap = {
    map,
    load: () => {
      map.fire('style.load');
      ready();
    }
  };
  createdMaps.push(created);

  if (loadMapsOnTheirOwn) {
    setTimeout(created.load);
  }

  return {
    maplibregl: fakeMaplibre,
    map,
    ready: new Promise<void>((resolve) => {
      ready = resolve;
    })
  };
}

const resizeObservers: { callback: () => void }[] = [];

class FakeResizeObserver {
  constructor(readonly callback: () => void) {
    resizeObservers.push(this);
  }

  observe() {}
  unobserve() {}
  disconnect() {}
}

// Binary-exact coordinates, so the fitted center compares exactly.
const BBOX: BoundingBox = { min_lon: -122.5, min_lat: 47.5, max_lon: -122.25, max_lat: 47.75 };
const OTHER_BBOX: BoundingBox = { min_lon: -71.25, min_lat: 42.25, max_lon: -71, max_lat: 42.5 };

function rectangle({ min_lon, min_lat, max_lon, max_lat }: BoundingBox) {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [min_lon, min_lat],
        [min_lon, max_lat],
        [max_lon, max_lat],
        [max_lon, min_lat],
        [min_lon, min_lat]
      ]]
    }
  };
}

function boundsOf({ min_lon, min_lat, max_lon, max_lat }: BoundingBox): Bounds {
  return [[min_lon, min_lat], [max_lon, max_lat]];
}

const DATASET_AREA = {
  type: 'Polygon',
  coordinates: [[[-122.35, 47.62], [-122.3, 47.62], [-122.3, 47.66], [-122.35, 47.66], [-122.35, 47.62]]]
};
const DATASET_AREA_BOUNDS: Bounds = [[-122.35, 47.62], [-122.3, 47.66]];

function metadataWithArea(area: unknown) {
  return { metadata: { dataset_detail: { dataset_area: area } } };
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 1,
    type: 'osw',
    title: 'Seattle Sidewalks',
    tdeiProjectGroupId: '11111111-1111-1111-1111-111111111111',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    createdBy: '22222222-2222-2222-2222-222222222222',
    createdByName: 'Tester',
    externalAppAccess: 0,
    importStatus: 'completed',
    ...overrides
  };
}

interface PendingBbox {
  id: number;
  signal?: AbortSignal;
  resolve(bbox: BoundingBox | undefined): void;
  reject(error: unknown): void;
}

/** Holds every bbox request until the test answers it. */
function holdBboxRequests(): PendingBbox[] {
  const requests: PendingBbox[] = [];
  mocks.getWorkspaceBbox.mockImplementation((id: number, signal?: AbortSignal) =>
    new Promise((resolve, reject) => {
      requests.push({ id, signal, resolve, reject });
    })
  );
  return requests;
}

const mounted: { unmount(): void }[] = [];

async function mountMap(props: { workspace: Workspace }) {
  const wrapper = await mountSuspended(DashboardMap, { props });
  mounted.push(wrapper);
  return wrapper;
}

type MapWrapper = Awaited<ReturnType<typeof mountMap>>;

/** Runs pending promise callbacks and animation frames. */
async function settle() {
  await flushPromises();
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  await flushPromises();
}

function surfaceShown(wrapper: MapWrapper): boolean {
  return (wrapper.get('.workspace-map-surface').element as HTMLElement).style.display !== 'none';
}

function spinnerShown(wrapper: MapWrapper): boolean {
  return wrapper.find('.spinner-border').exists();
}

async function expectAreaShown(wrapper: MapWrapper, area: unknown) {
  await vi.waitFor(() => {
    expect(createdMaps.at(-1)?.map.areaSource.setData).toHaveBeenLastCalledWith(area);
    expect(surfaceShown(wrapper)).toBe(true);
  });
  expect(spinnerShown(wrapper)).toBe(false);
}

const ERROR_TEXT = 'The map preview could not be loaded.';

beforeEach(() => {
  createdMaps = [];
  loadMapsOnTheirOwn = true;
  resizeObservers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  mocks.createMaplibreMap.mockReset().mockImplementation(async () => createFakeMap());
  mocks.getWorkspaceBbox.mockReset().mockImplementation(async (id: number) => (id === 2 ? OTHER_BBOX : BBOX));
  mocks.loadWorkspaceMetadata.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  vi.unstubAllGlobals();
});

describe('DashboardMap', () => {
  it('fetches the bbox and shows the area once importStatus changes from "in-progress" to done', async () => {
    const shown = reactive(workspace({ importStatus: 'in-progress' }));
    const wrapper = await mountMap({ workspace: shown });
    await settle();

    expect(wrapper.text()).toContain('Workspace setup is in progress.');
    expect(mocks.getWorkspaceBbox).not.toHaveBeenCalled();

    shown.importStatus = 'completed';

    await expectAreaShown(wrapper, rectangle(BBOX));
    expect(mocks.getWorkspaceBbox).toHaveBeenCalledWith(1, expect.anything());
    expect(wrapper.text()).not.toContain('Workspace setup is in progress.');
  });

  it('shows a spinner, not the map surface, until the bbox and then the map have loaded', async () => {
    const requests = holdBboxRequests();
    loadMapsOnTheirOwn = false;
    const wrapper = await mountMap({ workspace: workspace() });
    await settle();

    expect(spinnerShown(wrapper)).toBe(true);
    expect(surfaceShown(wrapper)).toBe(false);

    requests[0]!.resolve(BBOX);
    await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
    await settle();

    expect(spinnerShown(wrapper)).toBe(true);
    expect(surfaceShown(wrapper)).toBe(false);

    createdMaps[0]!.load();

    await expectAreaShown(wrapper, rectangle(BBOX));
  });

  describe('when the preview fails', () => {
    async function expectError(wrapper: MapWrapper) {
      await vi.waitFor(() => expect(wrapper.text()).toContain(ERROR_TEXT));
      expect(spinnerShown(wrapper)).toBe(false);
      expect(surfaceShown(wrapper)).toBe(false);
    }

    it('shows the error when the bbox request fails', async () => {
      mocks.getWorkspaceBbox.mockRejectedValue(new Error('500 Internal Server Error'));

      const wrapper = await mountMap({ workspace: workspace() });

      await expectError(wrapper);
      expect(mocks.createMaplibreMap).not.toHaveBeenCalled();
    });

    it('shows the error when the map can\'t be created', async () => {
      mocks.createMaplibreMap.mockRejectedValue(new Error('Failed to initialize WebGL'));

      const wrapper = await mountMap({ workspace: workspace() });

      await expectError(wrapper);
    });

    it('shows the error when the map reports an error before its style has loaded', async () => {
      loadMapsOnTheirOwn = false;
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      await settle();

      createdMaps[0]!.map.fire('error', { error: new Error('Failed to fetch the style') });

      await expectError(wrapper);
    });

    it('still loads the map after an error once its style has loaded, such as a tile failing', async () => {
      loadMapsOnTheirOwn = false;
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      await settle();
      const { map } = createdMaps[0]!;

      map.fire('style.load');
      map.fire('error', { error: new Error('Tile 14/2620/5718 failed') });
      createdMaps[0]!.load();

      await expectAreaShown(wrapper, rectangle(BBOX));
      expect(wrapper.text()).not.toContain(ERROR_TEXT);
    });
  });

  describe('a failed map setup', () => {
    it('is retried when the next workspace is shown, after the map could not be created', async () => {
      mocks.createMaplibreMap.mockRejectedValueOnce(new Error('Failed to initialize WebGL'));
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(wrapper.text()).toContain(ERROR_TEXT));

      await wrapper.setProps({ workspace: workspace({ id: 2 }) });

      await expectAreaShown(wrapper, rectangle(OTHER_BBOX));
      expect(mocks.createMaplibreMap).toHaveBeenCalledTimes(2);
    });

    it('is retried, with a new map, when the next workspace is shown after the map failed to load', async () => {
      loadMapsOnTheirOwn = false;
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));
      await settle();
      createdMaps[0]!.map.fire('error', { error: new Error('Failed to fetch the style') });
      await vi.waitFor(() => expect(wrapper.text()).toContain(ERROR_TEXT));

      loadMapsOnTheirOwn = true;
      await wrapper.setProps({ workspace: workspace({ id: 2 }) });

      await vi.waitFor(() => expect(createdMaps).toHaveLength(2));
      await expectAreaShown(wrapper, rectangle(OTHER_BBOX));
      expect(createdMaps[0]!.map.remove).toHaveBeenCalled();
    });
  });

  describe('the area', () => {
    it('outlines the metadata\'s dataset_area when its bounds are valid, and fits the view to it', async () => {
      mocks.loadWorkspaceMetadata.mockResolvedValue(metadataWithArea(DATASET_AREA));

      const wrapper = await mountMap({ workspace: workspace() });

      await expectAreaShown(wrapper, DATASET_AREA);
      const { map } = createdMaps[0]!;
      await vi.waitFor(() => expect(map.jumpTo).toHaveBeenCalled());
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(DATASET_AREA_BOUNDS, { padding: 24 });
      expect(map.jumpTo).toHaveBeenLastCalledWith(map.cameraForBounds.mock.results.at(-1)!.value);
    });

    it('reads a dataset_area from metadata sent as a JSON string', async () => {
      mocks.loadWorkspaceMetadata.mockResolvedValue(JSON.stringify(metadataWithArea(DATASET_AREA)));

      const wrapper = await mountMap({ workspace: workspace() });

      await expectAreaShown(wrapper, DATASET_AREA);
    });

    it.each<[string, () => void]>([
      ['the metadata has no dataset_area', () => mocks.loadWorkspaceMetadata.mockResolvedValue(metadataWithArea(undefined))],
      ['the dataset_area\'s bounds are invalid', () => mocks.loadWorkspaceMetadata.mockResolvedValue(metadataWithArea({
        type: 'Polygon',
        // Latitude and longitude swapped, so the "latitudes" are out of range.
        coordinates: [[[47.62, -122.35], [47.62, -122.3], [47.66, -122.3], [47.62, -122.35]]]
      }))],
      ['the metadata fails to load', () => mocks.loadWorkspaceMetadata.mockRejectedValue(new Error('404 Not Found'))]
    ])('outlines the bbox rectangle, and fits the view to it, when %s', async (_, arrange) => {
      arrange();

      const wrapper = await mountMap({ workspace: workspace() });

      await expectAreaShown(wrapper, rectangle(BBOX));
      const { map } = createdMaps[0]!;
      await vi.waitFor(() => expect(map.jumpTo).toHaveBeenCalled());
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(boundsOf(BBOX), { padding: 24 });
    });

    it('emits centerLoaded with the fitted view\'s latitude, longitude and zoom', async () => {
      const wrapper = await mountMap({ workspace: workspace() });

      await vi.waitFor(() => expect(wrapper.emitted('centerLoaded')).toBeDefined());

      expect(wrapper.emitted('centerLoaded')!.at(-1)).toEqual([{ latitude: 47.625, longitude: -122.375, zoom: 12 }]);
      const { map } = createdMaps[0]!;
      expect(map.resize).toHaveBeenCalled();
    });
  });

  describe('when the container resizes', () => {
    async function resizeContainer() {
      resizeObservers.at(-1)!.callback();
      await settle();
    }

    async function shownMap() {
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(wrapper.emitted('centerLoaded')).toHaveLength(1));
      await settle();
      return { wrapper, map: createdMaps[0]!.map };
    }

    it('fits the view to the area again', async () => {
      const { wrapper, map } = await shownMap();
      const fits = map.jumpTo.mock.calls.length;
      const resizes = map.resize.mock.calls.length;

      await resizeContainer();

      expect(map.resize.mock.calls.length).toBeGreaterThan(resizes);
      expect(map.jumpTo).toHaveBeenCalledTimes(fits + 1);
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(boundsOf(BBOX), { padding: 24 });
      expect(wrapper.emitted('centerLoaded')).toHaveLength(2);
    });

    it('keeps fitting the view after a move that is not the user\'s', async () => {
      const { map } = await shownMap();
      const fits = map.jumpTo.mock.calls.length;

      map.fire('movestart');
      await resizeContainer();

      expect(map.jumpTo).toHaveBeenCalledTimes(fits + 1);
    });

    it.each<[string, () => Event]>([
      ['panned', () => new MouseEvent('mousedown')],
      ['zoomed', () => new WheelEvent('wheel')]
    ])('keeps the view once the user has %s the map, until another workspace is shown', async (_, originalEvent) => {
      const { wrapper, map } = await shownMap();
      const fits = map.jumpTo.mock.calls.length;

      map.fire('movestart', { originalEvent: originalEvent() });
      await resizeContainer();

      expect(map.resize).toHaveBeenCalled();
      expect(map.jumpTo).toHaveBeenCalledTimes(fits);
      expect(wrapper.emitted('centerLoaded')).toHaveLength(1);

      await wrapper.setProps({ workspace: workspace({ id: 2 }) });
      await vi.waitFor(() => expect(map.jumpTo).toHaveBeenCalledTimes(fits + 1));
      expect(map.cameraForBounds).toHaveBeenLastCalledWith(boundsOf(OTHER_BBOX), { padding: 24 });

      await resizeContainer();

      expect(map.jumpTo).toHaveBeenCalledTimes(fits + 2);
    });
  });

  describe('switching workspace before the first\'s area is shown', () => {
    async function expectOnlyTheLatestArea(wrapper: MapWrapper) {
      await expectAreaShown(wrapper, rectangle(OTHER_BBOX));
      expect(createdMaps).toHaveLength(1);
      const { map } = createdMaps[0]!;
      expect(map.areaSource.setData).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(map.jumpTo).toHaveBeenCalled());
      expect(map.cameraForBounds).not.toHaveBeenCalledWith(boundsOf(BBOX), expect.anything());
    }

    it('shows only the latest workspace\'s area when its bbox had not returned', async () => {
      const requests = holdBboxRequests();
      const wrapper = await mountMap({ workspace: workspace() });
      await settle();

      await wrapper.setProps({ workspace: workspace({ id: 2 }) });
      await settle();

      expect(requests.map(request => request.id)).toEqual([1, 2]);
      expect(requests[0]!.signal?.aborted).toBe(true);

      // The first workspace's bbox arrives after all; it must not be drawn.
      requests[0]!.resolve(BBOX);
      await settle();

      expect(createdMaps).toHaveLength(0);
      expect(spinnerShown(wrapper)).toBe(true);

      requests[1]!.resolve(OTHER_BBOX);

      await expectOnlyTheLatestArea(wrapper);
    });

    it('shows only the latest workspace\'s area when the map was still loading', async () => {
      loadMapsOnTheirOwn = false;
      const wrapper = await mountMap({ workspace: workspace() });
      await vi.waitFor(() => expect(createdMaps).toHaveLength(1));

      await wrapper.setProps({ workspace: workspace({ id: 2 }) });
      await settle();

      expect(spinnerShown(wrapper)).toBe(true);

      createdMaps[0]!.load();

      await expectOnlyTheLatestArea(wrapper);
    });
  });
});
