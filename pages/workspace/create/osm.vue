// Test outline
// @test e2e: the "from OSM region" button on Create a Workspace opens this page: a map, three ways to choose the area (Draw, Search, Upload), workspace details and an optional description (playwright snapshot the panel)
// @test e2e: Create Workspace stays disabled until there is both a boundary and a valid title and project group
// @test e2e: the Draw tab has one tool, Draw polygon; drawing on the map sets the boundary and shows its area; Clear removes it
// @test e2e: searching runs on submit only and lists the Nominatim results; selecting one uses its polygon (or bounding box) as the boundary
// @test e2e: uploading a GeoJSON boundary validates it: a valid polygon sets the boundary, an invalid file shows why
// @test e2e: whatever the area came from, its corners can be dragged, added and removed on the map; the summary then says it was edited and shows the new area
// @test e2e: submitting POSTs workspaces/from-osm with the title, optional description, project group and selected Polygon geometry, then lands on the dashboard with the new workspace selected and its status Queued
// @test e2e: a polygon over 1 MB (as sent) can't be submitted: a message gives its size and the limit and says how to make it smaller, and Create Workspace stays disabled until it fits
// @test e2e: if the API errors, an error message is shown and the form stays filled in

<template>
  <app-page class="create-osm-page">
    <!-- Two columns: the form on the left, the map on the right (stacked on small screens). -->
    <div class="create-osm-layout">
      <aside
        class="create-osm-panel"
        aria-labelledby="create-osm-title"
      >
        <button
          class="btn btn-link create-osm-back"
          type="button"
          @click="handleCancel"
        >
          <app-icon
            variant="chevron_left"
            no-margin
          />
          Back to workspaces
        </button>

        <header class="create-osm-header">
          <img
            :src="createOsmIcon"
            class="create-osm-header-icon"
            alt=""
          >
          <div>
            <h1
              id="create-osm-title"
              class="create-osm-title"
            >
              Create from OSM Region
            </h1>
            <p class="create-osm-desc">
              Choose an area on the map. We'll create an OpenSidewalks workspace and import the OpenStreetMap data inside it.
            </p>
          </div>
        </header>

        <!-- Step 1: pick the area by drawing, searching or uploading. -->
        <section
          class="create-osm-section"
          aria-labelledby="create-osm-area-heading"
        >
          <h2
            id="create-osm-area-heading"
            class="create-osm-section-title"
          >
            <span class="create-osm-step">1</span>
            Choose an area
          </h2>

          <div
            class="create-osm-tabs"
            role="tablist"
            aria-label="How to choose the area"
          >
            <button
              v-for="tab in AREA_TABS"
              :id="`create-osm-tab-${tab.id}`"
              :key="tab.id"
              class="create-osm-tab"
              :class="{ 'create-osm-tab-active': activeTab === tab.id }"
              type="button"
              role="tab"
              :aria-selected="activeTab === tab.id"
              :aria-controls="`create-osm-tabpanel-${tab.id}`"
              @click="selectTab(tab.id)"
            >
              <app-icon
                :variant="tab.icon"
                size="18"
                no-margin
                aria-hidden="true"
              />
              {{ tab.label }}
            </button>
          </div>

          <div
            v-show="activeTab === 'draw'"
            id="create-osm-tabpanel-draw"
            role="tabpanel"
            aria-labelledby="create-osm-tab-draw"
            class="create-osm-tabpanel"
          >
            <!-- Changes with what the user is doing, so it's always the next step. -->
            <p class="create-osm-help">{{ drawHelp }}</p>
            <!-- The one drawing tool. Press it to start, press it again to stop. -->
            <button
              class="btn create-osm-tool"
              :class="{ 'create-osm-tool-active': drawing }"
              type="button"
              :aria-pressed="drawing"
              @click="drawing = !drawing"
            >
              <app-icon
                variant="polyline"
                size="20"
                no-margin
                aria-hidden="true"
              />
              Draw polygon
            </button>
          </div>

          <div
            v-show="activeTab === 'search'"
            id="create-osm-tabpanel-search"
            role="tabpanel"
            aria-labelledby="create-osm-tab-search"
            class="create-osm-tabpanel"
          >
            <osm-region-place-search
              :selected-place-id="selectedPlaceId"
              @select="onPlaceSelected"
            />
          </div>

          <div
            v-show="activeTab === 'upload'"
            id="create-osm-tabpanel-upload"
            role="tabpanel"
            aria-labelledby="create-osm-tab-upload"
            class="create-osm-tabpanel"
          >
            <osm-region-boundary-upload @upload="onBoundaryUploaded" />
          </div>

          <!-- What's selected right now, how big it is, and a way to clear it. -->
          <div
            v-if="boundary"
            class="create-osm-boundary"
            role="status"
            aria-label="Selected area"
          >
            <app-icon
              variant="check_circle"
              size="20"
              no-margin
              aria-hidden="true"
            />
            <div class="create-osm-boundary-text">
              <strong :title="boundaryLabel">{{ boundaryLabel }}</strong>
              <span>{{ formattedArea }}{{ boundaryEdited ? ' · edited' : '' }}</span>
            </div>
            <area-unit-toggle
              :model-value="areaUnit"
              label="Area display unit"
              @update:model-value="selectAreaUnit"
            />
            <button
              class="btn btn-link create-osm-clear"
              type="button"
              @click="clearBoundary"
            >
              Clear
            </button>
          </div>
          <p
            v-else
            class="create-osm-no-boundary"
          >
            No area selected yet.
          </p>
          <!-- Shown when we had to trim a searched place down to one polygon. -->
          <div
            v-if="boundary && boundaryWarning"
            class="alert alert-warning py-2 mt-2 mb-0 create-osm-warning"
            role="status"
          >
            {{ boundaryWarning }}
          </div>
          <!-- The backend takes polygons up to 1 MB. Big outlines (a whole state, say) can go over. -->
          <div
            v-if="polygonSize !== null && polygonSize > MAX_POLYGON_BYTES"
            class="alert alert-danger py-2 mt-2 mb-0"
            role="alert"
          >
            This area's outline is {{ formatBytes(polygonSize) }}, over the {{ MAX_POLYGON_LABEL }} limit.
            Make it simpler: remove corners on the map (double-click them), choose a smaller place, or draw your own polygon.
          </div>
          <!-- The Draw tab already says this, so only show it on Search and Upload. -->
          <p
            v-if="boundary && activeTab !== 'draw'"
            class="create-osm-edit-tip"
          >
            Tip: you can fine-tune the area by dragging its corners on the map.
          </p>
        </section>

        <!-- Step 2: name the workspace and pick its project group. -->
        <section
          class="create-osm-section"
          aria-labelledby="create-osm-details-heading"
        >
          <h2
            id="create-osm-details-heading"
            class="create-osm-section-title"
          >
            <span class="create-osm-step">2</span>
            Workspace details
          </h2>
          <workspace-details-fields
            v-model:title="workspaceTitle"
            v-model:project-group-id="projectGroupId"
            v-model:dataset-type="datasetType"
            v-model:valid="detailsValid"
            id-prefix="create_osm"
            :show-dataset-type="false"
          />

          <label
            class="d-block mb-3 create-osm-input-label"
            for="create_osm_description"
          >
            Description <span class="create-osm-optional">(optional)</span>
            <textarea
              id="create_osm_description"
              v-model="workspaceDescription"
              class="form-control"
              rows="3"
              placeholder="Describe this workspace"
            />
          </label>

          <div class="create-osm-info">
            <img
              :src="infoIcon"
              alt=""
            >
            <div>
              <div class="create-osm-info-title">What happens next?</div>
              <div class="create-osm-info-desc">
                The import runs in the background. Your workspace shows as Queued, then Importing, and is Ready once its data is in.
              </div>
            </div>
          </div>
        </section>

        <footer class="create-osm-footer">
          <button
            class="btn btn-link create-osm-cancel"
            type="button"
            @click="handleCancel"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="btn btn-primary"
            :disabled="!complete"
            @click="create"
          >
            <app-spinner
              v-if="creating.active"
              size="sm"
            />
            <template v-else>Create Workspace</template>
          </button>
        </footer>
      </aside>

      <!-- The map, where shapes are drawn and every area can be reshaped. -->
      <div class="create-osm-map">
        <osm-region-map
          ref="regionMap"
          v-model:drawing="drawing"
          :boundary="boundary"
          @update:boundary="onBoundaryDrawn"
          @edit="onBoundaryEdited"
        />
      </div>
    </div>
  </app-page>
