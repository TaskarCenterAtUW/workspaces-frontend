<!--
  Test outline → generated in test/unit/components/ProjectWizardAoiGeometryMap.test.ts and test/e2e/project-create.spec.ts
  @test unit: on mount, opens a map in its root element (class project-wizard-map, which the page sizes) on a zoomed-out world view: center (0, 0), zoom 1
  @test unit: once the map has loaded it draws only these, bottom to top: the AOI fill, the AOI outline, the drawing in progress (its shaded polygon and outline, the guide line, its corners), then the corner handles; no task grid and no per-step overlay
  @test unit: on load and after every change to aoi, editable or drawMode (including changes made before it loaded), the map shows the current AOI, drawing and corner handles, each empty when absent; no update is dropped because the map is still loading tiles or an earlier update
  @test unit: on load and whenever a step opens, frames the area if there is one, else the starting view: the workspace's extent, or a world view while the extent is unknown and when the workspace has none (no data, or its lookup failed); so with no area the map stays on the workspace's data from step to step
  @test unit: an extent that arrives after the map has framed its starting view moves the map there, unless the user has moved the map, an area exists or a drawing is under way
  @test unit: framing eases over 500ms to fit the bounds inside cameraPadding (48px for any side not given) at zoom 11.5 at most, counting that padding once even after an earlier ease has left it set on the map; the world view eases to its center and zoom with that padding
  @test unit: no ease when the camera is already there (within 0.0001° and 0.01 zoom, with the same padding) or the bounds can't be framed; so a change in cameraPadding's values re-applies the view with the new padding, even at the same center and zoom
  @test unit: a new area from outside the map (an upload, a restored draft) is framed; an area drawn or dragged on the map doesn't move the camera, and clearing the area (Draw, Reset, removing or failing an upload) keeps the map where it is
  @test unit: until the user pans or zooms, a resize (each gives new cameraPadding) frames the area again for the map's new size, or without one what the map last framed (so after clearing an area the map stays on it); once they have, a resize never moves the map, until the map next frames a view on its own (a step opening, a new area from outside the map)
  @test unit: in draw mode the cursor is a crosshair and double-click zoom is off; out of it double-click zoom is on and the cursor is "grab" when editable, the default when not
  @test unit: while drawing on an editable map, each click adds a corner (a click on the same spot as the last corner is ignored) and the draft layer shows the corners, a guide line through them to the pointer and, once the corners and the pointer make three points, the shaded polygon; clicks do nothing when not editable or not drawing
  @test unit: from the third clicked corner on, each click emits update:aoi with the closed polygon of the clicked corners only; moving the pointer moves the guide but emits nothing, so the pointer's position is never a corner of the area
  @test unit: a double-click while drawing never zooms the map; with three or more corners it emits update:aoi with the closed polygon of the clicked corners, then update:draw-mode false, and clears the draft; with fewer it emits nothing and keeps drawing
  @test unit: when drawMode turns off (finishing, Reset, leaving the step) the unfinished corners are discarded: the draft layer empties and the next drawing starts from scratch
  @test unit: a new drawSession (Draw pressed again while drawing, when drawMode stays on) also discards the corners clicked so far, so the next click starts a fresh drawing
  @test unit: the vertex layer holds one handle per AOI corner (closing point excluded, each with its vertexIndex) when editable and not drawing, the clicked corners while drawing, and nothing when not editable
  @test unit: mousedown on a handle (editable, not drawing) starts a drag: panning is off and the cursor stays "grabbing" until release, even as the AOI updates and the pointer crosses handles; each mouse move emits update:aoi with that corner at the pointer and the ring still closed (moving corner 0 moves the closing point too); mouseup on the map or anywhere in the window ends it, with panning back on and the cursor "grab"; a mouseup with no drag in progress changes nothing
  @test unit: a handle mousedown is ignored when not editable, while drawing, or without a numeric vertexIndex; outside a drag, hovering or leaving a handle leaves the crosshair while drawing and "grab" otherwise
  @test unit: unmounting removes the map and the window mouseup listener; a map that arrives after unmount (the wizard closed while maplibre loads) is removed at once and gets no layers or listeners
  @test e2e: on the Area step, pressing Draw and clicking three points shows "Area of interest captured" and enables Next from the third click; the area shown changes with each click but not as the pointer moves; double-clicking the last point keeps "The drawn polygon is active on the map.", and a further click on the map then leaves the area unchanged
  @test e2e: every corner of a drawn area gets a handle, and dragging one changes the area shown in the panel
  @test e2e: an uploaded area is framed in the open part of the map, right of the side panel, and drawn there with a handle on each corner
  @test e2e: clearing the area with Reset keeps the map where it was: a triangle then drawn in the open part of the map lies inside the cleared area
  @test e2e: until the user pans, crossing the 992px layout breakpoint frames the area again with the new padding; after they pan, resizing the window leaves the map where they put it
  @test e2e: with workspace data, the map opens on its extent: a triangle drawn in the open part of the map on the Area step lies within the extent
