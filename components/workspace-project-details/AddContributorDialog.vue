<!--
  Test outline → generated in test/unit/components/WorkspaceProjectDetailsAddContributorDialog.test.ts
  @test unit: show() opens the "Add Contributor" dialog; Cancel and hide() close it
  @test unit: the dialog has no footer: its own Cancel and "Add Contributor" are its only actions, with no second Cancel and no OK
  @test unit: the results area is a polite live region; while loading it shows "Loading users..." in place of the list, and with no users "No users match your search."
  @test unit: users are listed in the order given until 10 who can be added are shown; people already on the project (authUid in existingUserIds) among them still appear but don't count toward the 10; each row shows the initial of the display name (uppercased, "?" when blank), the display name and the e-mail
  @test unit: when more people who can be added match than are shown, the list ends with "Showing 10 of <n>. Search by name or email to find others.", n counting only people who can be added; with 10 or fewer there is no such line
  @test unit: the list is an "Available users" listbox whose users are options; clicking a user marks that option selected (aria-selected="true") and unmarks the previous one
  @test unit: people already on the project are disabled options marked "Already added", and clicking one selects nothing
  @test unit: typing in "Search users" emits update:search with the typed text on every input
  @test unit: when the list changes (e.g. after a search) and no longer offers the selected user, the selection clears and "Add Contributor" is disabled again; a selected user who is still offered stays selected
  @test unit: the role select offers only Validator and Contributor and starts on Contributor
  @test unit: "Add Contributor" is disabled until a user is selected; clicking it emits submit { role, userId } with the chosen role and the user's authUid, and the dialog stays open with that user and role still chosen until it is closed (the page closes it once the add is saved)
  @test unit: while users are loading (e.g. a new search), "Add Contributor" is disabled and submits nothing, even with a user picked from the previous list; once the list arrives and still offers them, they stay picked and it is enabled again
  @test unit: while saving, Cancel, "Add Contributor" and the header close button are disabled, the Add button shows a spinner instead of its label, and neither Escape nor a click outside closes the dialog (as other project dialogs do while busy); hide() still closes it, as the page does once the add is saved
  @test unit: however the dialog closes (Cancel, the header close button, Escape, a click outside or hide()), it emits closed once, as it starts to close, then clears the search text and the selected user and resets the role to Contributor; clearing the search this way emits no update:search, so closing starts no search
  @test unit: Escape in the open role list closes only the list; the dialog stays open with the selected user and role kept
-->
<template>
  <b-modal
    ref="modal"
    no-footer
    :no-close-on-backdrop="saving"
    :no-close-on-esc="saving"
    @hide="emit('closed')"
    @hidden="resetForm"
  >
    <!-- While an add saves, only the page (hide()) closes the dialog, as with the other
         project dialogs while busy. This is the modal's own header, with a close button
         that can be disabled. -->
    <template #header="{ close, id }">
      <h5
        :id="`${id}-label`"
        class="modal-title"
      >
        Add Contributor
      </h5>
      <button
        class="btn-close"
        type="button"
        aria-label="Close"
        :disabled="saving"
        @click="close()"
      />
    </template>

    <section class="project-detail-add-contributor">
      <p class="project-detail-add-contributor-copy">
        Select a workspace user and assign their project role.
      </p>

      <div class="project-detail-add-contributor-field">
        <label
          :for="searchInputId"
          class="form-label"
        >Search users</label>
        <div class="project-detail-add-contributor-search-shell">
          <input
            :id="searchInputId"
            :value="searchQuery"
            class="form-control project-detail-add-contributor-search-input"
            type="search"
            placeholder="Search by name or email"
            @input="onSearchInput"
          >
          <app-icon
            variant="search"
            size="20"
            no-margin
          />
        </div>
      </div>

      <div
        class="project-detail-add-contributor-results"
        aria-live="polite"
      >
        <div
          v-if="loading"
          class="project-detail-add-contributor-status"
        >
          <app-spinner size="sm" />
          <span>Loading users...</span>
        </div>

        <p
          v-else-if="displayUsers.length === 0"
          class="project-detail-add-contributor-status"
        >
          No users match your search.
        </p>

        <div
          v-else
          class="project-detail-add-contributor-list"
          role="listbox"
          aria-label="Available users"
        >
          <button
            v-for="{ existing, initial, user } in displayUsers"
            :key="user.authUid"
            class="project-detail-add-contributor-user"
            :class="{
              'project-detail-add-contributor-user-disabled': existing,
              'project-detail-add-contributor-user-selected': selectedUserId === user.authUid
            }"
            type="button"
            role="option"
            :disabled="existing"
            :aria-selected="selectedUserId === user.authUid"
            @click="selectUser(user.authUid)"
          >
            <span
              class="project-detail-add-contributor-avatar"
              aria-hidden="true"
            >
              {{ initial }}
            </span>

            <span class="project-detail-add-contributor-user-copy">
              <strong>{{ user.displayName }}</strong>
              <span>{{ user.email }}</span>
            </span>

            <span
              v-if="existing"
              class="project-detail-add-contributor-state"
            >
              Already added
            </span>
          </button>
        </div>

        <p
          v-if="!loading && addableUserCount > MAX_LISTED_ADDABLE_USERS"
          class="project-detail-add-contributor-more"
        >
          Showing {{ MAX_LISTED_ADDABLE_USERS }} of {{ addableUserCount }}. Search by name or email to find others.
        </p>
      </div>

      <div class="project-detail-add-contributor-field">
        <label
          :for="roleSelectId"
          class="form-label"
        >Role</label>
        <app-select
          :id="roleSelectId"
          v-model="selectedRole"
          :options="roleOptions"
          :aria-label="'Select contributor role'"
        />
      </div>

      <div class="project-detail-add-contributor-actions">
        <button
          class="btn btn-outline-secondary"
          type="button"
          :disabled="saving"
          @click="hide"
        >
          Cancel
        </button>

        <button
          class="btn btn-primary"
          type="button"
          :disabled="!canSubmit || saving"
          @click="submit"
        >
          <app-spinner
            v-if="saving"
            size="sm"
          />
          <template v-else>
            Add Contributor
          </template>
        </button>
      </div>
    </section>
  </b-modal>
