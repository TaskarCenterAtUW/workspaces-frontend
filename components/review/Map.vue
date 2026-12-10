<!--
  Test outline → generated in test/unit/components/ReviewMap.test.ts and test/e2e/review.spec.ts
  @test unit: on mount, creates a maplibre map in its container with the Bing imagery style and resizes it whenever the container resizes; on unmount, stops watching the container and removes the map
  @test unit: if the map can't be created (the browser has no WebGL2), shows "The map could not be loaded." in its place and logs why; selected items then draw nothing and show no spinner or error, and getLatLonZoom() returns undefined
  @test unit: unmounting while an item is still loading (its diff or element still being fetched, or the style still reloading) ends that draw: nothing more is done to the removed map, and no mapError is set or error logged
  @test unit: each new selection (and retry()) first resets emptyChangeset to false and mapError to null, and before drawing removes any popup and reloads the imagery style, so nothing the previous item drew remains
  @test unit: with no item selected, removes any popup, reloads the imagery style and sets loading to false; if the style can't be reloaded, still sets loading to false, without setting mapError or leaving an unhandled rejection
  @test unit: a changeset sets loading to true, fetches its diff with changesetManager.getAdiff(workspaceId, changeset, false) and draws it with the adiff viewer, showing nodes, ways and relations that were created, modified or deleted plus unchanged context (noop), with relation members that have no geometry dropped first (prepareAdiffForMap); it then jumps the camera to frame the viewer's bounds (max zoom 18) and sets loading to false
  @test unit: the changes are framed with up to 200 px of padding on each side, but never more than a quarter of the map's width or height, so on a map under 400 px wide or tall (a 390 px-wide phone) the camera still moves to the changes
  @test unit: a changeset with no create, modify or delete actions sets emptyChangeset to true, draws no diff and leaves the camera where it was
  @test unit: a changeset's diff is requested at once, without waiting for the sidebar's osmChange preload: getAdiff is called while the item's oscPromise is still pending, and a rejected oscPromise sets no mapError
  @test unit: if a changeset's diff can't be fetched (getAdiff rejects) or the style can't be reloaded (it doesn't load within 15 s while the page is visible, or setStyle throws), sets mapError to "Could not display changeset data. Try again or select a different changeset.", logs the error and sets loading to false; retry() then redraws the item, asking getAdiff for a fresh diff (refresh true)
  @test unit: an item drawn while the page is hidden (a background tab, where the map can't reload its style until it's shown) isn't failed after 15 s: it's drawn once the page is shown; only time the page is visible counts towards the 15 s
  @test unit: a feedback item shows its feedback_text, and a note its first comment's text ("(empty)" when it has none), in a popup at its location that has no close button and stays open on map clicks; the camera jumps there at zoom 18
  @test unit: a fixme fetches its element with osmClient.getElementFull(workspaceId, type, id) and draws it in a "fixme-element" source: a #ff3d00 line over a grey casing for a way (a closed way as its outline) or a relation's member ways, and a #ff3d00 dot over a grey casing for a node or a relation's member nodes
  @test unit: a fixme's note shows in a popup at the fixme's lat/lon, or at the middle of the drawn element's bounds when it has none (relations); the camera jumps there at zoom 19 when only points were drawn, otherwise fits the element (max zoom 20, no animation) with up to 80 px of padding on each side, but never more than a quarter of the map's width or height, so on a map under 160 px wide or tall the camera still moves to the element
  @test unit: if a fixme's element can't be loaded, logs a warning, draws nothing and still shows the note at the fixme's location at zoom 19; with nowhere to put the note (no location and nothing drawn, e.g. a relation that couldn't be loaded or has only relation members), sets mapError to "This relation has no location to show on the map. Open it in the editor to see it." (naming its type) and shows no popup
  @test unit: selecting another item while an earlier one is still loading (its diff or element still being fetched, or the style still reloading) discards the earlier draw: nothing of it is drawn, its failure sets no mapError, and loading stays true until the newest draw finishes
  @test unit: clicking a changed element on the diff selects it in the viewer (its new version, else its old) and sets currentDiff to that action; clicking where nothing is drawn deselects and sets currentDiff to undefined
  @test unit: only the diff on screen answers clicks on the map: once another item (or a retry) has replaced a changeset's diff, clicks reported by the old diff change neither currentDiff nor any selection
  @test unit: getLatLonZoom() returns undefined until the camera has first been moved to an item (not the unpositioned map's 0/0 at zoom 0), then the map's current { lat, lon, zoom }
  @test e2e: clicking a changed element of a drawn changeset shows its attribute differences in the panel
  @test e2e: when a changeset's diff request fails, the map shows "Could not display changeset data. Try again or select a different changeset." with "Try again", which hides the error, requests the diff again and shows the result (e.g. "This changeset contains no changes.")
  @test e2e: "Edit Here" before the map has been moved to any item (an empty changeset selected first) opens the editor at the workspace's extent (the #map= hash the editor derives from the workspace's bbox), not at #map=0/0/0
  @test e2e: a changeset with changes is framed at desktop size and on a 390×844 phone: once it draws, the "Edit Here" hash is centered on the changes
  @test e2e: a changeset selected while the page is hidden (a background tab) is drawn once the page is shown, without "Could not display changeset data", however long it was hidden
  @test e2e: in a browser without WebGL2, the map's place says "The map could not be loaded." and the rest of the Review page keeps working