-->
<template>
  <div
    ref="mapRef"
    class="project-wizard-map"
    :class="{
      'project-wizard-map-editable': editable,
      'project-wizard-map-drawing': drawMode
    }"
  />
</template>

<script lang="ts">
import type {
  CircleLayerSpecification,
  FillLayerSpecification,
  GeoJSONSource,
  LineLayerSpecification,
  MapLayerMouseEvent,
  MapMouseEvent,
  PaddingOptions
} from 'maplibre-gl';
</script>

<script setup lang="ts">
import type {
  Feature,
  FeatureCollection,
  LineString,
  Point,
  Polygon,
} from 'geojson';
import type { BoundingBox } from '~/types/bbox';
import type {
  ProjectWizardAreaFeature,
  ProjectWizardStepId,
} from '~/types/project-wizard';

import {
  buildProjectWizardAoiFeatureFromVertices,
  getProjectWizardAoiBounds,
  getProjectWizardAoiVertices,
} from '~/services/project-wizard-aoi';
import {
  insertPolygonVertex,
  movePolygonVertex,
  polygonMidpoints,
  removePolygonVertex,
} from '~/services/polygon-editor';
import { createMaplibreMap } from '~/util/map-style';

interface Props {
  aoi?: ProjectWizardAreaFeature | null;
  cameraPadding?: Partial<PaddingOptions>;
  drawMode?: boolean;
  /** A new value starts the drawing over, also while drawMode stays on (Draw pressed again). */
  drawSession?: number;
  editable?: boolean;
  /** The extent of the workspace's data: undefined while it loads, null when it has none. */
  extent?: BoundingBox | null;
  /** The wizard step showing; the map frames its view whenever a step opens. */
  step?: ProjectWizardStepId;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:aoi': [feature: ProjectWizardAreaFeature | null];
  'update:draw-mode': [value: boolean];
}>();

type Bounds = [[number, number], [number, number]];

/** A view the map frames on its own. */
interface FramedView {
  /** The area's or the extent's bounds; the world view has none. */
  bounds: Bounds | null;
  /** The view a step opens on when there is no area yet: the workspace's extent, or the world. */
  isStartingView: boolean;
}

// Where the map opens until it knows the workspace's extent, and stays when the workspace has
// none: the whole world, at about the scale the editor opens an empty workspace at.
const WORLD_CENTER: [number, number] = [0, 0];
const WORLD_ZOOM = 1;
const AOI_SOURCE_ID = 'project-wizard-aoi-feature';
const DRAFT_SOURCE_ID = 'project-wizard-draft-feature';
const VERTEX_SOURCE_ID = 'project-wizard-vertex-feature';
const AOI_FILL_ID = 'project-wizard-aoi-fill';
const AOI_LINE_ID = 'project-wizard-aoi-line';
const DRAFT_POLYGON_FILL_ID = 'project-wizard-draft-polygon-fill';
const DRAFT_POLYGON_LINE_ID = 'project-wizard-draft-polygon-line';
const DRAFT_LINE_ID = 'project-wizard-draft-line';
const DRAFT_POINT_ID = 'project-wizard-draft-point';
const VERTEX_POINT_ID = 'project-wizard-vertex-point';
const MIDPOINT_ID = 'project-wizard-midpoint';
const FIT_MAX_ZOOM = 11.5;
const VIEWPORT_CENTER_TOLERANCE = 0.0001;
const VIEWPORT_ZOOM_TOLERANCE = 0.01;
const PADDING_SIDES = ['top', 'right', 'bottom', 'left'] as const;

