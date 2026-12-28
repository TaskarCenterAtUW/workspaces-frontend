// Test outline → generated in test/e2e/project-detail.spec.ts (the project page's outline covers this page's "Project not found" and
//                "Failed to load project details")
// @test e2e: a task whose details the API can't load shows the error page "Failed to load task details", never a blank page, whether the
//            editor is opened directly or from the project page ("Map a Task"). That includes a task the API answers 404 to by id and
//            whose lookup by task number in the project's task list then fails
// @test e2e: a task that doesn't exist (the API answers 404 to it by id, and no task in the project has that number) shows the error
//            page "Task not found" and "This task does not exist or has been deleted." with "View my workspaces", as a missing project
//            shows "Project not found", whether the editor is opened directly or from the project page; an address whose task part
//            isn't a positive whole number (e.g. .../tasks/abc/editor) is not found either, without asking the API, whether opened
//            directly or reached within the app
// @test e2e: if Rapid can't start because its script can't load, doesn't define Rapid or can't set Rapid up, the sidebar says so and
//            why ("Rapid could not start." and the reason, e.g. "The Rapid script failed to load. Reload the page to try again."), with
//            the rest of the page still there, rather than the editor staying blank; the Pathways editor likewise ("The Pathways editor
//            could not start." and the reason)
// @test e2e: if Rapid's script finishes loading after the page that added it was left, before this page opens (e.g. while the
//            user is back on the project page), this page starts Rapid for its task, rather than waiting for a start no page made
// @test e2e: the query picks the editor as on the workspace edit page: with editor=rapid3 (and the workspace's datatype) the task opens
//            in Rapid 3, started for the task's workspace and datatype; with a datatype other than osw (flex, or pathways without
//            editor=rapid3 or where no Rapid 3 is deployed) in the Pathways editor; otherwise (datatype=osw, or none) in Rapid 2. Each
//            gets the task's changeset hashtag (#tm-{projectId}-{n}) and the project's imagery, and the page counts its unsaved edits
//            (it warns before leaving with any) and attaches each uploaded changeset to the task
// @test e2e: Rapid 2 and Rapid 3 can't share a page, so opening a task in one after the other has loaded reloads the page, as does
//            opening a task in Rapid 3 after it was started for another datatype
// @test e2e: collapsing the task details panel expands the editor canvas and emits resize events as it changes size, so Rapid resizes
//            its viewport instead of leaving the newly exposed area black

<template>
  <app-page
    fluid
    padding="none"
    class="task-editor-page"
  >
    <section
      class="task-editor-shell"
      :class="isSidebarOpen ? 'task-editor-shell-sidebar-open' : 'task-editor-shell-sidebar-closed'"
    >
      <!-- editorContainer and its modifiers style the editor inside (assets/scss/editors.scss) -->
      <div
        ref="editorContainer"
        class="task-editor-canvas editorContainer"
        :class="{ 'rapid3': isRapid3, 'gtfs-pathways': isRapid3 && datatype === 'pathways' }"
      />

      <task-editor-sidebar
        v-model:feedback-notes="feedbackNotes"
        v-model:feedback-reason-category="feedbackReasonCategory"
        v-model:review-decision="reviewDecision"
        :action-status-blocked="isActionStatusBlocked"
        :action-status-message="completeTaskStatusMessage"
        :actions="taskActions"
        :editor-load-error-message="editorLoadErrorMessage"
        :feedback-reason-options="feedbackReasonOptions"
        :feedback="task.feedback"
        :instructions="project.instructions"
        :lock-time-remaining="lockTimeRemaining"
        :open="isSidebarOpen"
        :project-name="project.name"
        :review-task="isReviewTask"
        :show-action-status="showActionStatus"
        :sidebar-id="taskEditorSidebarId"
        :submit-error-message="submitErrorMessage"
        :task-label="task.label"
        :task-status-help-text="taskStatusHelpText"
        :task-status-label="taskStatusLabel"
        @action="handleTaskAction"
        @back="handleBackNavigation"
        @toggle="toggleSidebar"
      />
    </section>

    <app-confirmation-dialog
      :visible="showUnsavedEditsDialog"
      title="You have unsaved edits"
      :message="unsavedEditsMessage"
      primary-action-label="Leave anyway"
      primary-variant="danger"
      secondary-action-label="Stay on page"
      @primary-action="confirmLeaveWithUnsavedEdits"
      @secondary-action="cancelLeaveWithUnsavedEdits"
      @close="cancelLeaveWithUnsavedEdits"
    />
  </app-page>
