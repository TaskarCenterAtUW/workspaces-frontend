<!--
  Test outline → generated in test/unit/components/WorkspaceProjectDetailsProjectMap.test.ts and test/e2e/project-map.spec.ts
  @test unit: on mount, creates the map inside the "Project tasks map" region, centred on [-122.3321, 47.6062] at zoom 9 with its controls bottom-right, and adds no sources, layers or lock markers until the map has loaded
  @test unit: until the map has finished loading, a spinner shows and the map surface is hidden
  @test unit: when the map can't be created (e.g. no WebGL2) or fails to load (reports an error before its style has loaded), shows "The map could not be loaded." in its place, with no legend
  @test unit: an error once the map's style has loaded (e.g. a tile failing) doesn't stop the map loading, and one after it has loaded doesn't replace it
  @test unit: the "Task legend" lists Ready for mapping (#fde9aa), Ready for validation (#a8d8f8), More mapping required (#f8be90) and Completed (#aae8cd) with those swatch colours, then Locked; it shows when there is an AOI, a task, or a task grid with features, and is hidden when there are none
  @test unit: once loaded, adds GeoJSON sources for the AOI, its outline, the tasks and the task grid, and layers bottom to top: AOI fill, grid fill (polygons only), grid lines, task fill, dashed AOI outline, task outline, small-task outlines (smallTask cells only), so neither the grey grid lines nor the AOI's dashes cover a task's outline
  @test unit: each task is filled with its status's legend colour (Ready for mapping's when missing or unknown) at 0.45 opacity inside a 1.5px outline of a darker shade (#d0b24f, #5f98cc, #d08f57, #69b28d in legend order); the selected task fills at 0.9 inside a 4.5px #2f3661 outline
  @test unit: every grid feature gets a 2px #6f7c99 line; grid cells marked smallTask are filled red (#e05b5b, 0.7 opacity) inside a 6px #d83b3b outline, or green (#69b28d) inside #347c5b when also smallTaskKept; other cells are pale yellow (#fde9aa) at 0.4
  @test unit: the AOI source gets the AOI, and the outline source one MultiLineString of all its rings (every polygon's, for a MultiPolygon) minus rings under 2 positions, or no feature when none remain; with no AOI both get an empty FeatureCollection
  @test unit: the AOI fill is 0.3 opaque while nothing covers it and 0.08 once a task with geometry or a grid feature is shown
  @test unit: the task source gets one feature per task that has geometry, carrying its id, status and whether it is selected, with the selected task last so it draws on top; the grid source gets taskGrid, or an empty FeatureCollection when it is null
  @test unit: once loaded, fits the view (64px padding, maxZoom 14) to the tasks, else the task grid (its polygon and line features; other geometry ignored), else the AOI, skipping non-numeric positions and treating data with no usable position as absent; with nothing to fit it eases to the default centre at zoom 9
  @test unit: while the map container has zero width or height nothing is fitted; the first resize after load that gives it a size fits the data, and later resizes only resize the map, even when there was nothing to fit (no easing back to the default centre)
  @test unit: 300 ms after load the map sends its sources again and fits the view again, unless the user has panned or zoomed since (a move with an originalEvent: a drag, scroll, key or zoom button), so their move stands; the map's own moves don't count
  @test unit: after load, an AOI with a different outline, or tasks or a task grid whose outlines changed (one added, removed or moved), updates the sources and re-fits the view; values that arrive before the map loads are drawn once it does
  @test unit: a reload that changes no outline (e.g. the task list refreshed after an unlock, or the same AOI fetched again) updates the sources but leaves the view where it was
  @test unit: changing only selectedTaskId re-sends only the tasks, with the newly selected one last, and leaves the view where it was when that task is at least partly in view; a task entirely outside the view (e.g. picked from the Tasks list) is fitted into view on its own (64px padding, maxZoom 14), not with all the tasks
  @test unit: clicking a task's fill or outline emits select-task with that feature's id, and a feature without a non-empty string id emits nothing; hovering a task shows the pointer cursor and leaving it resets the cursor
  @test unit: each locked task with usable geometry gets a "Locked task #<number>" button marker at the centre of its bounding box, which emits select-task with the task's id when clicked; the markers are rebuilt only when the locked tasks change (a task that unlocks loses its marker, a newly locked one gains one), so a selection change or a reload with the same locks leaves them in place and a marker activated from the keyboard keeps focus
  @test unit: focusSmallTask(task) fits the view to that task (96px padding, maxZoom 18), and does nothing before the map has been created or when the geometry has no coordinates
  @test unit: unmounting removes the lock markers, stops observing resizes and removes the map, and nothing is drawn or fitted afterwards, even if the map loaded moments before; if it happens before the map has been created or has loaded, that map is removed and no observer, layers or markers are set up, without an error
  @test e2e: on a project page with tasks, the map loads with the "Task legend", each saved task filled in its status colour alone (no pale-yellow task grid under it tinting it) inside its status-coloured outline, and a "Locked task #<number>" button on each locked task
  @test e2e: where a task's edge runs along the project area's edge, the task's border (its status colour, or navy when selected) is drawn over the area's yellow dashes
  @test e2e: a pan made just after the map loads, before its refresh 300 ms later, isn't undone by that refresh
  @test e2e: clicking a task's polygon on the map opens the "Selected task actions" bar for that task and highlights the task, leaving the view where it was
  @test e2e: clicking a "Locked task #<number>" button opens the "Selected task actions" bar for that task
  @test e2e: a "Locked task #<number>" button activated from the keyboard selects its task and keeps focus
  @test e2e: picking a task from the Tasks list that is outside the map's view brings that task, not every task, into view
  @test e2e: when the browser can't create the map (no WebGL2), "The map could not be loaded." shows in its place with no legend, and the Tasks list still selects tasks
-->
<template>
  <!--
    - Renders the Area of Interest (AOI) as a semi-transparent fill with a dashed outline.
    - Renders individual project tasks as coloured polygons (colour = task status).
    - Renders a task-grid preview (used during the task-setup workflow).
    - Shows lock icons on the map canvas for tasks that are locked by a mapper.
    - Highlights the selected task and emits `select-task` when a task polygon is clicked.
  -->
  <section
    class="project-detail-map-shell"
    aria-label="Project tasks map"
  >
    <div
      v-show="mapReady"
      ref="mapRef"
      class="project-detail-map"
    />
    <div
      v-show="!mapReady"
      class="project-detail-map-notice"
      aria-live="polite"
    >
      <loading-spinner v-if="!mapLoadFailed" />
      <template v-else>
        <app-icon
          variant="error_outline"
          size="48"
        />
        <div>The map could not be loaded.</div>
      </template>
    </div>

    <div
      v-if="showLegend"
      class="project-detail-map-overlay"
    >
      <aside
        class="project-detail-map-legend"
        aria-label="Task legend"
      >
        <h2>Legend</h2>

        <ul>
          <li
            v-for="item in legendItems"
            :key="item.label"
          >
            <span
              class="project-detail-map-legend-swatch"
              :style="{ backgroundColor: item.color }"
            />
            {{ item.label }}
          </li>
          <li>
            <span class="project-detail-map-legend-lock">
              <app-icon
                variant="lock"
                size="18"
                no-margin
              />
            </span>
            Locked
          </li>
        </ul>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * ProjectMap.vue
 *
 * Interactive MapLibre GL map used on the project detail page.
 *
 * Layer stack (bottom to top):
 *   1. Base map (OpenFreeMap's Positron vector style, util/map-style.ts)
 *   2. AOI fill (semi-transparent yellow)
 *   3. Task-grid fill + line (preview grid shown before tasks are saved)
 *   4. Task fill (real saved tasks, colour-coded by status)
 *   5. AOI outline (dashed yellow line)
 *   6. Task outline (status-coloured, navy when selected), over the AOI's dashes
 *   7. Small-task outlines (tiny grid cells under review)
 *   8. Lock markers (DOM buttons rendered as MapLibre Markers above all layers)
 *
 * Data flow:
 *   props → computed FeatureCollections → `syncSources()` → MapLibre sources → rendered layers
 *   User clicks on task layer → `handleTaskClick` → emit('select-task', id) → parent page
 */
import type {
  Feature,
  FeatureCollection,
  LineString,
  MultiLineString,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';
import type {
  FillLayerSpecification,
  GeoJSONSource,
  LineLayerSpecification,
  MapLayerMouseEvent,
  Marker,
  PaddingOptions,
} from 'maplibre-gl';

import type {
  WorkspaceProjectAoiFeature,
  WorkspaceProjectTaskListItem,
} from '~/types/projects';
import type {
  ProjectWizardGeneratedTaskFeature,
  ProjectWizardGeneratedTaskFeatureCollection,
  ProjectWizardTaskPreviewFeatureCollection,
} from '~/types/project-wizard';
import type { MaplibreMapHandle } from '~/util/map-style';
import { createMaplibreMap } from '~/util/map-style';

interface Props {
  aoi: WorkspaceProjectAoiFeature | null;
  selectedTaskId?: string | null;
  taskGrid?: ProjectWizardGeneratedTaskFeatureCollection | ProjectWizardTaskPreviewFeatureCollection | null;
  tasks: WorkspaceProjectTaskListItem[];
}

const props = defineProps<Props>();
defineExpose({ focusSmallTask });
const emit = defineEmits<{
  'select-task': [taskId: string];
}>();

const mapRef = useTemplateRef<HTMLDivElement>('mapRef');

const AOI_SOURCE_ID = 'project-detail-aoi';
const AOI_OUTLINE_SOURCE_ID = 'project-detail-aoi-outline';
const TASK_SOURCE_ID = 'project-detail-tasks';
const TASK_GRID_SOURCE_ID = 'project-detail-task-grid';
const AOI_FILL_ID = 'project-detail-aoi-fill';
const AOI_LINE_ID = 'project-detail-aoi-line';
const TASK_FILL_ID = 'project-detail-task-fill';
const TASK_LINE_ID = 'project-detail-task-line';
const TASK_GRID_FILL_ID = 'project-detail-task-grid-fill';
const TASK_GRID_LINE_ID = 'project-detail-task-grid-line';
const SMALL_TASK_GRID_LINE_ID = 'project-detail-small-task-grid-line';
const DEFAULT_CENTER: [number, number] = [-122.3321, 47.6062];

/**
 * Concrete `[[minLng, minLat], [maxLng, maxLat]]` bounding-box tuple returned by the
 * local bounds helpers. Kept distinct from maplibre's broad `LngLatBoundsLike` union so
 * the corners can be safely indexed/destructured; it is still assignable to `LngLatBoundsLike`
 * (each corner is a valid `LngLatLike`) when handed to `fitBounds`.
 */
type BoundsTuple = [[number, number], [number, number]];

const emptyCollection: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

const legendItems = [
  { label: 'Ready for mapping', color: '#fde9aa' },
  { label: 'Ready for validation', color: '#a8d8f8' },
  { label: 'More mapping required', color: '#f8be90' },
  { label: 'Completed', color: '#aae8cd' },
];

let maplibregl: typeof import('maplibre-gl') | null = null;
let detailMap: import('maplibre-gl').Map | null = null;
let lockedTaskMarkers: Marker[] = [];
// The locked tasks the markers were built for, so they are rebuilt only when those change.
let lockedTaskMarkersKey: string | null = null;
let mapResizeObserver: ResizeObserver | null = null;
const mapReady = ref(false);
const mapLoadFailed = ref(false);
let unmounted = false;
let hasFittedInitialBounds = false;
// The outlines the view was last fitted to; the view is fitted again only when they change.
let fittedOutlines: string | null = null;
// Set once the user pans or zooms; the refresh shortly after load then keeps their view.
let userMovedMap = false;

const showLegend = computed(() =>
  !mapLoadFailed.value
  && (Boolean(props.aoi)
    || props.tasks.length > 0
    || Boolean(props.taskGrid?.features.length))
);

const taskFeatureCollection = computed<FeatureCollection<Polygon>>(() => {
  const sortedTasks = [...props.tasks].sort((a, b) => {
    const aSelected = a.id === props.selectedTaskId ? 1 : 0;
    const bSelected = b.id === props.selectedTaskId ? 1 : 0;
    return aSelected - bSelected;
  });

  return {
    type: 'FeatureCollection',
    features: sortedTasks
      .filter(task => task.geometry)
      .map(task => ({
        type: 'Feature',
        geometry: task.geometry as Polygon,
        properties: {
          id: task.id,
          selected: task.id === props.selectedTaskId,
          status: task.status,
          taskNumber: task.taskNumber,
          locked: task.locked,
        },
      })),
  };
});

const aoiOutlineFeatureCollection = computed<FeatureCollection<LineString | MultiLineString>>(() => ({
  type: 'FeatureCollection',
  features: props.aoi ? createOutlineFeatures(props.aoi.geometry) : [],
}));

/**
 * Pre-compute the center point of each locked task polygon.
 * This feeds `syncLockedTaskMarkers()` which places a lock-icon DOM button at each center.
 * We derive it as a computed so we only recalculate when tasks change, not on every map event.
 */
const lockedTaskMarkersData = computed(() =>
  props.tasks
    .filter(task => task.locked && task.geometry)
    .map((task) => {
      const center = getPolygonCenter(task.geometry as Polygon);

      return center
        ? {
            id: task.id,
            taskNumber: task.taskNumber,
            center,
          }
        : null;
    })
    .filter((item): item is { id: string; taskNumber: number; center: [number, number] } => item !== null)
);

/**
 *
 * Setup order:
 *   1. Create the Map instance.
 *   2. Add the navigation control (zoom buttons).
 *   3. Wait for the `load` event — sources/layers can only be added after the style is ready.
 *   4. Call ensureLayers() → bindInteractionHandlers() → syncSources() → fitMapToData().
 */
onMounted(async () => {
  const mapElement = mapRef.value;

  if (!mapElement) {
    return;
  }

  let handle: MaplibreMapHandle;

  try {
    handle = await createMaplibreMap(mapElement, { center: DEFAULT_CENTER, zoom: 9, controlPosition: 'bottom-right' });
  }
  catch {
    // maplibre-gl failed to load, or the browser can't create a map (e.g. no WebGL2).
    mapLoadFailed.value = true;
    return;
  }

  // The page was left while maplibre-gl was loading: drop the late map.
  if (unmounted) {
    handle.map.remove();
    return;
  }

  maplibregl = handle.maplibregl;
  detailMap = handle.map;

  mapResizeObserver = new ResizeObserver(() => {
    if (!detailMap) return;
    detailMap.resize();
    const container = detailMap.getContainer();
    if (container.clientWidth > 0 && container.clientHeight > 0 && !hasFittedInitialBounds && mapReady.value) {
      fitMapToData();
    }
  });
  mapResizeObserver.observe(mapElement);

  try {
    await whenLoaded(handle);
  }
  catch {
    if (detailMap) {
      mapLoadFailed.value = true;
      destroyMap();
    }
    return;
  }

  // The page was left while the map was loading; onBeforeUnmount removed it.
  if (!detailMap) {
    return;
  }

  detailMap.resize();
  ensureLayers();
  bindInteractionHandlers();
  syncSources();
  fitMapToData();
  mapReady.value = true;
  // Refresh shortly after load. It fits the view again only if the user hasn't panned or zoomed
  // meanwhile, so it never undoes their move.
  setTimeout(() => {
    if (!detailMap) return;
    syncSources();
    if (!userMovedMap) {
      fitMapToData();
    }
  }, 300);
});

/**
 * When any of the key data props change (AOI, tasks, task grid), push the updated
 * FeatureCollections into the MapLibre sources. The viewport is re-fitted only when an
 * outline changed: a reload with the same outlines (e.g. the task list after an unlock)
 * keeps the user's pan and zoom.
 *
**/
watch(
  [
    () => props.aoi,
    () => props.tasks,
    () => props.taskGrid,
    () => mapReady.value,
  ],
  () => {
    if (!mapReady.value) {
      return;
    }

    syncSources();

    const outlines = getDataOutlines();

    if (outlines !== fittedOutlines) {
      fittedOutlines = outlines;
      // Reset the fit flag so the new data is fitted, now or on the first resize that sizes the map.
      hasFittedInitialBounds = false;
      fitMapToData();
    }
  },
  { deep: true },
);

/**
 * Selecting a task re-sends only the tasks, so the selected one is highlighted and drawn on top,
 * and leaves the camera where it is. A task entirely outside the view (a pick from the Tasks list)
 * is brought into view on its own.
 */
watch(
  () => props.selectedTaskId,
  () => {
    if (!mapReady.value || !detailMap) {
      return;
    }

    (detailMap.getSource(TASK_SOURCE_ID) as GeoJSONSource | undefined)?.setData(taskFeatureCollection.value);
    showSelectedTask();
  }
);

/**
 * Clean up the map instance when the component is torn down.
 * Failing to call `.remove()` leaks WebGL contexts and event listeners.
 */
onBeforeUnmount(() => {
  unmounted = true;
  destroyMap();
});

function destroyMap() {
  clearLockedTaskMarkers();
  mapResizeObserver?.disconnect();
  mapResizeObserver = null;
  detailMap?.remove();
  detailMap = null;
}

/**
 * Resolves once the map has loaded. Rejects if it reports an error before its
 * style has loaded (e.g. the style can't be fetched), as it then never loads;
 * a later error, such as a tile failing, doesn't stop it loading.
 */
function whenLoaded(handle: MaplibreMapHandle): Promise<void> {
  return new Promise((resolve, reject) => {
    let styleLoaded = false;
    const onError = (event: { error: unknown }) => {
      if (!styleLoaded) {
        reject(event.error);
      }
    };

    handle.map.once('style.load', () => {
      styleLoaded = true;
    });
    handle.map.on('error', onError);
    void handle.ready.then(() => {
      handle.map.off('error', onError);
      resolve();
    });
  });
}

/**
 * The outlines the view is fitted to: the AOI's, the tasks' and the task grid's geometry.
 * Compared by value, because a reload brings new objects even when nothing moved.
 */
function getDataOutlines(): string {
  return JSON.stringify([
    props.aoi?.geometry ?? null,
    props.tasks.map(task => task.geometry ?? null),
    props.taskGrid?.features.map(feature => feature.geometry) ?? null
  ]);
}

/**
 *
 * Layer order (painter's algorithm — later layers paint over earlier ones):
 *   aoiFill → taskGridFill → taskGridLine → taskFill → aoiLine → taskLine → smallTaskGridLine
 */
function ensureLayers() {
  if (!detailMap || detailMap.getSource(AOI_SOURCE_ID)) {
    return;
  }

  detailMap.addSource(AOI_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  detailMap.addSource(AOI_OUTLINE_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  detailMap.addSource(TASK_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  detailMap.addSource(TASK_GRID_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  const aoiFillLayer: FillLayerSpecification = {
    id: AOI_FILL_ID,
    type: 'fill',
    source: AOI_SOURCE_ID,
    paint: {
      'fill-color': '#fde9aa',
      'fill-opacity': 0.3,
    },
  };

  const aoiLineLayer: LineLayerSpecification = {
    id: AOI_LINE_ID,
    type: 'line',
    source: AOI_OUTLINE_SOURCE_ID,
    paint: {
      'line-color': '#d8aa48',
      'line-width': 2.4,
      'line-dasharray': [2.2, 1.8],
      'line-opacity': 0.96,
    },
  };

  const taskFillLayer: FillLayerSpecification = {
    id: TASK_FILL_ID,
    type: 'fill',
    source: TASK_SOURCE_ID,
    paint: {
      'fill-color': [
        'match',
        ['coalesce', ['get', 'status'], 'ready_for_mapping'],
        'ready_for_validation', '#a8d8f8',
        'needs_more_mapping', '#f8be90',
        'completed', '#aae8cd',
        '#fde9aa',
      ],
      'fill-opacity': [
        'case',
        ['==', ['get', 'selected'], true],
        0.9,
        0.45,
      ],
    },
  };

  const taskLineLayer: LineLayerSpecification = {
    id: TASK_LINE_ID,
    type: 'line',
    source: TASK_SOURCE_ID,
    paint: {
      'line-color': [
        'case',
        ['==', ['get', 'selected'], true],
        '#2f3661',
        [
          'match',
          ['coalesce', ['get', 'status'], 'ready_for_mapping'],
          'ready_for_validation', '#5f98cc',
          'needs_more_mapping', '#d08f57',
          'completed', '#69b28d',
          '#d0b24f',
        ],
      ],
      'line-width': [
        'case',
        ['==', ['get', 'selected'], true],
        4.5,
        1.5,
      ],
      'line-opacity': 1,
    },
  };

  const taskGridFillLayer: FillLayerSpecification = {
    id: TASK_GRID_FILL_ID,
    type: 'fill',
    source: TASK_GRID_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      // Highlight the tiny slivers created where the grid meets the project boundary.
      'fill-color': [
        'case',
        ['==', ['get', 'smallTaskKept'], true], '#69b28d',
        ['==', ['get', 'smallTask'], true], '#e05b5b',
        '#fde9aa',
      ],
      'fill-opacity': ['case', ['==', ['get', 'smallTask'], true], 0.7, 0.4],
      'fill-outline-color': '#8f9ab1',
    },
  };

  const taskGridLineLayer: LineLayerSpecification = {
    id: TASK_GRID_LINE_ID,
    type: 'line',
    source: TASK_GRID_SOURCE_ID,
    paint: {
      'line-color': '#6f7c99',
      'line-width': 2,
      'line-opacity': 1,
    },
  };

  const smallTaskGridLineLayer: LineLayerSpecification = {
    id: SMALL_TASK_GRID_LINE_ID,
    type: 'line',
    source: TASK_GRID_SOURCE_ID,
    filter: ['==', ['get', 'smallTask'], true],
    paint: {
      'line-color': ['case', ['==', ['get', 'smallTaskKept'], true], '#347c5b', '#d83b3b'],
      'line-width': 6,
      'line-opacity': 1,
    },
  };

  // The grid's grey lines go under the tasks, and the task outlines over the AOI's dashes, so
  // neither covers a task's status-coloured or selected outline, even along the AOI's edge.
  detailMap.addLayer(aoiFillLayer);
  detailMap.addLayer(taskGridFillLayer);
  detailMap.addLayer(taskGridLineLayer);
  detailMap.addLayer(taskFillLayer);
  detailMap.addLayer(aoiLineLayer);
  detailMap.addLayer(taskLineLayer);
  detailMap.addLayer(smallTaskGridLineLayer);
}

function bindInteractionHandlers() {
  if (!detailMap) {
    return;
  }

  detailMap.on('mouseenter', TASK_FILL_ID, handleTaskMouseEnter);
  detailMap.on('mouseenter', TASK_LINE_ID, handleTaskMouseEnter);
  detailMap.on('mouseleave', TASK_FILL_ID, handleTaskMouseLeave);
  detailMap.on('mouseleave', TASK_LINE_ID, handleTaskMouseLeave);
  detailMap.on('click', TASK_FILL_ID, handleTaskClick);
  detailMap.on('click', TASK_LINE_ID, handleTaskClick);
  // A move from a drag, scroll, key or zoom button has an originalEvent; the map's own fits don't.
  detailMap.on('movestart', (event) => {
    if (event.originalEvent) {
      userMovedMap = true;
    }
  });
}
// sync the computed FeatureCollections into the MapLibre sources so they render on the map.
function syncSources() {
  if (!detailMap) {
    return;
  }

  const aoiSource = detailMap.getSource(AOI_SOURCE_ID) as GeoJSONSource | undefined;
  const aoiOutlineSource = detailMap.getSource(AOI_OUTLINE_SOURCE_ID) as GeoJSONSource | undefined;
  const taskSource = detailMap.getSource(TASK_SOURCE_ID) as GeoJSONSource | undefined;
  const taskGridSource = detailMap.getSource(TASK_GRID_SOURCE_ID) as GeoJSONSource | undefined;

  if (!aoiSource || !aoiOutlineSource || !taskSource || !taskGridSource) {
    return;
  }

  aoiSource.setData(props.aoi ?? emptyCollection);
  aoiOutlineSource.setData(aoiOutlineFeatureCollection.value);
  taskSource.setData(taskFeatureCollection.value);
  taskGridSource.setData(props.taskGrid ?? emptyCollection);

  // Once tasks or a generated grid exist, remove the AOI wash so the task cells stay legible.
  const hasTaskOverlay = taskFeatureCollection.value.features.length > 0
    || Boolean(props.taskGrid?.features.length);
  detailMap.setPaintProperty(AOI_FILL_ID, 'fill-opacity', hasTaskOverlay ? 0.08 : 0.3);

  syncLockedTaskMarkers();
}

function fitMapToData() {
  if (!detailMap) {
    return;
  }

  const container = detailMap.getContainer();
  if (container.clientWidth === 0 || container.clientHeight === 0) {
    return;
  }

  const aoiBounds = props.aoi ? getFeatureBounds(props.aoi.geometry) : null;
  const taskBounds = taskFeatureCollection.value.features.length > 0
    ? getFeatureCollectionBounds(taskFeatureCollection.value)
    : null;
  const taskGridBounds = props.taskGrid && props.taskGrid.features.length > 0
    ? getGenericFeatureCollectionBounds(props.taskGrid)
    : null;
  const bounds = taskBounds ?? taskGridBounds ?? aoiBounds;

  if (!bounds) {
    detailMap.easeTo({
      center: DEFAULT_CENTER,
      zoom: 9,
      duration: 400,
      essential: true,
    });
    // Fitted too: later resizes keep the user's view rather than easing back here.
    hasFittedInitialBounds = true;
    return;
  }

  detailMap.fitBounds(bounds, {
    padding: resolvePadding(),
    duration: 500,
    maxZoom: 14,
    essential: true,
  });

  hasFittedInitialBounds = true;
}

/** Fits the view to the selected task when it is entirely outside the view, e.g. picked from the Tasks list. */
function showSelectedTask() {
  const task = props.tasks.find(item => item.id === props.selectedTaskId);
  const bounds = task?.geometry ? getFeatureBounds(task.geometry) : null;

  if (!detailMap || !bounds || detailMap.getBounds().intersects(bounds)) {
    return;
  }

  detailMap.fitBounds(bounds, {
    padding: resolvePadding(),
    duration: 500,
    maxZoom: 14,
    essential: true
  });
}

function focusSmallTask(task: ProjectWizardGeneratedTaskFeature) {
  if (!detailMap) {
    return;
  }

  const bounds = getFeatureBounds(task.geometry);

  if (!bounds) {
    return;
  }

  detailMap.fitBounds(bounds, {
    padding: 96,
    duration: 600,
    maxZoom: 18,
    essential: true,
  });
}

function resolvePadding(): PaddingOptions {
  return {
    top: 64,
    right: 64,
    bottom: 64,
    left: 64,
  };
}

/**
 * Calculates a bounding box [[minLng, minLat], [maxLng, maxLat]] for any FeatureCollection.
 * Used for the task-grid where geometry types are mixed (Polygon + LineString).
 * Returns null if the collection has no valid geometries.
 */
function getGenericFeatureCollectionBounds(featureCollection: FeatureCollection): BoundsTuple | null {
  let minLongitude = Infinity;
  let minLatitude = Infinity;
  let maxLongitude = -Infinity;
  let maxLatitude = -Infinity;

  for (const feature of featureCollection.features) {
    const geometry = feature.geometry;
    if (
      !geometry
      || (geometry.type !== 'Polygon'
        && geometry.type !== 'MultiPolygon'
        && geometry.type !== 'LineString'
        && geometry.type !== 'MultiLineString')
    ) {
      continue;
    }

    const bounds = getAnyGeometryBounds(geometry);

    if (!bounds) {
      continue;
    }

    minLongitude = Math.min(minLongitude, bounds[0][0]);
    minLatitude = Math.min(minLatitude, bounds[0][1]);
    maxLongitude = Math.max(maxLongitude, bounds[1][0]);
    maxLatitude = Math.max(maxLatitude, bounds[1][1]);
  }

  if (!Number.isFinite(minLongitude)) {
    return null;
  }

  return [
    [minLongitude, minLatitude],
    [maxLongitude, maxLatitude],
  ];
}

/** Same as getGenericFeatureCollectionBounds but typed specifically for Polygon collections. */
function getFeatureCollectionBounds(featureCollection: FeatureCollection<Polygon>): BoundsTuple | null {
  let minLongitude = Infinity;
  let minLatitude = Infinity;
  let maxLongitude = -Infinity;
  let maxLatitude = -Infinity;

  for (const feature of featureCollection.features) {
    const bounds = getFeatureBounds(feature.geometry);

    if (!bounds) {
      continue;
    }

    minLongitude = Math.min(minLongitude, bounds[0][0]);
    minLatitude = Math.min(minLatitude, bounds[0][1]);
    maxLongitude = Math.max(maxLongitude, bounds[1][0]);
    maxLatitude = Math.max(maxLatitude, bounds[1][1]);
  }

  if (!Number.isFinite(minLongitude)) {
    return null;
  }

  return [
    [minLongitude, minLatitude],
    [maxLongitude, maxLatitude],
  ];
}

/** Dispatch bounds calculation to the correct handler based on geometry type. */
function getAnyGeometryBounds(geometry: Polygon | MultiPolygon | LineString | MultiLineString): BoundsTuple | null {
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') {
    return getFeatureBounds(geometry);
  }

  const coordinates = geometry.type === 'LineString'
    ? geometry.coordinates
    : geometry.coordinates.flat();

  return getBoundsFromPositions(coordinates);
}

/**
 * Flatten all coordinate rings of a Polygon or MultiPolygon and return the bounding box.
 * For Polygon: `coordinates[0]` is the outer ring, `coordinates[1+]` are holes (ignored for bounds).
 * For MultiPolygon: `coordinates.flat(2)` flattens all rings from all polygons.
 */
function getFeatureBounds(geometry: Polygon | MultiPolygon): BoundsTuple | null {
  const coordinates = geometry.type === 'Polygon'
    ? geometry.coordinates.flat()
    : geometry.coordinates.flat(2);

  return getBoundsFromPositions(coordinates);
}

/**
 * Return the approximate center point of a polygon (midpoint of its bounding box).
 * Used to position the lock-icon marker for locked tasks.
 * Returns null if the polygon has no valid coordinates.
 */
function getPolygonCenter(geometry: Polygon): [number, number] | null {
  const bounds = getFeatureBounds(geometry);

  if (!bounds) {
    return null;
  }

  const [[minLongitude, minLatitude], [maxLongitude, maxLatitude]] = bounds;

  return [
    (minLongitude + maxLongitude) / 2,
    (minLatitude + maxLatitude) / 2,
  ];
}

/** Iterate a flat array of [lng, lat] positions and return their bounding box. */
function getBoundsFromPositions(positions: Position[]): BoundsTuple | null {
  if (positions.length === 0) {
    return null;
  }

  let minLongitude = Infinity;
  let minLatitude = Infinity;
  let maxLongitude = -Infinity;
  let maxLatitude = -Infinity;

  for (const position of positions) {
    const [longitude, latitude] = position;

    if (typeof longitude !== 'number' || typeof latitude !== 'number') {
      continue;
    }

    minLongitude = Math.min(minLongitude, longitude);
    minLatitude = Math.min(minLatitude, latitude);
    maxLongitude = Math.max(maxLongitude, longitude);
    maxLatitude = Math.max(maxLatitude, latitude);
  }

  if (!Number.isFinite(minLongitude)) {
    return null;
  }

  return [
    [minLongitude, minLatitude],
    [maxLongitude, maxLatitude],
  ];
}

/**
 * Convert a Polygon or MultiPolygon into a LineString/MultiLineString FeatureCollection
 * suitable for the dashed AOI outline layer.
 *
 * We strip rings with fewer than 2 points to avoid MapLibre rendering errors.
 * All rings (outer + holes) are included since the AOI boundary may have holes.
 */
function createOutlineFeatures(geometry: Polygon | MultiPolygon): Array<Feature<LineString | MultiLineString>> {
  if (geometry.type === 'Polygon') {
    const coordinates = geometry.coordinates.filter(ring => ring.length >= 2);

    return coordinates.length > 0
      ? [{
          type: 'Feature',
          geometry: {
            type: 'MultiLineString',
            coordinates,
          },
          properties: {},
        }]
      : [];
  }

  const coordinates = geometry.coordinates
    .map(polygon => polygon.filter(ring => ring.length >= 2))
    .filter(polygon => polygon.length > 0)
    .flat();

  return coordinates.length > 0
    ? [{
        type: 'Feature',
        geometry: {
          type: 'MultiLineString',
          coordinates,
        },
        properties: {},
      }]
    : [];
}

/** Change the cursor to a pointer when hovering over a clickable task polygon. */
function handleTaskMouseEnter() {
  if (!detailMap) {
    return;
  }

  detailMap.getCanvas().style.cursor = 'pointer';
}

/** Reset the cursor when the pointer leaves a task polygon. */
function handleTaskMouseLeave() {
  if (!detailMap) {
    return;
  }

  detailMap.getCanvas().style.cursor = '';
}

/**
 * Emit the clicked task's ID to the parent page.
 * We validate that the feature has a non-empty string `id` property before emitting
 */
function handleTaskClick(event: MapLayerMouseEvent) {
  const clickedTask = event.features?.[0]?.properties?.id;

  if (typeof clickedTask === 'string' && clickedTask.length > 0) {
    emit('select-task', clickedTask);
  }
}

/**
 * Re-create all lock-icon markers from scratch whenever the locked task set changes.
 * MapLibre Markers are DOM elements and can't be updated in-place efficiently,
 * so we remove all old ones and add new ones. Other updates, such as a selection or a
 * reload with the same locks, leave them in place, so a focused marker keeps focus.
 * The marker is a `<button>` (not a `<div>`) so it's keyboard-accessible and announces
 * its purpose to screen readers via `aria-label`.
 */
function syncLockedTaskMarkers() {
  if (!detailMap || !maplibregl) {
    return;
  }

  const markersKey = JSON.stringify(lockedTaskMarkersData.value);

  if (markersKey === lockedTaskMarkersKey) {
    return;
  }

  clearLockedTaskMarkers();
  lockedTaskMarkersKey = markersKey;

  lockedTaskMarkers = lockedTaskMarkersData.value.map(({ id, taskNumber, center }) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'project-detail-map-lock-marker';
    element.setAttribute('aria-label', `Locked task #${taskNumber}`);
    element.innerHTML = '<i class="material-icons md-16 md-lock" aria-hidden="true"></i>';
    element.addEventListener('click', () => emit('select-task', id));

    return new maplibregl!.Marker({
      element,
      anchor: 'center',
    })
      .setLngLat(center)
      .addTo(detailMap!);
  });
}

/** Remove all lock-icon Markers from the map and empty the tracking array. */
function clearLockedTaskMarkers() {
  for (const marker of lockedTaskMarkers) {
    marker.remove();
  }

  lockedTaskMarkers = [];
  lockedTaskMarkersKey = null;
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-map-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100%;
  overflow: hidden;
}

.project-detail-map,
.project-detail-map-notice {
  width: 100%;
  height: 100%;
}

.project-detail-map-notice {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: $gray-600;
  text-align: center;
}

.project-detail-map-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.project-detail-map-legend {
  position: absolute;
  left: 1.35rem;
  bottom: 1.35rem;
  min-width: 16rem;
  padding: 1.15rem 1.1rem 1rem;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid rgba($text-navy, 0.1);
  border-radius: 0.8rem;
  box-shadow: 0 0.6rem 1.6rem rgba($text-navy, 0.14);
}

.project-detail-map-legend h2 {
  margin: 0 0 0.8rem;
  color: #1a1e3d;
  font-family: var(--secondary-font-family);
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.2;
  text-transform: uppercase;
}

.project-detail-map-legend ul {
  display: grid;
  gap: 0.72rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.project-detail-map-legend li {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  color: #4d5373;
  font-size: 1rem;
  line-height: 1.25;
}

.project-detail-map-legend-swatch,
.project-detail-map-legend-lock {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.15rem;
  height: 1.15rem;
  flex-shrink: 0;
  border: 1px solid rgba(90, 96, 123, 0.14);
}

.project-detail-map-legend-lock {
  color: #d94f4f;
  border-color: rgba(217, 79, 79, 0.22);
  background: rgba(255, 255, 255, 0.94);
}

:deep(.project-detail-map-lock-marker) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.85rem;
  height: 1.85rem;
  color: #d94f4f;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid rgba(217, 79, 79, 0.2);
  border-radius: 999px;
  box-shadow: 0 0.35rem 0.85rem rgba(25, 30, 61, 0.16);
}

:deep(.project-detail-map-lock-marker .material-icons) {
  margin-top: 0;
}

@include media-breakpoint-down(sm) {
  .project-detail-map-legend {
    left: 1rem;
    right: 1rem;
    bottom: 1rem;
    min-width: 0;
  }
}
</style>