const mapRef = useTemplateRef<HTMLDivElement>('mapRef');

const emptyCollection: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

type VertexFeature = Feature<Point, { kind: 'corner'; vertexIndex: number }>;
type MidpointFeature = Feature<Point, { kind: 'midpoint'; insertionIndex: number }>;

let wizardMap: import('maplibre-gl').Map | null = null;
// Set on unmount, so a map that arrives afterwards is removed instead of set up.
let disposed = false;
let isDraggingVertex = false;
let activeVertexIndex: number | null = null;
let pendingVertices: [number, number][] = [];
let previewCoordinate: [number, number] | null = null;
let skipNextAoiFit = false;
// What the map last framed on its own. Until the user pans or zooms, a resize frames it again
// when there is no area.
let framedView: FramedView | null = null;
// Set once the user pans or zooms; a resize then leaves the map where they put it.
let userMovedMap = false;

// Set once the layers are added. Not map.isStyleLoaded(): that is false while any source is
// updating or a tile is loading, and an update skipped then would never be made.
const isMapReady = ref(false);

onMounted(async () => {
  if (!mapRef.value) {
    return;
  }

  const handle = await createMaplibreMap(mapRef.value, { center: WORLD_CENTER, zoom: WORLD_ZOOM });

  // The wizard can close while maplibre loads. A map arriving after that would be built on a
  // detached element and never removed.
  if (disposed) {
    handle.map.remove();
    return;
  }

  wizardMap = handle.map;

  await handle.ready;

  if (disposed) {
    return;
  }

  ensureLayers();
  bindInteractionHandlers();
  isMapReady.value = true;
  syncSources();
  syncInteractionState();
  frameCurrentView();
});

watch(
  () => [isMapReady.value, props.aoi, props.editable],
  () => {
    syncSources();
    syncInteractionState();
  },
  { deep: true },
);

// A step opening frames the area, or the starting view when there is none yet.
watch(
  () => props.step,
  () => {
    frameCurrentView();
  },
);

// A new area from outside the map (an upload, a restored draft) is framed. One drawn or dragged
// on the map leaves the camera alone, and so does clearing the area: the map stays where it is.
watch(
  () => props.aoi,
  (aoi) => {
    if (skipNextAoiFit) {
      skipNextAoiFit = false;
      return;
    }

    const bounds = getProjectWizardAoiBounds(aoi ?? null);

    if (bounds) {
      frameView({ bounds, isStartingView: false });
    }
  },
  { deep: true },
);

// Each resize gives new padding. Unless the user has moved the map, it frames the area again, or
// without one what it last framed: a cleared area keeps the map where it is.
watch(
  () => props.cameraPadding,
  () => {
    if (!wizardMap || !framedView || userMovedMap) {
      return;
    }

    // The padding changes as the window resizes, before maplibre sees the map's new size, so size
    // the map first: otherwise the view is framed for the map's old size.
    wizardMap.resize();

    const bounds = getProjectWizardAoiBounds(props.aoi ?? null);

    frameView(bounds ? { bounds, isStartingView: false } : framedView);
  },
  { deep: true },
);

// The extent can arrive after the map has framed the world in its place.
watch(
  () => props.extent,
  () => {
    if (framedView?.isStartingView && !userMovedMap && !props.aoi && !props.drawMode) {
      frameView(startingView());
    }
  },
  { deep: true },
);

watch(
  () => props.drawMode,
  (isDrawing) => {
    if (!isDrawing) {
      discardDrawing();
    }

    syncSources();
    syncInteractionState();
  },
);

// Draw pressed again while drawing: drawMode stays on, so this is what says to start over.
watch(
  () => props.drawSession,
  () => {
    discardDrawing();
    syncSources();
  },
);

