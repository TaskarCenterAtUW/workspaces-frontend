// Test outline → generated in test/e2e/project-edit.spec.ts, except the load failures, in test/e2e/project-detail.spec.ts,
//                which opens this page from the project page (bullets for parts of this page are also in
//                components/project-wizard/RichTextEditor.vue and composables/useProjectEditMembers.ts)
// @test e2e: the breadcrumb reads "Workspaces > {workspace title} > {project name}" (a name over 24 characters cut to 24 + "...");
//            "Workspaces" leads to the workspace list (/dashboard), as on the project page, the workspace title to
//            /workspace/{id}/projects and the project name to the project page
// @test e2e: opened from the project page ("Edit project"), a failure to load the user's TDEI roles in the workspace's project group
//            shows the error page "Failed to load TDEI project group roles", and one to load the project's team members "Failed to
//            load project team members", never a blank page
// @test e2e: a user who may not edit the project (neither the workspace's lead nor a POC of its project group) who reaches this page
//            from within the app sees the error page "You can't edit this project", saying "Only workspace leads or project group
//            POCs can edit this project.", never a blank page

<template>
  <app-page
    fluid
    padding="sm"
    class="project-edit-page"
  >
    <section class="project-edit-shell">
      <header class="project-edit-header">
        <nav
          class="project-edit-breadcrumbs"
          aria-label="Breadcrumb"
        >
          <nuxt-link to="/dashboard">Workspaces</nuxt-link>
          <span aria-hidden="true">&gt;</span>
          <nuxt-link :to="projectsRoute">{{ workspace.title }}</nuxt-link>
          <span aria-hidden="true">&gt;</span>
          <nuxt-link :to="projectDetailRoute">{{ breadcrumbProjectName }}</nuxt-link>
        </nav>

        <h1 class="project-edit-title">
          Edit Project - {{ project.name }}
        </h1>
      </header>

      <div class="project-edit-body">
        <aside class="project-edit-sidebar">
          <nav
            class="project-edit-nav"
            aria-label="Edit project sections"
          >
            <button
              v-for="section in sections"
              :key="section.id"
              class="project-edit-nav-item"
              :class="{ 'project-edit-nav-item-active': activeSection === section.id }"
              :aria-pressed="activeSection === section.id"
              type="button"
              @click="openSection(section.id)"
            >
              {{ section.label }}
              <app-icon
                v-if="sectionHasError(section.id)"
                variant="error"
                size="16"
                no-margin
                class="project-edit-nav-item-error-icon"
                :aria-label="`${section.label} has an error`"
              />
            </button>
          </nav>

          <footer class="project-edit-sidebar-footer">
            <p
              v-if="imageryError"
              class="project-edit-save-warning"
              role="alert"
            >
              Imagery error is blocking save. Go to the Imagery tab to fix it.
            </p>
            <p
              v-if="descriptionError || instructionsError"
              class="project-edit-save-warning"
              role="alert"
            >
              {{ descriptionError ? 'Project description' : 'Instructions' }} is too long and is blocking save.
              Go to the {{ descriptionError ? 'Project details' : 'Instructions' }} tab to fix it.
            </p>

            <div class="project-edit-sidebar-footer-actions">
              <button
                class="btn btn-link project-edit-cancel"
                type="button"
                :disabled="saving || mutatingMemberIds.length > 0"
                @click="handleCancel"
              >
                Cancel
              </button>

              <button
                class="btn project-edit-save"
                type="button"
                :disabled="!canSave"
                @click="handleSave"
              >
                <app-spinner
                  v-if="saving"
                  size="sm"
                />
                <template v-else>
                  Save
                </template>
              </button>
            </div>
          </footer>
        </aside>

        <section
          class="project-edit-content"
          aria-live="polite"
        >
          <div class="project-edit-content-inner">
            <section
              v-if="activeSection === 'details'"
              class="project-edit-panel"
            >
              <div class="project-edit-field">
                <label
                  class="project-edit-label"
                  for="project-edit-name"
                >Project Name</label>
                <input
                  id="project-edit-name"
                  :value="form.name"
                  class="form-control project-edit-input-readonly"
                  type="text"
                  readonly
                >
                <p class="project-edit-help">
                  <app-icon
                    variant="info"
                    size="18"
                    no-margin
                  />
                  <span>Project name cannot be edited</span>
                </p>
              </div>

              <div
                class="project-edit-divider"
                aria-hidden="true"
              />

              <div class="project-edit-field">
                <label
                  class="project-edit-label"
                  for="project-edit-description"
                >Project Description</label>
                <textarea
                  id="project-edit-description"
                  v-model="form.description"
                  class="form-control project-edit-textarea"
                  :class="{ 'is-invalid': descriptionError }"
                  :aria-describedby="descriptionError ? 'project-edit-description-error' : undefined"
                  :aria-invalid="Boolean(descriptionError)"
                  rows="11"
                />
                <p
                  v-if="descriptionError"
                  id="project-edit-description-error"
                  class="project-edit-field-error"
                  role="alert"
                >
                  {{ descriptionError }}
                </p>
              </div>
            </section>

            <section
              v-else-if="activeSection === 'instructions'"
              class="project-edit-panel"
            >
              <header class="project-edit-panel-header">
                <h2>Detailed Task Instructions</h2>
              </header>

              <client-only fallback-tag="div">
                <project-wizard-rich-text-editor
                  v-model="form.instructions"
                  aria-label="Detailed Task Instructions"
                />
              </client-only>
              <p
                v-if="instructionsError"
                class="project-edit-field-error"
                role="alert"
              >
                {{ instructionsError }}
              </p>
            </section>

            <section
              v-else-if="activeSection === 'imagery'"
              class="project-edit-panel"
            >
              <header class="project-edit-panel-header">
                <h2>Imagery JSON Definition</h2>
              </header>

              <div class="project-edit-field">
                <textarea
                  id="project-edit-custom-imagery"
                  v-model="form.customImagery"
                  class="form-control project-edit-textarea project-edit-json-textarea"
                  :class="{ 'is-invalid': imageryError }"
                  rows="26"
                  placeholder="Paste a custom imagery object or array. The first array entry will be used."
                  :aria-describedby="imageryError ? 'project-edit-custom-imagery-error' : undefined"
                  :aria-invalid="Boolean(imageryError)"
                />
                <p
                  v-if="imageryError"
                  id="project-edit-custom-imagery-error"
                  class="project-edit-field-error"
                  role="alert"
                >
                  {{ imageryError }}
                </p>
                <p
                  v-else-if="imageryValidating"
                  class="project-edit-field-help"
                  aria-live="polite"
                >
                  Validating custom imagery...
                </p>
              </div>
            </section>

            <section
              v-else-if="activeSection === 'team'"
              class="project-edit-panel"
            >
              <header class="project-edit-panel-header">
                <h2>Team Members &amp; Assign Roles</h2>
              </header>

              <div class="project-edit-search-shell">
                <label
                  class="visually-hidden"
                  for="project-edit-member-search"
                >Search users</label>
                <input
                  id="project-edit-member-search"
                  v-model.trim="memberSearchQuery"
                  class="form-control project-edit-search-input"
                  type="search"
                  placeholder="Search Users"
                >
                <app-icon
                  variant="search"
                  size="24"
                  no-margin
                />
              </div>

              <div
                v-if="memberSearchLoading || (memberSearchQuery.length > 0 && !memberSearchFailed)"
                class="project-edit-search-results"
              >
                <div
                  v-if="memberSearchLoading"
                  class="project-edit-search-status"
                >
                  <app-spinner size="sm" />
                  <span>Searching users...</span>
                </div>

                <template v-else>
                  <article
                    v-for="user in memberSearchResults"
                    :key="user.authUid"
                    class="project-edit-search-result"
                  >
                    <div class="project-edit-member-person">
                      <span class="project-edit-avatar">
                        {{ getInitial(user.displayName) }}
                      </span>

                      <span class="project-edit-member-copy">
                        <strong>{{ user.displayName }}</strong>
                        <span>{{ user.email }}</span>
                      </span>
                    </div>

                    <div class="project-edit-search-result-actions">
                      <app-select
                        :id="`project-edit-search-role-${user.authUid}`"
                        :model-value="getSearchResultRole(user.authUid)"
                        :options="memberRoleOptions"
                        :aria-label="`Select role for ${user.displayName}`"
                        :disabled="mutatingMemberIds.includes(user.authUid)"
                        @update:model-value="updateSearchResultRole(user.authUid, $event)"
                      />

                      <button
                        class="btn project-edit-search-add"
                        type="button"
                        :disabled="mutatingMemberIds.includes(user.authUid)"
                        @click="addMember(user)"
                      >
                        <app-spinner
                          v-if="mutatingMemberIds.includes(user.authUid)"
                          size="sm"
                        />
                        <template v-else>
                          Add
                        </template>
                      </button>
                    </div>
                  </article>

                  <p
                    v-if="memberSearchResults.length === 0"
                    class="project-edit-search-status"
                  >
                    No users match your search.
                  </p>
                </template>
              </div>

              <div class="project-edit-members-list">
                <article
                  v-for="member in editableMembers"
                  :key="member.id"
                  class="project-edit-member-item"
                >
                  <div class="project-edit-member-person">
                    <span class="project-edit-avatar">
                      {{ getInitial(member.name) }}
                    </span>

                    <div class="project-edit-member-copy">
                      <strong>{{ member.name }}</strong>
                      <span>{{ member.email || member.id }}</span>
                    </div>
                  </div>

                  <div class="project-edit-member-actions">
                    <span
                      v-if="member.role === 'lead'"
                      class="project-edit-member-role-readonly"
                    >
                      Lead
                    </span>
                    <app-select
                      v-else
                      :id="`project-edit-member-role-${member.id}`"
                      :model-value="member.role"
                      :options="memberRoleOptions"
                      :aria-label="`Change role for ${member.name}`"
                      :disabled="mutatingMemberIds.includes(member.id)"
                      @update:model-value="updateMemberRole(member, $event)"
                    />

                    <button
                      class="btn project-edit-member-remove"
                      type="button"
                      :disabled="isMemberRemovalLocked(member) || mutatingMemberIds.includes(member.id)"
                      :aria-label="`Remove ${member.name}`"
                      @click="removeMember(member)"
                    >
                      <app-spinner
                        v-if="mutatingMemberIds.includes(member.id)"
                        size="sm"
                      />
                      <app-icon
                        v-else
                        variant="delete"
                        size="18"
                        no-margin
                      />
                    </button>
                  </div>
                </article>

                <p
                  v-if="editableMembers.length === 0"
                  class="project-edit-empty"
                >
                  No members are assigned to this project yet.
                </p>
              </div>
            </section>

            <section
              v-else-if="activeSection === 'configuration'"
              class="project-edit-panel"
            >
              <div class="project-edit-settings-row">
                <div class="project-edit-settings-copy">
                  <h2>Lock Timeout</h2>
                  <p>Unlock tasks after the specified number of hours pass.</p>
                </div>

                <div class="project-edit-timeout-control">
                  <label
                    class="visually-hidden"
                    for="project-edit-lock-timeout"
                  >Lock timeout in hours</label>
                  <select
                    id="project-edit-lock-timeout"
                    v-model.number="form.lockTimeoutHours"
                    class="form-select"
                    :disabled="configurationLocked"
                  >
                    <option
                      v-for="hourOption in hourOptions"
                      :key="hourOption"
                      :value="hourOption"
                    >
                      {{ String(hourOption).padStart(2, '0') }}
                    </option>
                  </select>
                  <span>hours</span>
                </div>
              </div>

              <div
                class="project-edit-divider"
                aria-hidden="true"
              />

              <div class="project-edit-settings-row">
                <div class="project-edit-settings-copy">
                  <h2>Review Required</h2>
                  <p>Enable to require a review before completion.</p>
                </div>

                <label class="project-edit-switch">
                  <input
                    v-model="form.reviewRequired"
                    class="project-edit-switch-input"
                    type="checkbox"
                    :disabled="configurationLocked"
                  >
                  <span class="project-edit-switch-track" />
                  <span class="visually-hidden">Toggle review requirement</span>
                </label>
              </div>

              <article
                v-if="configurationLocked"
                class="project-edit-message-card project-edit-message-card-warning"
              >
                <div class="project-edit-message-icon">
                  <app-icon
                    variant="gpp_bad"
                    size="20"
                    no-margin
                  />
                </div>

                <div class="project-edit-message-copy">
                  <strong>Settings cannot be changed</strong>
                  <p>These settings are currently locked and cannot be modified.</p>
                </div>
              </article>
            </section>

            <section
              v-else
              class="project-edit-panel"
            >
              <article
                v-for="action in actionCards"
                :key="action.id"
                class="project-edit-action-block"
              >
                <div class="project-edit-action-copy">
                  <h2>{{ action.title }}</h2>
                  <p>{{ action.description }}</p>
                </div>

                <button
                  class="btn project-edit-action-button"
                  :class="action.buttonClass"
                  type="button"
                  @click="openActionDialog(action)"
                >
                  <app-icon
                    v-if="action.icon"
                    :variant="action.icon"
                    size="18"
                    no-margin
                  />
                  {{ action.label }}
                </button>

                <article class="project-edit-message-card project-edit-message-card-muted">
                  <div class="project-edit-message-icon">
                    <app-icon
                      variant="info"
                      size="20"
                      no-margin
                    />
                  </div>

                  <div class="project-edit-message-copy">
                    <strong>What this action will do?</strong>
                    <p>{{ action.helpText }}</p>
                  </div>
                </article>
              </article>
            </section>

            <p
              v-if="pageErrorMessage"
              class="project-edit-page-error"
              role="alert"
            >
              {{ pageErrorMessage }}
            </p>
          </div>
        </section>
      </div>
    </section>

    <app-confirmation-dialog
      :visible="Boolean(actionDialog)"
      :title="actionDialog?.title ?? ''"
      :message="actionDialog?.message ?? ''"
      :primary-action-label="actionDialog?.primaryActionLabel ?? ''"
      :primary-variant="actionDialog?.primaryVariant ?? 'primary'"
      :busy="actionDialogBusy"
      @close="closeActionDialog"
      @primary-action="handleActionDialogPrimaryAction"
      @secondary-action="closeActionDialog"
    />
  </app-page>