-->
<template>
  <div
    v-if="!mapFailed"
    ref="map"
    class="review-map"
  />
  <div
    v-else
    class="review-map review-map-failed"
    aria-live="polite"
  >
    <app-icon
      variant="error_outline"
      size="48"
    />
    <div>The map could not be loaded.</div>
  </div>
</template>

<script setup lang="ts">
import * as maplibregl from 'maplibre-gl';
import '~/util/maplibre-worker';
import { MapLibreAugmentedDiffViewer } from '@osmcha/maplibre-adiff-viewer';

import { changesetManager, osmClient } from '~/services/index';
import { prepareAdiffForMap } from '~/util/adiff';
import { elementGeoJson } from '~/util/osm';
import { bingImageryStyle } from '~/util/map-style';
import type { ReviewListItem } from '~/services/review';

import type { AdiffAction } from '~/types/adiff';
import type { OsmChangeset, OsmFixme, OsmNote } from '~/types/osm';
import type { TdeiFeedback } from '~/types/tdei';

interface Props {
  workspaceId: number;
  item?: ReviewListItem;
}

const props = defineProps<Props>();

defineExpose({ getLatLonZoom, retry });

const loading = defineModel<boolean>('loading');
const currentDiff = defineModel<AdiffAction>('currentDiff');
const mapRef = useTemplateRef<HTMLDivElement>('map');

// Set when MapLibre can't create the map, e.g. in a browser without WebGL2.
const mapFailed = ref(false);

let reviewMap: maplibregl.Map;
// The diff on screen: the only one that answers clicks on the map.
let adiffViewer: typeof MapLibreAugmentedDiffViewer | undefined;
let popup: maplibregl.Popup;
let resizeObserver: ResizeObserver | undefined;
// Set once the camera has moved to an item; until then it sits at 0/0 zoom 0.
let positioned = false;
const emptyChangeset = defineModel<boolean>('emptyChangeset', {
  default: false
});
const mapError = defineModel<string | null>('mapError', {
  default: null
});

onMounted(() => {
  initMap();
  void drawItem(props.item);
});

onUnmounted(() => {
  // Ends any draw in progress, so nothing more is done to the removed map.
  drawGeneration++;
  for (const abandon of [...styleLoadWaits]) {
    abandon();
  }

  resizeObserver?.disconnect();
  reviewMap?.remove();
});