</template>

<script setup lang="ts">
import { pathwaysManager, rapid3Manager, rapidManager, workspaceProjectsClient } from '~/services/index';
import { WorkspaceProjectsClientError } from '~/services/projects';
import type { WorkspaceProjectTaskDetail } from '~/types/projects';
import type { TaskEditorActionId } from '~/types/task-editor';
import { shapeToCenter } from '~/util/geojson';

const route = useRoute();
const workspaceId = Number(route.params.id);
const projectId = String(route.params.projectId);
const taskId = String(route.params.taskId);
const editorContainer = ref<HTMLDivElement | null>(null);
// As on the workspace edit page: editor=rapid3 opens Rapid 3 where it's deployed (the project page's
// default for OSW and pathways); otherwise a datatype other than osw (flex, say) opens the Pathways
// editor, and OSW opens Rapid 2. With no datatype at all (older links), Rapid 2.
const datatype = typeof route.query.datatype === 'string' ? route.query.datatype : undefined;
const editorKind: 'rapid' | 'rapid3' | 'pathways' = route.query.editor === 'rapid3' && rapid3Manager
  ? 'rapid3'
  : (datatype && datatype !== 'osw' ? 'pathways' : 'rapid');
const isRapid3 = editorKind === 'rapid3';
const manager = editorKind === 'rapid3' && rapid3Manager
  ? rapid3Manager
  : (editorKind === 'pathways' ? pathwaysManager : rapidManager);
const editorName = editorKind === 'pathways' ? 'The Pathways editor' : 'Rapid';
const pendingEditCount = ref(0);
const isSidebarOpen = ref(true);
const hasActiveEdits = computed(() => pendingEditCount.value > 0);
const taskEditorSidebarId = 'task-editor-sidebar';
const editorLoadErrorMessage = ref('');
const showUnsavedEditsDialog = ref(false);
const pendingUnsavedAction = ref<'route' | 'skip' | null>(null);
const apiUrl = import.meta.env.VITE_API_URL;
let allowNextRouteLeave = false;
let resolvePendingRouteLeave: ((shouldLeave: boolean) => void) | null = null;

// A missing project's tasks are missing too, so the project's error is the one to show.
const [projectResult, taskResult] = await Promise.allSettled([
  loadProject(workspaceId, projectId),
  loadTaskDetail(),
]);

if (projectResult.status === 'rejected') {
  throw projectResult.reason;
}

if (taskResult.status === 'rejected') {
  throw taskResult.reason;
}

const project = projectResult.value;
const task = taskResult.value;
const changesetTag = `#tm-${projectId}-${task.taskNumber}`;

const {
  buildFeedbackPayload,
  feedbackNotes,
  feedbackReasonCategory,
  feedbackReasonOptions,
  isReviewTask,
  reviewDecision,
  reviewFeedbackIsIncomplete,
  taskStatusHelpText,
  taskStatusLabel,
} = useTaskEditorContext(() => task.apiStatus);
const { timeRemaining: lockTimeRemaining } = useTaskLockCountdown(
  () => task.lock?.expires_at,
);
const {
  actions: taskActions,
  actionStatusMessage: completeTaskStatusMessage,
  attachUploadedChangeset,
  completeTaskBlockedReason,
  releaseTask,
  showActionStatus,
  submitErrorMessage,
  submitTask,
} = useTaskEditorSubmission({
  buildFeedbackPayload,
  hasActiveEdits,
  isReviewTask,
  onFinished: finishTaskEditor,
  pendingEditCount,
  projectId,
  reviewFeedbackIsIncomplete,
  taskNumber: task.taskNumber,
  workspaceId,
});

const backToTasksRoute = computed(() => ({
  path: `/workspace/${workspaceId}/projects/${projectId}`,
  query: { tab: 'tasks' },
}));
const isActionStatusBlocked = computed(() =>
  Boolean(completeTaskBlockedReason.value),
);
const unsavedEditsMessage = computed(() => {
  const editLabel = pendingEditCount.value === 1 ? 'edit' : 'edits';
  return `You have ${pendingEditCount.value} active ${editLabel} that will be discarded if you leave. Are you sure?`;
});

