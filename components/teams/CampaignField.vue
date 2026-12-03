<!--
The TDEI campaign field of the team create/edit dialog.

Only a POC of the workspace's project group can pick a campaign: TDEI lists a
group's campaigns to its POCs only, and the backend checks the same. Anyone
else sees the linked campaign (if any) read-only.

v-model is the team's campaign, or null for none. Call load() each time the
dialog opens.
-->

<template>
  <div>
    <div
      v-if="rolesLoading"
      class="py-2"
    >
      <app-spinner size="sm" /> Checking your project-group role…
    </div>

    <template v-else-if="isPoc">
      <label
        for="team-campaign"
        class="form-label mb-1"
      >
        Campaign
      </label>
      <b-form-select
        id="team-campaign"
        :model-value="selectedId"
        :options="options"
        :disabled="campaignsLoading || props.disabled"
        @update:model-value="pick"
      />
      <div class="form-text">
        With a campaign, people outside the project group can join this team
        from its QR code, and join the project group through the campaign.
      </div>
      <p
        v-if="!campaignsLoading && !hasUsableCampaign"
        class="small mt-2 mb-0"
      >
        This project group has no active campaigns.
        <a
          v-if="portalUrl"
          :href="portalUrl"
          target="_blank"
          rel="noopener"
        >
          Create a campaign in the TDEI portal <app-icon variant="open_in_new" />
        </a>
      </p>
    </template>

    <template v-else>
      <div class="form-label mb-1">
        Campaign
      </div>
      <p class="small text-body-secondary mb-0 team-campaign-readonly">
        <template v-if="campaign">
          <strong>{{ campaign.code }}</strong>. Only a POC of the project group can change it.
        </template>
        <template v-else>
          None. Ask a POC of the project group to link one, so people outside
          the group can join with this team's QR code.
        </template>
      </p>
    </template>

    <b-alert
      :model-value="!!loadError"
      variant="warning"
      class="mt-2 mb-0"
    >
      {{ loadError }}
    </b-alert>
  </div>
</template>

<script setup lang="ts">
import { tdeiUserClient } from '~/services/index';
import { campaignOptionLabel, campaignPortalUrl } from '~/util/team-invite';

import type { TdeiCampaign } from '~/types/tdei';
import type { Workspace, WorkspaceTeamCampaign } from '~/types/workspaces';

interface Props {
  disabled?: boolean;
}

// The "no campaign" option. b-form-select needs a non-null value.
const NONE = '';

const props = defineProps<Props>();
const campaign = defineModel<WorkspaceTeamCampaign | null>({ required: true });
const workspace = inject<Workspace>('workspace')!;

const campaigns = ref<TdeiCampaign[]>([]);
const isPoc = ref(false);
const rolesLoading = ref(false);
const campaignsLoading = ref(false);
const loadError = ref('');

const portalUrl = computed(() => campaignPortalUrl(import.meta.env.VITE_TDEI_PORTAL_URL, workspace.tdeiProjectGroupId));
const selectedId = computed(() => campaign.value?.id ?? NONE);
const hasUsableCampaign = computed(() => campaigns.value.some(c => c.usable));

const options = computed(() => {
  const list = [
    { value: NONE, text: 'None: only project-group members can join' },
    ...campaigns.value.map(c => ({ value: c.id, text: campaignOptionLabel(c), disabled: !c.usable }))
  ];

  // A linked campaign TDEI no longer lists (deleted) still shows as selected.
  if (campaign.value && !campaigns.value.some(c => c.id === campaign.value!.id)) {
    list.push({ value: campaign.value.id, text: `${campaign.value.code} (no longer in TDEI)`, disabled: true });
  }

  return list;
});

defineExpose({ load });

async function load() {
  isPoc.value = false;
  campaigns.value = [];
  loadError.value = '';
  rolesLoading.value = true;

  try {
    const roles = await tdeiUserClient.getMyRolesForProjectGroupById(workspace.tdeiProjectGroupId);
    isPoc.value = roles.includes('poc');
  }
  catch (e: unknown) {
    console.warn('Could not load project-group roles', e);
  }
  finally {
    rolesLoading.value = false;
  }

  if (!isPoc.value) {
    return;
  }

  campaignsLoading.value = true;
  try {
    campaigns.value = await tdeiUserClient.getProjectGroupCampaigns(workspace.tdeiProjectGroupId);
  }
  catch (e: unknown) {
    console.warn('Could not load campaigns', e);
    loadError.value = 'Couldn\'t load the project group\'s campaigns from TDEI.';
  }
  finally {
    campaignsLoading.value = false;
  }
}

function pick(value: unknown) {
  const picked = campaigns.value.find(c => c.id === value);
  campaign.value = picked ? { id: picked.id, code: picked.code } : null;
}
</script>
