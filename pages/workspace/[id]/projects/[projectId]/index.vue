// Test outline → generated in test/e2e/project-detail.spec.ts (the page's pure logic is in util/project-detail.ts, with its own unit outline)
// @test e2e: opening a project shows the breadcrumb "Workspaces > {workspace title} > {project name}" (a name over 24 characters cut to 24 + "..."),
//            the full name as the heading and "{name} | Projects" as the browser title; "Workspaces" links to /dashboard and the workspace title
//            to /workspace/{id}/projects (assert() the hrefs)
// @test e2e: the header shows "{completed}/{total} Tasks Completed" (completed = listed tasks with status completed, an exact count never marked
//            "About"; total = the larger of the project's task_count and the number of listed tasks), the percent complete rounded to the
//            nearest whole percent, and a progressbar at that aria-valuenow: 2 of 3 shows "2/3 Tasks Completed" and 67%; a project without
//            tasks shows 0/0 and 0%
// @test e2e: the Overview tab, shown by default, lists Status (Draft / In Progress / Completed for API draft / open / done), Created By ("Unknown"
//            when the API gives no name), Total Tasks, Created Date (e.g. "Jan 15, 2026") and the description as plain text, markup shown
//            literally and line breaks kept, or "Project description is not available." when blank (playwright ARIA snapshot this)
// @test e2e: the Instructions tab renders the instructions' formatting (headings, lists, links) with scripts and event handlers stripped, or
//            "Project instructions are not available." when they are blank or only whitespace
// @test e2e: the tabs Overview, Instructions, Tasks and Contributions, plus Contributors for a workspace lead, project lead or project-group POC,
//            are links that switch the panel through ?tab=, so a reload keeps the tab; an unknown ?tab, or ?tab=contributors for anyone else,
//            shows Overview; only the active tab carries aria-current="page"
// @test e2e: a workspace lead or project-group POC sees "Edit project" (opens /workspace/{id}/projects/{projectId}/edit) and, on a draft project,
//            "Activate Project"; anyone else, a project lead included, sees neither
// @test e2e: "Activate Project" posts to .../activate, shows a spinner and stays disabled while waiting, then the project shows In Progress and the
//            button goes away; a refused activation (e.g. 422 "Project must have at least one task") shows an error dialog titled
//            "Activation failed", not "Task update failed", with the API's message, leaves the project a draft and re-enables the button
// @test e2e: when the user's project role can't be loaded (an error other than the 404 that means they have none), an alert says "Your project
//            role could not be loaded. Refresh the page to try again.", without claiming actions are unavailable, and the page works from their
//            workspace role (a workspace contributor can still map); a failed TDEI project-group roles lookup alone shows no alert, as the
//            workspace API already reports a project-group POC as a lead
// @test e2e: the Tasks tab lists the project's tasks (ID, status, who holds the lock or "Not locked", last update); clicking a task's ID selects
//            it and opens the bottom bar with "Selected Task", its label and its status ("Mapping" or "Validating" while someone holds a task
//            ready for mapping or validation); Close clears the selection, as does a reloaded task list without that task (playwright ARIA
//            snapshot the bar)
// @test e2e: the bar's action follows the user's role on this project (a project role, when they have one, decides over their workspace role; a
//            workspace lead is always a lead): "Map a Task" on a ready or more-mapping task for any role, "Validate Task" on a task awaiting
//            validation for validators and leads (none for contributors), a disabled "Task Locked" while someone else holds the lock, a
//            disabled "Cannot Validate Own Mapping" on a task awaiting validation that the user mapped last, and none for a completed task
//            or in a draft project
// @test e2e: the action on an unlocked task locks it (POST .../tasks/{n}/lock, with a spinner and disabled meanwhile) and opens
//            /workspace/{id}/projects/{projectId}/tasks/{n}/editor without reloading the task list first, in Rapid 3 (the default) for an
//            OSW workspace (?datatype=osw&editor=rapid3); on a task the user already holds it opens the editor with no lock request; a
//            refused lock stays on the page with a "Task update failed" dialog showing the API's message, e.g. "User already holds a lock in
//            this project. Existing lock: Task #3." (Close, the X and Escape dismiss it)
// @test e2e: for an OSW workspace the action is a dropdown: the button and "Rapid 3 (default)" open the task in Rapid 3, and "Rapid 2
//            (legacy)" opens it in Rapid 2 (?datatype=osw), each locking an unlocked task first; a disabled action disables its menu too;
//            for a flex workspace it's a plain button that opens the task in the Pathways editor (?datatype=flex)
// @test e2e: the lock holder can unlock their task from the list ("Unlock task" in its lock menu, named "Locked by you", sends DELETE
//            .../tasks/{n}/lock?force=false), and the reloaded list shows it "Not locked"; a workspace lead or project-group POC can also unlock
//            anyone else's lock: its "Unlock task" first asks to confirm, naming who holds it ("Task #{n} is locked by {name}. Unlock it?"), and
//            Unlock sends DELETE .../tasks/{n}/lock?force=true while Cancel sends nothing; anyone else sees only a lock indicator on other
//            people's locks; a failed unlock shows the "Task update failed" dialog with the API's message
// @test e2e: when the API accepts a change but the reload after it fails, the page doesn't report the change as failed: a granted lock still
//            opens the editor, an activated project shows In Progress without "Activate Project", an unlocked task gets a warning that the
//            list couldn't be refreshed instead of an error dialog, and a changed role keeps its new value with a warning that the list
//            couldn't be refreshed
// @test e2e: on a project with no tasks (the task list loaded empty and task_count 0), a workspace lead or project-group POC gets the "Tasks
//            generation" panel on the Tasks tab instead of the list; anyone else, a project lead included, gets the empty task list (the API
//            refuses them generation with 403)
// @test e2e: if the task list can't be loaded, the Tasks tab says "Tasks couldn't be loaded. Refresh the page to try again." where the list
//            would be, instead of "No tasks match these filters.", no one is offered task generation, and the header shows no completed count
//            or percentage until the tasks load; the rest of the page renders
// @test e2e: if the contributor list can't be loaded, the Contributions and Contributors tabs say so where the list would be instead of showing
//            nobody, and no one is offered to add against the empty list; the rest of the page renders
// @test e2e: if the project's area can't be used (its request fails or its geometry is unusable), the panel says "Area of interest unavailable"
//            and Generate Tasks stays disabled; the rest of the page still renders
// @test e2e: "Generate Tasks" posts to .../tasks/grid with the slider's task area as cell_size_meters (671 at the default 0.45 km², 1000 at
//            1 km²), then shows "Tasks created" with the number of tasks to save and reads "Generate Again"; moving the slider afterwards
//            drops that grid (back to "Generate Tasks"); Reset clears the grid and the small-task review and returns the slider to 0.45 km²;
//            a failed generate shows "Generate failed" with the API's message, and "Try Again" resends it
// @test e2e: when the generated grid has tasks under 0.002 km², the panel warns with their count; "Review tasks on map" steps through them
//            ("Task 1 of {n}", previous/next), "Keep this task" keeps one, and "Discard Remaining & Save" saves only the regular tasks and the
//            kept ones (assert() the features in the save request)
// @test e2e: "Save Tasks" posts the grid to .../tasks/save, then a "Tasks saved" dialog says "{n} tasks are now available for this project."
//            (Continue closes it) and the Tasks tab lists the saved tasks reloaded from the API, with the header total updated; until that
//            reload arrives, or if it fails, the panel keeps the saved grid ("Tasks saved") rather than an empty task list; a failed save shows
//            "Save failed" with the API's message, and "Try Again" resends it
// @test e2e: the map shows a task grid only during task setup, the saved grid staying until the reloaded list has the tasks; then it shows the
//            tasks alone, with no grid's grey lines and no pale-yellow grid fill tinting their status colours
// @test e2e: the Contributions tab counts the people on the project by role: Total Contributors, Leads, Validators and Contributors,
//            zero-padded (e.g. "03")
// @test e2e: the Contributors tab shows "Contributors ({n})" and each person's role; the project's lead is a read-only "Lead" with no role select
//            or remove button
// @test e2e: "Add Contributor" opens a dialog, and opening it the first time loads the project group's TDEI users (if that fails, an error toast
//            shows the API's message and reopening the dialog tries again); a search goes out once typing pauses (250 ms), and an older,
//            slower search never replaces newer results; people already on the project show "Already added"; adding someone as Validator or
//            Contributor posts {user_id, role} to .../roles, and the dialog stays open with a spinner until the API answers, then closes and
//            the reloaded list shows them; a failed add keeps the dialog open with the person and role still chosen and shows the API's
//            message; an add whose reload fails still closes, with a warning that the list couldn't be refreshed, and lists the
//            person with their new role anyway, as the Edit Project page does
// @test e2e: closing the Add Contributor dialog sends no user search, and drops a search still waiting to go out or loading, so no error
//            shows once it has closed; it reopens with an empty search listing the unfiltered users, reloaded only if a search had
//            replaced them (or their load had failed)
// @test e2e: removing a contributor asks "Remove {name} from this project?"; Remove sends DELETE .../roles/{userId} and drops them from the list,
//            Cancel changes nothing, and a failure shows an error toast and keeps them
// @test e2e: changing a contributor's role in their row (Validator or Contributor) shows it at once and sends PUT .../roles/{userId} {role}; if
//            the API refuses, the row goes back to the old role and an error toast shows the API's message
// @test e2e: a project the API can't load shows the error page "Failed to load project details", never a blank page, whether opened directly or
//            from the project list; one the API answers 404 to, or a project id that isn't a number, shows "Project not found" and "This
//            project does not exist or has been deleted." with "View my workspaces", as a missing workspace shows "Workspace not found"; the
//            project's edit page and its task editor page do the same
// @test e2e: validate that all the API calls used on this page match the Swagger spec (https://api.workspaces-stage.sidewalks.washington.edu/openapi.json)

