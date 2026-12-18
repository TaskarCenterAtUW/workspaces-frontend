// Test outline
// @test e2e: the page renders with a simulated API response with no project groups
// @test e2e: the page renders with a simulated API response with no datasets in a project group
// @test e2e: clicking on a dataset updates the metadata panel on the right and shows the data extent in the map
// @test e2e: clicking the edit button redirects to the RapID editor, in Rapid 3 (the default) for an OSW workspace
// @test e2e: the edit button shows two RapID editor versions in a dropdown, "Rapid 3 (default)" then "Rapid 2 (legacy)" (playwright snapshot this)
// @test e2e: the "review" button opens the changeset editor, with simulated API responses (playwright snapshot this)
// @test e2e: the "export" button opens the export screen
// @test e2e: the "settings" button opens the settings screen
// @test e2e: the workspace list shows each import's status (Queued, Importing, Ready, Failed), and while any import is
//            queued or in progress the statuses are re-read every 15 seconds, so they move on without a refresh
// @test e2e: validate that all the API calls used on this page match the Swagger spec (https://api.workspaces-stage.sidewalks.washington.edu/openapi.json)

<template>
  <app-page
    fluid
    class="dashboard-page"
  >
    <h1 class="visually-hidden">Dashboard</h1>

    <header class="dashboard-topbar">
      <div class="dashboard-project-group-control">
        <label for="ws_project_group_picker">Project Group</label>
        <project-group-picker
          id="ws_project_group_picker"
          v-model="currentProjectGroup"
          :options="myProjectGroups"
          remember-selection
        />
      </div>

      <nuxt-link
        v-if="canCreateInCurrentProjectGroup"
        class="btn btn-primary dashboard-create-button"
        to="/workspace/create"
      >
        <app-icon
          variant="add"
          size="22"
          no-margin
        />
        Create Workspace
      </nuxt-link>
      <div
        v-else-if="canCreateAnyWorkspace"
        class="dashboard-create-button-wrapper"
        tabindex="0"
      >
        <button
          type="button"
          class="btn btn-primary dashboard-create-button disabled"
          disabled
          aria-disabled="true"
        >
          <app-icon
            variant="add"
            size="22"
            no-margin
          />
          Create Workspace
        </button>
        <span
          class="dashboard-disabled-tooltip"
          role="tooltip"
        >
          You do not have permission to create workspaces in this project group
        </span>
      </div>
    </header>
    <section
      v-if="requestedWorkspaceNotFound"
      class="dashboard-empty-state"
      role="alert"
    >
      <h2>Workspace not found</h2>
      <p>
        This workspace does not exist or you do not have permission to access it.
      </p>

      <nuxt-link
        class="btn btn-primary"
        to="/dashboard"
      >
        View my workspaces
      </nuxt-link>
    </section>
    <section
      v-else-if="currentWorkspaces.length === 0"
      class="dashboard-empty-state"
      aria-live="polite"
    >
      <span
        class="dashboard-empty-icon"
        aria-hidden="true"
      >
        <app-icon
          variant="workspaces"
          size="30"
          no-margin
        />
      </span>
      <h2>No workspaces yet</h2>
      <p>No workspaces exist in the selected project group.</p>
      <nuxt-link
        v-if="canCreateInCurrentProjectGroup"
        class="btn btn-primary"
        to="/workspace/create"
      >
        Create Workspace
      </nuxt-link>
    </section>

    <section
      v-else
      class="dashboard-shell"
    >
      <aside
        class="dashboard-workspace-panel"
        aria-labelledby="workspace-list-title"
      >
        <div class="dashboard-workspace-panel-header">
          <h2 id="workspace-list-title">Workspaces</h2>

          <div class="dashboard-workspace-search">
            <label
              class="visually-hidden"
              for="dashboard-workspace-search"
            >
              Search workspaces
            </label>
            <input
              id="dashboard-workspace-search"
              v-model.trim="workspaceSearch"
              class="form-control"
              type="search"
              placeholder="Search Workspaces"
            >
            <app-icon
              variant="search"
              size="22"
              no-margin
            />
          </div>
        </div>

        <p
          class="visually-hidden"
          aria-live="polite"
        >
          {{ workspaceListSummary }}
        </p>

        <div
          v-if="workspaceListItems.length > 0"
          class="dashboard-workspace-list"
        >
          <section
            v-if="pinnedWorkspaceListItems.length > 0"
            class="dashboard-workspace-group dashboard-pinned-workspaces"
            aria-labelledby="pinned-workspace-title"
          >
            <header class="dashboard-workspace-group-heading">
              <h3 id="pinned-workspace-title">Pinned Workspace</h3>
              <!-- <span aria-hidden="true">{{ pinnedWorkspaceListItems.length }}</span> -->
            </header>

            <dashboard-workspace-item
              v-for="workspace in pinnedWorkspaceListItems"
              :key="workspace.id"
              :workspace="workspace"
              :pinned="true"
              :selected="workspace.id === currentWorkspace?.id"
              @select="selectWorkspace(workspace)"
              @toggle-pin="toggleWorkspacePin(workspace.id)"
            />
          </section>

          <div
            v-if="pinnedWorkspaceListItems.length > 0 && unpinnedWorkspaceListItems.length > 0"
            class="dashboard-workspace-divider"
            aria-hidden="true"
          />

          <section
            v-if="unpinnedWorkspaceListItems.length > 0"
            class="dashboard-workspace-group"
            :aria-labelledby="pinnedWorkspaceListItems.length > 0 ? 'all-workspaces-title' : undefined"
          >
            <header
              v-if="pinnedWorkspaceListItems.length > 0"
              class="dashboard-workspace-group-heading"
            >
              <h3 id="all-workspaces-title">All Workspaces</h3>
            </header>

            <dashboard-workspace-item
              v-for="workspace in unpinnedWorkspaceListItems"
              :key="workspace.id"
              :workspace="workspace"
              :selected="workspace.id === currentWorkspace?.id"
              @select="selectWorkspace(workspace)"
              @toggle-pin="toggleWorkspacePin(workspace.id)"
            />
          </section>
        </div>

        <div
          v-else
          class="dashboard-search-empty"
          aria-live="polite"
        >
          <p>No workspaces match “{{ workspaceSearch }}”.</p>
          <button
            class="btn btn-link"
            type="button"
            @click="workspaceSearch = ''"
          >
            Clear search
          </button>
        </div>
      </aside>

      <section
        v-if="currentWorkspace"
        class="dashboard-workspace-details"
        aria-labelledby="dashboard-workspace-title"
      >
        <header class="dashboard-workspace-header">
          <div class="dashboard-workspace-heading">
            <h2 id="dashboard-workspace-title">
              <span class="dashboard-workspace-title-text">{{ currentWorkspace.title }}</span>
              <dashboard-workspace-import-status-badge
                v-if="currentWorkspace.importStatus
                  && currentWorkspace.importStatus !== 'empty'"
                :status="currentWorkspace.importStatus"
                :interactive="currentWorkspace.importStatus === 'failed'"
                @click="showJobFailure(currentWorkspace.id)"
              />
            </h2>
            <div class="dashboard-workspace-heading-meta">
              <span class="dashboard-workspace-badge">{{ workspaceTypeLabel }}</span>
              <span class="dashboard-workspace-badge">{{ workspaceRoleLabel }}</span>
              <span class="dashboard-workspace-updated">
                <img
                  :src="timelineIcon"
                  alt=""
                >
                Updated {{ workspaceUpdatedTime }}
              </span>
            </div>
          </div>

          <dashboard-toolbar
            :workspace="currentWorkspace"
            :refreshing="refreshingWorkspaces"
            @refresh="refreshWorkspaces"
          />
        </header>

        <div class="dashboard-details-content">
          <div class="dashboard-map-frame">
            <dashboard-map
              :workspace="currentWorkspace"
              @center-loaded="onCenterLoaded"
            />
          </div>

          <dashboard-workspace-information
            :workspace="currentWorkspace"
            :my-tdei-roles="currentWorkspaceTdeiRoles"
          />
        </div>
      </section>
      <section
        v-else
        class="dashboard-workspace-details dashboard-workspace-unavailable"
        aria-live="polite"
      >
        <app-icon
          variant="hourglass_empty"
          size="30"
          no-margin
        />
        <h2>No workspace available to open</h2>
        <p>
          Workspaces still being set up cannot be opened. Use Refresh to check their latest status.
        </p>
        <button
          class="btn btn-outline-secondary"
          type="button"
          :disabled="refreshingWorkspaces"
          @click="refreshWorkspaces"
        >
          <app-icon
            variant="refresh"
            size="20"
            no-margin
          />
          Refresh
        </button>
      </section>
    </section>

    <dashboard-workspace-job-failure-dialog ref="jobFailureDialog" />
  </app-page>