watch(() => props.item, item => void drawItem(item));

function initMap() {
  if (reviewMap) {
    reviewMap.remove();
  }

  if (mapRef.value) {
    try {
      reviewMap = new maplibregl.Map({
        container: mapRef.value,
        style: bingImageryStyle(),
      });
    }
    catch (error: unknown) {
      // Without WebGL2 there is no map, but the rest of the page still works.
      console.error('Could not create the review map.', error);
      mapFailed.value = true;
      return;
    }

    resizeObserver = new ResizeObserver(() => reviewMap?.resize());
    resizeObserver.observe(mapRef.value);
  }
}

/** How long the style may take to load while the page is visible. */
const STYLE_LOAD_TIMEOUT = 15000;

/** Ends each wait for the style to load still in progress, on unmount. */
const styleLoadWaits = new Set<() => void>();

async function resetMap(): Promise<void> {
  popup?.remove();

  await new Promise<void>((resolve, reject) => {
    // MapLibre loads a style on an animation frame, and a hidden page (a
    // background tab) runs none until it's shown, so only the time the page
    // is visible counts towards the limit.
    let remaining = STYLE_LOAD_TIMEOUT;
    let visibleSince = 0;
    let timeoutId: number | undefined;

    function onVisibilityChange() {
      const visible = document.visibilityState === 'visible';

      if (visible && timeoutId === undefined) {
        visibleSince = performance.now();
        timeoutId = window.setTimeout(onTimeout, remaining);
      }
      else if (!visible && timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
        remaining -= performance.now() - visibleSince;
      }
    }

    function stopWaiting() {
      window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      styleLoadWaits.delete(abandon);
    }

    function onStyleLoaded() {
      stopWaiting();
      resolve();
    }

    function onTimeout() {
      stopWaiting();
      reviewMap.off('style.load', onStyleLoaded);
      reject(new Error('Timed out loading the review map style.'));
    }

    // The map has been removed, so it's left alone.
    function abandon() {
      stopWaiting();
      reject(new Error('The review map was removed.'));
    }

    styleLoadWaits.add(abandon);
    document.addEventListener('visibilitychange', onVisibilityChange);
    onVisibilityChange();
    reviewMap.once('style.load', onStyleLoaded);

    try {
      reviewMap.setStyle(bingImageryStyle(), { diff: false });
    }
    catch (error) {
      stopWaiting();
      reviewMap.off('style.load', onStyleLoaded);
      reject(error);
    }
  });
}

/**
 * The map's center and zoom, or undefined while it has none to report: with
 * no map, or before the camera has moved to an item, when it would send the
 * editor to 0/0.
 */
function getLatLonZoom() {
  if (!reviewMap || !positioned) {
    return undefined;
  }

  const { lng, lat } = reviewMap.getCenter();
  const zoom = reviewMap.getZoom();

  return { lat, lon: lng, zoom };
}

let drawGeneration = 0;

async function drawItem(item: ReviewListItem | undefined, refreshAdiff: boolean = false) {
  emptyChangeset.value = false;
  mapError.value = null;
  const generation = ++drawGeneration;

  // A viewer goes on listening for clicks on the map, but ignores them once
  // it has no onClick, so the diff being replaced stops answering them.
  if (adiffViewer) {
    adiffViewer.options.onClick = null;
    adiffViewer = undefined;
  }

  // Without a map there's nothing to draw on; the page says so instead.
  if (!reviewMap) {
    loading.value = false;
    return;
  }

  if (!item) {
    try {
      await resetMap();
    }
    catch {
      // With nothing selected, there's nothing to report the failure on.
    }
    finally {
      if (generation === drawGeneration) {
        loading.value = false;
      }
    }
    return;
  }

  loading.value = true;
  try {
    if (item.isChangeset) {
      await drawChangeset(item.data as OsmChangeset, generation, refreshAdiff);
    }
    else if (item.isFeedback) {
      await drawFeedback(item.data as TdeiFeedback, generation);
    }
    else if (item.isNote) {
      await drawNote(item.data as OsmNote, generation);
    }
    else if (item.isFixme) {
      await drawFixme(item.data as OsmFixme, generation);
    }
  }
  catch (error: unknown) {
    // Discard result if the user already selected a different changeset.
    if (generation === drawGeneration) {
      mapError.value = 'Could not display changeset data. Try again or select a different changeset.';
      console.error('Could not display changeset data on the review map.', error);
    }
  }
  finally {
    if (generation === drawGeneration) {
      loading.value = false;
    }
  }
}