onBeforeUnmount(() => {
  disposed = true;

  if (import.meta.client) {
    window.removeEventListener('mouseup', handlePointerRelease);
  }

  wizardMap?.remove();
  wizardMap = null;
});

function ensureLayers() {
  if (!wizardMap || wizardMap.getSource(AOI_SOURCE_ID)) {
    return;
  }

  wizardMap.addSource(AOI_SOURCE_ID, {
    type: 'geojson',
    data: createAoiFeatureCollection(),
  });

  wizardMap.addSource(DRAFT_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  wizardMap.addSource(VERTEX_SOURCE_ID, {
    type: 'geojson',
    data: emptyCollection,
  });

  const aoiFillLayer: FillLayerSpecification = {
    id: AOI_FILL_ID,
    type: 'fill',
    source: AOI_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'fill-color': '#e8c77a',
      'fill-opacity': 0.18,
    },
  };

  const aoiLineLayer: LineLayerSpecification = {
    id: AOI_LINE_ID,
    type: 'line',
    source: AOI_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'line-color': '#cf9830',
      'line-width': 3.5,
      'line-dasharray': [2, 1.6],
    },
  };

  const draftPolygonFillLayer: FillLayerSpecification = {
    id: DRAFT_POLYGON_FILL_ID,
    type: 'fill',
    source: DRAFT_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'fill-color': '#e8c77a',
      'fill-opacity': 0.14,
    },
  };

  const draftPolygonLineLayer: LineLayerSpecification = {
    id: DRAFT_POLYGON_LINE_ID,
    type: 'line',
    source: DRAFT_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: {
      'line-color': '#cf9830',
      'line-width': 3.5,
      'line-dasharray': [2, 1.6],
    },
  };

  const draftLineLayer: LineLayerSpecification = {
    id: DRAFT_LINE_ID,
    type: 'line',
    source: DRAFT_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': '#d9a43d',
      'line-width': 2.5,
      'line-dasharray': [2, 2],
    },
  };

  const draftPointLayer: CircleLayerSpecification = {
    id: DRAFT_POINT_ID,
    type: 'circle',
    source: DRAFT_SOURCE_ID,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 5.5,
      'circle-color': '#f4c765',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  };

  const vertexPointLayer: CircleLayerSpecification = {
    id: VERTEX_POINT_ID,
    type: 'circle',
    source: VERTEX_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'corner'],
    paint: {
      'circle-radius': 6.5,
      'circle-color': '#f4c765',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  };

  const midpointLayer: CircleLayerSpecification = {
    id: MIDPOINT_ID,
    type: 'circle',
    source: VERTEX_SOURCE_ID,
    filter: ['==', ['get', 'kind'], 'midpoint'],
    paint: {
      'circle-radius': 4,
      'circle-color': '#cf9830',
      'circle-opacity': 0.5,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5,
    },
  };

  wizardMap.addLayer(aoiFillLayer);
  wizardMap.addLayer(aoiLineLayer);
  wizardMap.addLayer(draftPolygonFillLayer);
  wizardMap.addLayer(draftPolygonLineLayer);
  wizardMap.addLayer(draftLineLayer);
  wizardMap.addLayer(draftPointLayer);
  wizardMap.addLayer(midpointLayer);
  wizardMap.addLayer(vertexPointLayer);
}

function bindInteractionHandlers() {
  if (!wizardMap) {
    return;
  }

  if (import.meta.client) {
    window.addEventListener('mouseup', handlePointerRelease, { passive: true });
  }

  // A move from a drag, scroll, key or zoom button has an originalEvent; the map's own eases don't.
  wizardMap.on('movestart', (event) => {
    if (event.originalEvent) {
      userMovedMap = true;
    }
  });
  wizardMap.on('click', handleMapClick);
  wizardMap.on('dblclick', handleMapDoubleClick);
  wizardMap.on('mousemove', handleMapMouseMove);
  wizardMap.on('mouseup', handlePointerRelease);
  wizardMap.on('mouseenter', VERTEX_POINT_ID, handleVertexMouseEnter);
  wizardMap.on('mouseenter', MIDPOINT_ID, handleVertexMouseEnter);
  wizardMap.on('mouseleave', VERTEX_POINT_ID, handleVertexMouseLeave);
  wizardMap.on('mouseleave', MIDPOINT_ID, handleVertexMouseLeave);
  wizardMap.on('mousedown', VERTEX_POINT_ID, handleVertexDragStart);
  wizardMap.on('mousedown', MIDPOINT_ID, handleMidpointDragStart);
  wizardMap.on('dblclick', VERTEX_POINT_ID, handleVertexDoubleClick);
}

