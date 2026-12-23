<template>
  <div class="workspace-details-fields">
    <label class="d-block mb-3 input-label">
      Workspace Title
      <input
        v-model.trim="title"
        placeholder="Enter a title for your workspace"
        class="form-control"
      >
    </label>
    <div
      v-if="checkingTitleAvailability"
      class="text-secondary mb-3"
      role="status"
    >
      Checking workspace title availability...
    </div>
    <div
      v-else-if="titleAvailable === false"
      class="alert alert-warning mb-3"
      role="alert"
    >
      A workspace with this title already exists in the selected project group.
    </div>
    <div
      v-else-if="titleAvailabilityError"
      class="alert alert-secondary mb-3"
      role="alert"
    >
      Unable to check workspace title availability. You can still create this workspace.
    </div>

    <div class="mb-3">
      <label
        class="d-block input-label"
        :for="projectGroupInputId"
      >
        Project Group
      </label>
      <project-group-picker
        :id="projectGroupInputId"
        v-model="projectGroupId"
        :options="eligibleProjectGroups"
        required
      />
    </div>

    <template v-if="showDatasetType">
      <div class="input-label">Dataset Type</div>
      <dataset-type-radio
        v-model="datasetType"
        class="mb-3"
      />
    </template>
    <div
      v-if="createCheckError"
      class="alert alert-danger py-2"
      role="alert"
    >
      {{ createCheckError }}
    </div>
  </div>
</template>

<script setup lang="ts">
interface Props {
  idPrefix: string;
  showDatasetType?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  showDatasetType: true
});

const title = defineModel<string>('title', { default: '' });
const projectGroupId = defineModel<string | null>('projectGroupId', { default: null });
const datasetType = defineModel<string | null>('datasetType', { default: 'osw' });
const valid = defineModel<boolean>('valid', { default: false });

const projectGroupInputId = computed(() => `${props.idPrefix}_project_group`);

const { getEligibleProjectGroupsForType } = useUserCapabilities();

const {
  available: titleAvailable,
  checking: checkingTitleAvailability,
  error: titleAvailabilityError
} = useWorkspaceTitleAvailability(title, projectGroupId);

const eligibleProjectGroups = computed(() =>
  getEligibleProjectGroupsForType(datasetType.value ?? undefined)
);

function selectDefaultProjectGroup() {
  const groups = eligibleProjectGroups.value;

  if (groups.length > 0 && (!projectGroupId.value || !groups.some(g => g.tdei_project_group_id === projectGroupId.value))) {
    projectGroupId.value = groups[0]!.tdei_project_group_id;
  }
}

onMounted(selectDefaultProjectGroup);
watch(eligibleProjectGroups, selectDefaultProjectGroup);

const { reason: createCheckError } = useWorkspaceCreateCheck(datasetType, projectGroupId);

const isValid = computed(() => title.value.trim().length > 0
  && projectGroupId.value != null
  && datasetType.value !== null
  && createCheckError.value === null);

onMounted(() => {
  valid.value = isValid.value;
});
watch(isValid, (next) => {
  valid.value = next;
});
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.input-label {
  font-weight: 500;
  margin-bottom: 8px;
  color: $text-navy;
}
</style>