</template>

<script setup lang="ts">
import { BModal } from 'bootstrap-vue-next/components/BModal';
import type { ComponentExposed } from 'vue-component-type-helpers';

import type { ProjectWizardWorkspaceUser } from '~/types/project-wizard';
import type { WorkspaceProjectContributorRole } from '~/types/projects';

interface SelectOption {
  label: string;
  value: WorkspaceProjectContributorRole;
}

interface Props {
  existingUserIds: string[];
  loading: boolean;
  saving: boolean;
  users: ProjectWizardWorkspaceUser[];
}

const props = defineProps<Props>();
const emit = defineEmits<{
  /** The dialog has started to close, however it was closed. */
  'closed': [];
  'submit': [payload: { role: WorkspaceProjectContributorRole; userId: string }];
  'update:search': [value: string];
}>();

const modal = useTemplateRef<ComponentExposed<typeof BModal>>('modal');
const searchInputId = 'project-detail-add-contributor-search';
const roleSelectId = 'project-detail-add-contributor-role';
const searchQuery = ref('');
const selectedRole = ref<WorkspaceProjectContributorRole>('contributor');
const selectedUserId = ref('');

const roleOptions: SelectOption[] = [
  { label: 'Validator', value: 'validator' },
  { label: 'Contributor', value: 'contributor' },
];

const MAX_LISTED_ADDABLE_USERS = 10;

const addableUserCount = computed(() =>
  props.users.filter(user => !isExistingUser(user.authUid)).length
);

// List users in order until MAX_LISTED_ADDABLE_USERS who can be added are shown. People
// already on the project still appear among them, but don't use up any of those places.
const displayUsers = computed(() => {
  let listedAddableUsers = 0;

  return props.users
    .filter((user) => {
      if (isExistingUser(user.authUid)) {
        return listedAddableUsers < MAX_LISTED_ADDABLE_USERS;
      }

      listedAddableUsers += 1;
      return listedAddableUsers <= MAX_LISTED_ADDABLE_USERS;
    })
    .map(user => ({
      existing: isExistingUser(user.authUid),
      initial: getInitial(user.displayName),
      user
    }));
});

// While a new list loads, the pick from the old one is hidden behind "Loading users...", so
// it can't be added unseen. The new list then keeps or drops it (below).
const canSubmit = computed(() =>
  !props.loading && selectedUserId.value.trim().length > 0
);

// Only ever add someone the list offers: a pick that a new search (or the project's own
// list) takes away is dropped rather than added unseen.
watch(displayUsers, (users) => {
  if (
    selectedUserId.value
    && !users.some(({ existing, user }) => !existing && user.authUid === selectedUserId.value)
  ) {
    selectedUserId.value = '';
  }
});

defineExpose({ hide, show });

function show() {
  modal.value?.show();
}

function hide() {
  modal.value?.hide();
}