async function retry(): Promise<void> {
  // A retry asks the API for a fresh diff instead of reusing the cached copy.
  await drawItem(props.item, true);
}

async function drawChangeset(
  changeset: OsmChangeset,
  generation: number,
  refreshAdiff: boolean,
) {
  const adiff = await changesetManager.getAdiff(props.workspaceId, changeset, refreshAdiff);

  // Discard result if the user already selected a different changeset.
  if (generation !== drawGeneration) {
    return;
  }

  await resetMap();

  if (generation !== drawGeneration) {
    return;
  }

  const hasChanges = adiff.actions.some(action =>
    action.type === 'create'
    || action.type === 'modify'
    || action.type === 'delete'
  );
  if (!hasChanges) {
    emptyChangeset.value = true;
    return;
  }

  adiffViewer = new MapLibreAugmentedDiffViewer(prepareAdiffForMap(adiff), {
    onClick: onAdiffClick,
    showElements: ['node', 'way', 'relation'],
    showActions: ['create', 'modify', 'delete', 'noop'],
  });

  adiffViewer.addTo(reviewMap);

  const czb = reviewMap.cameraForBounds(adiffViewer.bounds(), {
    padding: framingPadding(200),
    maxZoom: 18,
  });

  if (czb) {
    reviewMap.jumpTo(czb);
    positioned = true;
  }
}

/**
 * Up to `max` px of padding around what the camera frames, but no more than a
 * quarter of the map's width or height: MapLibre won't move the camera when the
 * padding leaves no room, so a small map (a phone's) frames it too.
 */
function framingPadding(max: number): maplibregl.PaddingOptions {
  const { clientWidth: width, clientHeight: height } = reviewMap.getCanvas();
  const horizontal = Math.min(max, width / 4);
  const vertical = Math.min(max, height / 4);

  return { top: vertical, bottom: vertical, left: horizontal, right: horizontal };
}

async function drawFeedback(feedback: TdeiFeedback, generation: number) {
  await resetMap();

  if (generation !== drawGeneration) {
    return;
  }

  popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false })
    .setLngLat([feedback.location_longitude, feedback.location_latitude])
    .setText(feedback.feedback_text)
    .addTo(reviewMap);

  reviewMap.jumpTo({
    center: [feedback.location_longitude, feedback.location_latitude],
    zoom: 18,
  });
  positioned = true;
}

async function drawNote(note: OsmNote, generation: number) {
  await resetMap();

  if (generation !== drawGeneration) {
    return;
  }

  popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false })
    .setLngLat([note.lon, note.lat])
    .setText(note.comments[0]?.text ?? '(empty)')
    .addTo(reviewMap);

  reviewMap.jumpTo({
    center: [note.lon, note.lat],
    zoom: 18,
  });
  positioned = true;
}

/**
 * How the element a fixme is on is drawn: like a selected element in a
 * changeset (the adiff viewer's casing under a core line or dot), in red.
 */
const FIXME_ELEMENT_STYLE = {
  color: '#ff3d00',
  casingColor: 'hsla(0, 0%, 45%, 0.5)'
};

/**
 * Draws the element a fixme is on (a node's point, a way's line or outline, a
 * relation's members), styled like a selected changeset element, and shows the
 * fixme's note on it. If the element can't
 * be loaded, the note is still shown at the fixme's location.
 */