<template>
  <app-page
    fluid
    padding="none"
    class="project-detail-page"
  >
    <div class="project-detail-layout">
      <div
        class="project-detail-shell"
        :class="{
          'project-detail-shell-with-footer': showSelectedTaskBar
        }"
      >
        <section class="project-detail-content">
          <p
            v-if="permissionLoadError"
            class="alert alert-warning m-3"
            role="alert"
          >
            Your project role could not be loaded. Refresh the page to try again.
          </p>

          <header class="project-detail-hero">
            <nav
              class="project-detail-breadcrumbs"
              aria-label="Breadcrumb"
            >
              <nuxt-link to="/dashboard">Workspaces</nuxt-link>
              <span aria-hidden="true">&gt;</span>
              <nuxt-link :to="projectsRoute">{{ workspace.title }}</nuxt-link>
              <span aria-hidden="true">&gt;</span>
              <span>{{ breadcrumbProjectName }}</span>
            </nav>

            <div class="project-detail-title-row">
              <h2 class="project-detail-title">
                {{ project.name }}
              </h2>

              <div class="project-detail-hero-actions">
                <button
                  v-if="showProjectEditButton"
                  class="btn project-detail-edit-button"
                  type="button"
                  aria-label="Edit project"
                  @click="openProjectEditPage"
                >
                  <app-icon
                    variant="edit"
                    size="20"
                    no-margin
                  />
                </button>

                <button
                  v-if="showActivateProjectButton"
                  class="btn project-detail-activate-button"
                  type="button"
                  :disabled="isActivatingProject"
                  @click="handleActivateProject"
                >
                  <app-spinner
                    v-if="isActivatingProject"
                    size="sm"
                  />
                  <template v-else>
                    Activate Project
                  </template>
                </button>
              </div>
            </div>

            <!-- Without the task list there is nothing to count, so no progress is claimed. -->
            <template v-if="taskProgress">
              <div class="project-detail-progress-copy">
                <strong>{{ taskProgress.label }} Tasks Completed</strong>
                <span>{{ taskProgress.percent }}%</span>
              </div>

              <div
                class="progress project-detail-progress-bar"
                role="progressbar"
                :aria-valuenow="taskProgress.percent"
                aria-valuemin="0"
                aria-valuemax="100"
              >
                <div
                  class="progress-bar"
                  :style="{ width: `${taskProgress.percent}%` }"
                />
              </div>
            </template>
          </header>

          <nav
            class="project-detail-tabs"
            aria-label="Project detail sections"
          >
            <nuxt-link
              v-for="tab in tabs"
              :key="tab.id"
              class="project-detail-tab-link"
              :class="{ 'project-detail-tab-link-active': activeTab === tab.id }"
              :to="buildTabRoute(tab.id)"
              :aria-current="activeTab === tab.id ? 'page' : undefined"
            >
              {{ tab.label }}
            </nuxt-link>
          </nav>

          <section
            v-if="activeTab === 'overview'"
            class="project-detail-tab-panel"
          >
            <article class="project-detail-card project-detail-summary-card">
              <div class="project-detail-summary-grid">
                <div class="project-detail-summary-item">
                  <span>Status</span>
                  <div>
                    <workspace-projects-status-badge :status="project.status" />
                  </div>
                </div>

                <div class="project-detail-summary-item">
                  <span>Created By</span>
                  <strong>{{ project.createdByName || 'Unknown' }}</strong>
                </div>

                <div class="project-detail-summary-item">
                  <span>Total Tasks</span>
                  <strong>{{ totalTaskCount }}</strong>
                </div>

                <div class="project-detail-summary-item">
                  <span>Created Date</span>
                  <strong>{{ createdDate }}</strong>
                </div>
              </div>
            </article>

            <article class="project-detail-copy-card">
              <h2>Description</h2>
              <workspace-project-details-rich-text-content :html="supplemental.descriptionHtml" />
            </article>
          </section>

          <section
            v-else-if="activeTab === 'instructions'"
            class="project-detail-tab-panel"
          >
            <article class="project-detail-copy-card">
              <workspace-project-details-rich-text-content :html="supplemental.instructionsHtml" />
            </article>
          </section>

          <section
            v-else-if="activeTab === 'tasks'"
            class="project-detail-tab-panel"
          >
            <p
              v-if="tasksLoadFailed"
              class="alert alert-warning"
              role="alert"
            >
              Tasks couldn't be loaded. Refresh the page to try again.
            </p>

            <workspace-project-details-task-setup-panel
              v-else-if="showTaskSetup"
              :active-small-task-index="activeSmallTaskIndex"
              :active-small-task-kept="activeSmallTaskKept"
              :can-generate="canGenerateTasks"
              :can-save="canSaveTasks"
              :generated-summary="generatedTaskSummary"
              :generating="generatingTasks"
              :has-aoi="Boolean(mapAoi)"
              :kept-small-task-count="keptSmallTaskCount"
              :maximum-task-area-square-kilometers="PROJECT_WIZARD_TASK_AREA_MAXIMUM"
              :minimum-task-area-square-kilometers="PROJECT_WIZARD_TASK_AREA_MINIMUM"
              :preview-task-count="taskPreviewSummary.totalTasks"
              :project-name="project.name"
              :saved-summary="savedTaskSummary"
              :saving="savingTasks"
              :small-task-count="smallTaskCount"
              :small-task-threshold-square-kilometers="PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD"
              :task-count-to-save="taskCountToSave"
              :task-area-square-kilometers="currentTaskAreaSquareKilometers"
              :task-area-step="PROJECT_WIZARD_TASK_AREA_STEP"
              @generate="handleGenerateTasks"
              @reset="handleResetTasking"
              @review-small-task="handleReviewSmallTask"
              @set-small-task-kept="handleSetSmallTaskKept"
              @save="handleSaveTasks"
              @update:task-area="updateTaskAreaSquareKilometers"
            />

            <workspace-project-details-tasks-tab
              v-else
              :can-unlock-any-lock="canManageProjectLifecycle"
              :current-user-id="currentUserId"
              :mutating-task-number="mutatingTaskNumber"
              :selected-task-id="selectedTaskId"
              :tasks="displayedTasks"
              :viewer-project-role="effectiveRole"
              @select-task="selectTask"
              @unlock-task="handleUnlockTask"
            />
          </section>

          <section
            v-else-if="activeTab === 'contributions'"
            class="project-detail-tab-panel"
          >
            <workspace-project-details-contributions-tab
              :contributors="supplemental.contributors"
              :load-failed="projectContributorsLoadFailed"
              :metrics="supplemental.contributionMetrics"
            />
          </section>

          <section
            v-else
            class="project-detail-tab-panel"
          >
            <workspace-project-details-contributors-tab
              ref="contributorsTabRef"
              :can-manage="canManageContributors"
              :adding-contributor="addingContributor"
              :available-users="projectGroupUsers"
              :available-users-loading="projectGroupUsersLoading"
              :contributors="supplemental.contributors"
              :load-failed="projectContributorsLoadFailed"
              :updating-contributor-ids="mutatingContributorIds"
              @add-contributor="handleAddContributor"
              @close-add-contributor="handleCloseAddContributorDialog"
              @open-add-contributor="handleOpenAddContributorDialog"
              @remove-contributor="confirmRemoveContributor"
              @search-available-users="handleSearchAvailableUsers"
              @update-role="handleUpdateContributorRole"
            />
          </section>
        </section>

        <workspace-project-details-project-map
          ref="projectMapRef"
          :aoi="projectAoi"
          :selected-task-id="selectedTaskId"
          :task-grid="displayedTaskGrid"
          :tasks="showTaskSetup ? EMPTY_PROJECT_TASKS : displayedTasks"
          class="project-detail-map-column"
          @select-task="selectTask"
        />
      </div>

      <workspace-project-details-selected-task-bar
        v-if="showSelectedTaskBar && selectedTask && selectedTaskAction"
        :action-disabled="selectedTaskAction.disabled"
        :action-label="selectedTaskAction.label"
        :busy="selectedTaskAction.busy"
        :show-action-button="selectedTaskAction.visible"
        :status-label="selectedTaskStatusLabel"
        :task="selectedTask"
        :workspace-type="workspace.type"
        @action="handleSelectedTaskAction"
        @close="clearSelectedTask"
      />

      <project-wizard-status-dialog
        :visible="Boolean(statusDialog)"
        :variant="statusDialog?.variant ?? 'success'"
        :title="statusDialog?.title ?? ''"
        :message="statusDialog?.message ?? ''"
        :primary-action-label="statusDialog?.primaryActionLabel ?? ''"
        @close="closeStatusDialog"
        @primary-action="handleStatusDialogPrimaryAction"
        @secondary-action="closeStatusDialog"
      />
    </div>
  </app-page>