// Once closed, the dialog starts over. Clearing the search isn't sent as update:search, which
// would start a search behind the closed dialog; the page resets its search on `closed`.
function resetForm() {
  searchQuery.value = '';
  selectedRole.value = 'contributor';
  selectedUserId.value = '';
}

// The dialog stays open until the page has saved the add and closes it, so a failed add
// keeps the chosen person and role for another try.
function submit() {
  if (!canSubmit.value) {
    return;
  }

  emit('submit', {
    role: selectedRole.value,
    userId: selectedUserId.value,
  });
}

function getInitial(name: string) {
  return name.trim().charAt(0).toUpperCase() || '?';
}

function onSearchInput(event: Event) {
  const value = (event.target as HTMLInputElement).value;
  searchQuery.value = value;
  emit('update:search', value);
}

function isExistingUser(userId: string) {
  return props.existingUserIds.includes(userId);
}

function selectUser(userId: string) {
  if (isExistingUser(userId)) {
    return;
  }

  selectedUserId.value = userId;
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-add-contributor {
  display: grid;
  gap: 1rem;
}

.project-detail-add-contributor-copy {
  margin: 0;
  color: rgba($secondary, 0.96);
  font-size: 0.96rem;
  line-height: 1.5;
}

.project-detail-add-contributor-field {
  display: grid;
  gap: 0.45rem;
}

.project-detail-add-contributor-search-shell {
  position: relative;
}

.project-detail-add-contributor-search-shell :deep(.material-icons) {
  position: absolute;
  top: 50%;
  right: 0.85rem;
  color: rgba($secondary, 0.78);
  transform: translateY(-50%);
}

.project-detail-add-contributor-search-input {
  padding-right: 2.5rem;
  border-radius: 4px;
}

.project-detail-add-contributor-results {
  min-height: 8rem;
  border: 1px solid rgba($text-navy, 0.12);
  border-radius: 8px;
  background: #ffffff;
  overflow: hidden;
}

.project-detail-add-contributor-list {
  max-height: 20rem;
  overflow-y: auto;
}

.project-detail-add-contributor-user {
  width: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 0.8rem;
  align-items: center;
  padding: 0.9rem 1rem;
  text-align: left;
  background: #ffffff;
  border: 0;
  border-bottom: 1px solid rgba($text-navy, 0.08);
}

.project-detail-add-contributor-user:last-child {
  border-bottom: 0;
}

.project-detail-add-contributor-user:hover,
.project-detail-add-contributor-user:focus-visible {
  background: rgba($primary, 0.04);
}

.project-detail-add-contributor-user-disabled {
  cursor: not-allowed;
  opacity: 0.72;
}

.project-detail-add-contributor-user-disabled:hover,
.project-detail-add-contributor-user-disabled:focus-visible {
  background: #ffffff;
}

.project-detail-add-contributor-user-selected {
  background: rgba($primary, 0.08);
}

.project-detail-add-contributor-avatar {
  width: 2.25rem;
  height: 2.25rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #5d5abf;
  font-size: 0.95rem;
  font-weight: 700;
  background: linear-gradient(135deg, #efe7fb 0%, #edf1ff 100%);
  border: 1px solid rgba(#7150d0, 0.14);
  border-radius: 50%;
}

.project-detail-add-contributor-user-copy {
  min-width: 0;
  display: grid;
  gap: 0.15rem;
}

.project-detail-add-contributor-user-copy strong {
  color: $text-navy;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.25;
}

.project-detail-add-contributor-user-copy span {
  color: rgba($secondary, 0.94);
  font-size: 0.88rem;
  line-height: 1.35;
  word-break: break-word;
}

.project-detail-add-contributor-state {
  color: rgba($secondary, 0.88);
  font-size: 0.8rem;
  font-weight: 600;
  white-space: nowrap;
}

.project-detail-add-contributor-status {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 1rem;
  margin: 0;
  color: rgba($secondary, 0.96);
  font-size: 0.92rem;
}

.project-detail-add-contributor-more {
  margin: 0;
  padding: 0.75rem 1rem;
  color: rgba($secondary, 0.96);
  font-size: 0.88rem;
  border-top: 1px solid rgba($text-navy, 0.08);
}

.project-detail-add-contributor-field :deep(.tdei-select-toggle) {
  min-height: 2.9rem;
  border-radius: 0.75rem;
}

.project-detail-add-contributor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
}

.project-detail-add-contributor-actions .btn {
  min-width: 9.5rem;
  min-height: 2.9rem;
}

@include media-breakpoint-down(sm) {
  .project-detail-add-contributor-actions {
    grid-template-columns: 1fr;
    display: grid;
  }

  .project-detail-add-contributor-actions .btn {
    width: 100%;
  }
}
</style>
