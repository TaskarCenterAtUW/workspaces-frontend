// Test outline
// @test e2e: loading this page shows a sidebar with a list of items to review (playwright snapshot this)
// @test e2e: clicking on an item in the sidebar shows its details in the map and its attribute differences in a panel
on the right (playwright snapshot this)
// @test e2e: clicking the "edit" button in the review overlay opens the editor centered on the item, in Rapid 3 (the
default) for an OSW workspace, whose dropdown also offers "Rapid 2 (legacy)" (playwright snapshot this and assert() the
URL has the proper hash for the map view)
// @test e2e: while the data is loading on the map a spinner appears (assert() this is true)
// @test e2e: the "gear" menu allows filtering of the elements in the sidebar--make sure the simulated response and the
display on the UI matches (playright snapshot or assert() this)
// @test e2e: clicking the "refresh" button in the sidebar refreshes the data in the sidebar and on the map (playwright
snapshot this)
// @test e2e: check that both changeset entries and feedback entries display in the sidebar, and that clicking on each
shows the proper details in the map and attribute diff panel (playwright snapshot this)
// @test e2e: fixme entries (elements with a fixme tag, from the workspaces API) display in the sidebar with their note;
clicking one draws its element on the map and shows its details, and "Edit" opens the editor with that element selected (assert() the hash selects it, e.g. id=n5);
the "gear" menu's "Fixmes" switch hides them
// @test e2e: for a feedback item, "Mark as Resolved" opens a dialog; confirming sends the resolution to TDEI's feedback
status API and refreshes the list (assert() the request body and that the item leaves the open list)
// @test e2e: validate that all the API calls used on this page match the Swagger spec
(https://api.workspaces-stage.sidewalks.washington.edu/openapi.json)

<template>
  <section
    class="review-page"
    :class="{ 'detail-open': currentItem }"
  >
    <review-sidebar
      v-model:item="selectedItem"
      v-model:filter="filter"
      :review-list="reviewList"
      :loading="loading"
      @refresh="refresh"
    />

    <section class="map-container">
      <review-map
        ref="map"
        v-model:loading="loadingMap"
        v-model:empty-changeset="emptyChangeset"
        v-model:map-error="mapError"
        v-model:current-diff="currentDiff"
        :workspace-id="workspaceId"
        :item="currentItem"
      />
      <transition name="fade">
        <div
          v-show="loadingMap"
          class="map-loading-overlay"
        >
          <app-spinner size="lg" />
        </div>
      </transition>

      <transition name="fade">
        <div
          v-show="emptyChangeset && !loadingMap"
          class="review-notice"
          role="status"
        >
          <p class="d-flex h-100 align-items-center justify-content-center mb-0">
            This changeset contains no changes.
          </p>
        </div>
      </transition>

      <transition name="fade">
        <div
          v-show="mapError && !loadingMap"
          class="review-notice review-notice-error"
          role="alert"
        >
          <p class="mb-0 text-center px-3">
            {{ mapError }}
          </p>
          <button
            class="btn btn-outline-danger"
            type="button"
            @click="retryMap"
          >
            Try again
          </button>
        </div>
      </transition>

      <review-overlay
        v-if="currentItem"
        :item="currentItem"
        :workspace-type="workspace.type"
        @edit="openEditor"
        @resolve="resolveCurrentChangeset"
        @resolve-feedback="showResolveFeedback = true"
        @back="selectedItem = undefined"
      />
      <review-resolve-feedback-dialog
        v-model="showResolveFeedback"
        :busy="resolvingFeedback"
        @resolve="resolveCurrentFeedback"
      />
      <review-attribute-diff
        v-if="currentDiff && reviewList.workspace"
        :dataset-type="reviewList.workspace.type"
        :diff="currentDiff"
        :image-url="currentImageUrl"
        @open-photo="showImage"
      />
      <review-feature-image
        v-if="currentImageUrl"
        :image-url="currentImageUrl"
        @open="showImage"
      />
      <app-image-viewer
        ref="imageViewer"
        title="Photo Submission"
      />
      <div
        v-if="changesetNotFound"
        class="review-notice"
        role="alert"
      >
        <p class="mb-0 text-center px-3">
          Changeset #{{ getRequestedChangesetId() }} was not found in this workspace.
        </p>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { toast } from 'vue3-toastify';

import { rapid3Manager, reviewManager, tdeiClient, workspacesClient } from '~/services/index';
import { streetImageUrl, resolveStreetImageUrl } from '~/util/street-images';
import { parsePositiveIntegerQuery } from '~/util/route-query';
import type ReviewMap from '~/components/review/Map.vue';
import type AppImageViewer from '~/components/AppImageViewer.vue';
import {
  endOfDateInput,
  startOfDateInput,
  toDateInputValue,
} from '~/services/review';
import type { ReviewListFilter, ReviewListItem } from '~/services/review';
import type { AdiffAction } from '~/types/adiff';
import type { OsmChangeset } from '~/types/osm';
import type { TdeiFeedback, TdeiFeedbackResolution } from '~/types/tdei';

const route = useRoute();
const router = useRouter();
const workspaceId = Number(route.params.id);

const workspace = await loadWorkspace(workspaceId);
provide('workspace', workspace);

const FILTER_TYPES = {
  changesets: 'includeChangesets',
  feedback: 'includeFeedback',
  notes: 'includeNotes',
  fixmes: 'includeFixmes',
} as const;

const reviewList = reviewManager.getList(workspaceId);
const filter = reactive(reviewManager.getFilter());
let normalizeFilterRoute = applyFiltersFromRoute(filter);
if (getRequestedChangesetId()) {
  if (filter.includeNeedsReview) {
    filter.includeNeedsReview = false;
    normalizeFilterRoute = true;
  }
  filter.includeResolved = true;
}
if (normalizeFilterRoute) {
  await persistFiltersInRoute(false);
}
const map = useTemplateRef<InstanceType<typeof ReviewMap>>('map');
const imageViewer = useTemplateRef<InstanceType<typeof AppImageViewer>>('imageViewer');

const loading = ref(false);
type RefreshReason = 'filter' | 'manual' | 'initial';
let pendingRefreshReason: Exclude<RefreshReason, 'initial'> | undefined;
const loadingMap = ref(false);
const emptyChangeset = ref(false);
const mapError = ref<string | null>(null);
const currentItem = ref<ReviewListItem | undefined>();
const currentDiff = ref<AdiffAction | undefined>();
const selectedItem = computed<ReviewListItem | undefined>({
  get: () => currentItem.value,
  set: item => selectItem(item, true)
});
const changesetNotFound = computed(() => {
  const changesetId = getRequestedChangesetId();

  return Boolean(
    !loading.value
    && changesetId
    && !findChangeset(changesetId)
  );
});
const currentImageUrl = computed(() => {
  const raw = streetImageUrl(currentDiff.value?.new?.tags)
    ?? streetImageUrl(currentDiff.value?.old?.tags);
  return raw ? resolveStreetImageUrl(raw) : undefined;
});

await refresh();

watch(currentItem, () => {
  currentDiff.value = undefined;
});
watch(
  () => route.query.changeset,
  async () => {
    const changesetId = getRequestedChangesetId();

    if (changesetId && !filter.includeResolved) {
      filter.includeResolved = true;
      await refresh();
      return;
    }

    applyChangesetFromRoute();
  }
);

function showImage() {
  if (currentImageUrl.value) {
    imageViewer.value?.show(currentImageUrl.value);
  }
}

function retryMap() {
  void map.value?.retry();
}
function getRequestedChangesetId(): number | undefined {
  const value = route.query.changeset;
  if (value === undefined) {
    return undefined;
  }
  return parsePositiveIntegerQuery(value);
}
function selectItem(
  item: ReviewListItem | undefined,
  updateRoute: boolean
): void {
  currentItem.value = item;

  if (!updateRoute) {
    return;
  }

  const changesetId = item?.isChangeset
    ? item.id
    : undefined;

  void updateChangesetQuery(changesetId);
}
function findChangeset(
  changesetId: number
): ReviewListItem | undefined {
  return reviewList.items.find(
    item => item.isChangeset && item.id === changesetId
  );
}

function applyChangesetFromRoute(): void {
  const changesetId = getRequestedChangesetId();

  if (!changesetId) {
    if (currentItem.value?.isChangeset) {
      selectItem(undefined, false);
    }
    return;
  }

  selectItem(findChangeset(changesetId), false);
}
async function updateChangesetQuery(
  changesetId: number | undefined
): Promise<void> {
  const existingId = getRequestedChangesetId();

  if (existingId === changesetId) {
    return;
  }

  const query = { ...route.query };

  if (changesetId) {
    query.changeset = String(changesetId);
  }
  else {
    delete query.changeset;
  }

  await router.push({ query });
}

async function refresh(reason: RefreshReason = 'initial') {
  if (loading.value) {
    if (reason !== 'initial' && (reason === 'filter' || !pendingRefreshReason)) {
      pendingRefreshReason = reason;
    }
    return;
  }

  loading.value = true;

  try {
    await reviewList.refresh(filter);
    const requestedChangesetId = getRequestedChangesetId();
    const clearRequestedChangeset = Boolean(
      reason === 'filter'
      && requestedChangesetId
      && !findChangeset(requestedChangesetId)
    );

    if (reason === 'filter') {
      await persistFiltersInRoute(clearRequestedChangeset);
    }

    if (clearRequestedChangeset) {
      currentItem.value = undefined;
    }
    else {
      applyChangesetFromRoute();
    }
  }
  catch (error: unknown) {
    console.error('Failed to load the review list', error);
    toast.error('Could not load the review list.');
  }
  finally {
    loading.value = false;

    const pendingReason = pendingRefreshReason;
    pendingRefreshReason = undefined;
    if (pendingReason) {
      await refresh(pendingReason);
    }
  }
}

function applyFiltersFromRoute(target: ReviewListFilter): boolean {
  let normalized = false;
  const types = getQueryString(route.query.types);
  if (types !== undefined) {
    const selectedTypes = new Set(types.split(',').filter(Boolean));
    const hasKnownType = !types || Object.keys(FILTER_TYPES).some(type => selectedTypes.has(type));

    if (hasKnownType) {
      for (const [type, property] of Object.entries(FILTER_TYPES)) {
        target[property] = selectedTypes.has(type);
      }
    }
  }

  target.includeResolved = getQueryString(route.query.resolved) === '1';
  target.includeNeedsReview = getQueryString(route.query.needsReview) === '1';

  const from = getQueryString(route.query.from);
  const to = getQueryString(route.query.to);
  target.startDate = parseRouteDate(from, startOfDateInput);
  target.endDate = parseRouteDate(to, endOfDateInput);
  target.contributorId = route.query.user === undefined
    ? undefined
    : parsePositiveIntegerQuery(route.query.user);
  target.teamIds = parsePositiveIntegerList(getQueryString(route.query.teams));

  if (target.includeNeedsReview) {
    normalized = !target.includeChangesets
      || target.includeFeedback
      || target.includeNotes
      || target.includeFixmes
      || target.includeResolved;
    target.includeChangesets = true;
    target.includeFeedback = false;
    target.includeNotes = false;
    target.includeFixmes = false;
    target.includeResolved = false;
  }

  const hasOsmTypes = target.includeChangesets || target.includeNotes;
  if (!hasOsmTypes && target.hasOsmFilters) {
    target.startDate = undefined;
    target.endDate = undefined;
    target.contributorId = undefined;
    target.teamIds = [];
    normalized = true;
  }

  const hasResolvableTypes = target.includeChangesets
    || target.includeFeedback
    || target.includeNotes;
  if (!hasResolvableTypes && target.includeResolved) {
    target.includeResolved = false;
    normalized = true;
  }

  if (target.hasDateRangeError) {
    target.startDate = undefined;
    target.endDate = undefined;
    normalized = true;
  }

  return normalized;
}

async function persistFiltersInRoute(clearChangeset: boolean): Promise<void> {
  const query = { ...route.query };
  const selectedTypes = Object.entries(FILTER_TYPES)
    .filter(([, property]) => filter[property])
    .map(([type]) => type);

  setOptionalQuery(
    query,
    'types',
    selectedTypes.length === Object.keys(FILTER_TYPES).length
      ? undefined
      : selectedTypes.join(','),
  );
  setOptionalQuery(query, 'resolved', filter.includeResolved ? '1' : undefined);
  setOptionalQuery(query, 'needsReview', filter.includeNeedsReview ? '1' : undefined);
  setOptionalQuery(query, 'from', filter.startDate ? toDateInputValue(filter.startDate) : undefined);
  setOptionalQuery(query, 'to', filter.endDate ? toDateInputValue(filter.endDate) : undefined);
  setOptionalQuery(query, 'user', filter.contributorId?.toString());
  setOptionalQuery(query, 'teams', filter.teamIds.length ? filter.teamIds.join(',') : undefined);

  if (clearChangeset) {
    delete query.changeset;
  }

  await router.replace({ query });
}

function getQueryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseRouteDate(
  value: string | undefined,
  parse: (value: string) => Date | undefined,
): Date | undefined {
  if (!value) {
    return undefined;
  }

  const date = parse(value);
  return date && toDateInputValue(date) === value ? date : undefined;
}

function parsePositiveIntegerList(value: string | undefined): number[] {
  if (!value) {
    return [];
  }

  return [...new Set(value.split(',')
    .map(Number)
    .filter(id => Number.isSafeInteger(id) && id > 0))];
}

function setOptionalQuery(
  query: typeof route.query,
  key: string,
  value: string | undefined,
): void {
  if (value === undefined) {
    Reflect.deleteProperty(query, key);
  }
  else {
    query[key] = value;
  }
}

async function resolveCurrentChangeset() {
  if (!currentItem.value?.isChangeset) {
    return;
  }

  const changesetId = currentItem.value.id;

  try {
    await workspacesClient.resolveChangeset(workspaceId, changesetId);

    const changeset = currentItem.value.data as OsmChangeset;
    delete changeset.tags.review_requested;
    changeset.tags.reviewed_by = String(changesetId);

    toast.success('Changeset marked as reviewed.');

    await refresh('filter');
  }
  catch {
    toast.error('Failed to resolve changeset.');
  }
}

const showResolveFeedback = ref(false);
const resolvingFeedback = ref(false);

/** Resolves the selected TDEI dataset-viewer feedback, with how it was resolved. */
async function resolveCurrentFeedback({ resolution, description }: { resolution: TdeiFeedbackResolution; description?: string }) {
  if (!currentItem.value?.isFeedback) {
    return;
  }

  const feedback = currentItem.value.data as TdeiFeedback;
  resolvingFeedback.value = true;

  try {
    await tdeiClient.updateFeedbackStatus(
      feedback.project_group.tdei_project_group_id,
      feedback.dataset.tdei_dataset_id,
      [{ id: feedback.id, status: 'resolved', resolution_status: resolution, resolution_description: description }]
    );
    showResolveFeedback.value = false;
    toast.success('Feedback marked as resolved.');
    await refresh();
  }
  catch (error: unknown) {
    console.error('Failed to resolve feedback', error);
    toast.error('Failed to resolve feedback.');
  }
  finally {
    resolvingFeedback.value = false;
  }
}

async function openEditor(editor: 'rapid' | 'rapid3' = 'rapid') {
  if (!map.value) {
    return;
  }

  // Until the map has shown an item it has no view, and the editor then starts
  // at the workspace's extent.
  const view = map.value.getLatLonZoom();
  const datatype = reviewList.workspace?.type;
  // OSW opens the chosen Rapid; pathways opens in Rapid 3, as from the dashboard.
  const editorQuery = datatype === 'osw'
    ? { editor }
    : (datatype === 'pathways' && rapid3Manager ? { editor: 'rapid3' } : {});
  // A fixme's element opens selected in the editor.
  const selected = currentItem.value?.elementRef;
  const hash = [
    view && `map=${view.zoom}/${view.lat}/${view.lon}`,
    selected && `id=${selected}`
  ].filter(Boolean).join('&');

  await navigateTo({
    path: `/workspace/${workspaceId}/edit`,
    query: { datatype, ...editorQuery },
    hash: hash && `#${hash}`,
  });
}
</script>

<style lang="scss">
@import "assets/scss/theme.scss";

.review-page {
  display: flex;
  height: 100%;

  .map-container {
    position: relative;
    background-color: #AAAAAA;
    flex: 1 1 75%;
    height: 100%;
  }

  .review-notice,
  .map-loading-overlay,
  .map-loading-overlay .spinner-border {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    margin: auto;
    background-color: #AAAAAA;
  }

  .review-notice {
    background-color: var(--bs-body-bg);
  }

  .review-notice-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    background-color: var(--bs-body-bg);
    color: $danger-red;
  }

  @include media-breakpoint-down(md) {
    & {
      .map-container {
        display: none;
      }
    }

    &.detail-open {
      .review-sidebar {
        display: none;
      }

      .map-container {
        display: block;
      }
    }
  }
}
</style>
