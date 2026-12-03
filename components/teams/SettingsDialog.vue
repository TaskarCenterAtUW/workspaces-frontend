<!--
Create or edit a team: its name and, for a POC of the project group, the TDEI
campaign its invite QR uses.

Test outline -> generated in test/e2e/settings-teams.spec.ts
@test e2e: a POC lead creates a team with a campaign (POST with name, campaignId and campaignCode); expired campaigns are disabled
@test e2e: a POC lead changes or removes a team's campaign when editing it (PUT with campaignId + campaignCode, or both null)
@test e2e: renaming a team without touching its campaign sends only the name, so the campaign is kept
@test e2e: a POC lead with no active campaigns is linked to create one in the TDEI portal
@test e2e: a lead who isn't a POC sees the linked campaign read-only, or a note to ask a POC
@test e2e: a rejected campaign (403 or 422) shows why and keeps the dialog open
-->

<template>
  <b-modal
    ref="modal"
    :title="title"
  >
    <label class="d-block mb-3">
      Team Name
      <b-input v-model.trim="name" />
    </label>

    <teams-campaign-field
      ref="campaignField"
      v-model="campaign"
      :disabled="saving"
    />

    <b-alert
      :model-value="!!error"
      variant="danger"
      class="mt-3 mb-0"
    >
      {{ error }}
    </b-alert>

    <template #footer="{ cancel }">
      <b-button
        variant="link"
        class="p-0"
        @click="cancel()"
      >
        Cancel
      </b-button>
      <b-button
        type="submit"
        variant="primary"
        :disabled="!complete || saving"
        @click="save"
      >
        <app-spinner
          v-if="saving"
          size="sm"
        />
        <template v-else-if="props.team">
          Update
        </template>
        <template v-else>
          Create
        </template>
      </b-button>
    </template>
  </b-modal>
</template>

<script setup lang="ts">
import { BModal } from 'bootstrap-vue-next/components/BModal';
import type { ComponentExposed } from 'vue-component-type-helpers';

import { workspacesClient } from '~/services/index';

import type TeamsCampaignField from '~/components/teams/CampaignField.vue';
import type { Workspace, WorkspaceTeam, WorkspaceTeamCampaign } from '~/types/workspaces';

interface Props {
  team?: WorkspaceTeam;
}

const props = defineProps<Props>();
const workspace = inject<Workspace>('workspace')!;
const emit = defineEmits(['created', 'updated']);
const modal = useTemplateRef<ComponentExposed<typeof BModal>>('modal');
const campaignField = useTemplateRef<InstanceType<typeof TeamsCampaignField>>('campaignField');

const saving = ref(false);
const error = ref('');
const name = ref('');
const campaign = ref<WorkspaceTeamCampaign | null>(null);

const title = computed(() => props.team ? 'Team Settings' : 'Create a Team');
const complete = computed(() => name.value.length > 0);
const campaignChanged = computed(() => (campaign.value?.id ?? null) !== (props.team?.campaign?.id ?? null));

defineExpose({ show });

function show() {
  name.value = props.team?.name ?? '';
  campaign.value = props.team?.campaign ?? null;
  error.value = '';
  modal.value!.show();
  void nextTick(() => campaignField.value?.load());
}

async function save() {
  saving.value = true;
  error.value = '';

  try {
    if (props.team) {
      // Send the campaign only when it changed: left out, the backend keeps
      // it, so a lead who isn't a POC can still rename a linked team.
      await workspacesClient.updateTeam(
        workspace.id,
        props.team.id,
        name.value,
        campaignChanged.value ? campaign.value : undefined
      );
      emit('updated');
    }
    else {
      const newId = await workspacesClient.createTeam(workspace.id, name.value, campaign.value ?? undefined);
      emit('created', newId);
    }
  }
  catch (e: unknown) {
    error.value = saveErrorMessage(e);
    return;
  }
  finally {
    saving.value = false;
  }

  modal.value!.hide();
}

function saveErrorMessage(e: unknown): string {
  const response = (e as { response?: unknown } | null)?.response;
  const status = response instanceof Response ? response.status : undefined;

  switch (status) {
    case 403:
      return 'Only a POC of the project group can link a campaign.';
    case 422:
      return 'That campaign can\'t be used. It may have expired, been turned off, or belong to another project group.';
    default:
      return 'Couldn\'t save the team. Please try again.';
  }
}
</script>