</template>

<script setup lang="ts">
import { toast } from 'vue3-toastify';
import 'vue3-toastify/dist/index.css';
import { listProjectGroupUsers } from '~/services/project-wizard-users';
import { normalizeProjectWizardAoiInput } from '~/services/project-wizard-aoi';
import {
  PROJECT_WIZARD_SMALL_TASK_AREA_THRESHOLD,
  PROJECT_WIZARD_TASK_AREA_MAXIMUM,
  PROJECT_WIZARD_TASK_AREA_MINIMUM,
  PROJECT_WIZARD_TASK_AREA_STEP,
} from '~/services/project-wizard-tasks';
import { tdeiUserClient, workspaceProjectsClient } from '~/services/index';
import { resolveHttpErrorMessage } from '~/services/http';
import {
  resolveProjectDescriptionHtml,
  resolveProjectInstructionsHtml,
  resolveProjectTaskProgress,
  resolveSelectedTaskAction
} from '~/util/project-detail';
import { resolveWorkspaceProjectTaskStatusLabel } from '~/util/task-status';
import { taskEditorRoute } from '~/util/osm';

import type {
  WorkspaceProjectAoiFeature,
  WorkspaceProjectContributor,
  WorkspaceProjectDetailSupplemental,
  WorkspaceProjectDetailTab,
  WorkspaceProjectTaskListItem,
} from '~/types/projects';
import type { RapidEditor } from '~/util/osm';
import type {
  ProjectWizardAreaFeature,
  ProjectWizardGeneratedTaskFeature,
  ProjectWizardGeneratedTaskFeatureCollection,
  ProjectWizardTaskPreviewFeatureCollection,
  ProjectWizardTaskSaveSummary,
  ProjectWizardWorkspaceUser,
} from '~/types/project-wizard';