</template>

<script setup lang="ts">
import { toast } from 'vue3-toastify';
import 'vue3-toastify/dist/index.css';

import createOsmIcon from '~/assets/img/create_osm.svg';
import infoIcon from '~/assets/img/info-icon.svg';
import { workspacesClient } from '~/services/index';
import { LoadingContext } from '~/services/loading';
import { formatArea } from '~/util/area';
import {
  boundaryAreaSquareKilometers,
  formatBytes,
  MAX_POLYGON_BYTES,
  MAX_POLYGON_LABEL,
  placeBoundary,
  polygonBytes
} from '~/util/osm-region';

import type { NominatimPlace } from '~/services/nominatim';
import type { OsmRegionBoundary, OsmRegionBoundarySource } from '~/types/workspaces';

// The three ways to pick an area, shown as tabs.
type AreaTab = 'draw' | 'search' | 'upload';

const AREA_TABS: ReadonlyArray<{ id: AreaTab; label: string; icon: string }> = [
  { id: 'draw', label: 'Draw', icon: 'draw' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'upload', label: 'Upload', icon: 'upload_file' }
];

// What we call the area in the summary when it has no name of its own.
const SOURCE_LABELS: Record<OsmRegionBoundarySource, string> = {
  polygon: 'Drawn polygon',
  search: 'Search result',
  upload: 'Uploaded boundary'
};