</template>

<script setup lang="ts">
import timelineIcon from '~/assets/img/timeline.svg';
import { tdeiAuth, tdeiUserClient, workspacesClient } from '~/services/index';
import { clearWorkspaceMetadata } from '~/services/workspace-metadata';
import { compareWorkspaceCreatedAtDesc } from '~/services/workspaces';
import { formatElapsed } from '~/util/time';
import { ROLE_LABELS } from '~/util/roles';
import {
  readWorkspacePins,
  keepOnePinPerProjectGroup,
  writeWorkspacePins,
} from '~/util/workspace-pins';
import {
  readDashboardSelection,
  resolveProjectGroupId,
  writeDashboardSelection,
} from '~/util/dashboard-selection';
import { toast } from 'vue3-toastify';
import 'vue3-toastify/dist/index.css';
import { parsePositiveIntegerQuery } from '~/util/route-query';
import { findFailedImportJob, isImportPending } from '~/util/workspace-jobs';

import type { Workspace, WorkspaceCenter } from '~/types/workspaces';
import type { DashboardSelection } from '~/util/dashboard-selection';

type JobFailureDialog = {
  show: (workspaceId: number) => Promise<void>;
};

const LEGACY_STORAGE_KEY_PROJECT_GROUP = 'tdei-selected-project-group';
const route = useRoute();
const router = useRouter();
const requestedWorkspaceNotFound = ref(false);