function syncSources() {
  if (!wizardMap || !isMapReady.value) {
    return;
  }

  const aoiSource = wizardMap.getSource(AOI_SOURCE_ID) as GeoJSONSource | undefined;
  const draftSource = wizardMap.getSource(DRAFT_SOURCE_ID) as GeoJSONSource | undefined;
  const vertexSource = wizardMap.getSource(VERTEX_SOURCE_ID) as GeoJSONSource | undefined;

  aoiSource?.setData(createAoiFeatureCollection());
  draftSource?.setData(createDraftFeatureCollection());
  vertexSource?.setData(createVertexFeatureCollection());
}

function syncInteractionState() {
  if (!wizardMap) {
    return;
  }

  if (props.drawMode) {
    wizardMap.doubleClickZoom.disable();
    wizardMap.getCanvas().style.cursor = 'crosshair';
    return;
  }

  wizardMap.doubleClickZoom.enable();

  // A corner being dragged keeps its "grabbing" cursor until it is let go.
  if (!isDraggingVertex) {
    wizardMap.getCanvas().style.cursor = props.editable ? 'grab' : '';
  }
}

/** Frames the area if there is one, else the starting view. */
function frameCurrentView() {
  const bounds = getProjectWizardAoiBounds(props.aoi ?? null);

  frameView(bounds ? { bounds, isStartingView: false } : startingView());
}

/** The workspace's extent, or the world while the extent is unknown and when there is none. */
function startingView(): FramedView {
  const extent = props.extent;

  return {
    bounds: extent ? [[extent.min_lon, extent.min_lat], [extent.max_lon, extent.max_lat]] : null,
    isStartingView: true,
  };
}

function frameView(view: FramedView) {
  if (!wizardMap) {
    return;
  }

  framedView = view;
  userMovedMap = false;

  const padding = resolvePadding();
  // absolutePadding: the padding replaces the map's own, which an earlier ease left set, instead
  // of adding to it, so it counts once.
  const camera = view.bounds
    ? wizardMap.cameraForBounds(view.bounds, { padding, maxZoom: FIT_MAX_ZOOM, absolutePadding: true })
    : { center: WORLD_CENTER, zoom: WORLD_ZOOM };

  if (!camera || isViewportAlreadyApplied(camera.center, camera.zoom, padding)) {
    return;
  }

  wizardMap.easeTo({
    ...camera,
    padding,
    duration: 500,
    essential: true,
  });
}

function resolvePadding(): PaddingOptions {
  return {
    top: props.cameraPadding?.top ?? 48,
    right: props.cameraPadding?.right ?? 48,
    bottom: props.cameraPadding?.bottom ?? 48,
    left: props.cameraPadding?.left ?? 48,
  };
}

function isViewportAlreadyApplied(
  targetCenter: unknown,
  targetZoom: number | undefined,
  targetPadding: PaddingOptions,
): boolean {
  if (!wizardMap || typeof targetZoom !== 'number') {
    return false;
  }

  const normalizedCenter = normalizeCenter(targetCenter);

  if (!normalizedCenter) {
    return false;
  }

  const currentCenter = wizardMap.getCenter();
  const currentZoom = wizardMap.getZoom();
  const currentPadding = wizardMap.getPadding();

  return Math.abs(currentCenter.lng - normalizedCenter[0]) <= VIEWPORT_CENTER_TOLERANCE
    && Math.abs(currentCenter.lat - normalizedCenter[1]) <= VIEWPORT_CENTER_TOLERANCE
    && Math.abs(currentZoom - targetZoom) <= VIEWPORT_ZOOM_TOLERANCE
    && PADDING_SIDES.every(side => currentPadding[side] === targetPadding[side]);
}