interface ProjectDetailTabOption {
  id: WorkspaceProjectDetailTab;
  label: string;
}

const { create } = useModal();
const route = useRoute();
const workspaceId = Number(route.params.id);
const projectId = String(route.params.projectId);
const projectsRoute = `/workspace/${workspaceId}/projects`;

const BASE_TABS: ProjectDetailTabOption[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'contributions', label: 'Contributions' },
];

const workspace = await loadWorkspace(workspaceId);
// The workspace API already reports a project-group POC as a lead, so a failed lookup changes
// no one's access and needs no warning.
const myTdeiRoles = await tdeiUserClient.getMyRolesForProjectGroupById(
  workspace.tdeiProjectGroupId,
).catch(() => []);
const {
  canEditProjectMetadata,
  canManageProjectLifecycle,
} = useWorkspaceProjectPermissions(
  () => workspace.role,
  myTdeiRoles,
);
const project = ref(await loadProject(workspaceId, projectId));
const projectMapRef = useTemplateRef<{
  focusSmallTask: (task: ProjectWizardGeneratedTaskFeature) => void;
}>('projectMapRef');
const projectAoi = ref(await loadProjectAoi());
const projectTasks = ref<WorkspaceProjectTaskListItem[] | null>(await loadProjectTasks());
// Set while the contributor list has never loaded, so the tabs say so rather than show nobody.
const projectContributorsLoadFailed = ref(false);
const projectContributors = ref<WorkspaceProjectContributor[]>(await loadProjectContributors());
const projectGroupUsers = ref<ProjectWizardWorkspaceUser[]>([]);
const EMPTY_PROJECT_TASKS: WorkspaceProjectTaskListItem[] = [];

// Resolve the user's effective project role (a workspace lead or project-group POC always leads).
// This is awaited so the tabs and action guards are correct on first render.
const currentUserIdForRole = workspaceProjectsClient.auth.subject || null;
const {
  effectiveRole,
  canValidate,
  canMap,
  canManageContributors,
  promise: rolePromise,
  roleLoadError,
} = useProjectRole(
  workspaceId,
  projectId,
  currentUserIdForRole,
  workspace.role,
  myTdeiRoles
);
await rolePromise;
// The page then works from the user's workspace role (useProjectRole), so the alert claims no
// actions are unavailable.
const permissionLoadError = computed(() => roleLoadError.value !== null);

/**
 * Project roles can be managed by workspace leads, project-group POCs or project leads.
 * All other tabs are always visible.
 */
const tabs = computed<ProjectDetailTabOption[]>(() => [
  ...BASE_TABS,
  ...(canManageContributors.value ? [{ id: 'contributors' as WorkspaceProjectDetailTab, label: 'Contributors' }] : []),
]);

// The detail API does not expose separate rich-text fields for overview content yet,
// so the page derives its renderable sections from the real project payload.
const supplemental = computed<WorkspaceProjectDetailSupplemental>(() => ({
  descriptionHtml: resolveProjectDescriptionHtml(project.value.description),
  instructionsHtml: resolveProjectInstructionsHtml(project.value.instructions),
  tasks: projectTasks.value ?? [],
  contributors: projectContributors.value,
  contributionMetrics: [],
}));

const displayedTasks = computed(() =>
  projectTasks.value ?? [],
);
// The task list failed to load (an empty project's list is [], not null).
const tasksLoadFailed = computed(() => projectTasks.value === null);

const mapAoi = computed<ProjectWizardAreaFeature | null>(() => {
  if (!projectAoi.value) {
    return null;
  }

  try {
    return normalizeProjectWizardAoiInput(projectAoi.value).feature;
  }
  catch {
    return null;
  }
});

const {
  canGenerateTasks,
  canSaveTasks,
  currentTaskAreaSquareKilometers,
  generateTasks,
  generatedTaskGridForDisplay,
  generatedTaskSummary,
  generatingTasks,
  keptSmallTaskCount,
  keptSmallTaskIndexes,
  resetTasking,
  saveTasks,
  savedTaskGrid,
  savedTaskSummary,
  savingTasks,
  setSmallTaskKept,
  smallTaskCount,
  smallTasks,
  taskCountToSave,
  taskPreviewGrid,
  taskPreviewSummary,
  updateTaskAreaSquareKilometers,
} = useProjectTasking({
  aoi: mapAoi,
  projectId: computed(() => String(project.value.id)),
  workspaceId,
});

const activeSmallTaskIndex = ref<number | null>(null);
const activeSmallTaskKept = computed(() =>
  activeSmallTaskIndex.value !== null
  && keptSmallTaskIndexes.value.has(activeSmallTaskIndex.value),
);

const activeTab = computed<WorkspaceProjectDetailTab>(() => {
  const requestedTab = route.query.tab;

  if (typeof requestedTab === 'string' && tabs.value.some(tab => tab.id === requestedTab)) {
    return requestedTab as WorkspaceProjectDetailTab;
  }

  return 'overview';
});

// Task generation is only shown for projects that do not yet have persisted tasks, and only to
// workspace leads and POCs, the only users the API lets generate and save them. Just-saved tasks
// stay on the panel ("Tasks saved") until the reloaded task list has them, even if that reload fails.
const showTaskSetup = computed(() =>
  activeTab.value === 'tasks'
  && canManageProjectLifecycle.value
  && Array.isArray(projectTasks.value)
  && projectTasks.value.length === 0
  && (project.value.taskCount === 0 || savedTaskSummary.value !== null)
);

const displayedTaskGrid = computed<
  ProjectWizardGeneratedTaskFeatureCollection | ProjectWizardTaskPreviewFeatureCollection | null
>(() => {
  // In setup mode, prefer the latest generated or saved preview so the map updates immediately
  // before the follow-up project refresh completes.
  if (showTaskSetup.value) {
    return savedTaskGrid.value
      ?? generatedTaskGridForDisplay.value
      ?? taskPreviewGrid.value;
  }

  // Saved tasks are drawn as tasks alone: a grid of them would tint their status colours.
  return null;
});