</template>

<script setup lang="ts">
import { toast } from 'vue3-toastify';
import 'vue3-toastify/dist/index.css';
import { useProjectEditActions } from '~/composables/useProjectEditActions';
import { useProjectEditMembers } from '~/composables/useProjectEditMembers';
import { workspaceProjectsClient } from '~/services/index';
import { resolveHttpErrorMessage } from '~/services/http';
import { projectTextLengthError } from '~/util/project-text';
import { validateProjectCustomImagery } from '~/services/project-custom-imagery';

import type {
  WorkspaceProjectContributor,
  WorkspaceProjectDetail,
} from '~/types/projects';

type ProjectEditSectionId
  = | 'details'
    | 'instructions'
    | 'imagery'
    | 'team'
    | 'configuration'
    | 'actions';

interface ProjectEditSection {
  id: ProjectEditSectionId;
  label: string;
}

const { create } = useModal();
const route = useRoute();
const workspaceId = Number(route.params.id);
const projectId = String(route.params.projectId);
const projectsRoute = `/workspace/${workspaceId}/projects`;
const projectDetailRoute = `/workspace/${workspaceId}/projects/${projectId}`;
const editRoute = `${projectDetailRoute}/edit`;
const {
  actionCards,
  actionDialog,
  actionDialogBusy,
  closeActionDialog,
  handleActionDialogPrimaryAction,
  openActionDialog,
} = useProjectEditActions({
  projectDetailRoute,
  projectId,
  projectsRoute,
  workspaceId,
});
const IMAGERY_VALIDATION_DEBOUNCE_MS = 300;
const imagerySchemaUrl = import.meta.env.VITE_IMAGERY_SCHEMA;

