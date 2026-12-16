<!--
  Test outline → generated in test/e2e/create-osm.spec.ts
  @test e2e: there is one drawing tool, the polygon: each click adds a corner and a double-click (or a click on the first corner) with three or more corners finishes; Escape discards an unfinished drawing
  @test e2e: whatever the boundary came from (drawn, searched, uploaded), each corner has a handle; dragging it moves that corner, dragging the handle halfway along a side adds a corner there, and double-clicking a corner removes it while at least three remain
  @test e2e: a boundary from outside the map (a search result, an upload) is framed; one drawn or edited on the map doesn't move the camera
-->
<template>
  <div class="region-map">
    <div
      ref="mapRef"
      class="region-map-canvas"
      :class="{ 'region-map-drawing': drawing }"
      :data-map-ready="mapReady || undefined"
      :data-corners="renderedCorners"
      role="application"
      aria-label="Map for choosing the import area. Use the drawing tools, place search or file upload to set the boundary."
    />
    <!-- A small hint at the top of the map so people know what to click next. -->
    <div
      v-if="hint"
      class="region-map-hint"
      role="status"
    >
      {{ hint }}
    </div>
  </div>
</template>

<script lang="ts">
import type { GeoJSONSource, MapLayerMouseEvent, MapLayerTouchEvent, MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
</script>

<script setup lang="ts">
import type { Feature, FeatureCollection, Point } from 'geojson';

import { createMaplibreMap } from '~/util/map-style';
import { boundaryBounds, boundaryCorners, withCorners } from '~/util/osm-region';

import type { Bounds, LngLat } from '~/util/osm-region';
import type { OsmRegionBoundary, OsmRegionBoundarySource } from '~/types/workspaces';

interface Props {
  boundary?: OsmRegionBoundary | null;
  // True while the user is drawing a polygon (the one drawing tool).
  drawing?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  boundary: null,
  drawing: false
});
const emit = defineEmits<{
  // A brand new polygon was drawn.
  'update:boundary': [boundary: OsmRegionBoundary, source: OsmRegionBoundarySource];
  // The user moved, added or removed a corner of the current shape.
  'edit': [boundary: OsmRegionBoundary];
  // Drawing turns itself off once a polygon is finished or Esc is pressed.
  'update:drawing': [drawing: boolean];
}>();

// Before anything is chosen we show the continental US, where most TDEI data is.
const START_CENTER: LngLat = [-98, 39];
const START_ZOOM = 2.5;
const FIT_MAX_ZOOM = 15;

const BOUNDARY_SOURCE = 'osm-region-boundary';
const DRAFT_SOURCE = 'osm-region-draft';
const HANDLE_SOURCE = 'osm-region-handles';
const CORNER_LAYER = 'osm-region-corner';
const MIDPOINT_LAYER = 'osm-region-midpoint';

// A click this close (in pixels) to the first corner closes a polygon.
const CLOSE_POLYGON_PX = 10;
// A polygon needs at least three corners to have any area.
const MIN_CORNERS = 3;

// TDEI brand purples (theme.scss $brand-accent and the purple used on the create cards).
const BRAND_LINE = '#4b2e83';
const BRAND_FILL = '#7958d2';

const mapRef = useTemplateRef<HTMLDivElement>('mapRef');
const mapReady = ref(false);
// How many corner handles are actually on screen. The map draws new data a
// frame or two after we hand it over, so this updates once it has. Tests wait
// on it (data-corners) before grabbing a corner.
const renderedCorners = ref(0);
let waitingForIdle = false;

let regionMap: import('maplibre-gl').Map | null = null;
// Set when the component goes away, so a map that finishes loading late gets cleaned up.
let disposed = false;
// When the shape changes because of something done on the map itself
// (drawing or dragging), we don't want the camera to jump around.
let skipNextFrame = false;

// Drawing in progress: the corners clicked so far, and where the mouse is.
let draftCorners: LngLat[] = [];
let pointer: LngLat | null = null;

// Editing in progress: which corner is being dragged, if any.
let draggedCorner: number | null = null;

const hint = computed(() => {
  if (props.drawing) {
    return 'Click to add corners. Double-click, or click the first corner, to finish. Press Esc to cancel.';
  }

  return props.boundary
    ? 'Drag a corner to move it, drag a small dot to add a corner, double-click a corner to remove it.'
    : '';
});