const totalTaskCount = computed(() =>
  Math.max(project.value.taskCount, displayedTasks.value.length),
);
// Lock ownership depends on the authenticated tasking user, so the page resolves it once and
// passes only simple booleans/IDs down to child components.
const currentUserId = computed(() => workspaceProjectsClient.auth.subject || null);
const addingContributor = ref(false);
const isActivatingProject = ref(false);
const projectGroupUserSearchQuery = ref('');
// The search text projectGroupUsers answers ('' for the unfiltered list), or null while none
// has loaded.
const projectGroupUsersSearchText = ref<string | null>(null);
const projectGroupUsersLoading = ref(false);
// The contributors whose role change or removal is saving, each listed until their own change
// ends, so one change ending doesn't free another person's row while theirs still saves.
const mutatingContributorIds = ref<string[]>([]);
// The new role of each contributor whose role change is still saving. A list reloaded meanwhile,
// after someone else's change, may still have their old role, so the new one shows over it until
// their change ends.
const pendingContributorRoles = new Map<string, WorkspaceProjectContributor['role']>();
const mutatingTaskNumber = ref<number | null>(null);
const selectedTaskId = ref<string | null>(null);
const selectedTask = computed(() =>
  displayedTasks.value.find(task => task.id === selectedTaskId.value) ?? null,
);
const projectRequiresActivation = computed(() => project.value.status === 'draft');
const selectedTaskStatusLabel = computed(() =>
  selectedTask.value
    ? resolveWorkspaceProjectTaskStatusLabel(selectedTask.value, effectiveRole.value)
    : '',
);
const showSelectedTaskBar = computed(() =>
  !showTaskSetup.value
  && Boolean(selectedTask.value),
);
const selectedTaskAction = computed(() =>
  selectedTask.value
    ? resolveSelectedTaskAction(selectedTask.value, {
        canMap: canMap.value,
        canValidate: canValidate.value,
        currentUserId: currentUserId.value,
        mutatingTaskNumber: mutatingTaskNumber.value,
        projectIsDraft: projectRequiresActivation.value
      })
    : null
);
const showActivateProjectButton = computed(() =>
  projectRequiresActivation.value && canManageProjectLifecycle.value,
);
const showProjectEditButton = computed(() => canEditProjectMetadata.value);

let projectGroupUserSearchDebounce: ReturnType<typeof setTimeout> | undefined;
let projectGroupUserSearchRequestId = 0;

// Null until the task list loads, so a failed load claims no completed count.
const taskProgress = computed(() =>
  resolveProjectTaskProgress(projectTasks.value, project.value.taskCount, project.value.percentCompleted)
);

const createdDate = computed(() =>
  project.value.createdAt.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }),
);

watch(displayedTasks, (tasks) => {
  if (!selectedTaskId.value) {
    return;
  }

  if (!tasks.some(task => task.id === selectedTaskId.value)) {
    selectedTaskId.value = null;
  }
}, { deep: true });

const breadcrumbProjectName = computed(() =>
  project.value.name.length > 24 ? `${project.value.name.slice(0, 24)}...` : project.value.name,
);

useHead({
  title: computed(() => `${project.value.name} | Projects`),
});

function buildTabRoute(tab: WorkspaceProjectDetailTab) {
  return {
    path: `/workspace/${workspaceId}/projects/${projectId}`,
    query: { tab },
  };
}

type StatusDialogState = {
  message: string;
  primaryActionLabel: string;
  primaryActionType: 'dismiss' | 'retry-generate' | 'retry-save';
  title: string;
  variant: 'error' | 'success';
};

const statusDialog = ref<StatusDialogState | null>(null);

onMounted(() => {
  void hydrateProjectDataFromApi();
});

async function handleGenerateTasks() {
  try {
    selectedTaskId.value = null;
    const generatedSummary = await generateTasks();

    if (generatedSummary) {
      activeSmallTaskIndex.value = null;
    }
  }
  catch (error) {
    await openTaskGenerationErrorDialog(error);
  }
}

function handleResetTasking() {
  activeSmallTaskIndex.value = null;
  resetTasking();
}

function handleReviewSmallTask(index: number) {
  if (generatingTasks.value) {
    return;
  }

  const task = smallTasks.value[index];

  if (!task) {
    return;
  }

  activeSmallTaskIndex.value = index;
  projectMapRef.value?.focusSmallTask(task);
}

async function handleSetSmallTaskKept(index: number, kept: boolean) {
  setSmallTaskKept(index, kept);
  await nextTick();

  const task = smallTasks.value[index];
  if (task) {
    projectMapRef.value?.focusSmallTask(task);
  }
}

async function handleSaveTasks() {
  try {
    const result = await saveTasks();

    if (!result) {
      return;
    }

    // Keep the project summary in sync while the paginated task-list request reloads all tasks.
    // The panel keeps showing the saved grid until the reloaded list has the tasks (showTaskSetup).
    project.value.taskCount = result.taskCount;
    await hydrateProjectDataFromApi();
    openTaskSaveSuccessDialog(result);
  }
  catch (error) {
    await openTaskSaveErrorDialog(error);
  }
}

function closeStatusDialog() {
  statusDialog.value = null;
}

function selectTask(taskId: string) {
  selectedTaskId.value = taskId;
}

function clearSelectedTask() {
  selectedTaskId.value = null;
}

async function openProjectEditPage() {
  if (!canEditProjectMetadata.value) {
    return;
  }

  await navigateTo({
    path: `/workspace/${workspaceId}/projects/${projectId}/edit`,
  });
}

async function handleStatusDialogPrimaryAction() {
  const dialog = statusDialog.value;
  closeStatusDialog();

  if (!dialog) {
    return;
  }

  if (dialog.primaryActionType === 'retry-generate') {
    await handleGenerateTasks();
    return;
  }

  if (dialog.primaryActionType === 'retry-save') {
    await handleSaveTasks();
  }
}

async function handleSelectedTaskAction(editor: RapidEditor) {
  const taskToOpen = selectedTask.value;

  // A disabled action covers a task someone else holds and one the user can't validate.
  if (!taskToOpen || !selectedTaskAction.value || selectedTaskAction.value.disabled) {
    return;
  }

  if (!taskToOpen.locked) {
    const didLockTask = await lockTask(taskToOpen.taskNumber);

    if (!didLockTask) {
      return;
    }
  }

  await navigateTo(taskEditorRoute(workspaceId, projectId, taskToOpen.taskNumber, workspace.type, editor));
}

async function handleActivateProject() {
  if (!canManageProjectLifecycle.value) {
    return;
  }

  try {
    isActivatingProject.value = true;

    // The activate call answers with the activated project. Re-reading it instead would report an
    // activation that succeeded as failed whenever the re-read failed.
    project.value = await workspaceProjectsClient.activateWorkspaceProject(workspaceId, projectId);
  }
  catch (error) {
    openTaskLockErrorDialog(await resolveTaskMutationErrorMessage(
      error,
      'Project could not be activated. Please try again.',
    ), 'Activation failed');
  }
  finally {
    isActivatingProject.value = false;
  }
}