const BASE_SECTIONS: ProjectEditSection[] = [
  { id: 'details', label: 'Project details' },
  { id: 'instructions', label: 'Instructions' },
  { id: 'imagery', label: 'Imagery' },
  { id: 'team', label: 'Team Members' },
  { id: 'configuration', label: 'Configuration' },
  { id: 'actions', label: 'Actions' },
];

const hourOptions = Array.from({ length: 24 }, (_, index) => index + 1);
const workspace = await loadWorkspace(workspaceId);
// Throws a fatal "Failed to load TDEI project group roles".
const myTdeiRoles = await loadMyTdeiRoles(workspace.tdeiProjectGroupId);
const { canEditProjectMetadata } = useWorkspaceProjectPermissions(
  () => workspace.role,
  myTdeiRoles
);

// Fatal, or Nuxt shows it only on the app's first load: from the project page the page stays blank.
if (!canEditProjectMetadata.value) {
  throw createError({
    status: 403,
    statusText: 'You can\'t edit this project',
    message: 'Only workspace leads or project group POCs can edit this project.',
    fatal: true
  });
}

const project = ref(await loadProject(workspaceId, projectId));
const currentUserIdForRole = workspaceProjectsClient.auth.subject || null;
const {
  canManageContributors,
  promise: rolePromise,
} = useProjectRole(
  workspaceId,
  projectId,
  currentUserIdForRole,
  workspace.role,
  myTdeiRoles
);
await rolePromise;

