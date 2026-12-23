<!--
  Test outline → generated in test/unit/components/DashboardMap.test.ts and test/e2e/dashboard.spec.ts
  @test e2e: a workspace with importStatus "queued" or "in-progress" shows "Workspace setup is in progress." and requests no bbox
  @test e2e: when the bbox API returns no data (204 or null coordinates), shows "This workspace is empty." and hides the map, even if the metadata names a dataset_area
  @test unit: when importStatus changes from "in-progress" to done, the bbox is fetched and the area shown
  @test unit: until the bbox has loaded and the map has finished loading, a spinner shows and the map surface is hidden
  @test unit: when the bbox request fails, or the map can't be created or fails to load (reports an error before its style has loaded), shows "The map preview could not be loaded."
  @test unit: an error once the map's style has loaded (e.g. a tile failing) doesn't stop the map loading
  @test unit: a failed map setup is retried when the next workspace is shown
  @test unit: with data, outlines the metadata's dataset_area if its bounds are valid, else the bbox rectangle (also when metadata fails to load), and fits the view to it
  @test unit: after fitting the view, emits centerLoaded with its latitude, longitude and zoom
  @test unit: when the container resizes, the view is fitted to the area again until the user pans or zooms; after that their view is kept, until another workspace is shown
  @test unit: switching workspace before the first's area is shown (its bbox or the map still loading) shows only the latest workspace's result
-->
<template>
  <div class="map-container">
    <div
      v-show="mapState === 'ready'"
      ref="mapElement"
      class="workspace-map-surface"
    />
    <div
      v-show="mapState !== 'ready'"
      class="missing-workspace-area-notice"
      aria-live="polite"
    >
      <loading-spinner v-if="mapState === 'loading'" />
      <template v-else-if="mapState === 'setup'">
        <app-icon
          variant="hourglass_empty"
          size="48"
        />
        <div>Workspace setup is in progress.</div>
      </template>
      <template v-else>
        <app-icon
          :variant="mapState === 'error' ? 'error_outline' : 'info'"
          size="48"
        />
        <div v-if="mapState === 'error'">
          The map preview could not be loaded.
        </div>
        <div v-else>
          This workspace is empty.
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { LoadingContext } from '~/services/loading';
import { workspacesClient } from '~/services/index';
import { loadWorkspaceMetadata } from '~/services/workspace-metadata';
import { isRecord, parseMetadata } from '~/util/metadata';
import { createMaplibreMap } from '~/util/map-style';
import { isImportPending } from '~/util/workspace-jobs';
import {
  bboxToPolygon,
  getGeoJsonBounds,
  isValidGeoJsonBounds,
} from '~/util/geojson';

import type { BoundingBox } from '~/types/bbox';
import type { Workspace, WorkspaceCenter } from '~/types/workspaces';
import type { MaplibreMapHandle } from '~/util/map-style';

interface Props {
  workspace: Workspace;
}

type MapState = 'loading' | 'ready' | 'empty' | 'error' | 'setup';
type Bounds = [[number, number], [number, number]];

interface WorkspaceArea {
  geojson: unknown;
  bounds: Bounds;
}

const AREA_SOURCE_ID = 'workspace-preview-area';
const AREA_FILL_ID = 'workspace-preview-area-fill';
const AREA_LINE_ID = 'workspace-preview-area-line';
const AREA_COLOR = '#3388ff';
const AREA_PADDING = 24;
const emptyCollection = { type: 'FeatureCollection', features: [] };

const props = defineProps<Props>();
const emit = defineEmits<{
  centerLoaded: [center: WorkspaceCenter];
}>();

const loadingBbox = reactive(new LoadingContext());
const mapElement = ref<HTMLElement | null>(null);
const mapState = ref<MapState>(
  isImportPending(props.workspace.importStatus) ? 'setup' : 'loading'
);

let maplibregl: typeof import('maplibre-gl') | null = null;
let map: import('maplibre-gl').Map | null = null;
let mapReadyPromise: Promise<void> | null = null;
let currentAreaBounds: Bounds | null = null;
// Set once the user pans or zooms the shown area; a resize then keeps their view.
let userMovedMap = false;
let mapRequestId = 0;
let resizeObserver: ResizeObserver | undefined;
let resizeFrame: number | undefined;

function resizeMap() {
  if (resizeFrame !== undefined) {
    cancelAnimationFrame(resizeFrame);
  }

  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = undefined;

    if (mapState.value !== 'ready' || !map || !maplibregl || !currentAreaBounds) {
      return;
    }

    map.resize();

    if (userMovedMap) {
      return;
    }

    const camera = map.cameraForBounds(currentAreaBounds, { padding: AREA_PADDING });

    if (!camera?.center || camera.zoom === undefined) {
      return;
    }

    map.jumpTo(camera);

    const center = maplibregl.LngLat.convert(camera.center);

    emit('centerLoaded', {
      zoom: camera.zoom,
      latitude: center.lat,
      longitude: center.lng
    });
  });
}