async function loadProjectAoi(): Promise<WorkspaceProjectAoiFeature | null> {
  try {
    return await workspaceProjectsClient.getWorkspaceProjectAoi(workspaceId, projectId);
  }
  catch {
    return null;
  }
}

async function loadProjectTasks(): Promise<WorkspaceProjectTaskListItem[] | null> {
  try {
    return await workspaceProjectsClient.getWorkspaceProjectTasks(workspaceId, projectId);
  }
  catch {
    return null;
  }
}

async function loadProjectContributors(): Promise<WorkspaceProjectContributor[]> {
  try {
    return await workspaceProjectsClient.getWorkspaceProjectRoles(workspaceId, projectId);
  }
  catch {
    projectContributorsLoadFailed.value = true;
    return [];
  }
}

async function refreshProjectTasksOnly() {
  const latestTasks = await workspaceProjectsClient.getWorkspaceProjectTasks(workspaceId, projectId);
  projectTasks.value = latestTasks;
}

async function loadProjectGroupUsers(searchText: string = '') {
  const requestId = ++projectGroupUserSearchRequestId;
  projectGroupUsersLoading.value = true;

  try {
    const users = await listProjectGroupUsers(
      workspace.tdeiProjectGroupId,
      'contributor',
      searchText,
    );

    if (requestId !== projectGroupUserSearchRequestId) {
      return;
    }

    projectGroupUsers.value = users;
    projectGroupUsersSearchText.value = searchText;
  }
  catch (error) {
    const message = await resolveHttpErrorMessage(error, 'Failed to load workspace users');

    // Only the latest search reports, and only while the dialog is open: closing it drops
    // its searches (handleCloseAddContributorDialog).
    if (requestId === projectGroupUserSearchRequestId) {
      toast.error(message);
    }
  }
  finally {
    if (requestId === projectGroupUserSearchRequestId) {
      projectGroupUsersLoading.value = false;
    }
  }
}

function handleOpenAddContributorDialog() {
  if (!canManageContributors.value) {
    return;
  }

  // The dialog opens with an empty search, so it lists the unfiltered users: loaded the first
  // time, and again if that failed or a search has since replaced them.
  if (projectGroupUsersSearchText.value === '' || projectGroupUsersLoading.value) {
    return;
  }

  // Users found by a search don't match the empty search box, even if the reload fails.
  projectGroupUsers.value = [];
  void loadProjectGroupUsers('');
}

// Closing the dialog sends no search, and drops one still waiting to go out or loading, so
// nothing runs, or reports an error, behind the closed dialog.
function handleCloseAddContributorDialog() {
  if (projectGroupUserSearchDebounce) {
    clearTimeout(projectGroupUserSearchDebounce);
    projectGroupUserSearchDebounce = undefined;
  }

  projectGroupUserSearchRequestId += 1;
  projectGroupUsersLoading.value = false;
  projectGroupUserSearchQuery.value = '';
}

function handleSearchAvailableUsers(value: string) {
  if (!canManageContributors.value) {
    return;
  }

  projectGroupUserSearchQuery.value = value;

  if (projectGroupUserSearchDebounce) {
    clearTimeout(projectGroupUserSearchDebounce);
  }

  projectGroupUserSearchDebounce = setTimeout(() => {
    void loadProjectGroupUsers(projectGroupUserSearchQuery.value);
  }, 250);
}

const contributorsTabRef = useTemplateRef<{
  closeAddContributorDialog: () => void;
}>('contributorsTabRef');

async function handleAddContributor(payload: {
  role: WorkspaceProjectContributor['role'];
  userId: string;
}) {
  // A project has one lead, established when the project is created. The add-contributor
  // workflow may grant tasking roles but must never create another project lead.
  if (!canManageContributors.value || payload.role === 'lead') {
    return;
  }

  if (projectContributors.value.some(contributor => contributor.id === payload.userId)) {
    return;
  }

  // The dialog only adds someone it lists, so take their name now, before a search can
  // change the list.
  const addedUser = projectGroupUsers.value.find(user => user.authUid === payload.userId);
  addingContributor.value = true;

  try {
    await workspaceProjectsClient.addWorkspaceProjectRole(workspaceId, projectId, payload);
  }
  catch (error) {
    // The dialog stays open with the person and role still chosen, for another try.
    toast.error(await resolveHttpErrorMessage(error, 'Failed to add contributor'));
    addingContributor.value = false;
    return;
  }

  // The add is saved, so list them now, as the Edit Project page does: if the reload below
  // fails, they still show (and the dialog marks them "Already added") instead of going missing.
  if (!projectContributors.value.some(contributor => contributor.id === payload.userId)) {
    projectContributors.value = [
      ...projectContributors.value,
      {
        id: payload.userId,
        name: addedUser?.displayName ?? payload.userId,
        role: payload.role,
        updatedAt: new Date()
      }
    ];
  }

  // The dialog closes even if the list can't be reloaded: trying the add again would only be
  // refused as a duplicate.
  try {
    showReloadedContributors(await workspaceProjectsClient.getWorkspaceProjectRoles(workspaceId, projectId));
  }
  catch {
    toast.warning('Contributor added, but the list could not be refreshed.');
  }

  contributorsTabRef.value?.closeAddContributorDialog();
  addingContributor.value = false;
}

// Shows a contributor list reloaded from the API, with any role still being saved in place of the
// one it lists.
function showReloadedContributors(contributors: WorkspaceProjectContributor[]) {
  projectContributors.value = contributors.map((contributor) => {
    const pendingRole = pendingContributorRoles.get(contributor.id);
    return pendingRole === undefined ? contributor : { ...contributor, role: pendingRole };
  });
}

function setContributorMutating(contributorId: string, mutating: boolean) {
  const others = mutatingContributorIds.value.filter(id => id !== contributorId);
  mutatingContributorIds.value = mutating ? [...others, contributorId] : others;
}

async function confirmRemoveContributor(contributor: WorkspaceProjectContributor) {
  if (!canManageContributors.value || contributor.role === 'lead') {
    return;
  }

  const value = await create({
    title: 'Remove Contributor',
    body: `Remove ${contributor.name} from this project?`,
    okTitle: 'Remove',
    okVariant: 'danger',
    cancelTitle: 'Cancel',
    cancelClass: 'btn-link',
    cancelVariant: null,
  }).show();

  if (!value?.ok) {
    return;
  }

  setContributorMutating(contributor.id, true);

  try {
    await workspaceProjectsClient.deleteWorkspaceProjectRole(workspaceId, projectId, contributor.id);
    projectContributors.value = projectContributors.value.filter(
      item => item.id !== contributor.id,
    );
  }
  catch (error) {
    toast.error(await resolveHttpErrorMessage(error, 'Failed to remove contributor'));
  }
  finally {
    setContributorMutating(contributor.id, false);
  }
}