const sections = computed(() =>
  BASE_SECTIONS.filter(section =>
    section.id !== 'team' || canManageContributors.value
  )
);

const initialCustomImageryJson = formatCustomImagery(project.value.customImagery);
const initialProjectContributors = await loadProjectContributors();
const saving = ref(false);
const pageErrorMessage = ref('');
const imageryError = ref<string | null>(null);
const imagerySchema = ref<object>();
const imageryValidating = ref(false);
const imageryValidationDebounce = ref<ReturnType<typeof setTimeout> | null>(null);
const imageryValidationRequestId = ref(0);
let allowNextRouteLeave = false;
const {
  addMember,
  editableMembers,
  getSearchResultRole,
  isMemberRemovalLocked,
  leadMemberCount,
  memberRoleOptions,
  memberSearchFailed,
  memberSearchLoading,
  memberSearchQuery,
  memberSearchResults,
  mutatingMemberIds,
  removeMember,
  updateMemberRole,
  updateSearchResultRole,
} = useProjectEditMembers({
  initialContributors: initialProjectContributors,
  projectGroupId: workspace.tdeiProjectGroupId,
  projectId,
  workspaceId,
});
const form = reactive({
  customImagery: initialCustomImageryJson,
  description: resolveInitialProjectDescription(),
  instructions: project.value.instructions,
  lockTimeoutHours: project.value.lockTimeoutHours,
  name: project.value.name,
  reviewRequired: project.value.reviewRequired,
});

useHead({
  title: computed(() => `Edit ${project.value.name} | Projects`),
});

const activeSection = computed<ProjectEditSectionId>(() => {
  const section = route.query.section;

  if (typeof section === 'string' && sections.value.some(item => item.id === section)) {
    return section as ProjectEditSectionId;
  }

  return 'details';
});

const breadcrumbProjectName = computed(() =>
  project.value.name.length > 24 ? `${project.value.name.slice(0, 24)}...` : project.value.name,
);

const configurationLocked = computed(() =>
  project.value.taskCount > 0 || project.value.status !== 'draft',
);

const descriptionError = computed(() => projectTextLengthError(form.description));
const instructionsError = computed(() => projectTextLengthError(form.instructions));

const canSave = computed(() =>
  !saving.value
  && !imageryValidating.value
  && !imageryError.value
  && !descriptionError.value
  && !instructionsError.value
  && saveableDirty.value
  && leadMemberCount.value > 0,
);

const isDirty = computed(() => saveableDirty.value);

const saveableDirty = computed(() =>
  descriptionDirty.value
  || imageryDirty.value
  || instructionsDirty.value
  || configurationDirty.value,
);

const instructionsDirty = computed(() =>
  normalizeRichText(form.instructions) !== normalizeRichText(project.value.instructions),
);

const descriptionDirty = computed(() =>
  form.description.trim() !== resolveInitialProjectDescription(),
);

const imageryDirty = computed(() =>
  form.customImagery.trim() !== initialCustomImageryJson.trim(),
);

const configurationDirty = computed(() =>
  !configurationLocked.value
  && (
    form.lockTimeoutHours !== project.value.lockTimeoutHours
    || form.reviewRequired !== project.value.reviewRequired
  ),
);

onBeforeRouteLeave(async () => {
  if (allowNextRouteLeave) {
    allowNextRouteLeave = false;
    return true;
  }

  if (!isDirty.value) {
    return true;
  }

  return await confirmDiscardProjectEdits();
});

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!isDirty.value) {
    return;
  }

  event.preventDefault();
  event.returnValue = '';
}

onMounted(() => {
  window.addEventListener('beforeunload', handleBeforeUnload);
});