// Fresh metadata on every visit (an export may have changed it). Done here, in
// setup, because the map and information panel mount, and start loading it,
// before this page's onMounted runs.
clearWorkspaceMetadata();

const [initialWorkspaces, myProjectGroups] = await Promise.all([
  workspacesClient.getMyWorkspaces().then(items => items.sort(compareWorkspaceCreatedAtDesc)),
  tdeiUserClient.getMyProjectGroups(1, '', 10000)
]);
const workspaces = ref<Workspace[]>(initialWorkspaces);

const { setProjectGroups, canCreateInProjectGroup, canCreateAnyWorkspace } = useUserCapabilities();
setProjectGroups(myProjectGroups);

const canCreateInCurrentProjectGroup = computed(() =>
  canCreateInProjectGroup(currentProjectGroup.value)
);

const rolesByProjectGroup = new Map(
  myProjectGroups.map(projectGroup => [projectGroup.tdei_project_group_id, projectGroup.roles])
);
const workspacesByProjectGroup = computed(() =>
  Map.groupBy(workspaces.value, workspace => workspace.tdeiProjectGroupId)
);

const dashboardSelection = loadDashboardSelection();
const currentProjectGroup = ref<string | null>(
  resolveProjectGroupId(
    dashboardSelection.projectGroupId ?? getLegacyProjectGroupId(),
    myProjectGroups.map(projectGroup => projectGroup.tdei_project_group_id)
  )
);
const currentWorkspace = ref<Workspace>();
const workspaceSearch = ref('');
const pinnedWorkspaceIds = ref<Set<number>>(new Set());
const refreshingWorkspaces = ref(false);
const jobFailureDialog = useTemplateRef<JobFailureDialog>('jobFailureDialog');
const verifiedCompletedImports = new Set<number>();