const {
  canCreateAnyWorkspace,
  getEligibleProjectGroupsForType,
  load: loadCapabilities
} = useUserCapabilities();

await loadCapabilities();

// Nobody without a data generator or POC role can create workspaces, so send them back.
if (!canCreateAnyWorkspace.value) {
  await navigateTo('/dashboard');
}

const creating = reactive(new LoadingContext());
const regionMap = useTemplateRef<{ frame: (bounds: NominatimPlace['bounds']) => void }>('regionMap');
const { areaUnit, selectAreaUnit } = useAreaDisplayUnit();

// Area state
const activeTab = ref<AreaTab>('draw');
// True while the user is drawing a polygon on the map.
const drawing = ref(false);
const boundary = ref<OsmRegionBoundary | null>(null);
const boundarySource = ref<OsmRegionBoundarySource | null>(null);
// A place or file name to show instead of "Drawn polygon".
const boundaryName = ref<string | null>(null);
// True once the user has moved, added or removed a corner on the map.
const boundaryEdited = ref(false);
// Set when a searched place had to be trimmed to one polygon.
const boundaryWarning = ref<string | null>(null);
const selectedPlaceId = ref<number | null>(null);

// Workspace details state
const workspaceTitle = ref('');
const workspaceDescription = ref('');
const projectGroupId = ref<string | null>(null);
// An OSM import always makes an OpenSidewalks workspace, so there's no type picker.
const datasetType = ref<string | null>('osw');
const detailsValid = ref(false);

// Pick the first project group before the form shows up. If the picker sets
// it later, the page doesn't notice and the box looks empty.
projectGroupId.value = getEligibleProjectGroupsForType('osw')[0]?.tdei_project_group_id ?? null;

// The Create button needs an area and a filled-in form, and stays off while saving.
// The polygon's size as it would be sent; the backend's limit is 1 MB.
const polygonSize = computed(() => boundary.value ? polygonBytes(boundary.value) : null);
const complete = computed(() => detailsValid.value
  && polygonSize.value !== null
  && polygonSize.value <= MAX_POLYGON_BYTES
  && !creating.active);
