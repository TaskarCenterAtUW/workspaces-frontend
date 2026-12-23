<!--
  Test outline → generated in test/e2e/create-osm.spec.ts
  @test e2e: there is one drawing tool, the polygon, and it works like the project wizard's (tasking) map: each click adds a corner and a double-click with three or more corners finishes; Escape discards an unfinished drawing
  @test e2e: the area, the drawing and the corner handles use the project wizard's look (POLYGON_EDITOR_PAINT), and the cursor is a "grab" hand when not drawing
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
import {
  insertPolygonVertex,
  movePolygonVertex,
  POLYGON_EDITOR_PAINT,
  polygonMidpoints,
  removePolygonVertex
} from '~/services/polygon-editor';

import type { Bounds, LngLat } from '~/util/osm-region';
import type { OsmRegionBoundary, OsmRegionBoundarySource } from '~/types/workspaces';

interface Props {
  boundary?: OsmRegionBoundary | null;
  drawing?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  boundary: null,
  drawing: false
});
const emit = defineEmits<{
  'update:boundary': [boundary: OsmRegionBoundary, source: OsmRegionBoundarySource];
  'edit': [boundary: OsmRegionBoundary];
  'update:drawing': [drawing: boolean];
}>();

const START_CENTER: LngLat = [-98, 39];
const START_ZOOM = 2.5;
const FIT_MAX_ZOOM = 15;

const BOUNDARY_SOURCE = 'osm-region-boundary';
const DRAFT_SOURCE = 'osm-region-draft';
const HANDLE_SOURCE = 'osm-region-handles';
const CORNER_LAYER = 'osm-region-corner';
const MIDPOINT_LAYER = 'osm-region-midpoint';

const mapRef = useTemplateRef<HTMLDivElement>('mapRef');
const mapReady = ref(false);
const renderedCorners = ref(0);
let waitingForIdle = false;

let regionMap: import('maplibre-gl').Map | null = null;
let disposed = false;
let skipNextFrame = false;

let draftCorners: LngLat[] = [];
let pointer: LngLat | null = null;

let draggedCorner: number | null = null;