const currentWorkspaces = computed<Workspace[]>(() =>
  currentProjectGroup.value
    ? workspacesByProjectGroup.value.get(currentProjectGroup.value) ?? []
    : []
);
const workspaceListItems = computed<Workspace[]>(() => {
  const normalizedSearch = workspaceSearch.value.toLocaleLowerCase();

  return currentWorkspaces.value
    .filter(workspace => workspace.title.toLocaleLowerCase().includes(normalizedSearch));
});
const pinnedWorkspaceListItems = computed<Workspace[]>(() =>
  workspaceListItems.value.filter(workspace => pinnedWorkspaceIds.value.has(workspace.id))
);
const unpinnedWorkspaceListItems = computed<Workspace[]>(() =>
  workspaceListItems.value.filter(workspace => !pinnedWorkspaceIds.value.has(workspace.id))
);
const currentWorkspaceTdeiRoles = computed<string[]>(() =>
  currentWorkspace.value
    ? rolesByProjectGroup.get(currentWorkspace.value.tdeiProjectGroupId) ?? []
    : []
);
const workspaceListSummary = computed(() =>
  `${workspaceListItems.value.length} of ${currentWorkspaces.value.length} workspaces shown.`
);
const workspaceTypeLabel = computed(() => currentWorkspace.value?.type.toUpperCase() ?? '');
const workspaceRoleLabel = computed(() => {
  const role = currentWorkspace.value?.role;
  return role ? ROLE_LABELS[role] : 'Member';
});
const workspaceUpdatedTime = computed(() =>
  currentWorkspace.value
    ? formatElapsed(currentWorkspace.value.updatedAt ?? currentWorkspace.value.createdAt)
    : ''
);
watch(currentProjectGroup, (projectGroupId) => {
  dashboardSelection.projectGroupId = projectGroupId;
  saveDashboardSelection();
}, { immediate: true });
watch(currentWorkspace, (workspace) => {
  if (workspace) {
    dashboardSelection.workspaceByProjectGroup[workspace.tdeiProjectGroupId] = workspace.id;
    saveDashboardSelection(workspace.tdeiProjectGroupId, workspace.id);
  }
});

watch(currentWorkspaces, (nextWorkspaces) => {
  workspaceSearch.value = '';
  syncSelectedWorkspace(nextWorkspaces);
});
watch(
  () => route.query.workspace,
  () => {
    applyWorkspaceFromRoute();

    if (!requestedWorkspaceNotFound.value) {
      syncSelectedWorkspace(currentWorkspaces.value);
    }
  }
);

// While any import is queued or running, check again every 15 seconds so the
// list and map move on to Importing, Ready or Failed without a refresh. We only
// update the statuses, so the selection, pins and map stay where they are.
const IMPORT_STATUS_POLL_MS = 15_000;
const hasPendingImports = computed(() =>
  workspaces.value.some(workspace => isImportPending(workspace.importStatus))
);
let importStatusTimer: ReturnType<typeof setInterval> | undefined;

async function pollImportStatuses(): Promise<void> {
  try {
    const latest = new Map(
      (await workspacesClient.getMyWorkspaces()).map(workspace => [workspace.id, workspace])
    );

    for (const workspace of workspaces.value) {
      const status = latest.get(workspace.id)?.importStatus;

      if (isImportPending(workspace.importStatus) && status !== undefined && status !== workspace.importStatus) {
        workspace.importStatus = status;
        workspace.updatedAt = latest.get(workspace.id)?.updatedAt ?? workspace.updatedAt;

        // If the open workspace just finished, double-check its job really worked.
        if (workspace.id === currentWorkspace.value?.id) {
          void verifyCompletedImport(workspace);
        }
      }
    }
  }
  catch {
    // Never mind, we'll try again on the next tick. (Refresh shows errors.)
  }
}

// Start checking when an import is pending, and stop once none are.
watch(hasPendingImports, (pending) => {
  clearInterval(importStatusTimer);
  importStatusTimer = pending
    ? setInterval(() => { void pollImportStatuses(); }, IMPORT_STATUS_POLL_MS)
    : undefined;
}, { immediate: true });

onBeforeUnmount(() => {
  clearInterval(importStatusTimer);
});

onMounted(() => {
  loadWorkspacePins();
  applyWorkspaceFromRoute();
  if (!requestedWorkspaceNotFound.value) {
    syncSelectedWorkspace(currentWorkspaces.value);
  }
});

/** Synchronizes the active workspace with the currently selected project group. */
function syncSelectedWorkspace(
  availableWorkspaces: Workspace[]
): void {
  if (requestedWorkspaceNotFound.value) {
    return;
  }

  if (availableWorkspaces.length === 0) {
    currentWorkspace.value = undefined;
    clearWorkspaceQuery();
    return;
  }

  // Restore the last selected workspace for this project group, or fall back to the first.
  const rememberedWorkspaceId = currentProjectGroup.value
    ? dashboardSelection.workspaceByProjectGroup[currentProjectGroup.value]
    : undefined;
  const selectedWorkspace = availableWorkspaces.find(
    workspace => workspace.id === currentWorkspace.value?.id
  ) ?? availableWorkspaces.find(
    workspace => workspace.id === rememberedWorkspaceId
  );

  selectWorkspace(selectedWorkspace ?? availableWorkspaces[0]!);
}