const boundaryLabel = computed(() =>
  boundaryName.value ?? (boundarySource.value ? SOURCE_LABELS[boundarySource.value] : 'Selected area')
);
// The line above the drawing tools: what to do next.
const drawHelp = computed(() => {
  if (drawing.value) {
    return 'Now click on the map to place the corners. Press the button again to stop.';
  }

  return boundary.value
    ? 'Drag the corners on the map to adjust the area, or draw a new polygon.'
    : 'Press Draw polygon, then click on the map to place its corners.';
});
const formattedArea = computed(() =>
  boundary.value
    ? formatArea(boundaryAreaSquareKilometers(boundary.value), areaUnit.value)
    : ''
);

function selectTab(tab: AreaTab) {
  activeTab.value = tab;

  // Leaving the Draw tab stops drawing, so map clicks don't add corners.
  if (tab !== 'draw') {
    drawing.value = false;
  }
}

// Every way of picking an area ends up here. A new area replaces the old one.
function setBoundary(
  next: OsmRegionBoundary,
  source: OsmRegionBoundarySource,
  name: string | null = null,
  warning: string | null = null
) {
  boundary.value = next;
  boundarySource.value = source;
  boundaryName.value = name;
  boundaryEdited.value = false;
  boundaryWarning.value = warning;

  if (source !== 'search') {
    selectedPlaceId.value = null;
  }
}

function onBoundaryDrawn(next: OsmRegionBoundary, source: OsmRegionBoundarySource) {
  setBoundary(next, source);
}

// A corner was dragged, added or removed. It's still the same area (same
// name and source), just reshaped.
function onBoundaryEdited(next: OsmRegionBoundary) {
  boundary.value = next;
  boundaryEdited.value = true;
}

function onPlaceSelected(place: NominatimPlace) {
  const result = placeBoundary(place);

  // Zoom to the place even if it has no area (a point), so the user can draw around it.
  regionMap.value?.frame(place.bounds);

  if (!result) {
    toast.info('That place has no area to import. Draw one around it instead.');
    return;
  }

  selectedPlaceId.value = place.placeId;
  setBoundary(result.boundary, 'search', place.displayName, result.warning);
}

function onBoundaryUploaded(next: OsmRegionBoundary, fileName: string) {
  setBoundary(next, 'upload', fileName);
}

function clearBoundary() {
  boundary.value = null;
  boundarySource.value = null;
  boundaryName.value = null;
  boundaryEdited.value = false;
  boundaryWarning.value = null;
  selectedPlaceId.value = null;
}

async function handleCancel() {
  await navigateTo('/dashboard');
}

// Sends everything to the backend, which creates the workspace and queues
// the import. Then we go to the dashboard, where it shows as Queued.
async function create() {
  if (!complete.value || !boundary.value || !boundarySource.value) {
    return;
  }

  let workspaceId: number;

  try {
    const description = workspaceDescription.value.trim();

    workspaceId = await creating.wrap(workspacesClient, async client => (
      await client.createWorkspaceFromOsmRegion({
        title: workspaceTitle.value,
        tdeiProjectGroupId: projectGroupId.value!,
        polygon: boundary.value!.geometry,
        ...(description ? { description } : {})
      })
    ).workspaceId);
  }
  catch (e) {
    // Keep everything the user entered so they can just try again.
    toast.error(`Error creating workspace: ${e instanceof Error ? e.message : e}`);
    return;
  }

  // Open the dashboard with the new workspace already selected.
  await navigateTo({ path: '/dashboard', query: { workspace: String(workspaceId) } });
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.create-osm-page {
  max-width: 100%;
  height: calc(100vh - #{$navbar-height});
  padding: 0 !important;
  background-color: #f5f5f5;
}

.create-osm-layout {
  display: grid;
  grid-template-columns: minmax(340px, 440px) 1fr;
  height: 100%;
}

.create-osm-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  background: $surface-card;
  border-right: 1px solid $border-card;
}

.create-osm-back {
  align-self: flex-start;
  display: flex;
  align-items: center;
  margin: 12px 8px 0;
  color: $text-secondary;
  font-weight: 600;
  text-decoration: none;
}

.create-osm-header {
  display: flex;
  gap: 12px;
  padding: 8px 20px 18px;
  border-bottom: 1px solid $border-card;
}

.create-osm-header-icon {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.create-osm-title {
  margin-bottom: 4px;
  color: $text-navy;
  font-size: 20px;
  font-weight: 600;
}

.create-osm-desc {
  margin: 0;
  color: $text-secondary;
  font-size: 14px;
  font-weight: 500;
}

.create-osm-input-label {
  color: $text-navy;
  font-weight: 500;
}

.create-osm-optional {
  color: $text-secondary;
  font-weight: 400;
}

.create-osm-section {
  padding: 18px 20px;
  border-bottom: 1px solid $border-card;
}

.create-osm-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  color: $text-navy;
  font-size: 16px;
  font-weight: 700;
}

.create-osm-step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: $white;
  background: $primary;
  border-radius: 50%;
  font-size: 12px;
}

