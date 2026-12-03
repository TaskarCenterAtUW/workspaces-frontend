<template>
  <form
    class="card mb-4 setting-card-item"
    @submit.prevent="saveExternalAppConfiguration"
  >
    <div
      v-if="loadFailed"
      class="card-body border-bottom"
    >
      <h2 class="card-title">
        External Apps
      </h2>

      <div
        class="alert alert-danger mb-0"
        role="alert"
      >
        <p>External app settings couldn't be loaded.</p>
        <button
          type="button"
          class="btn btn-outline-danger"
          :disabled="isLoading"
          @click="loadLongFormQuestSettings"
        >
          Try again
        </button>
      </div>
    </div><!-- .card-body -->

    <div
      v-else
      class="card-body border-bottom"
    >
      <h2 class="card-title">
        External Apps
      </h2>

      <b-alert
        v-if="!isLead"
        variant="info"
        show
        class="mb-3"
      >
        <app-icon variant="info" />
        Only workspace owners can change external app settings.
      </b-alert>

      <div class="form-check form-switch">
        <label class="form-check-label">
          <input
            v-model="isPublished"
            type="checkbox"
            class="form-check-input"
            :disabled="!isLead || isSaving"
          >
          Publish this workspace for external apps
        </label>
      </div>

      <hr>
      <h4 class="h5">Edit Conflict Handling</h4>

      <div
        id="conflict-handling-help"
        class="form-text"
      >
        These options control how edit conflicts are handled when two users make edits to the same feature.
      </div>
      <br>
      <div class="form-check">
        <label class="form-check-label">
          <input
            v-model="workspaceOverrideConflicts"
            class="form-check-input"
            type="radio"
            name="workspaceOverrideConflicts"
            :value="false"
            :disabled="appControlsDisabled"
          >
          Resolve
        </label>
        <div class="form-text">
          When it is detected that another user has made an edit to a feature you have also edited, the values
          you entered are compared to the ones entered by the other user — you are prompted to confirm which of
          the two you'd like to use for any values that differ.
        </div>
      </div>
      <div class="form-check">
        <label class="form-check-label">
          <input
            v-model="workspaceOverrideConflicts"
            class="form-check-input"
            type="radio"
            name="workspaceOverrideConflicts"
            :value="true"
            :disabled="appControlsDisabled"
          >
          Override
        </label>
        <div class="form-text">
          When it is detected that another user has made an edit to a feature you have also edited, all of the
          field values you submitted are saved — "last edit wins".
        </div>
      </div>

      <hr class="horizontal-separator">

      <h3 class="label-secondary">
        AVIV ScoutRoute Long Form Quest Definitions
      </h3>

      <div class="form-check">
        <label class="form-check-label">
          Define quests in Workspaces
          <input
            v-model="longFormQuestType"
            class="form-check-input"
            type="radio"
            name="longFormQuestType"
            value="JSON"
            :disabled="appControlsDisabled"
          >
        </label>
      </div>
      <div class="form-check">
        <label class="form-check-label">
          Load quest definitions from an external URL
          <input
            v-model="longFormQuestType"
            class="form-check-input"
            type="radio"
            name="longFormQuestType"
            value="URL"
            :disabled="appControlsDisabled"
          >
        </label>
      </div>

      <template v-if="longFormQuestType === 'JSON'">
        <label class="d-block form-label mt-4">
          JSON Quest Definition
          <textarea
            v-model.trim="longFormQuestDef"
            class="form-control"
            :class="{ 'drag-over': isDraggingQuest }"
            rows="5"
            placeholder="Optional"
            :disabled="appControlsDisabled"
            @dragover.prevent="isDraggingQuest = true"
            @dragleave.prevent="isDraggingQuest = false"
            @drop.prevent="onQuestFileDrop"
          />
        </label>
        <div
          id="imagery-help"
          class="form-text"
        >
          Paste the JSON content directly or drag and drop a JSON file.
          See the
          <a
            :href="longFormQuestSchemaUrl"
            target="_blank"
          >
            JSON Schema
          </a>
          for the required format and an
          <a
            :href="longFormQuestExampleUrl"
            target="_blank"
          >
            example
          </a>.
        </div>
      </template>

      <template v-else-if="longFormQuestType === 'URL'">
        <label class="d-block form-label mt-4">
          Quest Definition URL
          <input
            v-model.trim="longFormQuestUrl"
            type="text"
            class="form-control"
            placeholder="https://..."
            :disabled="appControlsDisabled"
          >
        </label>
        <div
          id="imagery-help"
          class="form-text"
        >
          Enter the address of a quest definition JSON document
          See the
          <a
            :href="longFormQuestSchemaUrl"
            target="_blank"
          >
            JSON Schema
          </a>
          for the required format and an
          <a
            :href="longFormQuestExampleUrl"
            target="_blank"
          >
            example
          </a>.
        </div>
      </template>

      <div
        v-if="longFormQuestError"
        class="form-text text-danger"
      >
        {{ longFormQuestError }}
      </div>

      <hr class="horizontal-separator">
      <button
        type="submit"
        class="btn btn-primary"
        :disabled="!isLead || isSaving"
        :aria-busy="isSaving"
      >
        <template v-if="isSaving">
          <span
            class="spinner-border spinner-border-sm me-2"
            aria-hidden="true"
          />
          Saving&hellip;
        </template>
        <template v-else>
          Save
        </template>
      </button>
    </div><!-- .card-body -->
  </form><!-- .card -->
</template>

<script setup lang="ts">
import { workspacesClient } from '~/services/index';
import { handleFileDrop, validateJson } from '~/util/schema';
import { isHttpUrl, normalizeUrl } from '~/util/url';
import { toast } from 'vue3-toastify';
import 'vue3-toastify/dist/index.css';