onMounted(async () => {
  if (!mapRef.value) {
    return;
  }

  const handle = await createMaplibreMap(mapRef.value, { center: START_CENTER, zoom: START_ZOOM });

  // The user may have left the page while maplibre was loading.
  if (disposed) {
    handle.map.remove();
    return;
  }

  regionMap = handle.map;
  await handle.ready;

  if (disposed) {
    return;
  }

  addLayers();

  // Drawing
  regionMap.on('click', handleClick);
  regionMap.on('dblclick', handleDoubleClick);
  regionMap.on('mousemove', handleMouseMove);

  // Editing corners (mouse and touch)
  regionMap.on('mousedown', CORNER_LAYER, startCornerDrag);
  regionMap.on('mousedown', MIDPOINT_LAYER, startMidpointDrag);
  regionMap.on('touchstart', CORNER_LAYER, startCornerDrag);
  regionMap.on('touchstart', MIDPOINT_LAYER, startMidpointDrag);
  regionMap.on('touchmove', handleTouchMove);
  regionMap.on('dblclick', CORNER_LAYER, removeCorner);
  regionMap.on('mouseenter', CORNER_LAYER, showGrabCursor);
  regionMap.on('mouseenter', MIDPOINT_LAYER, showGrabCursor);
  regionMap.on('mouseleave', CORNER_LAYER, resetCursor);
  regionMap.on('mouseleave', MIDPOINT_LAYER, resetCursor);

  // A drag can end outside the map, so listen on the whole window.
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('touchend', endDrag);
  window.addEventListener('keydown', handleKeydown);

  mapReady.value = true;
  syncSources();
  resetCursor();
  frameBoundary();
});

onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener('mouseup', endDrag);
  window.removeEventListener('touchend', endDrag);
  window.removeEventListener('keydown', handleKeydown);
  regionMap?.remove();
  regionMap = null;
});

// Redraw whenever the shape changes, and zoom to it if it came from
// outside the map (a search result or an uploaded file).
watch(() => props.boundary, () => {
  syncSources();

  if (skipNextFrame) {
    skipNextFrame = false;
    return;
  }

  frameBoundary();
}, { deep: true });

// Turning drawing on or off throws away any half-drawn polygon.
watch(() => props.drawing, () => {
  discardDraft();
  resetCursor();
});

// Lets the page zoom the map somewhere, e.g. to a searched place.
function frame(bounds: Bounds) {
  regionMap?.fitBounds(bounds, { padding: 48, maxZoom: FIT_MAX_ZOOM, duration: 500 });
}

defineExpose({ frame });

function frameBoundary() {
  const bounds = boundaryBounds(props.boundary);

  if (bounds) {
    frame(bounds);
  }
}

// Sets up everything we draw on the map, bottom to top:
// the shape, the shape being drawn, then the edit handles.
function addLayers() {
  if (!regionMap) {
    return;
  }

  regionMap.addSource(BOUNDARY_SOURCE, { type: 'geojson', data: emptyCollection() });
  regionMap.addSource(DRAFT_SOURCE, { type: 'geojson', data: emptyCollection() });
  regionMap.addSource(HANDLE_SOURCE, { type: 'geojson', data: emptyCollection() });

  // The chosen area
  regionMap.addLayer({
    id: 'osm-region-boundary-fill',
    type: 'fill',
    source: BOUNDARY_SOURCE,
    paint: { 'fill-color': BRAND_FILL, 'fill-opacity': 0.16 }
  });
  regionMap.addLayer({
    id: 'osm-region-boundary-line',
    type: 'line',
    source: BOUNDARY_SOURCE,
    paint: { 'line-color': BRAND_LINE, 'line-width': 3 }
  });

  // The shape while it's being drawn (dashed)
  regionMap.addLayer({
    id: 'osm-region-draft-fill',
    type: 'fill',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': BRAND_FILL, 'fill-opacity': 0.12 }
  });
  regionMap.addLayer({
    id: 'osm-region-draft-line',
    type: 'line',
    source: DRAFT_SOURCE,
    filter: ['!=', ['geometry-type'], 'Point'],
    paint: { 'line-color': BRAND_LINE, 'line-width': 2, 'line-dasharray': [2, 1.5] }
  });
  regionMap.addLayer({
    id: 'osm-region-draft-vertex',
    type: 'circle',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 5,
      'circle-color': '#ffffff',
      'circle-stroke-color': BRAND_LINE,
      'circle-stroke-width': 2
    }
  });

  // Small faded dots halfway along each side: drag one to add a corner.
  regionMap.addLayer({
    id: MIDPOINT_LAYER,
    type: 'circle',
    source: HANDLE_SOURCE,
    filter: ['==', ['get', 'kind'], 'midpoint'],
    paint: {
      'circle-radius': 4,
      'circle-color': BRAND_LINE,
      'circle-opacity': 0.45,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5
    }
  });

  // White dots on every corner: drag to move, double-click to remove.
  regionMap.addLayer({
    id: CORNER_LAYER,
    type: 'circle',
    source: HANDLE_SOURCE,
    filter: ['==', ['get', 'kind'], 'corner'],
    paint: {
      'circle-radius': 6,
      'circle-color': '#ffffff',
      'circle-stroke-color': BRAND_LINE,
      'circle-stroke-width': 2.5
    }
  });
}