useHead({
  title: `${project.name} | ${task.label} Editor`,
});

onBeforeRouteLeave(() => {
  if (allowNextRouteLeave) {
    allowNextRouteLeave = false;
    return true;
  }

  if (!hasActiveEdits.value) {
    return true;
  }

  resolvePendingRouteLeave?.(false);
  pendingUnsavedAction.value = 'route';
  showUnsavedEditsDialog.value = true;

  return new Promise<boolean>((resolve) => {
    resolvePendingRouteLeave = resolve;
  });
});

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasActiveEdits.value) {
    return;
  }

  event.preventDefault();
  event.returnValue = '';
}

let stopLoadedWatch: (() => void) | null = null;
let stopLoadErrorWatch: (() => void) | null = null;
let stopStateChangeListener: (() => void) | null = null;
let stopUploadResultListener: (() => void) | null = null;
let editorResizeObserver: ResizeObserver | null = null;
let editorResizeFrame: number | null = null;

onMounted(() => {
  window.addEventListener('beforeunload', handleBeforeUnload);

  // rapid3Manager and pathwaysManager don't resize their editor when the container changes size, so watch for that and dispatch a resize event.
  if (editorContainer.value) {
    editorResizeObserver = new ResizeObserver(() => {
      if (editorResizeFrame !== null) {
        return;
      }

      editorResizeFrame = window.requestAnimationFrame(() => {
        editorResizeFrame = null;
        window.dispatchEvent(new Event('resize'));
      });
    });
    editorResizeObserver.observe(editorContainer.value);
  }

  if (window.matchMedia('(max-width: 991.98px)').matches) {
    isSidebarOpen.value = false;
  }

  stopStateChangeListener = manager.onStateChange((state: unknown) => {
    pendingEditCount.value = normalizePendingEditCount(state);
  });
  stopUploadResultListener = manager.onUploadResult((result: unknown) => {
    const nextChangesetId = extractChangesetId(result);

    if (nextChangesetId === null) {
      console.warn('The editor\'s upload succeeded but no changeset ID was found in the result.', result);
      return;
    }
    void attachUploadedChangeset(nextChangesetId);
  });

  // Rapid 2 and Rapid 3 both define the global `Rapid`, so only one can be loaded: reload to
  // swap. Rapid 3's schema changes are per datatype and can't be undone, so a Rapid 3 started
  // for another datatype can't be reused either. (The Pathways editor's global is `iD`.)
  const otherRapid = editorKind === 'rapid3' ? rapidManager : (editorKind === 'rapid' ? rapid3Manager : null);

  if (otherRapid?.loaded.value
    || (isRapid3 && rapid3Manager?.started && rapid3Manager.datatype !== datatype)) {
    window.location.reload();
    return;
  }

  syncTaskHash();

  if (!manager.loaded.value) {
    // The editor's script couldn't load or set the editor up, now or on an earlier page: say why,
    // rather than leave the editor blank.
    stopLoadErrorWatch = watch(manager.loadError, (reason) => {
      if (reason) {
        editorLoadErrorMessage.value = `${editorName} could not start. ${reason}`;
      }
    }, { immediate: true });
    stopLoadedWatch = watch(manager.loaded, (isLoaded) => {
      if (!isLoaded) {
        return;
      }

      editorLoadErrorMessage.value = '';
      void mountEditor().catch(error => handleEditorLoadFailure('initialize', error));
      stopLoadedWatch?.();
      stopLoadedWatch = null;
    });

    manager.load();
    return;
  }

  if (!editorContainer.value) {
    return;
  }

  editorLoadErrorMessage.value = '';
  if (!manager.started) {
    // The editor's script finished loading after the page that added it was left, before this
    // page opened, so no page has started the editor.
    void mountEditor().catch(error => handleEditorLoadFailure('initialize', error));
    return;
  }

  editorContainer.value.appendChild(manager.containerNode);
  void switchEditor().catch(error => handleEditorLoadFailure('switch', error));
});

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload);
  editorResizeObserver?.disconnect();
  if (editorResizeFrame !== null) {
    window.cancelAnimationFrame(editorResizeFrame);
  }
  stopLoadedWatch?.();
  stopLoadErrorWatch?.();
  stopStateChangeListener?.();
  stopUploadResultListener?.();
});