// Memoized so concurrent workspace switches share one in-flight init instead
// of racing to create duplicate maplibregl.Map instances.
function ensureMap(): Promise<void> {
  if (!mapReadyPromise) {
    mapReadyPromise = initMap().catch((error: unknown) => {
      // Forget the failed setup, so the next workspace shown tries again.
      map?.remove();
      map = null;
      mapReadyPromise = null;
      throw error;
    });
  }

  return mapReadyPromise;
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

async function initMap(): Promise<void> {
  if (!mapElement.value) {
    return;
  }

  const handle = await createMaplibreMap(mapElement.value, { center: [0, 0], zoom: 0 });

  maplibregl = handle.maplibregl;
  map = handle.map;

  // A move from a drag, scroll, key or zoom button has an originalEvent.
  map.on('movestart', (event) => {
    if (event.originalEvent) {
      userMovedMap = true;
    }
  });

  await whenLoaded(handle);

  map.addSource(AREA_SOURCE_ID, { type: 'geojson', data: emptyCollection as any });
  map.addLayer({
    id: AREA_FILL_ID,
    type: 'fill',
    source: AREA_SOURCE_ID,
    paint: { 'fill-color': AREA_COLOR, 'fill-opacity': 0.2 },
  });
  map.addLayer({
    id: AREA_LINE_ID,
    type: 'line',
    source: AREA_SOURCE_ID,
    paint: { 'line-color': AREA_COLOR, 'line-width': 3 },
  });
}

onMounted(() => {
  if (mapElement.value) {
    resizeObserver = new ResizeObserver(resizeMap);
    resizeObserver.observe(mapElement.value);
  }

  watch(
    () => [props.workspace, props.workspace.importStatus] as const,
    ([workspace]) => void updateMapPreview(workspace),
    { immediate: true }
  );
});

onBeforeUnmount(() => {
  mapRequestId++;
  loadingBbox.abort();
  resizeObserver?.disconnect();

  if (resizeFrame !== undefined) {
    cancelAnimationFrame(resizeFrame);
  }

  map?.remove();
  map = null;
  mapReadyPromise = null;
});

/**
 * The area to outline: the workspace's TDEI dataset area if its metadata has a
 * usable one, otherwise its data's bounding box. A workspace with no data
 * (the bbox API returns nothing) has no area, even when its metadata names
 * one, which may be a broad default covering much of the earth.
 */
async function getWorkspaceArea(workspace: Workspace): Promise<WorkspaceArea | null> {
  let bbox: BoundingBox | undefined;

  // Fetched alongside the bbox. If it fails, the bbox outline is still drawn.
  const metadata = loadWorkspaceMetadata(workspace.id).catch(() => undefined);

  await loadingBbox.cancelable(workspacesClient, async (client) => {
    bbox = await client.getWorkspaceBbox(workspace.id);
  });

  if (!bbox) {
    return null;
  }

  const metadataArea = getMetadataArea(parseMetadata(await metadata));
  const metadataBounds = metadataArea ? getGeoJsonBounds(metadataArea) : null;

  if (metadataArea && metadataBounds && isValidGeoJsonBounds(metadataBounds)) {
    return { geojson: metadataArea, bounds: metadataBounds };
  }

  const { min_lon, min_lat, max_lon, max_lat } = bbox;
  const bounds: Bounds = [[min_lon, min_lat], [max_lon, max_lat]];

  if (!isValidGeoJsonBounds(bounds)) {
    return null;
  }

  return {
    geojson: bboxToPolygon(min_lat, min_lon, max_lat, max_lon),
    bounds,
  };
}

async function updateMapPreview(workspace: Workspace) {
  const requestId = ++mapRequestId;

  // Cancel a previous workspace's bbox request.
  loadingBbox.abort();

  currentAreaBounds = null;

  // The import pipeline can expose a provisional/default bbox before it has
  // replaced it with the dataset's real extent. Do not request or render an
  // area until the workspace reports that setup has finished.
  if (isImportPending(workspace.importStatus)) {
    mapState.value = 'setup';
    return;
  }

  mapState.value = 'loading';

  try {
    const area = await getWorkspaceArea(workspace);

    // The user selected another workspace while this one was loading.
    if (requestId !== mapRequestId) {
      return;
    }

    if (!area) {
      mapState.value = 'empty';
      return;
    }

    // The spinner shows until the map has loaded. It loads while its surface
    // is hidden; resizeMap() fits it to the surface once that is shown.
    await ensureMap();

    if (requestId !== mapRequestId) {
      return;
    }

    if (!map) {
      mapState.value = 'error';
      return;
    }

    const source = map.getSource(AREA_SOURCE_ID) as import('maplibre-gl').GeoJSONSource | undefined;
    source?.setData(area.geojson as any);
    currentAreaBounds = area.bounds;
    // A new area is fitted, and fitted again on resize until the user moves the map.
    userMovedMap = false;
    mapState.value = 'ready';
    resizeMap();
  }
  catch (error: unknown) {
    if (requestId !== mapRequestId) {
      return;
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      return;
    }

    mapState.value = 'error';
  }
}

function getMetadataArea(metadata: Record<string, unknown> | null): unknown {
  if (metadata == null || !isRecord(metadata.metadata)) {
    return undefined;
  }

  const datasetDetail = metadata.metadata.dataset_detail;
  return isRecord(datasetDetail) ? datasetDetail.dataset_area : undefined;
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

$dashboard-map-min-height: 10rem;
$dashboard-map-height-mobile: 18rem;

.map-container {
  height: 100%;
  min-height: $dashboard-map-min-height;
  background-color: $gray-200;
}

.workspace-map-surface,
.missing-workspace-area-notice {
  width: 100%;
  height: 100%;
}

.missing-workspace-area-notice {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: $gray-600;
  text-align: center;
}

@include media-breakpoint-down(md) {
  .map-container {
    height: $dashboard-map-height-mobile;
    min-height: 0;
  }
}
</style>
