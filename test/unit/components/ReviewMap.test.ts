// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { flushPromises } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewMap from '~/components/review/Map.vue';
import { $CHANGESET, $FEEDBACK, $FIXME, $NOTE, ReviewListItem } from '~/services/review';
import { prepareAdiffForMap } from '~/util/adiff';
import { bingImageryStyle } from '~/util/map-style';

import type { AdiffAction, AdiffWay, AugmentedDiff } from '~/types/adiff';
import type { OsmChangeset, OsmElement, OsmFixme, OsmNote, OsmNoteComment } from '~/types/osm';
import type { TdeiFeedback } from '~/types/tdei';

// maplibre-gl needs WebGL, so the map, its popups and the adiff viewer are
// fakes that record what the component asks of them. LngLatBounds stays real.
const fakes = vi.hoisted(() => {
  type Listener = (event: { type: string }) => void;
  type Padding = { top: number; bottom: number; left: number; right: number };
  type LngLat = { lng: number; lat: number };
  type LngLatLike = LngLat | [number, number];

  const toLngLat = (center: LngLatLike): LngLat =>
    Array.isArray(center) ? { lng: center[0], lat: center[1] } : { lng: center.lng, lat: center.lat };

  const state = {
    maps: [] as FakeMap[],
    popups: [] as FakePopup[],
    viewers: [] as FakeViewer[],
    // Thrown by `new Map()`, as MapLibre throws in a browser without WebGL2.
    mapCreationError: undefined as Error | undefined,
    // How setStyle loads the style: on its own (MapLibre does so on the next
    // animation frame), only when the test fires 'style.load', or not at all.
    styleLoading: 'auto' as 'auto' | 'manual' | 'throw',
    // The map's size in CSS pixels: its canvas's, and so the camera's.
    canvas: { clientWidth: 1200, clientHeight: 900 },
    // What the viewer reports as its diff's bounds, [west, south, east, north].
    // Binary-exact, so the framed center compares exactly.
    viewerBounds: [-122.5, 47.5, -122.25, 47.75] as [number, number, number, number]
  };

  // MapLibre can't fit bounds when the padding leaves no room for them.
  const leavesRoom = (padding: number | Padding) => {
    const { top, bottom, left, right } = typeof padding === 'number'
      ? { top: padding, bottom: padding, left: padding, right: padding }
      : padding;

    return left + right <= state.canvas.clientWidth && top + bottom <= state.canvas.clientHeight;
  };

  class FakeMap {
    readonly listeners = new Map<string, Set<Listener>>();
    readonly onceListeners = new Map<string, Set<Listener>>();
    // Every method called after remove(); MapLibre allows none.
    readonly callsAfterRemove: string[] = [];
    removed = false;
    center: LngLat = { lng: 0, lat: 0 };
    zoom = 0;
    readonly sources = new Map<string, unknown>();
    readonly layers: { id: string; [key: string]: unknown }[] = [];

    readonly setStyle = vi.fn((_style: unknown, _options?: unknown) => {
      this.record('setStyle');

      if (state.styleLoading === 'throw') {
        throw new Error('Style is not done loading.');
      }

      // A new style replaces everything drawn on the old one.
      this.sources.clear();
      this.layers.length = 0;

      if (state.styleLoading === 'auto') {
        queueMicrotask(() => this.fire('style.load'));
      }
    });

    readonly cameraForBounds = vi.fn((bounds: [number, number, number, number], options: { padding: number | Padding; maxZoom: number }) => {
      this.record('cameraForBounds');

      if (!leavesRoom(options.padding)) {
        return undefined;
      }

      const [west, south, east, north] = bounds;
      return { center: { lng: (west + east) / 2, lat: (south + north) / 2 }, zoom: 16 };
    });

    readonly jumpTo = vi.fn((camera: { center: LngLatLike; zoom: number }) => {
      this.record('jumpTo');
      this.center = toLngLat(camera.center);
      this.zoom = camera.zoom;
    });

    // Like MapLibre's, leaves the camera where it is when it can't fit the bounds.
    readonly fitBounds = vi.fn((bounds: { getCenter(): LngLat }, options: { padding: number | Padding }) => {
      this.record('fitBounds');

      if (!leavesRoom(options.padding)) {
        return;
      }

      this.center = toLngLat(bounds.getCenter());
      this.zoom = 17;
    });

    readonly addSource = vi.fn((id: string, source: unknown) => {
      this.record('addSource');
      this.sources.set(id, source);
    });

    readonly addLayer = vi.fn((layer: { id: string }) => {
      this.record('addLayer');
      this.layers.push(layer);
    });

    readonly resize = vi.fn(() => this.record('resize'));

    readonly remove = vi.fn(() => {
      this.record('remove');
      this.removed = true;
    });

    constructor(readonly options: { container: HTMLElement; style: unknown }) {
      if (state.mapCreationError) {
        throw state.mapCreationError;
      }

      state.maps.push(this);
    }

    record(name: string) {
      if (this.removed) {
        this.callsAfterRemove.push(name);
      }
    }

    once(type: string, listener: Listener) {
      this.record('once');
      if (!this.onceListeners.has(type)) {
        this.onceListeners.set(type, new Set());
      }
      this.onceListeners.get(type)!.add(listener);
      return this;
    }

    off(type: string, listener: Listener) {
      this.record('off');
      this.listeners.get(type)?.delete(listener);
      this.onceListeners.get(type)?.delete(listener);
      return this;
    }

    listenerCount(type: string) {
      return (this.listeners.get(type)?.size ?? 0) + (this.onceListeners.get(type)?.size ?? 0);
    }

    fire(type: string) {
      const once = [...this.onceListeners.get(type) ?? []];
      this.onceListeners.get(type)?.clear();

      for (const listener of [...this.listeners.get(type) ?? [], ...once]) {
        listener({ type });
      }
    }

    getCenter() {
      this.record('getCenter');
      return { ...this.center };
    }

    getZoom() {
      this.record('getZoom');
      return this.zoom;
    }

    getCanvas() {
      this.record('getCanvas');
      return state.canvas;
    }
  }

  class FakePopup {
    lngLat?: [number, number];
    text?: string;
    map?: FakeMap;
    readonly remove = vi.fn();

    constructor(readonly options: Record<string, unknown>) {
      state.popups.push(this);
    }

    setLngLat(lngLat: [number, number]) {
      this.lngLat = lngLat;
      return this;
    }

    setText(text: string) {
      this.text = text;
      return this;
    }

    addTo(map: FakeMap) {
      map.record('Popup.addTo');
      this.map = map;
      return this;
    }
  }

  type ClickHandler = ((event: object | null, action?: unknown) => void) | null;

  class FakeViewer {
    map?: FakeMap;
    readonly options: { onClick: ClickHandler; showElements: string[]; showActions: string[] };
    readonly select = vi.fn();
    readonly deselect = vi.fn();

    constructor(readonly adiff: unknown, options: { onClick: ClickHandler; showElements: string[]; showActions: string[] }) {
      // Like the real viewer, it keeps its own copy of the options.
      this.options = { ...options };
      state.viewers.push(this);
    }

    addTo(map: FakeMap) {
      map.record('viewer.addTo');
      this.map = map;
      return this;
    }

    bounds() {
      return state.viewerBounds;
    }

    // A click on the map, as the real viewer reports it: with the action of
    // the element clicked, with null where nothing is drawn, and not at all
    // once its onClick has been cleared.
    click(action?: unknown) {
      if (!this.options.onClick) {
        return;
      }

      if (action) {
        this.options.onClick({ point: { x: 0, y: 0 } }, action);
      }
      else {
        this.options.onClick(null);
      }
    }
  }

  return { state, FakeMap, FakePopup, FakeViewer };
});