// Both errors are fatal, or Nuxt doesn't show them: opened from the project page the editor
// never appears, and opened directly the page fails on the missing task.
async function loadTaskDetail(): Promise<WorkspaceProjectTaskDetail> {
  // An address whose task part isn't a positive whole number (e.g. "abc") names no task, as
  // loadProject treats a project id: not found, without asking the API.
  const taskNumber = Number(taskId);

  if (!Number.isInteger(taskNumber) || taskNumber <= 0) {
    throw taskNotFoundError();
  }

  let task: WorkspaceProjectTaskDetail | null;

  try {
    task = await workspaceProjectsClient.getWorkspaceProjectTaskDetail(workspaceId, projectId, taskId);
  }
  catch (error) {
    if (!(error instanceof WorkspaceProjectsClientError) || error.response.status !== 404) {
      throw taskDetailsError(error);
    }

    try {
      task = await loadTaskDetailByTaskNumber(taskId);
    }
    catch (lookupError) {
      // Looking the task up by its number failed too: the same failed load,
      // not a raw error that leaves the page blank.
      throw taskDetailsError(lookupError);
    }
  }

  if (!task) {
    throw taskNotFoundError();
  }

  return task;
}

function taskNotFoundError() {
  return createError({
    status: 404,
    statusText: 'Task not found',
    message: 'This task does not exist or has been deleted.',
    fatal: true
  });
}

function taskDetailsError(cause: unknown) {
  return createError({
    status: 500,
    statusText: 'Failed to load task details',
    data: cause,
    fatal: true
  });
}

// The API knows no task by the address's id: the address may give the task's number instead.
// Null when it isn't a task number, or no task in the project has it.
async function loadTaskDetailByTaskNumber(taskIdentifier: string): Promise<WorkspaceProjectTaskDetail | null> {
  const taskNumber = Number(taskIdentifier);

  if (!Number.isInteger(taskNumber) || taskNumber < 1) {
    return null;
  }

  const tasks = await workspaceProjectsClient.getWorkspaceProjectTasks(workspaceId, projectId);
  const matchedTask = tasks.find(candidate => candidate.taskNumber === taskNumber);

  if (!matchedTask) {
    return null;
  }

  return await workspaceProjectsClient.getWorkspaceProjectTaskDetail(workspaceId, projectId, matchedTask.id);
}
function handleBackNavigation() {
  void navigateTo(backToTasksRoute.value);
}

function confirmLeaveWithUnsavedEdits() {
  const action = pendingUnsavedAction.value;
  showUnsavedEditsDialog.value = false;
  pendingUnsavedAction.value = null;

  if (action === 'route') {
    resolvePendingRouteLeave?.(true);
    resolvePendingRouteLeave = null;
  }
  else if (action === 'skip') {
    void releaseTask();
  }
}

function cancelLeaveWithUnsavedEdits() {
  showUnsavedEditsDialog.value = false;
  pendingUnsavedAction.value = null;
  resolvePendingRouteLeave?.(false);
  resolvePendingRouteLeave = null;
}

function handleTaskAction(actionId: TaskEditorActionId) {
  if (actionId === 'complete') {
    if (hasActiveEdits.value) {
      return;
    }

    void submitTask();
    return;
  }

  if (hasActiveEdits.value) {
    pendingUnsavedAction.value = 'skip';
    showUnsavedEditsDialog.value = true;
    return;
  }

  void releaseTask();
}

function toggleSidebar() {
  isSidebarOpen.value = !isSidebarOpen.value;
}

async function finishTaskEditor(bypassUnsavedGuard: boolean) {
  allowNextRouteLeave = bypassUnsavedGuard;

  try {
    await navigateTo(backToTasksRoute.value);
  }
  finally {
    allowNextRouteLeave = false;
  }
}

function normalizePendingEditCount(state: unknown) {
  if (typeof state !== 'number' || Number.isNaN(state)) {
    return 0;
  }

  return Math.max(0, Math.trunc(state));
}