async function handleUpdateContributorRole(payload: {
  contributorId: string;
  role: WorkspaceProjectContributor['role'];
}) {
  if (!canManageContributors.value) {
    return;
  }

  const existingContributor = projectContributors.value.find(
    contributor => contributor.id === payload.contributorId,
  );

  if (
    !existingContributor
    || existingContributor.role === 'lead'
    || payload.role === 'lead'
    || existingContributor.role === payload.role
  ) {
    return;
  }

  const previousRole = existingContributor.role;
  const previousUpdatedAt = existingContributor.updatedAt;

  projectContributors.value = projectContributors.value.map((contributor) => {
    if (contributor.id !== payload.contributorId) {
      return contributor;
    }

    return {
      ...contributor,
      role: payload.role,
      updatedAt: new Date(),
    };
  });

  pendingContributorRoles.set(payload.contributorId, payload.role);
  setContributorMutating(payload.contributorId, true);

  try {
    await workspaceProjectsClient.updateWorkspaceProjectRole(
      workspaceId,
      projectId,
      payload.contributorId,
      payload.role,
    );
  }
  catch (error) {
    // Put back only this person's role: changes to others saved meanwhile stay.
    pendingContributorRoles.delete(payload.contributorId);
    projectContributors.value = projectContributors.value.map((contributor) => {
      if (contributor.id !== payload.contributorId) {
        return contributor;
      }

      return {
        ...contributor,
        role: previousRole,
        updatedAt: previousUpdatedAt,
      };
    });
    setContributorMutating(payload.contributorId, false);

    toast.error(await resolveHttpErrorMessage(error, 'Failed to update contributor role'));
    return;
  }

  try {
    showReloadedContributors(await workspaceProjectsClient.getWorkspaceProjectRoles(workspaceId, projectId));
  }
  catch {
    // The API saved the new role, which the row already shows; only the list is stale.
    toast.warning('Role changed, but the contributor list could not be refreshed.');
  }
  finally {
    pendingContributorRoles.delete(payload.contributorId);
    setContributorMutating(payload.contributorId, false);
  }
}

onBeforeUnmount(() => {
  if (projectGroupUserSearchDebounce) {
    clearTimeout(projectGroupUserSearchDebounce);
  }
});

async function hydrateProjectDataFromApi() {
  // Refresh independent resources concurrently so one failure does not wipe out the rest.
  const [projectResult, aoiResult, tasksResult, contributorsResult] = await Promise.allSettled([
    workspaceProjectsClient.getWorkspaceProjectDetail(workspaceId, projectId),
    workspaceProjectsClient.getWorkspaceProjectAoi(workspaceId, projectId),
    workspaceProjectsClient.getWorkspaceProjectTasks(workspaceId, projectId),
    workspaceProjectsClient.getWorkspaceProjectRoles(workspaceId, projectId),
  ]);

  if (projectResult.status === 'fulfilled') {
    project.value = projectResult.value;
  }

  if (aoiResult.status === 'fulfilled') {
    projectAoi.value = aoiResult.value;
  }

  if (tasksResult.status === 'fulfilled') {
    projectTasks.value = tasksResult.value;
  }

  if (contributorsResult.status === 'fulfilled') {
    showReloadedContributors(contributorsResult.value);
    projectContributorsLoadFailed.value = false;
  }
}

async function lockTask(taskNumber: number) {
  try {
    mutatingTaskNumber.value = taskNumber;

    // The page leaves for the editor, which loads the task itself, so the list isn't reloaded
    // first: a failed reload would report a lock the API granted as failed.
    await workspaceProjectsClient.lockWorkspaceProjectTask(
      workspaceId,
      projectId,
      taskNumber,
    );
    return true;
  }
  catch (error) {
    openTaskLockErrorDialog(await resolveTaskMutationErrorMessage(
      error,
      'Task could not be locked. Please try again.',
    ));
    return false;
  }
  finally {
    mutatingTaskNumber.value = null;
  }
}

async function handleUnlockTask(taskNumber: number) {
  const task = displayedTasks.value.find(item => item.taskNumber === taskNumber);
  // The holder releases their own lock. A workspace lead or POC may force-release anyone's, once
  // they confirm whose lock it is.
  const force = Boolean(task?.lock) && task?.lock?.user_id !== currentUserId.value;

  if (force && !(canManageProjectLifecycle.value && await confirmForceUnlock(task!))) {
    return;
  }

  mutatingTaskNumber.value = taskNumber;

  try {
    await workspaceProjectsClient.unlockWorkspaceProjectTask(workspaceId, projectId, taskNumber, force);
  }
  catch (error) {
    mutatingTaskNumber.value = null;
    openTaskLockErrorDialog(await resolveTaskMutationErrorMessage(
      error,
      'Task could not be unlocked. Please try again.',
    ));
    return;
  }

  try {
    // Unlock does not currently return a full task payload, so re-fetch the canonical list.
    await refreshProjectTasksOnly();
  }
  catch {
    // The API released the lock; only the list is stale.
    toast.warning('Task unlocked, but the task list could not be refreshed. Refresh the page to see it.');
  }
  finally {
    mutatingTaskNumber.value = null;
  }
}

async function confirmForceUnlock(task: WorkspaceProjectTaskListItem) {
  const value = await create({
    title: 'Unlock Task',
    body: `${task.label} is locked by ${task.lock?.user_name}. Unlock it?`,
    okTitle: 'Unlock',
    okVariant: 'danger',
    cancelTitle: 'Cancel',
    cancelClass: 'btn-link',
    cancelVariant: null
  }).show();

  return Boolean(value?.ok);
}

function openTaskSaveSuccessDialog(result: ProjectWizardTaskSaveSummary) {
  statusDialog.value = {
    variant: 'success',
    title: 'Tasks saved',
    message: `${result.taskCount} tasks are now available for this project.`,
    primaryActionLabel: 'Continue',
    primaryActionType: 'dismiss',
  };
}

async function openTaskGenerationErrorDialog(error: unknown) {
  statusDialog.value = {
    variant: 'error',
    title: 'Generate failed',
    message: await resolveHttpErrorMessage(
      error,
      'Tasks could not be generated. Please try again.',
    ),
    primaryActionLabel: 'Try Again',
    primaryActionType: 'retry-generate',
  };
}