const hint = computed(() => {
  if (props.drawing) {
    return 'Click to add corners. Double-click the last one to finish. Press Esc to cancel.';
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

  regionMap.on('click', handleClick);
  regionMap.on('dblclick', handleDoubleClick);
  regionMap.on('mousemove', handleMouseMove);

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

watch(() => props.boundary, () => {
  syncSources();

  if (skipNextFrame) {
    skipNextFrame = false;
    return;
  }

  frameBoundary();
}, { deep: true });

watch(() => props.drawing, () => {
  discardDraft();
  resetCursor();
});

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

function addLayers() {
  if (!regionMap) {
    return;
  }

  regionMap.addSource(BOUNDARY_SOURCE, { type: 'geojson', data: emptyCollection() });
  regionMap.addSource(DRAFT_SOURCE, { type: 'geojson', data: emptyCollection() });
  regionMap.addSource(HANDLE_SOURCE, { type: 'geojson', data: emptyCollection() });

  regionMap.addLayer({
    id: 'osm-region-boundary-fill',
    type: 'fill',
    source: BOUNDARY_SOURCE,
    paint: POLYGON_EDITOR_PAINT.areaFill
  });
  regionMap.addLayer({
    id: 'osm-region-boundary-line',
    type: 'line',
    source: BOUNDARY_SOURCE,
    paint: POLYGON_EDITOR_PAINT.areaLine
  });

  regionMap.addLayer({
    id: 'osm-region-draft-fill',
    type: 'fill',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: POLYGON_EDITOR_PAINT.draftFill
  });
  regionMap.addLayer({
    id: 'osm-region-draft-line',
    type: 'line',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: POLYGON_EDITOR_PAINT.draftLine
  });
  regionMap.addLayer({
    id: 'osm-region-guide-line',
    type: 'line',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: POLYGON_EDITOR_PAINT.guideLine
  });
  regionMap.addLayer({
    id: 'osm-region-draft-vertex',
    type: 'circle',
    source: DRAFT_SOURCE,
    filter: ['==', ['geometry-type'], 'Point'],
    paint: POLYGON_EDITOR_PAINT.draftCorner
  });

  regionMap.addLayer({
    id: MIDPOINT_LAYER,
    type: 'circle',
    source: HANDLE_SOURCE,
    filter: ['==', ['get', 'kind'], 'midpoint'],
    paint: POLYGON_EDITOR_PAINT.midpoint
  });

  regionMap.addLayer({
    id: CORNER_LAYER,
    type: 'circle',
    source: HANDLE_SOURCE,
    filter: ['==', ['get', 'kind'], 'corner'],
    paint: POLYGON_EDITOR_PAINT.corner
  });
}

function emptyCollection(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

function syncSources() {
  if (!regionMap || !mapReady.value) {
    return;
  }

  (regionMap.getSource(BOUNDARY_SOURCE) as GeoJSONSource | undefined)?.setData(
    props.boundary ? { type: 'FeatureCollection', features: [props.boundary] } : emptyCollection()
  );
  (regionMap.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(draftCollection());
  (regionMap.getSource(HANDLE_SOURCE) as GeoJSONSource | undefined)?.setData(handleCollection());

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

function handleCollection(): FeatureCollection {
  if (props.drawing || !props.boundary) {
    return emptyCollection();
  }

  const corners = boundaryCorners(props.boundary);
  const features: Feature[] = [];

  corners.forEach((corner, index) => {
    features.push(pointFeature(corner, { kind: 'corner', index }));
  });

  polygonMidpoints(props.boundary).forEach(({ coordinate, insertionIndex }) => {
    features.push(pointFeature(coordinate, { kind: 'midpoint', index: insertionIndex }));
  });

  return { type: 'FeatureCollection', features };
}

function draftCollection(): FeatureCollection {
  if (!props.drawing || draftCorners.length === 0) {
    return emptyCollection();
  }

  const features: Feature[] = draftCorners.map(corner => pointFeature(corner, {}));
  const guide = pointer ? [...draftCorners, pointer] : [...draftCorners];

  if (guide.length >= 2) {
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: guide }, properties: {} });
  }

  const preview = previewShape();

  if (preview) {
    features.push(preview);
  }

  return { type: 'FeatureCollection', features };
}

function previewShape(): OsmRegionBoundary | null {
  return pointer && draftCorners.length >= 2 ? withCorners([...draftCorners, pointer]) : null;
}

function lngLatOf(event: MapMouseEvent | MapTouchEvent): LngLat {
  return [event.lngLat.lng, event.lngLat.lat];
}

function handleClick(event: MapMouseEvent) {
  if (!props.drawing) {
    return;
  }

  const point = lngLatOf(event);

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

function finishPolygon() {
  const shape = withCorners(draftCorners);

  if (!shape) {
    return;
  }

  skipNextFrame = true;
  discardDraft();
  emit('update:boundary', shape, 'polygon');
  emit('update:drawing', false);
}

function discardDraft() {
  draftCorners = [];
  pointer = null;
  syncSources();
}

function handleIndex(event: MapLayerMouseEvent | MapLayerTouchEvent): number | null {
  const index = event.features?.[0]?.properties?.index;

  return typeof index === 'number' ? index : null;
}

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

function startMidpointDrag(event: MapLayerMouseEvent | MapLayerTouchEvent) {
  const index = handleIndex(event);

  if (props.drawing || index === null || !props.boundary) {
    return;
  }

  const edited = insertPolygonVertex(props.boundary, index, lngLatOf(event));

  emitEditedFeature(edited);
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

  emitEditedFeature(movePolygonVertex(props.boundary, draggedCorner, point));
}

function endDrag() {
  if (draggedCorner === null || !regionMap) {
    return;
  }

  draggedCorner = null;
  regionMap.dragPan.enable();
  resetCursor();
}

function removeCorner(event: MapLayerMouseEvent) {
  const index = handleIndex(event);

  if (props.drawing || index === null || !props.boundary) {
    return;
  }

  event.preventDefault();

  emitEditedFeature(removePolygonVertex(props.boundary, index));
}

function emitEditedFeature(edited: OsmRegionBoundary | null) {
  if (edited) {
    skipNextFrame = true;
    emit('edit', edited);
  }
}

function showGrabCursor() {
  if (regionMap && !props.drawing && draggedCorner === null) {
    regionMap.getCanvas().style.cursor = 'grab';
  }
}

function resetCursor() {
  if (!regionMap || draggedCorner !== null) {
    return;
  }

  regionMap.getCanvas().style.cursor = props.drawing ? 'crosshair' : 'grab';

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