const mocks = vi.hoisted(() => ({
  getAdiff: vi.fn(),
  getElementFull: vi.fn()
}));

vi.mock('maplibre-gl', async (importOriginal) => {
  const { LngLatBounds } = await importOriginal<typeof import('maplibre-gl')>();
  return { Map: fakes.FakeMap, Popup: fakes.FakePopup, LngLatBounds };
});
vi.mock('@osmcha/maplibre-adiff-viewer', () => ({ MapLibreAugmentedDiffViewer: fakes.FakeViewer }));
// Points maplibre-gl at its worker through a ?worker&url import.
vi.mock('~/util/maplibre-worker', () => ({}));
vi.mock('~/services/index', () => ({
  changesetManager: { getAdiff: mocks.getAdiff },
  osmClient: { getElementFull: mocks.getElementFull }
}));

type FakeMap = InstanceType<typeof fakes.FakeMap>;

const resizeObservers: FakeResizeObserver[] = [];

class FakeResizeObserver {
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();

  constructor(readonly callback: () => void) {
    resizeObservers.push(this);
  }
}

// The page's visibility, which a test can change as a browser does when the
// tab is sent to the background or brought back.
let visibilityState: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState) {
  visibilityState = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const CHANGESET_ERROR = 'Could not display changeset data. Try again or select a different changeset.';

function changeset(id = 4242): ReviewListItem {
  return new ReviewListItem($CHANGESET, {
    id,
    created_at: new Date('2026-06-10T10:00:00Z'),
    closed_at: new Date('2026-06-10T10:05:00Z'),
    open: false,
    user: 'mapper_jane',
    uid: 7,
    min_lat: 47.604,
    min_lon: -122.336,
    max_lat: 47.606,
    max_lon: -122.334,
    comments_count: 0,
    changes_count: 1,
    tags: {}
  } as unknown as OsmChangeset);
}

const FEEDBACK = {
  id: 555,
  location_latitude: 47.607,
  location_longitude: -122.338,
  feedback_text: 'This crossing is hard to navigate in a wheelchair'
} as TdeiFeedback;

function feedback(): ReviewListItem {
  return new ReviewListItem($FEEDBACK, FEEDBACK);
}

function note(comments: Partial<OsmNoteComment>[]): ReviewListItem {
  return new ReviewListItem($NOTE, {
    id: 99,
    status: 'open',
    lat: 47.605,
    lon: -122.335,
    created_at: new Date('2026-06-12T08:00:00Z'),
    comments
  } as OsmNote);
}

function fixme(overrides: Partial<OsmFixme> = {}): ReviewListItem {
  return new ReviewListItem($FIXME, {
    type: 'node',
    id: 5,
    version: 2,
    changeset: 4242,
    created_at: new Date('2026-06-15T09:00:00Z'),
    key: 'fixme',
    note: 'set stop_id to the agency\'s platform stop',
    lat: 47.605,
    lon: -122.335,
    tags: {},
    ...overrides
  });
}

function adiffWay(id: number, version: number): AdiffWay {
  return {
    type: 'way',
    id,
    version,
    changeset: 4242,
    timestamp: new Date('2026-06-10T10:00:00Z'),
    user: 'mapper_jane',
    uid: 7,
    tags: { highway: 'footway' },
    nodes: [
      { ref: 1, lat: 47.604, lon: -122.336 },
      { ref: 2, lat: 47.606, lon: -122.334 }
    ]
  };
}

const CREATED: AdiffAction = { type: 'create', new: adiffWay(5001, 1) };
const MODIFIED: AdiffAction = { type: 'modify', old: adiffWay(5002, 1), new: adiffWay(5002, 2) };

// A relation whose way member has a single node, so no geometry: it is dropped
// before the diff is drawn, while the node member is kept.
const RELATION_MODIFIED = {
  type: 'modify',
  old: { type: 'relation', id: 77, version: 1, changeset: 1, timestamp: new Date(0), user: 'a', uid: 1, members: [] },
  new: {
    type: 'relation',
    id: 77,
    version: 2,
    changeset: 4242,
    timestamp: new Date('2026-06-10T10:00:00Z'),
    user: 'mapper_jane',
    uid: 7,
    tags: { type: 'site' },
    members: [
      { type: 'way', ref: 10, role: 'outer', nodes: [{ ref: 1, lat: 47.604, lon: -122.336 }] },
      { type: 'node', ref: 3, role: 'entrance', lat: 47.605, lon: -122.335 }
    ]
  }
} as AdiffAction;

// An element shown only as context for the changes: "noop" is no change.
const CONTEXT = { type: 'noop', new: adiffWay(6001, 3) } as unknown as AdiffAction;

const DIFF: AugmentedDiff = { actions: [CREATED, MODIFIED, RELATION_MODIFIED, CONTEXT] };

function osmNode(id: number, lat: number, lon: number): OsmElement {
  return { type: 'node', id, lat, lon, version: 1, changeset: 1, timestamp: new Date(0), user: 'a', uid: 1 };
}

function osmWay(id: number, nodes: number[]): OsmElement {
  return { type: 'way', id, nodes, version: 1, changeset: 1, timestamp: new Date(0), user: 'a', uid: 1 };
}

function osmRelation(id: number, members: { type: 'node' | 'way' | 'relation'; ref: number }[]): OsmElement {
  return {
    type: 'relation',
    id,
    members: members.map(member => ({ ...member, role: '' })),
    version: 1,
    changeset: 1,
    timestamp: new Date(0),
    user: 'a',
    uid: 1
  };
}

type Model = 'loading' | 'emptyChangeset' | 'mapError' | 'currentDiff';

const mounted = new Set<{ unmount(): void }>();

// Every value the component has set each model to, in order. Recorded through
// the update listeners, which outlive the component (its emitted() doesn't).
const modelSets = new WeakMap<object, Record<Model, unknown[]>>();

async function mountMap(item?: ReviewListItem) {
  const models: Record<Model, unknown[]> = { loading: [], emptyChangeset: [], mapError: [], currentDiff: [] };
  const wrapper = await mountSuspended(ReviewMap, {
    props: {
      'workspaceId': 1,
      item,
      'onUpdate:loading': (value: unknown) => models.loading.push(value),
      'onUpdate:emptyChangeset': (value: unknown) => models.emptyChangeset.push(value),
      'onUpdate:mapError': (value: unknown) => models.mapError.push(value),
      'onUpdate:currentDiff': (value: unknown) => models.currentDiff.push(value)
    }
  });
  mounted.add(wrapper);
  modelSets.set(wrapper, models);
  await settle();
  return wrapper;
}

type MapWrapper = Awaited<ReturnType<typeof mountMap>>;

interface ReviewMapApi {
  getLatLonZoom(): { lat: number; lon: number; zoom: number } | undefined;
  retry(): Promise<void>;
}

function api(wrapper: MapWrapper): ReviewMapApi {
  return wrapper.vm as unknown as ReviewMapApi;
}

function unmount(wrapper: MapWrapper) {
  mounted.delete(wrapper);
  wrapper.unmount();
}

/** Runs pending promise callbacks, with real timers. */
async function settle() {
  await flushPromises();
  await flushPromises();
}

/** Runs pending promise callbacks, with fake timers. */
async function settleFake() {
  await vi.advanceTimersByTimeAsync(0);
}

/** Every value the component has set the model to, in order. */
function sets(wrapper: MapWrapper, model: Model): unknown[] {
  return modelSets.get(wrapper)![model];
}

/** The model's current value: its default (false for a boolean), or what the component last set. */
function current(wrapper: MapWrapper, model: Model): unknown {
  const defaults: Record<Model, unknown> = { loading: false, emptyChangeset: false, mapError: null, currentDiff: undefined };
  const values = sets(wrapper, model);
  return values.length ? values.at(-1) : defaults[model];
}

function theMap(): FakeMap {
  expect(fakes.state.maps).toHaveLength(1);
  return fakes.state.maps[0]!;
}

function lastViewer() {
  return fakes.state.viewers.at(-1)!;
}

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibilityState });
});