function normalizeCenter(center: unknown): [number, number] | null {
  if (Array.isArray(center) && center.length >= 2) {
    const [lng, lat] = center;

    return typeof lng === 'number' && typeof lat === 'number'
      ? [lng, lat]
      : null;
  }

  if (center && typeof center === 'object' && 'lng' in center && 'lat' in center) {
    const lng = (center as { lng: unknown }).lng;
    const lat = (center as { lat: unknown }).lat;

    return typeof lng === 'number' && typeof lat === 'number'
      ? [lng, lat]
      : null;
  }

  return null;
}

function handleMapClick(event: MapMouseEvent) {
  if (!props.editable || !props.drawMode) {
    return;
  }

  const nextCoordinate: [number, number] = [event.lngLat.lng, event.lngLat.lat];
  const lastCoordinate = pendingVertices[pendingVertices.length - 1];

  if (lastCoordinate && lastCoordinate[0] === nextCoordinate[0] && lastCoordinate[1] === nextCoordinate[1]) {
    return;
  }

  pendingVertices = [...pendingVertices, nextCoordinate];
  previewCoordinate = nextCoordinate;
  syncDraftPolygon();
  syncSources();
}

function handleMapDoubleClick(event: MapMouseEvent) {
  if (!props.editable || !props.drawMode) {
    return;
  }

  event.preventDefault();

  const nextFeature = buildProjectWizardAoiFeatureFromVertices(pendingVertices);

  if (!nextFeature) {
    return;
  }

  skipNextAoiFit = true;
  emit('update:aoi', nextFeature);
  emit('update:draw-mode', false);
  discardDrawing();
}

function handleMapMouseMove(event: MapMouseEvent) {
  if (!wizardMap) {
    return;
  }

  if (isDraggingVertex && activeVertexIndex !== null && props.aoi) {
    const nextFeature = movePolygonVertex(
      props.aoi,
      activeVertexIndex,
      [event.lngLat.lng, event.lngLat.lat]
    );
    if (!nextFeature) {
      return;
    }

    skipNextAoiFit = true;
    emit('update:aoi', nextFeature);
    return;
  }

  // The guide line follows the pointer, which is never a corner of the area.
  if (props.drawMode && pendingVertices.length > 0) {
    previewCoordinate = [event.lngLat.lng, event.lngLat.lat];
    syncSources();
  }
}

function handleMidpointDragStart(event: MapLayerMouseEvent) {
  if (!wizardMap || !props.editable || props.drawMode || !props.aoi) {
    return;
  }

  const midpoint = event.features?.[0] as MidpointFeature | undefined;
  const insertionIndex = midpoint?.properties?.insertionIndex;

  if (typeof insertionIndex !== 'number') {
    return;
  }

  event.preventDefault();
  const nextFeature = insertPolygonVertex(
    props.aoi,
    insertionIndex,
    [event.lngLat.lng, event.lngLat.lat]
  );

  if (!nextFeature) {
    return;
  }

  isDraggingVertex = true;
  activeVertexIndex = insertionIndex;
  wizardMap.dragPan.disable();
  wizardMap.getCanvas().style.cursor = 'grabbing';
  skipNextAoiFit = true;
  emit('update:aoi', nextFeature);
}

function handleVertexDoubleClick(event: MapLayerMouseEvent) {
  if (!props.editable || props.drawMode || !props.aoi) {
    return;
  }

  event.preventDefault();
  const vertex = event.features?.[0] as VertexFeature | undefined;
  const vertexIndex = vertex?.properties?.vertexIndex;

  if (typeof vertexIndex !== 'number') {
    return;
  }

  const nextFeature = removePolygonVertex(props.aoi, vertexIndex);

  if (nextFeature) {
    skipNextAoiFit = true;
    emit('update:aoi', nextFeature);
  }
}