async function openTaskSaveErrorDialog(error: unknown) {
  statusDialog.value = {
    variant: 'error',
    title: 'Save failed',
    message: await resolveHttpErrorMessage(
      error,
      'Tasks could not be saved. Please try again.',
    ),
    primaryActionLabel: 'Try Again',
    primaryActionType: 'retry-save',
  };
}

function openTaskLockErrorDialog(message: string, title: string = 'Task update failed') {
  statusDialog.value = {
    variant: 'error',
    title,
    message,
    primaryActionLabel: 'Close',
    primaryActionType: 'dismiss',
  };
}

async function resolveTaskMutationErrorMessage(error: unknown, fallbackMessage: string) {
  return await resolveHttpErrorMessage(error, fallbackMessage);
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-page {
  display: flex;
  flex-direction: column;
  height: calc(100vh - #{$navbar-height});
  overflow: hidden;
  padding: 0px 0px;
}

.project-detail-layout {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.project-detail-shell {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 50%) minmax(0, 50%);
  height: 100%;
  min-height: 0;
  background: $surface-card;
  border: 1px solid rgba($text-navy, 0.12);
  border-radius: 0;
  overflow: hidden;
}

.project-detail-shell-with-footer {
  border-bottom: 0;
  border-radius: 1rem 1rem 0 0;
}

.project-detail-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  background: $surface-card;
  overflow-y: auto;
}

.project-detail-hero {
  padding: 2.2rem 2.5rem 2rem;
  background: linear-gradient(283deg, $hero-gradient-start 0%, $hero-gradient-end 100%);
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-detail-breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  margin-bottom: 1.25rem;
  color: $text-secondary;
  font-size: 0.875rem;
  font-weight: 500;
}

.project-detail-breadcrumbs a {
  color: inherit;
  text-decoration: none;
}

.project-detail-breadcrumbs a:hover {
  color: #495174;
}

.project-detail-title {
  max-width: 44rem;
  margin: 0;
  color: $text-navy;
  font-size: 1.625rem;
  font-weight: 600;
  line-height: 1.4;
}

.project-detail-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.project-detail-hero-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.75rem;
  flex-shrink: 0;
}

.project-detail-edit-button {
  width: 2.625rem;
  height: 2.625rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #4d158d;
  background: $primary-soft;
  border: 1px solid rgba(77, 21, 141, 0.28);
  border-radius: 0.5rem;
  box-shadow: 0 0.4rem 1rem rgba(77, 21, 141, 0.08);
}

.project-detail-edit-button:hover:not(:disabled),
.project-detail-edit-button:focus-visible:not(:disabled) {
  color: $primary-hover;
  background: rgba(255, 255, 255, 0.94);
  border-color: rgba(77, 21, 141, 0.42);
}

.project-detail-edit-button:disabled {
  opacity: 0.6;
}

.project-detail-activate-button {
  height: 2.625rem;
  padding: 0 0.9375rem;
  flex-shrink: 0;
  color: $white;
  font-size: 0.98rem;
  font-weight: 600;
  background: $primary;
  border: 1px solid $primary;
  border-radius: 0.5rem;
}

.project-detail-activate-button:hover:not(:disabled),
.project-detail-activate-button:focus-visible:not(:disabled) {
  color: $white;
  background: $primary-hover;
  border-color: $primary-hover;
}

.project-detail-activate-button:disabled {
  opacity: 0.62;
}

.project-detail-progress-copy {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 2.3rem;
  color: $text-secondary;
  font-size: 0.875rem;
  font-weight: 500;
}

.project-detail-progress-copy strong {
  color: $text-secondary;
  font-weight: 500;
}

.project-detail-progress-bar {
  height: 0.625rem;
  margin-top: 0.55rem;
  background: $surface-card;
  border: 1px solid $progress-border;
  border-radius: 1.25rem;
}

.project-detail-progress-bar .progress-bar {
  background: $progress-fill;
  border-radius: 999px;
}

.project-detail-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 1.55rem;
  padding: 1.35rem 2.5rem 0;
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-detail-tab-link {
  position: relative;
  padding-bottom: 1rem;
  color: $text-secondary;
  font-size: 1rem;
  text-decoration: none;
}

.project-detail-tab-link-active {
  color: $text-navy;
  font-weight: 700;
}

.project-detail-tab-link-active::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 0.22rem;
  background: $text-navy;
  border-radius: 999px;
}

.project-detail-tab-panel {
  padding: 2rem 2.5rem 2.5rem;
}

.project-detail-card,
.project-detail-copy-card {
  background: $surface-card;
}

.project-detail-summary-card {
  padding: 1.25rem;
  border: 1px solid $border-subtle;
  border-radius: 1rem;
  margin-bottom: 1.875rem;
}

.project-detail-summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px 0px;
}

.project-detail-summary-item {
  display: flex;
  min-width: 0;
}

.project-detail-summary-item > span {
  font-size: 1rem;
  font-weight: 600;
  color: $text-navy;
  min-width: 7.5rem;
}

.project-detail-summary-item strong {
  flex: 1;
  min-width: 0;
  color: $text-secondary;
  font-size: 1rem;
  font-weight: 400;
  overflow-wrap: anywhere;
}

.project-detail-copy-card {
  margin-top: 0;
}

.project-detail-copy-card h2 {
  margin-bottom: 0.75rem;
  color: $text-navy;
  font-size: 1rem;
  font-weight: 700;
  line-height: 1.2;
}

.project-detail-map-column {
  min-width: 0;
  height: 100%;
}

@include media-breakpoint-down(xl) {
  .project-detail-hero,
  .project-detail-tabs,
  .project-detail-tab-panel {
    padding-left: 1.75rem;
    padding-right: 1.75rem;
  }
}

@include media-breakpoint-down(lg) {
  .project-detail-page {
    height: auto;
    overflow: visible;
  }

  .project-detail-shell {
    grid-template-columns: 1fr;
    height: auto;
  }

  .project-detail-layout {
    display: block;
  }

  .project-detail-content {
    overflow: visible;
  }
}

@include media-breakpoint-down(md) {
  .project-detail-hero {
    padding-top: 1.6rem;
    padding-bottom: 1.5rem;
  }

  .project-detail-title-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .project-detail-hero-actions {
    width: 100%;
  }

  .project-detail-title {
    font-size: 1.5rem;
  }

  .project-detail-summary-grid {
    grid-template-columns: 1fr;
  }
}

@include media-breakpoint-down(sm) {
  .project-detail-hero,
  .project-detail-tabs,
  .project-detail-tab-panel {
    padding-left: 1rem;
    padding-right: 1rem;
  }

  .project-detail-tabs {
    gap: 1rem;
  }

  .project-detail-copy-card,
  .project-detail-summary-card {
    padding: 1rem;
  }
}
</style>