watch(
  () => form.customImagery,
  (customImagery) => {
    if (imageryValidationDebounce.value) {
      clearTimeout(imageryValidationDebounce.value);
    }

    imageryValidationRequestId.value += 1;
    imageryError.value = null;
    imageryValidating.value = true;
    const requestId = imageryValidationRequestId.value;

    imageryValidationDebounce.value = setTimeout(async () => {
      const result = await validateEditCustomImagery(customImagery);

      if (requestId !== imageryValidationRequestId.value) {
        return;
      }

      imageryError.value = result.error;
      imageryValidating.value = false;
    }, IMAGERY_VALIDATION_DEBOUNCE_MS);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload);

  if (imageryValidationDebounce.value) {
    clearTimeout(imageryValidationDebounce.value);
  }
  imageryValidationRequestId.value += 1;
});

function sectionHasError(sectionId: ProjectEditSectionId) {
  switch (sectionId) {
    case 'details': return Boolean(descriptionError.value);
    case 'instructions': return Boolean(instructionsError.value);
    case 'imagery': return Boolean(imageryError.value);
    default: return false;
  }
}

async function openSection(sectionId: ProjectEditSectionId) {
  await navigateTo({
    path: editRoute,
    query: { section: sectionId },
  });
}

async function handleCancel() {
  if (mutatingMemberIds.value.length > 0) {
    return;
  }

  await navigateTo(projectDetailRoute);
}

async function confirmDiscardProjectEdits() {
  const value = await create({
    title: 'Discard changes',
    body: 'Leave this page and discard unsaved project edits?',
    okTitle: 'Discard',
    okVariant: 'danger',
    cancelTitle: 'Continue Editing',
    cancelClass: 'btn-link',
    cancelVariant: null,
  }).show();

  return Boolean(value?.ok);
}

async function navigateAfterSave() {
  allowNextRouteLeave = true;

  try {
    await navigateTo(projectDetailRoute);
  }
  finally {
    allowNextRouteLeave = false;
  }
}

async function handleSave() {
  if (!canSave.value) {
    return;
  }

  imageryValidating.value = true;
  const imageryResult = await validateEditCustomImagery();
  imageryError.value = imageryResult.error;
  imageryValidating.value = false;

  if (imageryResult.error) {
    await openSection('imagery');
    return;
  }

  saving.value = true;
  pageErrorMessage.value = '';

  try {
    if (descriptionDirty.value || imageryDirty.value || instructionsDirty.value || configurationDirty.value) {
      project.value = await workspaceProjectsClient.updateWorkspaceProject(
        workspaceId,
        projectId,
        {
          customImagery: imageryResult.data,
          description: form.description,
          instructions: form.instructions,
          lockTimeoutHours: form.lockTimeoutHours,
          name: project.value.name,
          reviewRequired: form.reviewRequired,
        },
      );
    }
  }
  catch (error) {
    pageErrorMessage.value = await resolveHttpErrorMessage(
      error,
      'Project changes could not be saved.',
    );
    toast.error(pageErrorMessage.value);
    return;
  }
  finally {
    saving.value = false;
  }

  toast.success('Project updated', { clearOnUrlChange: false });

  try {
    await navigateAfterSave();
  }
  catch {
    toast.warning('The project was updated, but the next page could not be opened. Please reload.');
  }
}

async function loadProjectContributors(): Promise<WorkspaceProjectContributor[]> {
  try {
    return await workspaceProjectsClient.getWorkspaceProjectRoles(workspaceId, projectId);
  }
  catch (error) {
    // Fatal, as above.
    throw createError({
      status: 500,
      statusText: 'Failed to load project team members',
      data: error,
      fatal: true
    });
  }
}

function resolveInitialProjectDescription() {
  return project.value.description?.trim() || '';
}

function formatCustomImagery(customImagery: WorkspaceProjectDetail['customImagery']) {
  return customImagery ? JSON.stringify(customImagery, null, 2) : '';
}

async function validateEditCustomImagery(customImagery = form.customImagery) {
  return await validateProjectCustomImagery(
    customImagery,
    imagerySchemaUrl,
    imagerySchema,
  );
}

function normalizeRichText(value: string) {
  return value.trim();
}