async function drawFixme(fixme: OsmFixme, generation: number) {
  await resetMap();

  if (generation !== drawGeneration) {
    return;
  }

  let geometry: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  try {
    geometry = elementGeoJson(fixme.type, fixme.id, await osmClient.getElementFull(props.workspaceId, fixme.type, fixme.id));
  }
  catch (error: unknown) {
    console.warn(`Could not load ${fixme.type} ${fixme.id} to draw it.`, error);
  }

  if (generation !== drawGeneration) {
    return;
  }

  const bounds = new maplibregl.LngLatBounds();
  for (const feature of geometry.features) {
    const geom = feature.geometry;
    const points = geom.type === 'Point'
      ? [geom.coordinates]
      : geom.type === 'LineString'
        ? geom.coordinates
        : geom.type === 'Polygon' ? geom.coordinates.flat() : [];
    for (const [lon, lat] of points as [number, number][]) bounds.extend([lon, lat]);
  }

  if (geometry.features.length) {
    reviewMap.addSource('fixme-element', { type: 'geojson', data: geometry });
    const lines = ['!=', ['geometry-type'], 'Point'] as maplibregl.FilterSpecification;
    const points = ['==', ['geometry-type'], 'Point'] as maplibregl.FilterSpecification;
    reviewMap.addLayer({
      id: 'fixme-element-line-casing',
      type: 'line',
      source: 'fixme-element',
      filter: lines,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': 8, 'line-color': FIXME_ELEMENT_STYLE.casingColor, 'line-blur': 2 }
    });
    reviewMap.addLayer({
      id: 'fixme-element-node-casing',
      type: 'circle',
      source: 'fixme-element',
      filter: points,
      paint: { 'circle-radius': 8, 'circle-color': FIXME_ELEMENT_STYLE.casingColor }
    });
    reviewMap.addLayer({
      id: 'fixme-element-line',
      type: 'line',
      source: 'fixme-element',
      filter: lines,
      paint: { 'line-width': 2, 'line-color': FIXME_ELEMENT_STYLE.color }
    });
    reviewMap.addLayer({
      id: 'fixme-element-node',
      type: 'circle',
      source: 'fixme-element',
      filter: points,
      paint: { 'circle-radius': 4, 'circle-color': FIXME_ELEMENT_STYLE.color }
    });
  }

  // The note goes at the fixme's location, or the middle of what was drawn.
  const at: [number, number] | undefined = fixme.lat !== null && fixme.lon !== null
    ? [fixme.lon, fixme.lat]
    : bounds.isEmpty() ? undefined : bounds.getCenter().toArray() as [number, number];
  if (!at) {
    mapError.value = `This ${fixme.type} has no location to show on the map. Open it in the editor to see it.`;
    return;
  }

  popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false })
    .setLngLat(at)
    .setText(fixme.note)
    .addTo(reviewMap);

  if (bounds.isEmpty() || geometry.features.every(feature => feature.geometry.type === 'Point')) {
    reviewMap.jumpTo({ center: at, zoom: 19 });
  }
  else {
    reviewMap.fitBounds(bounds, { padding: framingPadding(80), maxZoom: 20, duration: 0 });
  }
  positioned = true;
}

function onAdiffClick(_event: object, action: AdiffAction) {
  if (action) {
    const element = action.new ?? action.old;
    adiffViewer.select(element.type, element.id);
    currentDiff.value = action;
  }
  else {
    currentDiff.value = undefined;
    adiffViewer.deselect();
  }
}
</script>

<style lang="scss">
@import "~/assets/scss/theme.scss";

.review-map {
  width: 100%;
  height: 100%;
}

// Shown in the map's place, as the dashboard map shows its failure.
.review-map-failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background-color: $gray-200;
  color: $gray-600;
  text-align: center;
}
</style>