function emptyCollection(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

// Pushes the current shape, drawing and handles to the map.
function syncSources() {
  if (!regionMap || !mapReady.value) {
    return;
  }

  (regionMap.getSource(BOUNDARY_SOURCE) as GeoJSONSource | undefined)?.setData(
    props.boundary ? { type: 'FeatureCollection', features: [props.boundary] } : emptyCollection()
  );
  (regionMap.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(draftCollection());
  (regionMap.getSource(HANDLE_SOURCE) as GeoJSONSource | undefined)?.setData(handleCollection());

  // Once the map has finished drawing, record how many corners it shows.
  if (!waitingForIdle) {
    waitingForIdle = true;
    regionMap.once('idle', () => {
      waitingForIdle = false;
      renderedCorners.value = props.drawing ? 0 : boundaryCorners(props.boundary).length;
    });
  }
}

function pointFeature(coordinates: LngLat, properties: Record<string, unknown>): Feature<Point> {
  return { type: 'Feature', geometry: { type: 'Point', coordinates }, properties };
}

// The dots for editing: one on each corner, and one halfway along each side.
// Hidden while drawing, so clicks go to the new polygon.
function handleCollection(): FeatureCollection {
  if (props.drawing || !props.boundary) {
    return emptyCollection();
  }

  const corners = boundaryCorners(props.boundary);
  const features: Feature[] = [];

  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length]!;

    features.push(pointFeature(corner, { kind: 'corner', index }));
    // The midpoint "belongs" to the side after this corner, so a new corner
    // made from it goes in at index + 1.
    features.push(pointFeature(
      [(corner[0] + next[0]) / 2, (corner[1] + next[1]) / 2],
      { kind: 'midpoint', index: index + 1 }
    ));
  });

  return { type: 'FeatureCollection', features };
}

// The shape while it's being drawn: its corners, plus an outline that
// follows the mouse so the user can see what they'll get.
function draftCollection(): FeatureCollection {
  if (!props.drawing || draftCorners.length === 0) {
    return emptyCollection();
  }

  const features: Feature[] = draftCorners.map(corner => pointFeature(corner, {}));
  const preview = previewShape();

  if (preview) {
    features.push(preview);
  }
  else if (pointer) {
    // Only one corner so far: just a line out to the mouse.
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [...draftCorners, pointer] },
      properties: {}
    });
  }

  return { type: 'FeatureCollection', features };
}

// The polygon as it would be if the mouse were the next corner.
function previewShape(): OsmRegionBoundary | null {
  return pointer && draftCorners.length >= 2 ? withCorners([...draftCorners, pointer]) : null;
}

function lngLatOf(event: MapMouseEvent | MapTouchEvent): LngLat {
  return [event.lngLat.lng, event.lngLat.lat];
}

// ---- Drawing ----

function handleClick(event: MapMouseEvent) {
  if (!props.drawing) {
    return;
  }

  const point = lngLatOf(event);

  // Clicking back on the first corner closes the shape.
  if (draftCorners.length >= MIN_CORNERS && isNearFirstCorner(event)) {
    finishPolygon();
    return;
  }

  // A double-click sends two clicks on the same spot; only keep one of them.
  const last = draftCorners[draftCorners.length - 1];

  if (!last || last[0] !== point[0] || last[1] !== point[1]) {
    draftCorners = [...draftCorners, point];
  }

  pointer = point;
  syncSources();
}

function handleDoubleClick(event: MapMouseEvent) {
  if (!props.drawing) {
    return;
  }

  // Stop the map zooming in on a double-click while drawing.
  event.preventDefault();
  finishPolygon();
}