.create-osm-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 4px;
  background: $purple-background-light;
  border-radius: 10px;
}

.create-osm-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 8px;
  color: $text-secondary;
  font-size: 14px;
  font-weight: 600;
  background: none;
  border: 0;
  border-radius: 8px;

  &:hover {
    color: $primary;
  }
}

.create-osm-tab-active {
  color: $primary;
  background: $white;
  box-shadow: $control-shadow;
}

.create-osm-tabpanel {
  padding-top: 12px;
}

.create-osm-help {
  margin-bottom: 8px;
  color: $text-secondary;
  font-size: 14px;
}

.create-osm-tool {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  padding: 10px 12px;
  color: $text-navy;
  font-size: 14px;
  font-weight: 600;
  background: $white;
  border: 1px solid $border-subtle;
  border-radius: 8px;

  &:hover {
    border-color: $brand-accent;
  }

  :deep(.material-icons) {
    color: $brand-accent;
  }
}

.create-osm-tool-active {
  color: $primary;
  background: $primary-soft;
  border-color: $primary;
}

.create-osm-boundary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding: 10px 12px;
  background: $status-completed-surface;
  border: 1px solid $status-completed-border;
  border-radius: 8px;

  > :deep(.material-icons) {
    color: $status-completed-text;
  }
}

.create-osm-boundary-text {
  display: grid;
  flex: 1;
  min-width: 0;
  font-size: 13px;

  strong {
    overflow: hidden;
    color: $text-navy;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  span {
    color: $text-secondary;
  }
}

.create-osm-clear {
  padding: 0;
  color: $danger-red;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}

.create-osm-warning {
  font-size: 13px;
}

.create-osm-edit-tip {
  margin: 8px 0 0;
  color: $text-secondary;
  font-size: 12px;
}

.create-osm-no-boundary {
  margin: 14px 0 0;
  color: $text-disabled;
  font-size: 13px;
}

.create-osm-info {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-top: 8px;
  padding: 12px;
  border: 1px solid #e5e6e7;
  border-radius: 8px;

  img {
    height: 36px;
  }
}

.create-osm-info-title {
  margin-bottom: 2px;
  font-size: 14px;
  font-weight: 700;
}

.create-osm-info-desc {
  color: $text-secondary;
  font-size: 13px;
}

.create-osm-footer {
  position: sticky;
  bottom: 0;
  display: flex;
  justify-content: space-between;
  margin-top: auto;
  padding: 14px 20px;
  background: $white;
  border-top: 1px solid $border-card;
}

.create-osm-cancel {
  padding: 0;
  color: $text-secondary;
  font-weight: 600;
  text-decoration: none;
}

.create-osm-map {
  position: relative;
  min-height: 0;
}

@include media-breakpoint-down(lg) {
  .create-osm-page {
    height: auto;
  }

  .create-osm-layout {
    grid-template-columns: 1fr;
  }

  .create-osm-panel {
    border-right: 0;
  }

  .create-osm-map {
    height: 60vh;
    order: -1;
  }
}
</style>