function handleVertexDragStart(event: MapLayerMouseEvent) {
  if (!wizardMap || !props.editable || props.drawMode) {
    return;
  }

  const vertexFeature = event.features?.[0] as VertexFeature | undefined;
  const vertexIndex = vertexFeature?.properties?.vertexIndex;

  if (typeof vertexIndex !== 'number') {
    return;
  }

  isDraggingVertex = true;
  activeVertexIndex = vertexIndex;
  wizardMap.dragPan.disable();
  wizardMap.getCanvas().style.cursor = 'grabbing';
}

function handleVertexMouseEnter() {
  if (!wizardMap || !props.editable || props.drawMode || isDraggingVertex) {
    return;
  }

  wizardMap.getCanvas().style.cursor = 'grab';
}

function handleVertexMouseLeave() {
  if (!wizardMap || isDraggingVertex || props.drawMode) {
    return;
  }

  wizardMap.getCanvas().style.cursor = props.editable ? 'grab' : '';
}

function handlePointerRelease() {
  if (!wizardMap || !isDraggingVertex) {
    return;
  }

  isDraggingVertex = false;
  activeVertexIndex = null;
  wizardMap.dragPan.enable();
  wizardMap.getCanvas().style.cursor = props.editable ? 'grab' : '';
}

function discardDrawing() {
  pendingVertices = [];
  previewCoordinate = null;
}

function createAoiFeatureCollection(): FeatureCollection {
  if (!props.aoi) {
    return emptyCollection;
  }

  return {
    type: 'FeatureCollection',
    features: [props.aoi],
  };
}

function createDraftFeatureCollection(): FeatureCollection {
  if (!props.drawMode || pendingVertices.length === 0) {
    return emptyCollection;
  }

  const features: Array<Feature<Point | LineString | Polygon>> = pendingVertices.map(coordinate => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: coordinate,
    },
    properties: {},
  }));

  const lineCoordinates = previewCoordinate
    ? [...pendingVertices, previewCoordinate]
    : [...pendingVertices];

  if (lineCoordinates.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: lineCoordinates,
      },
      properties: {},
    });
  }

  const draftPolygonVertices = getDraftPolygonVertices();

  if (draftPolygonVertices.length >= 3) {
    const draftFeature = buildProjectWizardAoiFeatureFromVertices(draftPolygonVertices);

    if (draftFeature) {
      features.push(draftFeature);
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function createVertexFeatureCollection(): FeatureCollection {
  if (!props.editable) {
    return emptyCollection;
  }

  const vertices = props.drawMode && pendingVertices.length > 0
    ? pendingVertices
    : getProjectWizardAoiVertices(props.aoi ?? null);

  if (vertices.length === 0) {
    return emptyCollection;
  }

  const features: Array<VertexFeature | MidpointFeature> = vertices.map((coordinate, vertexIndex) => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: coordinate,
    },
    properties: {
      kind: 'corner',
      vertexIndex,
    },
  }));

  if (!props.drawMode && props.aoi) {
    features.push(...polygonMidpoints(props.aoi).map(({ coordinate, insertionIndex }) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: coordinate },
      properties: { kind: 'midpoint' as const, insertionIndex },
    })));
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

// The shaded preview: the clicked corners and the pointer.
function getDraftPolygonVertices(): [number, number][] {
  if (!props.drawMode || pendingVertices.length === 0) {
    return [];
  }

  if (previewCoordinate) {
    const lastPendingVertex = pendingVertices[pendingVertices.length - 1];

    if (!lastPendingVertex || lastPendingVertex[0] !== previewCoordinate[0] || lastPendingVertex[1] !== previewCoordinate[1]) {
      return [...pendingVertices, previewCoordinate];
    }
  }

  return [...pendingVertices];
}

// From the third clicked corner on, the page gets the area of the clicked corners. The line to the
// pointer is only a guide on the map, so leaving without double-clicking adds no corner.
function syncDraftPolygon() {
  const draftFeature = buildProjectWizardAoiFeatureFromVertices(pendingVertices);

  if (!draftFeature) {
    return;
  }

  skipNextAoiFit = true;
  emit('update:aoi', draftFeature);
}
</script>

<style lang="scss" scoped>
.project-wizard-map {
  width: 100%;
  height: 100%;
}
</style>