function handleMouseMove(event: MapMouseEvent) {
  if (draggedCorner !== null) {
    moveDraggedCorner(lngLatOf(event));
    return;
  }

  if (props.drawing && draftCorners.length > 0) {
    pointer = lngLatOf(event);
    syncSources();
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.drawing) {
    discardDraft();
    emit('update:drawing', false);
  }
}

function isNearFirstCorner(event: MapMouseEvent): boolean {
  if (!regionMap || !draftCorners[0]) {
    return false;
  }

  const firstPoint = regionMap.project(draftCorners[0]);

  return Math.hypot(firstPoint.x - event.point.x, firstPoint.y - event.point.y) <= CLOSE_POLYGON_PX;
}

function finishPolygon() {
  const shape = withCorners(draftCorners);

  if (!shape) {
    return;
  }

  skipNextFrame = true;
  discardDraft();
  emit('update:boundary', shape, 'polygon');
  // Turn drawing off so the next click doesn't start a new polygon by accident.
  emit('update:drawing', false);
}

function discardDraft() {
  draftCorners = [];
  pointer = null;
  syncSources();
}

// ---- Editing corners ----

function handleIndex(event: MapLayerMouseEvent | MapLayerTouchEvent): number | null {
  const index = event.features?.[0]?.properties?.index;

  return typeof index === 'number' ? index : null;
}

// Grab a corner: stop the map panning so the drag moves the corner instead.
function startCornerDrag(event: MapLayerMouseEvent | MapLayerTouchEvent) {
  const index = handleIndex(event);

  if (props.drawing || index === null || !regionMap) {
    return;
  }

  event.preventDefault();
  draggedCorner = index;
  regionMap.dragPan.disable();
  regionMap.getCanvas().style.cursor = 'grabbing';
}

// Grab a midpoint: it becomes a real corner right there, and we drag that.
function startMidpointDrag(event: MapLayerMouseEvent | MapLayerTouchEvent) {
  const index = handleIndex(event);

  if (props.drawing || index === null || !props.boundary) {
    return;
  }

  const corners = boundaryCorners(props.boundary);

  corners.splice(index, 0, lngLatOf(event));
  emitEdit(corners);
  startCornerDrag(event);
}

function handleTouchMove(event: MapTouchEvent) {
  if (draggedCorner !== null) {
    event.preventDefault();
    moveDraggedCorner(lngLatOf(event));
  }
}

function moveDraggedCorner(point: LngLat) {
  if (draggedCorner === null || !props.boundary) {
    return;
  }

  const corners = boundaryCorners(props.boundary);

  corners[draggedCorner] = point;
  emitEdit(corners);
}

// Let go of a corner: panning works again.
function endDrag() {
  if (draggedCorner === null || !regionMap) {
    return;
  }

  draggedCorner = null;
  regionMap.dragPan.enable();
  resetCursor();
}

// Double-click a corner to delete it, as long as a real shape is left.
function removeCorner(event: MapLayerMouseEvent) {
  const index = handleIndex(event);

  if (props.drawing || index === null || !props.boundary) {
    return;
  }

  // Don't zoom in, even if we can't remove the corner.
  event.preventDefault();

  const corners = boundaryCorners(props.boundary);

  if (corners.length <= MIN_CORNERS) {
    return;
  }

  corners.splice(index, 1);
  emitEdit(corners);
}

function emitEdit(corners: LngLat[]) {
  const edited = withCorners(corners);

  if (edited) {
    // An edit made on the map shouldn't move the camera.
    skipNextFrame = true;
    emit('edit', edited);
  }
}

// ---- Cursor ----

function showGrabCursor() {
  if (regionMap && !props.drawing && draggedCorner === null) {
    regionMap.getCanvas().style.cursor = 'grab';
  }
}

// Crosshair while drawing, the normal cursor otherwise.
function resetCursor() {
  if (!regionMap || draggedCorner !== null) {
    return;
  }

  regionMap.getCanvas().style.cursor = props.drawing ? 'crosshair' : '';

  // Double-click finishes a polygon, so it can't also zoom while drawing.
  if (props.drawing) {
    regionMap.doubleClickZoom.disable();
  }
  else {
    regionMap.doubleClickZoom.enable();
  }
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.region-map {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
}

.region-map-canvas {
  position: absolute;
  inset: 0;
}

// The dark pill at the top of the map with "what to do next".
.region-map-hint {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100% - 120px);
  padding: 6px 12px;
  color: $white;
  background: rgba($text-navy, 0.88);
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
  text-align: center;
  pointer-events: none;
}
</style>