/** Clears a stale `?workspace=` query parameter when switching to an empty project group. */
function clearWorkspaceQuery(): void {
  if (route.query.workspace == null) {
    return;
  }

  const query = { ...route.query };
  delete query.workspace;
  void router.replace({ path: '/dashboard', query });
}

function applyWorkspaceFromRoute(): void {
  const workspaceQueryValue = route.query.workspace;
  const routeWorkspaceId = workspaceQueryValue == null
    ? undefined
    : parsePositiveIntegerQuery(workspaceQueryValue);

  if (!routeWorkspaceId) {
    requestedWorkspaceNotFound.value = false;
    return;
  }

  const workspace = workspaces.value.find(
    item => item.id === routeWorkspaceId
  );

  if (!workspace) {
    currentWorkspace.value = undefined;
    requestedWorkspaceNotFound.value = true;
    return;
  }

  requestedWorkspaceNotFound.value = false;
  currentProjectGroup.value = workspace.tdeiProjectGroupId;
  selectWorkspace(workspace, false);
}

function selectWorkspace(
  workspace: Workspace,
  updateRoute: boolean = true
): void {
  currentWorkspace.value = workspace;
  void verifyCompletedImport(workspace);

  if (
    updateRoute
    && String(route.query.workspace ?? '') !== String(workspace.id)
  ) {
    void router.push({
      path: '/dashboard',
      query: {
        ...route.query,
        workspace: String(workspace.id)
      }
    });
  }
}

async function verifyCompletedImport(workspace: Workspace): Promise<void> {
  if (
    workspace.importStatus !== 'completed'
    || verifiedCompletedImports.has(workspace.id)
  ) {
    return;
  }

  verifiedCompletedImports.add(workspace.id);

  try {
    const jobs = await workspacesClient.getWorkspaceJobs(workspace.id);
    if (findFailedImportJob(jobs)) {
      workspace.importStatus = 'failed';
    }
  }
  catch {
    verifiedCompletedImports.delete(workspace.id);
  }
}

function loadWorkspacePins(): void {
  if (!tdeiAuth.subject) {
    return;
  }

  const storedIds = readWorkspacePins(localStorage, tdeiAuth.subject);
  const validIds = keepOnePinPerProjectGroup(storedIds, workspaces.value);
  pinnedWorkspaceIds.value = new Set(validIds);

  if (validIds.length !== storedIds.length || validIds[0] !== storedIds[0]) {
    writeWorkspacePins(localStorage, tdeiAuth.subject, validIds);
  }
}

function toggleWorkspacePin(workspaceId: number): void {
  const workspace = currentWorkspaces.value.find(workspace => workspace.id === workspaceId);
  if (!workspace) {
    return;
  }

  const groupWorkspaceIds = new Set(currentWorkspaces.value.map(workspace => workspace.id));
  const nextPinnedIds = new Set(
    [...pinnedWorkspaceIds.value].filter(id => !groupWorkspaceIds.has(id))
  );
  if (!pinnedWorkspaceIds.value.has(workspaceId)) {
    nextPinnedIds.add(workspaceId);
  }

  pinnedWorkspaceIds.value = nextPinnedIds;

  if (tdeiAuth.subject) {
    writeWorkspacePins(localStorage, tdeiAuth.subject, nextPinnedIds);
  }
}

function showJobFailure(workspaceId: number): void {
  void jobFailureDialog.value?.show(workspaceId);
}

async function refreshWorkspaces(): Promise<void> {
  if (refreshingWorkspaces.value) {
    return;
  }

  refreshingWorkspaces.value = true;

  try {
    clearWorkspaceMetadata();
    const refreshedWorkspaces = await workspacesClient.getMyWorkspaces();
    verifiedCompletedImports.clear();
    const existingWorkspaces = new Map(
      workspaces.value.map(workspace => [workspace.id, workspace])
    );

    workspaces.value = refreshedWorkspaces
      .map((workspace) => {
        const existingWorkspace = existingWorkspaces.get(workspace.id);
        return existingWorkspace?.center
          ? { ...workspace, center: existingWorkspace.center }
          : workspace;
      })
      .sort(compareWorkspaceCreatedAtDesc);

    const validPinnedIds = keepOnePinPerProjectGroup(
      pinnedWorkspaceIds.value,
      workspaces.value
    );
    pinnedWorkspaceIds.value = new Set(validPinnedIds);
    if (tdeiAuth.subject) {
      writeWorkspacePins(localStorage, tdeiAuth.subject, validPinnedIds);
    }
  }
  catch (error: unknown) {
    toast.error(error instanceof Error ? error.message : 'Failed to refresh workspaces.');
  }
  finally {
    refreshingWorkspaces.value = false;
  }
}