import type { QuestSettingsPatch, QuestSettingsType, Workspace, WorkspaceAppAccess } from '~/types/workspaces';

const longFormQuestSchemaUrl = import.meta.env.VITE_LONG_FORM_QUEST_SCHEMA;
const longFormQuestExampleUrl = import.meta.env.VITE_LONG_FORM_QUEST_EXAMPLE_URL;

const workspace = inject<Workspace>('workspace')!;
const { isLead } = useWorkspaceRole();
const isSaving = ref(false);

// Any access but 0 publishes the workspace: 1 is Public, 2 Project Group Only.
const isPublished = ref(workspace.externalAppAccess !== 0);

// The quest-definition controls only apply when the workspace is published for
// external apps, so they're disabled when "Publish" is off, while saving, or for non-leads.
const appControlsDisabled = computed(() => !isLead.value || !isPublished.value || isSaving.value);

// An untouched switch keeps the stored access (e.g. Project Group Only);
// turning it on publishes to the public.
function externalAppAccessToSave(): WorkspaceAppAccess {
  return isPublished.value ? workspace.externalAppAccess || 1 : 0;
}

const longFormQuestSchema = ref<object | undefined>();
const longFormQuestType = ref<QuestSettingsType>('NONE');
const longFormQuestDef = ref<string>();
const longFormQuestUrl = ref<string>();
const workspaceOverrideConflicts = ref(Boolean(workspace.overrideConflicts));
const longFormQuestError = ref<string | null>(null);
const isDraggingQuest = ref(false);
const isLoading = ref(false);
const loadFailed = ref(false);

// If the quest settings can't be loaded, the panel says so in place of its
// settings and offers no Save, so blank fields can't overwrite them.
async function loadLongFormQuestSettings() {
  isLoading.value = true;

  try {
    const settings = await workspacesClient.getLongFormQuestSettings(workspace.id);

    longFormQuestType.value = settings.type;
    longFormQuestDef.value = settings.definition;
    longFormQuestUrl.value = settings.url;
    loadFailed.value = false;
  }
  catch {
    loadFailed.value = true;
  }
  finally {
    isLoading.value = false;
  }
}

await loadLongFormQuestSettings();

watch(
  [
    longFormQuestType,
    longFormQuestDef,
    longFormQuestUrl,
    isPublished,
  ],
  () => { clearExternalAppMessages(); },
);

function clearExternalAppMessages() {
  longFormQuestError.value = null;
}

function onQuestFileDrop(event: DragEvent) {
  handleFileDrop(event, longFormQuestDef, isDraggingQuest);
}

// Checks the quest settings shown and returns what to save, or nothing after
// showing under the field why they can't be saved.
async function questSettingsToSave(): Promise<QuestSettingsPatch | undefined> {
  let type = longFormQuestType.value;
  let definition = longFormQuestDef.value;
  let url = longFormQuestUrl.value;

  if (type === 'JSON') {
    url = undefined;

    if (!definition) {
      type = 'NONE';
    }
    else {
      const validationResult = await validateJson(
        definition,
        longFormQuestSchemaUrl,
        longFormQuestSchema,
        'Long form quest definition',
      );

      if (validationResult.error) {
        longFormQuestError.value = validationResult.error;
        return;
      }
    }
  }
  else if (type === 'URL') {
    definition = undefined;

    if (!url) {
      type = 'NONE';
    }
    else if (!isHttpUrl(url)) {
      longFormQuestError.value = 'The URL is not valid.';
      return;
    }
    else {
      url = normalizeUrl(url);
    }
  }

  return { type, definition, url };
}

async function saveExternalAppConfiguration() {
  if (isSaving.value) return;

  isSaving.value = true;
  clearExternalAppMessages();

  let questSettingsSaved = false;

  try {
    // With Publish off the quest settings don't apply, so they're neither
    // checked nor sent and can't stop the lead from unpublishing.
    if (isPublished.value) {
      const questSettings = await questSettingsToSave();

      if (!questSettings) return;

      // The quest settings go first: the API checks a definition again and can
      // reject it, and then nothing has changed.
      await workspacesClient.saveLongFormQuestSettings(workspace.id, questSettings);
      questSettingsSaved = true;
      longFormQuestType.value = questSettings.type;
      longFormQuestDef.value = questSettings.definition;
      longFormQuestUrl.value = questSettings.url;
    }

    const externalAppAccess = externalAppAccessToSave();
    const overrideConflicts = workspaceOverrideConflicts.value;

    await workspacesClient.updateWorkspace(workspace.id, {
      externalAppAccess,
      overrideConflicts,
    });

    // This panel is mounted again when the lead comes back from Members or
    // Teams, and starts from these.
    workspace.externalAppAccess = externalAppAccess;
    workspace.overrideConflicts = overrideConflicts;
    toast.success('Changes saved.');
  }
  catch (e) {
    const errorMessage = e instanceof Error ? e.message : 'unexpected error';
    toast.error(questSettingsSaved
      ? `Quest definition saved, but Publish and conflict handling were not: ${errorMessage}.`
      : `Nothing was saved: ${errorMessage}`);
  }
  finally {
    isSaving.value = false;
  }
}
</script>

<style lang="scss" scoped>
.setting-card-item {
  background-color: #FFFFFF;
  border: 1px solid #D9D9D9;
  border-radius: 10px;
}
.card-title {
  font-size: 20px;
  font-weight: 600;
  margin-bottom: 20px;
}
.horizontal-separator {
  border-top: 1px dashed;
}
.label-secondary {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 15px;
}
.drag-over {
  border-style: dashed;
  border-color: var(--bs-primary);
  background-color: var(--bs-light);
}
</style>