function extractChangesetId(result: unknown): number | null {
  const candidates: unknown[] = [];

  if (typeof result === 'number' || typeof result === 'string') {
    candidates.push(result);
  }

  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>;
    candidates.push(
      record.changesetId,
      record.changesetID,
      record.changeset_id,
      record.id,
    );

    if (record.changeset && typeof record.changeset === 'object') {
      const changeset = record.changeset as Record<string, unknown>;
      candidates.push(
        changeset.id,
        changeset.changesetId,
        changeset.changesetID,
        changeset.changeset_id,
      );
    }
  }

  for (const candidate of candidates) {
    const parsed = normalizeChangesetId(candidate);

    if (parsed !== null) {
      return parsed;
    }
  }

  return null;
}

function normalizeChangesetId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
}

function generateInitialHash() {
  const center = shapeToCenter(task.geometry);
  const lat = center[0];
  const lon = center[1];
  const zoom = 17;
  const boundaryUrl = new URL(
    `workspaces/${workspaceId}/tasking/projects/${projectId}/tasks/${task.taskNumber}/boundary.geojson`,
    apiUrl,
  ).toString();
  const dataUrl = boundaryUrl;
  const customImagerySource = project.customImagery || null;
  const hashtagParam = `hashtags=${encodeURIComponent(changesetTag)}`;
  if (customImagerySource) {
    return `#map=${zoom}/${lat}/${lon}&data=${dataUrl}&background=${customImagerySource.id}&${hashtagParam}`;
  }

  return `#map=${zoom}/${lat}/${lon}&data=${dataUrl}&${hashtagParam}`;
}

function syncTaskHash() {
  if (!task.geometry) {
    return;
  }

  const initialHash = generateInitialHash();
  const nextUrl = `${window.location.pathname}${window.location.search}${initialHash}`;
  window.history.replaceState(window.history.state, '', nextUrl);
}

async function mountEditor() {
  if (!editorContainer.value) {
    throw new Error('Editor container is unavailable.');
  }

  editorContainer.value.appendChild(manager.containerNode);
  if (editorKind === 'rapid3' && rapid3Manager) {
    await rapid3Manager.init(workspaceId, datatype, taskOptions());
  }
  else if (editorKind === 'pathways') {
    await pathwaysManager.init(workspaceId, taskOptions());
  }
  else {
    await rapidManager.init(workspaceId, project.customImagery, changesetTag);
  }
}

// Switches the editor another page started to this task's workspace.
function switchEditor(): Promise<void> {
  if (editorKind === 'rapid3' && rapid3Manager) {
    return rapid3Manager.switchWorkspace(workspaceId, taskOptions());
  }
  if (editorKind === 'pathways') {
    return pathwaysManager.switchWorkspace(workspaceId, taskOptions());
  }
  return rapidManager.switchWorkspace(workspaceId, project.customImagery, changesetTag);
}

function taskOptions() {
  return { customImagery: project.customImagery, changesetHashtags: changesetTag };
}

function handleEditorLoadFailure(action: 'initialize' | 'switch', error: unknown) {
  console.error(`Failed to ${action} the editor`, error);
  editorLoadErrorMessage.value = action === 'initialize'
    ? `${editorName} could not start. Refresh the page to try again, or return to Tasks.`
    : `${editorName} could not load this workspace. Refresh the page to try again, or return to Tasks.`;
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.task-editor-page {
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  background: $purple-background-light;
}

.task-editor-shell {
  --task-editor-sidebar-width: min(34rem, 32vw);
  --task-editor-sidebar-rail-width: 3.75rem;
  height: 100%;
  min-height: 0;
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--task-editor-sidebar-width);
  overflow: hidden;
}

.task-editor-shell.task-editor-shell-sidebar-closed {
  grid-template-columns: minmax(0, 1fr) var(--task-editor-sidebar-rail-width);
}

.task-editor-canvas {
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: $text-navy;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

@include media-breakpoint-down(lg) {
  .task-editor-shell {
    --task-editor-sidebar-width: min(28rem, 40vw);
    --task-editor-sidebar-rail-width: 3.5rem;
  }
}

@include media-breakpoint-down(md) {
  .task-editor-shell {
    --task-editor-sidebar-width: min(25rem, calc(100vw - 3.25rem));
    --task-editor-sidebar-rail-width: 3.25rem;
  }
}
</style>