function onCenterLoaded(center: WorkspaceCenter): void {
  if (currentWorkspace.value) {
    currentWorkspace.value.center = center;
  }
}

/** Loads the saved dashboard project group and workspace selection for the current user. */
function loadDashboardSelection(): DashboardSelection {
  if (import.meta.server || !tdeiAuth.subject) {
    return { projectGroupId: null, workspaceByProjectGroup: {} };
  }

  try {
    return readDashboardSelection(localStorage, tdeiAuth.subject);
  }
  catch {
    return { projectGroupId: null, workspaceByProjectGroup: {} };
  }
}

/** Re-reads stored selection, merges the latest update, and writes back to localStorage. */
function saveDashboardSelection(updatedGroupId?: string, updatedWorkspaceId?: number): void {
  if (import.meta.server || !tdeiAuth.subject) {
    return;
  }

  try {
    const latest = readDashboardSelection(localStorage, tdeiAuth.subject);
    const workspaceByProjectGroup = {
      ...latest.workspaceByProjectGroup,
      ...dashboardSelection.workspaceByProjectGroup,
    };
    if (updatedGroupId && updatedWorkspaceId !== undefined) {
      workspaceByProjectGroup[updatedGroupId] = updatedWorkspaceId;
    }
    dashboardSelection.workspaceByProjectGroup = workspaceByProjectGroup;
    writeDashboardSelection(localStorage, tdeiAuth.subject, {
      projectGroupId: dashboardSelection.projectGroupId,
      workspaceByProjectGroup,
    });
  }
  catch {
    // Browsers can disable storage; selection persistence is optional.
  }
}