afterAll(() => {
  Reflect.deleteProperty(document, 'visibilityState');
});

beforeEach(() => {
  fakes.state.maps.length = 0;
  fakes.state.popups.length = 0;
  fakes.state.viewers.length = 0;
  fakes.state.mapCreationError = undefined;
  fakes.state.styleLoading = 'auto';
  fakes.state.canvas = { clientWidth: 1200, clientHeight: 900 };
  visibilityState = 'visible';
  resizeObservers.length = 0;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  mocks.getAdiff.mockReset().mockResolvedValue(DIFF);
  mocks.getElementFull.mockReset().mockResolvedValue([osmNode(5, 47.605, -122.335)]);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const wrapper of mounted) {
    wrapper.unmount();
  }
  mounted.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ReviewMap', () => {
  it('creates a map with the Bing imagery style that resizes with its container, and removes both on unmount', async () => {
    const wrapper = await mountMap();
    const map = theMap();
    const container = wrapper.find('.review-map').element;

    expect(map.options).toEqual({ container, style: bingImageryStyle() });

    const [observer] = resizeObservers;
    expect(observer!.observe).toHaveBeenCalledWith(container);
    observer!.callback();
    expect(map.resize).toHaveBeenCalledTimes(1);

    unmount(wrapper);

    expect(observer!.disconnect).toHaveBeenCalled();
    expect(map.remove).toHaveBeenCalled();
  });

  describe('when the map can\'t be created', () => {
    it('says so in its place, and the items selected draw nothing and show no spinner or error', async () => {
      const error = new Error('WebGL2 is required to display this map.');
      fakes.state.mapCreationError = error;

      const wrapper = await mountMap(changeset());

      expect(wrapper.find('.review-map-failed').text()).toBe('The map could not be loaded.');
      expect(console.error).toHaveBeenCalledWith('Could not create the review map.', error);
      expect(resizeObservers).toHaveLength(0);

      await wrapper.setProps({ item: feedback() });
      await settle();
      await wrapper.setProps({ item: undefined });
      await settle();

      expect(mocks.getAdiff).not.toHaveBeenCalled();
      expect(fakes.state.popups).toHaveLength(0);
      expect(sets(wrapper, 'loading')).not.toContain(true);
      expect(current(wrapper, 'loading')).toBe(false);
      expect(sets(wrapper, 'mapError')).toEqual([]);
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();
    });
  });

  describe('unmounting while an item is still loading', () => {
    it('ends a changeset\'s draw while its diff is being fetched', async () => {
      const diff = deferred<AugmentedDiff>();
      mocks.getAdiff.mockReturnValue(diff.promise);
      const wrapper = await mountMap(changeset());
      const map = theMap();
      const mapErrors = sets(wrapper, 'mapError').length;

      unmount(wrapper);
      diff.resolve(DIFF);
      await settle();

      expect(map.callsAfterRemove).toEqual([]);
      expect(fakes.state.viewers).toHaveLength(0);
      expect(sets(wrapper, 'mapError')).toHaveLength(mapErrors);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('ends a draw waiting for the style to reload, and doesn\'t fail it 15 s later', async () => {
      const wrapper = await mountMap();
      const map = theMap();
      vi.useFakeTimers();
      fakes.state.styleLoading = 'manual';
      await wrapper.setProps({ item: changeset() });
      await settleFake();
      expect(map.setStyle).toHaveBeenCalledTimes(2);
      const mapErrors = sets(wrapper, 'mapError').length;
      const loadings = sets(wrapper, 'loading').length;

      unmount(wrapper);
      await vi.advanceTimersByTimeAsync(20_000);

      expect(map.callsAfterRemove).toEqual([]);
      expect(fakes.state.viewers).toHaveLength(0);
      expect(sets(wrapper, 'mapError')).toHaveLength(mapErrors);
      expect(sets(wrapper, 'loading')).toHaveLength(loadings);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('ends a fixme\'s draw while its element is being fetched', async () => {
      const element = deferred<OsmElement[]>();
      mocks.getElementFull.mockReturnValue(element.promise);
      const wrapper = await mountMap(fixme());
      const map = theMap();
      expect(mocks.getElementFull).toHaveBeenCalled();

      unmount(wrapper);
      element.resolve([osmNode(5, 47.605, -122.335)]);
      await settle();

      expect(map.callsAfterRemove).toEqual([]);
      expect(fakes.state.popups).toHaveLength(0);
      expect(console.error).not.toHaveBeenCalled();
    });
  });

  describe('each new selection', () => {
    it('removes the previous item\'s popup and drawing before drawing', async () => {
      const wrapper = await mountMap(feedback());
      const map = theMap();
      const [feedbackPopup] = fakes.state.popups;

      mocks.getElementFull.mockResolvedValue([osmWay(20, [1, 2]), osmNode(1, 47.6, -122.34), osmNode(2, 47.61, -122.33)]);
      await wrapper.setProps({ item: fixme({ type: 'way', id: 20 }) });
      await settle();

      expect(feedbackPopup!.remove).toHaveBeenCalled();
      expect(feedbackPopup!.remove.mock.invocationCallOrder[0]).toBeLessThan(map.setStyle.mock.invocationCallOrder.at(-1)!);
      expect(map.setStyle).toHaveBeenLastCalledWith(bingImageryStyle(), { diff: false });
      expect([...map.sources.keys()]).toEqual(['fixme-element']);
      const fixmePopup = fakes.state.popups.at(-1)!;

      await wrapper.setProps({ item: changeset() });
      await settle();

      expect(fixmePopup.remove).toHaveBeenCalled();
      expect(map.setStyle).toHaveBeenCalledTimes(3);
      expect([...map.sources.keys()]).toEqual([]);
      expect(lastViewer().map).toBe(map);
    });

    it('first clears emptyChangeset and mapError, as a retry does', async () => {
      mocks.getAdiff.mockResolvedValue({ actions: [] });
      const wrapper = await mountMap(changeset());
      expect(current(wrapper, 'emptyChangeset')).toBe(true);

      mocks.getAdiff.mockReturnValue(new Promise(() => {}));
      await wrapper.setProps({ item: changeset(9001) });

      expect(current(wrapper, 'emptyChangeset')).toBe(false);

      mocks.getAdiff.mockRejectedValue(new Error('500 Internal Server Error'));
      await wrapper.setProps({ item: changeset(9002) });
      await settle();
      expect(current(wrapper, 'mapError')).toBe(CHANGESET_ERROR);

      mocks.getAdiff.mockReturnValue(new Promise(() => {}));
      void api(wrapper).retry();
      await settle();

      expect(current(wrapper, 'mapError')).toBeNull();
      expect(current(wrapper, 'loading')).toBe(true);
    });
  });

  describe('with no item selected', () => {
    it('removes any popup, reloads the style and ends loading', async () => {
      mocks.getAdiff.mockReturnValue(new Promise(() => {}));
      const wrapper = await mountMap(feedback());
      const map = theMap();
      const [popup] = fakes.state.popups;
      await wrapper.setProps({ item: changeset() });
      expect(current(wrapper, 'loading')).toBe(true);
      const styles = map.setStyle.mock.calls.length;

      await wrapper.setProps({ item: undefined });
      await settle();

      expect(popup!.remove).toHaveBeenCalled();
      expect(map.setStyle).toHaveBeenCalledTimes(styles + 1);
      expect(current(wrapper, 'loading')).toBe(false);
    });

    it('still ends loading when the style can\'t be reloaded, without an error', async () => {
      mocks.getAdiff.mockReturnValue(new Promise(() => {}));
      const wrapper = await mountMap(changeset());
      fakes.state.styleLoading = 'throw';

      await wrapper.setProps({ item: undefined });
      await settle();

      expect(current(wrapper, 'loading')).toBe(false);
      expect(sets(wrapper, 'mapError')).not.toContain(CHANGESET_ERROR);
    });

    it('still ends loading when the style doesn\'t load within 15 s, without an error', async () => {
      mocks.getAdiff.mockReturnValue(new Promise(() => {}));
      const wrapper = await mountMap(changeset());
      const map = theMap();
      vi.useFakeTimers();
      fakes.state.styleLoading = 'manual';

      await wrapper.setProps({ item: undefined });
      await vi.advanceTimersByTimeAsync(15_000);

      expect(current(wrapper, 'loading')).toBe(false);
      expect(sets(wrapper, 'mapError')).not.toContain(CHANGESET_ERROR);
      expect(map.listenerCount('style.load')).toBe(0);
    });
  });

  describe('a changeset', () => {
    it('is drawn from its diff, with its changes and their context, and framed', async () => {
      const item = changeset();
      const wrapper = await mountMap();
      const map = theMap();

      await wrapper.setProps({ item });

      expect(current(wrapper, 'loading')).toBe(true);

      await settle();

      expect(mocks.getAdiff).toHaveBeenCalledWith(1, item.data, false);
      const viewer = lastViewer();
      expect(viewer.options).toMatchObject({
        showElements: ['node', 'way', 'relation'],
        showActions: ['create', 'modify', 'delete', 'noop']
      });
      expect(viewer.adiff).toEqual(prepareAdiffForMap(DIFF));
      expect(viewer.adiff).not.toEqual(DIFF);
      expect(viewer.map).toBe(map);

      expect(map.cameraForBounds).toHaveBeenCalledWith(fakes.state.viewerBounds, {
        padding: { top: 200, bottom: 200, left: 200, right: 200 },
        maxZoom: 18
      });
      expect(map.jumpTo).toHaveBeenCalledWith(map.cameraForBounds.mock.results.at(-1)!.value);
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.625, lon: -122.375, zoom: 16 });
      expect(current(wrapper, 'loading')).toBe(false);
      expect(current(wrapper, 'emptyChangeset')).toBe(false);
      expect(current(wrapper, 'mapError')).toBeNull();
    });

    it.each([
      ['a phone in portrait', 390, 786],
      ['a phone in landscape', 492, 332],
      ['a desktop window under 800 px tall', 928, 742]
    ])('is framed on %s (%i×%i), with no more than a quarter of the map as padding', async (_, width, height) => {
      fakes.state.canvas = { clientWidth: width, clientHeight: height };
      const wrapper = await mountMap(changeset());
      const map = theMap();

      const [, { padding }] = map.cameraForBounds.mock.calls.at(-1)!;
      expect(padding).toEqual({
        top: Math.min(200, height / 4),
        bottom: Math.min(200, height / 4),
        left: Math.min(200, width / 4),
        right: Math.min(200, width / 4)
      });
      expect(map.jumpTo).toHaveBeenCalled();
      expect(api(wrapper).getLatLonZoom()).toMatchObject({ lat: 47.625, lon: -122.375 });
    });

    it('with no create, modify or delete actions sets emptyChangeset, draws nothing and leaves the camera', async () => {
      const wrapper = await mountMap(feedback());
      const map = theMap();
      mocks.getAdiff.mockResolvedValue({ actions: [CONTEXT] });

      await wrapper.setProps({ item: changeset() });
      await settle();

      expect(current(wrapper, 'emptyChangeset')).toBe(true);
      expect(current(wrapper, 'loading')).toBe(false);
      expect(fakes.state.viewers).toHaveLength(0);
      expect(map.jumpTo).toHaveBeenCalledTimes(1);
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.607, lon: -122.338, zoom: 18 });
    });

    it('is drawn without waiting for the sidebar\'s osmChange preload', async () => {
      const item = changeset();
      item.loadingChangeset = true;
      item.oscPromise = new Promise(() => {});

      const wrapper = await mountMap(item);

      expect(mocks.getAdiff).toHaveBeenCalled();
      expect(lastViewer().map).toBe(theMap());
      expect(current(wrapper, 'loading')).toBe(false);
    });

    it('is drawn when the osmChange preload fails', async () => {
      const item = changeset();
      const preload = Promise.reject(new Error('500 Internal Server Error'));
      preload.catch(() => {});
      item.loadingChangeset = true;
      item.oscPromise = preload;

      const wrapper = await mountMap(item);

      expect(lastViewer().map).toBe(theMap());
      expect(sets(wrapper, 'mapError')).toEqual([]);
    });

    describe('that can\'t be displayed', () => {
      async function expectError(wrapper: MapWrapper, cause: unknown) {
        expect(current(wrapper, 'mapError')).toBe(CHANGESET_ERROR);
        expect(console.error).toHaveBeenCalledWith('Could not display changeset data on the review map.', cause);
        expect(current(wrapper, 'loading')).toBe(false);
        expect(fakes.state.viewers).toHaveLength(0);
      }

      it('shows an error when its diff can\'t be fetched, and retry() asks for a fresh diff', async () => {
        const cause = new Error('500 Internal Server Error');
        mocks.getAdiff.mockRejectedValue(cause);
        const item = changeset();
        const wrapper = await mountMap(item);

        await expectError(wrapper, cause);

        mocks.getAdiff.mockResolvedValue(DIFF);
        await api(wrapper).retry();
        await settle();

        expect(mocks.getAdiff).toHaveBeenLastCalledWith(1, item.data, true);
        expect(current(wrapper, 'mapError')).toBeNull();
        expect(lastViewer().map).toBe(theMap());
      });

      it('shows an error when setStyle throws', async () => {
        const wrapper = await mountMap();
        fakes.state.styleLoading = 'throw';

        await wrapper.setProps({ item: changeset() });
        await settle();

        await expectError(wrapper, expect.objectContaining({ message: 'Style is not done loading.' }));
      });

      it('shows an error when the style doesn\'t load within 15 s while the page is visible', async () => {
        const wrapper = await mountMap();
        const map = theMap();
        vi.useFakeTimers();
        fakes.state.styleLoading = 'manual';

        await wrapper.setProps({ item: changeset() });
        await vi.advanceTimersByTimeAsync(14_900);

        expect(current(wrapper, 'mapError')).toBeNull();
        expect(current(wrapper, 'loading')).toBe(true);

        await vi.advanceTimersByTimeAsync(100);

        await expectError(wrapper, expect.objectContaining({ message: 'Timed out loading the review map style.' }));
        expect(map.listenerCount('style.load')).toBe(0);
      });
    });
  });

  describe('on a hidden page (a background tab)', () => {
    async function drawWithManualStyle() {
      const wrapper = await mountMap();
      const map = theMap();
      vi.useFakeTimers();
      fakes.state.styleLoading = 'manual';
      return { wrapper, map };
    }

    it('waits for the page to be shown instead of failing after 15 s, then draws', async () => {
      const { wrapper, map } = await drawWithManualStyle();
      setVisibility('hidden');

      await wrapper.setProps({ item: changeset() });
      await vi.advanceTimersByTimeAsync(60_000);

      expect(current(wrapper, 'mapError')).toBeNull();
      expect(current(wrapper, 'loading')).toBe(true);
      expect(console.error).not.toHaveBeenCalled();

      setVisibility('visible');
      // The shown page runs the animation frame that loads the style.
      map.fire('style.load');
      await settleFake();

      expect(lastViewer().map).toBe(map);
      expect(current(wrapper, 'loading')).toBe(false);
      expect(current(wrapper, 'mapError')).toBeNull();
    });

    it('counts only the time the page is visible towards the 15 s', async () => {
      const { wrapper } = await drawWithManualStyle();

      await wrapper.setProps({ item: changeset() });
      await vi.advanceTimersByTimeAsync(10_000);
      setVisibility('hidden');
      await vi.advanceTimersByTimeAsync(60_000);
      setVisibility('visible');
      await vi.advanceTimersByTimeAsync(4_900);

      expect(current(wrapper, 'mapError')).toBeNull();

      await vi.advanceTimersByTimeAsync(100);

      expect(current(wrapper, 'mapError')).toBe(CHANGESET_ERROR);
      expect(current(wrapper, 'loading')).toBe(false);
    });
  });

  describe('a feedback item or note', () => {
    it('shows a feedback item\'s text in a popup at its location, and jumps there', async () => {
      const wrapper = await mountMap(feedback());
      const map = theMap();
      const [popup] = fakes.state.popups;

      expect(popup!.options).toEqual({ closeButton: false, closeOnClick: false });
      expect(popup!.lngLat).toEqual([-122.338, 47.607]);
      expect(popup!.text).toBe(FEEDBACK.feedback_text);
      expect(popup!.map).toBe(map);
      expect(map.jumpTo).toHaveBeenCalledWith({ center: [-122.338, 47.607], zoom: 18 });
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.607, lon: -122.338, zoom: 18 });
      expect(current(wrapper, 'loading')).toBe(false);
    });

    it.each([
      ['its first comment\'s text', [{ text: 'Curb ramp is missing here' }, { text: 'Still missing' }], 'Curb ramp is missing here'],
      ['"(empty)" when it has no comments', [], '(empty)']
    ])('shows a note\'s %s in a popup at its location, and jumps there', async (_, comments, text) => {
      const wrapper = await mountMap(note(comments));
      const [popup] = fakes.state.popups;

      expect(popup!.options).toEqual({ closeButton: false, closeOnClick: false });
      expect(popup!.lngLat).toEqual([-122.335, 47.605]);
      expect(popup!.text).toBe(text);
      expect(theMap().jumpTo).toHaveBeenCalledWith({ center: [-122.335, 47.605], zoom: 18 });
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.605, lon: -122.335, zoom: 18 });
    });
  });

  describe('a fixme', () => {
    const LINES = ['!=', ['geometry-type'], 'Point'];
    const POINTS = ['==', ['geometry-type'], 'Point'];
    const RED = '#ff3d00';
    const GREY = 'hsla(0, 0%, 45%, 0.5)';

    function drawn(map: FakeMap) {
      return (map.sources.get('fixme-element') as { data: GeoJSON.FeatureCollection } | undefined)?.data;
    }

    it('fetches a node and draws it as a red dot over a grey casing, with its note, at zoom 19', async () => {
      const wrapper = await mountMap(fixme());
      const map = theMap();

      expect(mocks.getElementFull).toHaveBeenCalledWith(1, 'node', 5);
      expect(map.addSource).toHaveBeenCalledWith('fixme-element', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [expect.objectContaining({ geometry: { type: 'Point', coordinates: [-122.335, 47.605] } })] }
      });
      expect(map.layers).toEqual([
        expect.objectContaining({ id: 'fixme-element-line-casing', type: 'line', filter: LINES, paint: expect.objectContaining({ 'line-color': GREY }) }),
        expect.objectContaining({ id: 'fixme-element-node-casing', type: 'circle', filter: POINTS, paint: expect.objectContaining({ 'circle-color': GREY }) }),
        expect.objectContaining({ id: 'fixme-element-line', type: 'line', filter: LINES, paint: expect.objectContaining({ 'line-color': RED }) }),
        expect.objectContaining({ id: 'fixme-element-node', type: 'circle', filter: POINTS, paint: expect.objectContaining({ 'circle-color': RED }) })
      ]);
      expect(map.layers.every(layer => layer.source === 'fixme-element')).toBe(true);

      const [popup] = fakes.state.popups;
      expect(popup!.options).toEqual({ closeButton: false, closeOnClick: false });
      expect(popup!.lngLat).toEqual([-122.335, 47.605]);
      expect(popup!.text).toBe('set stop_id to the agency\'s platform stop');
      expect(map.jumpTo).toHaveBeenCalledWith({ center: [-122.335, 47.605], zoom: 19 });
      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.605, lon: -122.335, zoom: 19 });
    });

    it.each([
      ['an open way as a line', [1, 2, 3], 'LineString'],
      ['a closed way as its outline', [1, 2, 3, 1], 'Polygon']
    ])('draws %s and fits the view to it', async (_, nodes, geometryType) => {
      mocks.getElementFull.mockResolvedValue([
        osmWay(20, nodes),
        osmNode(1, 47.6, -122.34),
        osmNode(2, 47.61, -122.33),
        osmNode(3, 47.6, -122.32)
      ]);

      await mountMap(fixme({ type: 'way', id: 20, lat: 47.605, lon: -122.33 }));
      const map = theMap();

      expect(mocks.getElementFull).toHaveBeenCalledWith(1, 'way', 20);
      expect(drawn(map)!.features.map(feature => feature.geometry.type)).toEqual([geometryType]);
      const [bounds, options] = map.fitBounds.mock.calls.at(-1)!;
      expect((bounds as unknown as { toArray(): unknown }).toArray()).toEqual([[-122.34, 47.6], [-122.32, 47.61]]);
      expect(options).toEqual({ padding: { top: 80, bottom: 80, left: 80, right: 80 }, maxZoom: 20, duration: 0 });
      expect(fakes.state.popups[0]!.lngLat).toEqual([-122.33, 47.605]);
      expect(map.jumpTo).not.toHaveBeenCalled();
    });

    it.each([
      ['a map under 160 px wide', 150, 600],
      ['a map under 160 px tall', 600, 120],
      ['a 100 px square map', 100, 100]
    ])('frames a way on %s (%i×%i), with no more than a quarter of the map as padding', async (_, width, height) => {
      fakes.state.canvas = { clientWidth: width, clientHeight: height };
      mocks.getElementFull.mockResolvedValue([
        osmWay(20, [1, 2, 3]),
        osmNode(1, 47.6, -122.34),
        osmNode(2, 47.61, -122.33),
        osmNode(3, 47.6, -122.32)
      ]);

      const wrapper = await mountMap(fixme({ type: 'way', id: 20, lat: 47.605, lon: -122.33 }));

      const [, options] = theMap().fitBounds.mock.calls.at(-1)!;
      expect(options).toEqual({
        padding: {
          top: Math.min(80, height / 4),
          bottom: Math.min(80, height / 4),
          left: Math.min(80, width / 4),
          right: Math.min(80, width / 4)
        },
        maxZoom: 20,
        duration: 0
      });
      // The camera has moved to the way.
      const view = api(wrapper).getLatLonZoom();
      expect(view?.zoom).toBe(17);
      expect(view?.lat).toBeCloseTo(47.605);
      expect(view?.lon).toBeCloseTo(-122.33);
    });

    it('draws a relation\'s member ways and nodes, with its note at the middle of what was drawn', async () => {
      mocks.getElementFull.mockResolvedValue([
        osmRelation(30, [{ type: 'way', ref: 20 }, { type: 'node', ref: 4 }]),
        osmWay(20, [1, 2]),
        osmNode(1, 47.6, -122.34),
        osmNode(2, 47.61, -122.33),
        osmNode(4, 47.62, -122.32)
      ]);

      const wrapper = await mountMap(fixme({ type: 'relation', id: 30, lat: null, lon: null }));
      const map = theMap();

      expect(mocks.getElementFull).toHaveBeenCalledWith(1, 'relation', 30);
      expect(drawn(map)!.features.map(feature => feature.geometry.type)).toEqual(['LineString', 'Point']);
      const [popup] = fakes.state.popups;
      expect(popup!.lngLat![0]).toBeCloseTo(-122.33);
      expect(popup!.lngLat![1]).toBeCloseTo(47.61);
      expect(map.fitBounds).toHaveBeenCalled();
      expect(api(wrapper).getLatLonZoom()).toMatchObject({ zoom: 17 });
    });

    it('still shows the note at its location, at zoom 19, when its element can\'t be loaded', async () => {
      const cause = new Error('404 Not Found');
      mocks.getElementFull.mockRejectedValue(cause);

      const wrapper = await mountMap(fixme({ type: 'way', id: 20, lat: 47.605, lon: -122.33 }));
      const map = theMap();

      expect(console.warn).toHaveBeenCalledWith('Could not load way 20 to draw it.', cause);
      expect(map.addSource).not.toHaveBeenCalled();
      expect(fakes.state.popups[0]!.lngLat).toEqual([-122.33, 47.605]);
      expect(map.jumpTo).toHaveBeenCalledWith({ center: [-122.33, 47.605], zoom: 19 });
      expect(current(wrapper, 'mapError')).toBeNull();
    });

    it.each<[string, () => void]>([
      ['a relation that can\'t be loaded', () => mocks.getElementFull.mockRejectedValue(new Error('404 Not Found'))],
      ['a relation with only relation members', () => mocks.getElementFull.mockResolvedValue([
        osmRelation(30, [{ type: 'relation', ref: 31 }]),
        osmRelation(31, [])
      ])]
    ])('says there\'s no location to show for %s, with no popup', async (_, arrange) => {
      arrange();

      const wrapper = await mountMap(fixme({ type: 'relation', id: 30, lat: null, lon: null }));

      expect(current(wrapper, 'mapError')).toBe('This relation has no location to show on the map. Open it in the editor to see it.');
      expect(fakes.state.popups).toHaveLength(0);
      expect(current(wrapper, 'loading')).toBe(false);
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();
    });
  });

  describe('selecting another item while an earlier one is still loading', () => {
    it('discards a changeset whose diff arrives late, and keeps loading until the newest draw is done', async () => {
      const first = deferred<AugmentedDiff>();
      const second = deferred<AugmentedDiff>();
      mocks.getAdiff.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const wrapper = await mountMap(changeset());

      await wrapper.setProps({ item: changeset(9001) });
      first.resolve(DIFF);
      await settle();

      expect(fakes.state.viewers).toHaveLength(0);
      expect(current(wrapper, 'loading')).toBe(true);

      second.resolve(DIFF);
      await settle();

      expect(fakes.state.viewers).toHaveLength(1);
      expect(current(wrapper, 'loading')).toBe(false);
    });

    it('sets no error when the earlier draw fails', async () => {
      const first = deferred<AugmentedDiff>();
      mocks.getAdiff.mockReturnValueOnce(first.promise);
      const wrapper = await mountMap(changeset());

      await wrapper.setProps({ item: feedback() });
      await settle();
      first.reject(new Error('500 Internal Server Error'));
      await settle();

      expect(sets(wrapper, 'mapError')).toEqual([]);
      expect(console.error).not.toHaveBeenCalled();
      expect(fakes.state.popups).toHaveLength(1);
    });

    it.each<[string, () => ReviewListItem]>([
      ['a changeset', () => changeset()],
      ['a feedback item', feedback],
      ['a note', () => note([{ text: 'Curb ramp is missing here' }])],
      ['a fixme', fixme]
    ])('discards %s whose style was still reloading', async (_, earlier) => {
      const wrapper = await mountMap();
      const map = theMap();
      fakes.state.styleLoading = 'manual';

      await wrapper.setProps({ item: earlier() });
      await settle();
      await wrapper.setProps({ item: feedback() });
      await settle();
      map.fire('style.load');
      await settle();

      expect(fakes.state.viewers).toHaveLength(0);
      expect(fakes.state.popups.map(popup => popup.text)).toEqual([FEEDBACK.feedback_text]);
      expect(map.addSource).not.toHaveBeenCalled();
      expect(mocks.getElementFull).not.toHaveBeenCalled();
      expect(current(wrapper, 'loading')).toBe(false);
    });

    it('discards a fixme whose element arrives late', async () => {
      const element = deferred<OsmElement[]>();
      mocks.getElementFull.mockReturnValue(element.promise);
      const wrapper = await mountMap(fixme());
      const map = theMap();

      await wrapper.setProps({ item: feedback() });
      await settle();
      element.resolve([osmNode(5, 47.605, -122.335)]);
      await settle();

      expect(map.addSource).not.toHaveBeenCalled();
      expect(fakes.state.popups.map(popup => popup.text)).toEqual([FEEDBACK.feedback_text]);
      expect(current(wrapper, 'loading')).toBe(false);
    });
  });

  describe('clicks on the diff', () => {
    it('select the clicked element and set currentDiff, or clear both where nothing is drawn', async () => {
      const wrapper = await mountMap(changeset());
      const viewer = lastViewer();

      viewer.click(MODIFIED);

      expect(viewer.select).toHaveBeenCalledWith('way', 5002);
      expect(current(wrapper, 'currentDiff')).toEqual(MODIFIED);

      // An action with no new version selects its old one.
      const deleted = { type: 'delete', old: adiffWay(5003, 1) } as unknown as AdiffAction;
      viewer.click(deleted);

      expect(viewer.select).toHaveBeenLastCalledWith('way', 5003);
      expect(current(wrapper, 'currentDiff')).toEqual(deleted);

      viewer.click();

      expect(viewer.deselect).toHaveBeenCalled();
      expect(current(wrapper, 'currentDiff')).toBeUndefined();
    });

    it.each<[string, (wrapper: MapWrapper) => Promise<void>]>([
      ['another item', async (wrapper) => {
        await wrapper.setProps({ item: feedback() });
      }],
      ['another changeset', async (wrapper) => {
        await wrapper.setProps({ item: changeset(9001) });
      }],
      ['a retry', async (wrapper) => {
        await api(wrapper).retry();
      }]
    ])('are ignored from a diff that %s has replaced', async (_, replace) => {
      const wrapper = await mountMap(changeset());
      const replaced = lastViewer();
      replaced.click(MODIFIED);
      const currentDiffs = sets(wrapper, 'currentDiff').length;
      replaced.select.mockClear();

      await replace(wrapper);
      await settle();
      replaced.click(CREATED);
      replaced.click();

      expect(sets(wrapper, 'currentDiff')).toHaveLength(currentDiffs);
      expect(replaced.select).not.toHaveBeenCalled();
      expect(replaced.deselect).not.toHaveBeenCalled();
      for (const viewer of fakes.state.viewers.filter(viewer => viewer !== replaced)) {
        expect(viewer.select).not.toHaveBeenCalled();
        expect(viewer.deselect).not.toHaveBeenCalled();
      }
    });
  });

  describe('getLatLonZoom()', () => {
    it('is undefined until the camera has moved to an item, then the map\'s view', async () => {
      mocks.getAdiff.mockResolvedValue({ actions: [] });
      const wrapper = await mountMap(changeset());
      const map = theMap();

      expect(map.getCenter()).toEqual({ lng: 0, lat: 0 });
      expect(api(wrapper).getLatLonZoom()).toBeUndefined();

      mocks.getAdiff.mockRejectedValue(new Error('500 Internal Server Error'));
      await wrapper.setProps({ item: changeset(9001) });
      await settle();

      expect(api(wrapper).getLatLonZoom()).toBeUndefined();

      await wrapper.setProps({ item: feedback() });
      await settle();

      expect(api(wrapper).getLatLonZoom()).toEqual({ lat: 47.607, lon: -122.338, zoom: 18 });
    });
  });
});