function getInitial(value: string) {
  return value.trim().charAt(0).toUpperCase() || '?';
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

$project-edit-header-padding: 25px 30px;
$project-edit-header-padding-mobile: 1.25rem 1rem;
$project-edit-breadcrumb-gap: 0.45rem;
$project-edit-breadcrumb-spacing: 0.75rem;
$project-edit-nav-gap: 0.3rem;
$project-edit-nav-padding: 1.25rem 1rem 1rem;
$project-edit-nav-item-padding: 0.65rem 1rem;
$project-edit-footer-padding: 1rem 1.25rem;
$project-edit-content-padding: 1.5rem 2rem 2.25rem;
$project-edit-card-padding: 1rem 1.1rem;
$project-edit-row-padding: 0.9rem 1rem;
$project-edit-sidebar-min-width: 14rem;
$project-edit-sidebar-max-width: 19rem;
$project-edit-content-max-width: 60rem;
$project-edit-nav-item-min-height: 3rem;
$project-edit-control-min-height: 2.75rem;
$project-edit-save-min-width: 5rem;
$project-edit-avatar-size: 2.5rem;
$project-edit-avatar-font-size: 1.25rem;
$project-edit-title-font-size: clamp(1.45rem, 1.8vw, 1.85rem);
$project-edit-title-font-size-mobile: 1.5rem;
$project-edit-heading-font-size: 1.05rem;
$project-edit-body-font-size: 0.92rem;
$project-edit-control-font-size: 0.95rem;
$project-edit-small-font-size: 0.9rem;
$project-edit-nav-radius: 0.7rem;
$project-edit-card-radius: 0.75rem;
$project-edit-panel-gap: 25px;
$project-edit-field-gap: 0.55rem;
$project-edit-row-gap: 0.75rem;
$project-edit-action-gap: 20px;
$project-edit-action-spacing: 30px;

.project-edit-page {
  height: calc(100vh - #{$navbar-height});
  overflow: hidden;
  padding: 0px 0px !important;
}

.project-edit-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  // background: #ffffff;
  // border: 1px solid rgba($text-navy, 0.1);
  // border-radius: 1rem;
  overflow: hidden;
}

.project-edit-header {
  padding: $project-edit-header-padding;
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-edit-breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  gap: $project-edit-breadcrumb-gap;
  margin-bottom: $project-edit-breadcrumb-spacing;
  color: $text-secondary;
  font-size: 14px;
  font-weight: 500;
}

.project-edit-breadcrumbs a {
  color: inherit;
  text-decoration: none;
}

.project-edit-title {
  margin: 0;
  color: #1a1e3d;
  font-size: $project-edit-title-font-size;
  font-weight: 600;
  line-height: 1.15;
}

.project-edit-body {
  min-height: 0;
  flex: 1;
  display: grid;
  grid-template-columns:
    minmax($project-edit-sidebar-min-width, $project-edit-sidebar-max-width)
    minmax(0, 1fr);
}

.project-edit-sidebar {
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid rgba($text-navy, 0.08);
  background: linear-gradient(180deg, #ffffff 0%, #fbfcff 100%);
}

.project-edit-nav {
  min-height: 0;
  flex: 1;
  padding: $project-edit-nav-padding;
  display: grid;
  align-content: start;
  gap: $project-edit-nav-gap;
  overflow-y: auto;
}

.project-edit-nav-item {
  min-height: $project-edit-nav-item-min-height;
  padding: $project-edit-nav-item-padding;
  color: #29314f;
  font-size: $project-edit-control-font-size;
  font-weight: 500;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: $project-edit-nav-radius;
}

.project-edit-nav-item-active {
  font-weight: 700;
  background: #f2f4fe;
}

.project-edit-sidebar-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: $project-edit-footer-padding;
  border-top: 1px solid rgba($text-navy, 0.08);
}

.project-edit-sidebar-footer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.project-edit-save-warning {
  margin: 0;
  padding: 0.5rem 0.65rem;
  color: $danger-red;
  font-size: 0.82rem;
  font-weight: 500;
  background: rgba($danger-red, 0.06);
  border: 1px solid rgba($danger-red, 0.2);
  border-radius: 0.4rem;
}

.project-edit-cancel {
  padding: 0;
  color: #505977;
  font-size: $project-edit-control-font-size;
  font-weight: 600;
  text-decoration: none;
}

.project-edit-save {
  min-width: $project-edit-save-min-width;
  min-height: $project-edit-control-min-height;
  color: #ffffff;
  font-size: $project-edit-control-font-size;
  font-weight: 700;
  background: #4d158d;
  border: 1px solid #4d158d;
  border-radius: 0.45rem;
}

.project-edit-save:hover:not(:disabled),
.project-edit-save:focus-visible:not(:disabled) {
  color: #ffffff;
  background: #421178;
  border-color: #421178;
}

.project-edit-save:disabled {
  opacity: 0.6;
}

.project-edit-content {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
}

.project-edit-content-inner {
  max-width: $project-edit-content-max-width;
  padding: $project-edit-content-padding;
}

.project-edit-panel {
  display: grid;
  gap: $project-edit-panel-gap;
}

.project-edit-panel-header {
  display: grid;
  gap: 0.35rem;
}

.project-edit-panel-header h2,
.project-edit-settings-copy h2,
.project-edit-action-copy h2 {
  margin: 0;
  color: #273156;
  font-size: $project-edit-heading-font-size;
  font-weight: 700;
}

.project-edit-panel-header p,
.project-edit-settings-copy p,
.project-edit-action-copy p {
  margin: 0;
  color: #6d7494;
  font-size: $project-edit-body-font-size;
  line-height: 1.55;
}

.project-edit-field {
  display: grid;
  gap: $project-edit-field-gap;
}

.project-edit-label {
  color: #273156;
  font-size: $font-size-base;
  font-weight: 700;
}

.project-edit-input-readonly,
.project-edit-textarea-readonly {
  color: #7b829e;
  background: #fbfbfd;
}

.project-edit-textarea {
  min-height: 13rem;
  resize: vertical;
}

.project-edit-json-textarea {
  font-family: ui-monospace, SFMono-Regular, SF Mono, Menlo, monospace;
  font-size: 0.92rem;
}

.project-edit-field-error,
.project-edit-field-help {
  margin: 0;
  font-size: 0.88rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.project-edit-field-error {
  color: #c7393a;
}

.project-edit-field-help {
  color: #657091;
}

.project-edit-help {
  margin: 0;
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 0.45rem;
  color: #657091;
  font-size: 0.97rem;
}

.project-edit-help :deep(.material-icons) {
  margin-top: 0;
  flex: 0 0 auto;
}

.project-edit-help span {
  min-width: 0;
}

.project-edit-help-block {
  align-items: flex-start;
}

.project-edit-divider {
  border-top: 1px dashed rgba($text-navy, 0.18);
}

.project-edit-search-shell {
  position: relative;
}

.project-edit-search-shell :deep(.material-icons) {
  position: absolute;
  top: 50%;
  right: 1rem;
  color: #858cab;
  transform: translateY(-50%);
}

.project-edit-search-input {
  min-height: 3rem;
  padding-right: 3rem;
  border-radius: 6px;
}

.project-edit-search-result-actions :deep(.tdei-select-toggle),
.project-edit-member-actions :deep(.tdei-select-toggle) {
  min-height: 3rem;
  border-radius: 0.8rem;
}

.project-edit-search-result-actions :deep(.tdei-select-menu),
.project-edit-member-actions :deep(.tdei-select-menu) {
  margin-top: 0.45rem;
  border-radius: 0.9rem;
  box-shadow: 0 1rem 2.5rem rgba($text-navy, 0.15);
}

.project-edit-search-result-actions :deep(.tdei-select-open),
.project-edit-member-actions :deep(.tdei-select-open) {
  z-index: 5;
}

.project-edit-search-results,
.project-edit-members-list {
  border: 1px solid rgba($text-navy, 0.1);
  border-radius: 8px;
  background: #ffffff;
}

.project-edit-search-results {
  overflow: visible;
}

.project-edit-members-list {
  overflow: visible;
}

.project-edit-search-result,
.project-edit-member-item {
  width: 100%;
  display: grid;
  align-items: center;
  gap: $project-edit-row-gap;
  padding: 18px 15px;
}

.project-edit-search-result {
  grid-template-columns: minmax(0, 1fr) auto;
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-edit-search-result:first-child {
  border-radius: calc(1rem - 1px) calc(1rem - 1px) 0 0;
}

.project-edit-search-result:last-child {
  border-radius: 0 0 calc(1rem - 1px) calc(1rem - 1px);
}

.project-edit-search-result:only-child {
  border-radius: calc(1rem - 1px);
}

.project-edit-member-item {
  grid-template-columns: minmax(0, 1fr) auto;
  position: relative;
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-edit-search-result:last-child,
.project-edit-member-item:last-child {
  border-bottom: 0;
}

.project-edit-search-result:hover,
.project-edit-search-result:focus-visible {
  background: rgba($primary, 0.04);
}

.project-edit-search-result-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  justify-content: flex-end;
}

.project-edit-search-result-actions :deep(.tdei-select) {
  min-width: 11rem;
  max-width: 12.5rem;
  flex: 1 1 auto;
}

.project-edit-search-status,
.project-edit-empty {
  margin: 0;
  padding: 1rem 1.2rem;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  color: #66708f;
  font-size: 0.95rem;
}

.project-edit-member-person,
.project-edit-member-actions {
  display: flex;
  align-items: center;
  gap: 0.9rem;
}

.project-edit-member-actions {
  justify-content: flex-end;
}

.project-edit-member-role-readonly {
  min-width: 8rem;
  min-height: 2.9rem;
  display: inline-flex;
  align-items: center;
  padding: 5px 10px;
  color: $text-secondary;
  font-weight: 500;
  background: $surface-card;
  border: 1px solid $border-subtle;
  border-radius: 8px;
}

.project-edit-member-copy {
  min-width: 0;
  display: grid;
  gap: 0.15rem;
}

.project-edit-member-copy strong {
  color: $text-navy;
  font-size: 1rem;
  font-weight: 700;
}

.project-edit-member-copy span {
  color: #6d7494;
  font-size: 0.95rem;
  line-height: 1.35;
  word-break: break-word;
}

.project-edit-avatar {
  width: $project-edit-avatar-size;
  height: $project-edit-avatar-size;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #5a5574;
  font-size: $project-edit-avatar-font-size;
  background: linear-gradient(180deg, #f3dbfe, #e3d9ff);
  border: 1px solid #dbc8f1;
  border-radius: 999px;
  flex: 0 0 auto;
}

.project-edit-search-add {
  min-width: 5.25rem;
  min-height: 3rem;
  color: #4d158d;
  font-size: 0.95rem;
  font-weight: 700;
  background: rgba($primary, 0.08);
  border: 1px solid rgba($primary, 0.18);
  border-radius: 8px;
}

.project-edit-search-add:hover,
.project-edit-search-add:focus-visible {
  color: #421178;
  background: rgba($primary, 0.12);
  border-color: rgba($primary, 0.26);
}

.project-edit-member-remove {
  min-width: 2.9rem;
  min-height: 2.85rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #e14646;
  background: #ffffff;
  border: 1px solid #dee2e6;
  border-radius: 8px;
}

.project-edit-member-remove:hover:not(:disabled),
.project-edit-member-remove:focus-visible:not(:disabled) {
  color: #cb3434;
  border-color: rgba(225, 70, 70, 0.34);
}

.project-edit-member-remove:disabled {
  opacity: 0.5;
}

.project-edit-settings-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.project-edit-timeout-control {
  display: inline-flex;
  align-items: stretch;
}

.project-edit-timeout-control .form-select {
  min-width: 5rem;
  border-radius: 0.55rem 0 0 0.55rem;
}

.project-edit-timeout-control span {
  min-width: 4rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #8a91ab;
  font-size: 0.95rem;
  background: #f6f7fb;
  border: 1px solid rgba($text-navy, 0.12);
  border-left: 0;
  border-radius: 0 0.55rem 0.55rem 0;
}

.project-edit-switch {
  position: relative;
  width: 3.7rem;
  height: 2rem;
  display: inline-flex;
  flex: 0 0 auto;
}

.project-edit-switch-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.project-edit-switch-track {
  position: relative;
  width: 100%;
  height: 100%;
  background: rgba($secondary, 0.18);
  border-radius: 999px;
  transition: background-color 0.18s ease;
}

.project-edit-switch-track::after {
  content: "";
  position: absolute;
  top: 0.17rem;
  left: 0.18rem;
  width: 1.65rem;
  height: 1.65rem;
  background: #ffffff;
  border-radius: 999px;
  box-shadow: 0 0.15rem 0.5rem rgba($text-navy, 0.14);
  transition: transform 0.18s ease;
}

.project-edit-switch-input:checked + .project-edit-switch-track {
  background: rgba($primary, 0.8);
}

.project-edit-switch-input:checked + .project-edit-switch-track::after {
  transform: translateX(1.65rem);
}

.project-edit-switch-input:disabled + .project-edit-switch-track {
  opacity: 0.55;
}

.project-edit-message-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: $project-edit-row-gap;
  padding: $project-edit-card-padding;
  border: 1px solid rgba($text-navy, 0.08);
  border-radius: $project-edit-card-radius;
}

.project-edit-message-card-muted {
  background: #ffffff;
}

.project-edit-message-card-warning {
  background: linear-gradient(180deg, #fffefe, #fff9f8);
}

.project-edit-message-icon {
  width: $project-edit-avatar-size;
  height: $project-edit-avatar-size;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #dc4d4d;
  background: rgba(247, 118, 118, 0.1);
  border-radius: 999px;
}

.project-edit-message-icon-muted {
  color: #4d158d;
  background: rgba($primary, 0.1);
}

.project-edit-message-copy {
  display: grid;
  gap: 0.2rem;
}

.project-edit-message-copy strong {
  color: #273156;
  font-size: $project-edit-control-font-size;
  font-weight: 700;
}

.project-edit-message-copy p {
  margin: 0;
  color: #657091;
  font-size: $project-edit-small-font-size;
  line-height: 1.5;
}

.project-edit-message-copy .project-edit-unavailable-copy {
  color: $text-disabled;
}

.project-edit-action-block {
  display: grid;
  gap: $project-edit-action-gap;
  padding-bottom: $project-edit-action-spacing;
  border-bottom: 1px dashed rgba($text-navy, 0.18);
}

.project-edit-action-block:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.project-edit-action-button {
  width: fit-content;
  min-height: $project-edit-control-min-height;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  padding-inline: $spacer;
  font-size: $project-edit-control-font-size;
  font-weight: 700;
  opacity: 1;
}

.project-edit-action-button:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

.project-edit-page-error {
  margin: 0;
  color: #c7393a;
  font-size: 0.96rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.project-edit-content :deep(.project-wizard-rich-text-editor) {
  background: #ffffff;
}

.project-edit-content :deep(.project-wizard-rich-text-editor-content .project-wizard-rich-text-editor-surface) {
  min-height: 31rem;
}

.project-edit-content :deep(.tdei-select-toggle) {
  min-width: 8rem;
  min-height: 2.9rem;
  border-radius: 8px;
}

@include media-breakpoint-down(lg) {
  .project-edit-body {
    grid-template-columns: minmax(13rem, 18rem) minmax(0, 1fr);
  }

  .project-edit-content-inner {
    padding-left: 2rem;
    padding-right: 2rem;
  }
}

@include media-breakpoint-down(md) {
  .project-edit-page {
    height: auto;
    overflow: visible;
  }

  .project-edit-shell {
    height: auto;
  }

  .project-edit-body {
    grid-template-columns: 1fr;
  }

  .project-edit-sidebar {
    border-right: 0;
    border-bottom: 1px solid rgba($text-navy, 0.08);
  }

  .project-edit-nav {
    padding-bottom: 1rem;
    display: block;
  }

  .project-edit-nav-item {
    min-height: $project-edit-nav-item-min-height;
  }

  .project-edit-sidebar-footer {
    padding-top: 1rem;
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    width: 100%;
    background: #ffffff;
    z-index: 10;
  }

  .project-edit-content {
    overflow: visible;
  }

  .project-edit-content-inner {
    max-width: none;
    padding: 1.5rem;
    margin-bottom: 12rem;
  }

  .project-edit-settings-row {
    align-items: stretch;
    flex-direction: column;
  }

  .project-edit-search-result {
    grid-template-columns: 1fr;
  }

  .project-edit-search-result-actions {
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .project-edit-timeout-control {
    width: 100%;
    justify-content: flex-start;
  }

  .project-edit-timeout-control .form-select {
    min-width: 0;
  }

  .project-edit-member-item {
    grid-template-columns: 1fr;
  }

  .project-edit-member-item {
    display: grid;
    gap: 25px;
  }

  .project-edit-member-actions {
    justify-content: flex-start;
    flex-wrap: wrap;
  }
}

@include media-breakpoint-down(sm) {
  .project-edit-header {
    padding: $project-edit-header-padding-mobile;
  }

  .project-edit-title {
    font-size: $project-edit-title-font-size-mobile;
  }

  .project-edit-nav,
  .project-edit-sidebar-footer,
  .project-edit-content-inner {
    padding-left: 1rem;
    padding-right: 1rem;
  }

  .project-edit-sidebar-footer {
    padding-bottom: 1rem;
  }

  .project-edit-member-person,
  .project-edit-member-actions,
  .project-edit-action-button {
    width: 100%;
  }

  .project-edit-action-button {
    justify-content: center;
  }
}
</style>