/** Reads the legacy session-scoped project group selection as a fallback. */
function getLegacyProjectGroupId(): string | null {
  if (import.meta.server) {
    return null;
  }

  try {
    const rawSelection = sessionStorage.getItem(LEGACY_STORAGE_KEY_PROJECT_GROUP);
    if (!rawSelection) {
      return null;
    }

    const storedSelection = JSON.parse(rawSelection) as { id?: unknown };
    return typeof storedSelection.id === 'string' ? storedSelection.id : null;
  }
  catch {
    return null;
  }
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

$dashboard-page-inline-padding: 2rem;
$dashboard-topbar-gap: 1.5rem;
$dashboard-topbar-spacing: 1.25rem;
$dashboard-control-height: 2.5rem;
$dashboard-shell-height: calc(100vh - #{$navbar-height} - 100px);
$dashboard-sidebar-width: minmax(18rem, 32%);
$dashboard-shell-radius: 0.75rem;
$dashboard-panel-padding: 1rem;
$dashboard-panel-gap: 1rem;
$dashboard-details-padding: 0.85rem;
$dashboard-details-max-width: 81.25rem;
$dashboard-header-height: 6rem;
$dashboard-header-radius: 0.8125rem;
$dashboard-header-padding: 1.2rem 1.6rem;
$dashboard-heading-gap: 0.65rem;
$dashboard-list-title-size: 1rem;
$dashboard-details-title-size: 1.2rem;
$dashboard-copy-size: 0.8rem;
$dashboard-badge-padding: 0.16rem 0.45rem;
$dashboard-map-radius: 0.65rem;
$dashboard-details-gap: 0.65rem;
$dashboard-empty-max-width: 34rem;
$dashboard-create-button-width: 13.875rem;
$dashboard-create-button-height: 3rem;
$dashboard-create-button-radius: 0.375rem;

.dashboard-page {
  padding-right: $dashboard-page-inline-padding;
  padding-left: $dashboard-page-inline-padding;
}

.dashboard-topbar {
  position: relative;
  z-index: $zindex-sticky;
  margin-bottom: $dashboard-topbar-spacing;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $dashboard-topbar-gap;
}

.dashboard-project-group-control {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: $spacer;
}

.dashboard-project-group-control>label {
  margin: 0;
  flex-shrink: 0;
  color: $text-navy;
  font-weight: $font-weight-semibold;
}

.dashboard-project-group-control :deep(.project-group-picker) {
  width: min(24rem, 55vw);
}

.dashboard-project-group-control :deep(.form-select),
.dashboard-create-button {
  min-height: $dashboard-control-height;
}

.dashboard-create-button {
  // width: $dashboard-create-button-width;
  // height: $dashboard-create-button-height;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  flex-shrink: 0;
  background: $primary;
  border: $border-width solid $primary;
  border-radius: $dashboard-create-button-radius;
  box-shadow: $control-shadow;
  white-space: nowrap;
}

.dashboard-create-button-wrapper {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: not-allowed;

  .dashboard-create-button.disabled {
    pointer-events: none;
  }

  .dashboard-disabled-tooltip {
    position: absolute;
    top: calc(100% + 0.5rem);
    right: 0;
    z-index: $zindex-tooltip;
    padding: 0.35rem 0.65rem;
    font-size: 0.75rem;
    color: $text-tooltip;
    background: $surface-tooltip;
    border-radius: $border-radius;
    white-space: nowrap;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.15s ease, visibility 0.15s ease;
    pointer-events: none;
    box-shadow: $box-shadow-sm;

    &::after {
      content: "";
      position: absolute;
      bottom: 100%;
      right: 1.5rem;
      border: 0.3rem solid transparent;
      border-bottom-color: $surface-tooltip;
    }
  }

  &:hover .dashboard-disabled-tooltip,
  &:focus-within .dashboard-disabled-tooltip {
    opacity: 1;
    visibility: visible;
  }
}

.dashboard-empty-state {
  max-width: $dashboard-empty-max-width;
  margin: 8vh auto 0;
  padding: 2.5rem;
  display: grid;
  justify-items: center;
  gap: 0.75rem;
  color: $secondary;
  text-align: center;
  background: $white;
  border: $border-width solid $border-color;
  border-radius: $dashboard-shell-radius;
}

.dashboard-empty-icon {
  width: 3.5rem;
  height: 3.5rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: $primary;
  background: rgba($primary, 0.08);
  border-radius: 50%;
}

.dashboard-empty-state h2,
.dashboard-empty-state p {
  margin: 0;
}

.dashboard-empty-state h2 {
  color: $text-navy;
  font-family: var(--secondary-font-family);
  font-size: $dashboard-list-title-size;
}

.dashboard-shell {
  height: $dashboard-shell-height;
  min-height: 0;
  display: grid;
  grid-template-columns: $dashboard-sidebar-width minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
  background: $white;
  border: $border-width solid $border-color;
  border-radius: $dashboard-shell-radius;
  font-family: var(--primary-font-family);
}

.dashboard-workspace-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: $border-width solid $border-color;
}

.dashboard-workspace-panel-header {
  flex: 0 0 auto;
  padding: $dashboard-panel-padding;
  display: grid;
  gap: $dashboard-panel-gap;
}

.dashboard-workspace-panel-header h2 {
  margin: 0;
  color: $text-secondary;
  font-family: var(--primary-font-family);
  font-size: $dashboard-list-title-size;
  font-weight: $font-weight-bold;
  line-height: 1.5;
}

.dashboard-workspace-search {
  position: relative;
}

.dashboard-workspace-search .form-control {
  min-height: $dashboard-control-height;
  padding-right: 2.8rem;
  font-size: $dashboard-copy-size;
}

.dashboard-workspace-search> :deep(.material-icons) {
  position: absolute;
  top: 50%;
  right: $spacer;
  color: $secondary;
  transform: translateY(-50%);
}

.dashboard-workspace-list {
  flex: 1 1 auto;
  min-height: 0;
  padding: 5px $dashboard-panel-padding $dashboard-panel-padding;
  display: grid;
  align-content: start;
  gap: $dashboard-panel-gap;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba($secondary, 0.3) transparent;
}

.dashboard-workspace-group {
  display: grid;
  gap: $dashboard-panel-gap;
}

.dashboard-pinned-workspaces {
  padding: 0.85rem;
  border: $border-width solid rgba($primary, 0.25);
  border-radius: $dashboard-shell-radius;
}

.dashboard-workspace-group-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.dashboard-workspace-group-heading h3 {
  margin: 0;
  color: $text-navy;
  font-family: var(--primary-font-family);
  font-size: 0.875rem;
  font-weight: $font-weight-bold;
  letter-spacing: 0.01em;
}

.dashboard-workspace-group-heading > span {
  min-width: 1.5rem;
  padding: 0.1rem 0.4rem;
  color: $primary;
  font-size: 0.75rem;
  font-weight: $font-weight-bold;
  text-align: center;
  background: rgba($primary, 0.12);
  border-radius: 999px;
}

.dashboard-workspace-divider {
  height: 1.5px;
  margin: 15px 0;
  background: rgba($secondary, 0.28);
}

.dashboard-search-empty {
  padding: 2rem $dashboard-panel-padding;
  color: $secondary;
  text-align: center;
}

.dashboard-search-empty p {
  margin: 0;
}

.dashboard-workspace-details {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
}

.dashboard-workspace-unavailable {
  min-height: 20rem;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 0.75rem;
  padding: 2rem;
  color: $text-secondary;
  text-align: center;
}

.dashboard-workspace-unavailable h2,
.dashboard-workspace-unavailable p {
  margin: 0;
}

.dashboard-workspace-header {
  min-height: $dashboard-header-height;
  flex: 0 0 auto;
  padding: 20px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $dashboard-panel-gap;
  background: linear-gradient(283deg, #eeeaff 0%, #f9f4ff 100%);
  border-bottom: $border-width solid $border-color;
  border-radius: 0 $dashboard-header-radius 0 0;
}

.dashboard-workspace-heading {
  min-width: 0;
  display: grid;
  gap: 12px;
}

.dashboard-workspace-heading h2 {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  min-width: 0;
  margin: 0;
  color: $text-navy;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.dashboard-workspace-title-text {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dashboard-workspace-heading-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  color: #333;
  font-size: 12px;
  font-weight: 600;
}

.dashboard-workspace-badge {
  padding: 5px 10px;
  line-height: 1;
  background: #e9cffe;
  border-radius: 4px;
  text-transform: uppercase;
}

.dashboard-workspace-updated {
  padding-left: 10px;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border-left: $border-width solid rgba($text-secondary, 0.25);
  color: $text-secondary;
}

.dashboard-workspace-updated img {
  width: 14px;
  height: 14px;
}

.dashboard-details-content {
  width: 100%;
  height: 100%;
  min-height: 0;
  max-width: $dashboard-details-max-width;
  padding: $dashboard-details-padding;
  display: grid;
  grid-template-rows: minmax(10rem, 1fr) auto;
  gap: $dashboard-details-gap;
  overflow-y: auto;
}

.dashboard-map-frame {
  min-height: 0;
  overflow: hidden;
  border: $border-width solid $border-color;
  border-radius: $dashboard-map-radius;
}

@include media-breakpoint-down(lg) {
  .dashboard-page {
    padding-right: $spacer;
    padding-left: $spacer;
  }

  .dashboard-shell {
    grid-template-columns: minmax(16rem, 34%) minmax(0, 1fr);
  }

  .dashboard-workspace-header {
    align-items: flex-start;
    flex-direction: column;
  }
}

@include media-breakpoint-down(md) {

  .dashboard-topbar,
  .dashboard-project-group-control {
    align-items: stretch;
    flex-direction: column;
  }

  .dashboard-project-group-control {
    gap: 0.5rem;
  }

  .dashboard-project-group-control :deep(.project-group-picker),
  .dashboard-create-button {
    width: 100%;
  }

  .dashboard-shell {
    height: auto;
    grid-template-columns: 1fr;
  }

  .dashboard-workspace-panel {
    border-right: 0;
    border-bottom: $border-width solid $border-color;
  }

  .dashboard-workspace-details {
    display: block;
    overflow: visible;
  }

  .dashboard-workspace-list {
    max-height: 24rem;
  }

  .dashboard-details-content {
    height: auto;
    grid-template-rows: auto;
  }

  .dashboard-map-frame {
    min-height: 18rem;
  }

  .dashboard-workspace-header {
    min-height: 0;
  }
}

@include media-breakpoint-down(sm) {
  .dashboard-page {
    padding-right: 0.75rem;
    padding-left: 0.75rem;
  }

  .dashboard-create-button {
    justify-content: center;
  }

  .dashboard-workspace-header {
    padding: $dashboard-panel-padding;
    border-radius: 0;
  }
}
</style>
