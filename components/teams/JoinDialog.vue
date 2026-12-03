<!--
Team invite dialog: the QR a lead downloads or prints for an event.

With a TDEI campaign linked to the team, the QR is the invite link
/join/{workspaceId}?team={teamId}&code={campaignCode}, which also admits
people outside the project group. Without one it is the team page, which only
project-group members can use.

Only a POC of the workspace's project group can pick the campaign: TDEI lists
a group's campaigns to its POCs only, and the backend checks the same.

Test outline -> generated in test/e2e/settings-teams.spec.ts
@test e2e: a POC lead picks an active campaign; expired ones are disabled; picking links it to the team (PUT with campaignId + campaignCode) and the QR switches to the /join invite link
@test e2e: a POC lead with no active campaigns is linked to create one in the TDEI portal
@test e2e: a lead who isn't a POC sees the linked campaign's invite QR, or, with none linked, a note to ask a POC and the team-page QR
-->

<template>
  <b-modal
    ref="modal"
    :title="title"
  >
    <template v-if="props.team">
      <div
        v-if="isLead"
        class="mb-3"
      >
        <div
          v-if="rolesLoading"
          class="text-center py-2"
        >
          <app-spinner size="sm" /> Checking your project-group role…
        </div>

        <template v-else-if="isPoc">
          <label
            for="team-campaign"
            class="form-label fw-bold mb-1"
          >
            Campaign
          </label>
          <teams-campaign-picker
            id="team-campaign"
            :model-value="selectedId"
            :campaigns="campaigns"
            :linked-campaign="campaign"
            :disabled="saving"
            :loading="campaignsLoading"
            :has-more="hasMoreCampaigns"
            :total="campaignTotal"
            @update:model-value="pickCampaign"
            @load-more="loadNextCampaignPage"
          />
          <div class="form-text">
            New participants join the project group through this TDEI campaign.
            <template v-if="saving">
              <app-spinner size="sm" /> Saving…
            </template>
          </div>
          <p
            v-if="!campaignsLoading && !hasMoreCampaigns && !hasUsableCampaign"
            class="small mt-2 mb-0 no-campaigns"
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

        <p
          v-else-if="!campaign"
          class="small text-body-secondary mb-0"
        >
          No campaign is linked to this team. Ask a POC of the project group to
          pick one, so people outside the group can join with this QR.
        </p>

        <b-alert
          :model-value="!!error"
          variant="danger"
          class="mt-2 mb-0"
        >
          {{ error }}
        </b-alert>
      </div>

      <p
        v-if="!campaign"
        class="small text-body-secondary"
      >
        This QR works only for people already in the project group.
      </p>

      <teams-qr-code
        :workspace-id="workspace.id"
        :team-id="props.team.id"
        :campaign-code="campaign?.code"
        @change="updateQrCodeUrl"
      />
    </template>

    <template #footer="{ hide }">
      <a
        v-if="qrCodeUrl"
        class="btn btn-outline-secondary"
        :href="qrCodeUrl"
        :download="qrCodeFilename"
      >
        <app-icon variant="download" />
        Download QR Code
      </a>
      <b-button
        variant="primary"
        @click="hide()"
      >
        Close
      </b-button>
    </template>
  </b-modal>
</template>

<script setup lang="ts">
import slugify from '@sindresorhus/slugify';
import { BModal } from 'bootstrap-vue-next/components/BModal';
import type { ComponentExposed } from 'vue-component-type-helpers';

import { tdeiUserClient, workspacesClient } from '~/services/index';
import { campaignPortalUrl } from '~/util/team-invite';

import type { TdeiCampaign } from '~/types/tdei';
import type { Workspace, WorkspaceTeam, WorkspaceTeamCampaign } from '~/types/workspaces';

interface Props {
  team?: WorkspaceTeam;
}

// The picker's "no campaign" entry uses an empty string so the model remains a string.
const NONE = '';
const CAMPAIGN_PAGE_SIZE = 50;

const props = defineProps<Props>();
const emit = defineEmits<{ updated: [teamId: number, campaign: WorkspaceTeamCampaign | null] }>();
const workspace = inject<Workspace>('workspace')!;
const { isLead } = useWorkspaceRole();
const modal = useTemplateRef<ComponentExposed<typeof BModal>>('modal');

const campaign = ref<WorkspaceTeamCampaign | null>(null);
const campaigns = ref<TdeiCampaign[]>([]);
const isPoc = ref(false);
const rolesLoading = ref(false);
const campaignsLoading = ref(false);
const hasMoreCampaigns = ref(false);
const campaignTotal = ref<number | undefined>(undefined);
const saving = ref(false);
const error = ref('');
const qrCodeUrl = ref('');

const title = computed(() => props.team ? `Invite to ${props.team.name}` : 'Invite to team');
const teamNameSlug = computed(() => slugify(props.team?.name ?? ''));
const qrCodeFilename = computed(() => `team-${teamNameSlug.value}-qr-code.png`);
const portalUrl = computed(() => campaignPortalUrl(import.meta.env.VITE_TDEI_PORTAL_URL, workspace.tdeiProjectGroupId));
const selectedId = computed(() => campaign.value?.id ?? NONE);
const hasUsableCampaign = computed(() => campaigns.value.some(c => c.usable));
let nextCampaignPage = 1;

defineExpose({ show });

// Follow the team the dialog is showing, however it is opened.
watch(() => props.team?.id, () => {
  campaign.value = props.team?.campaign ?? null;
});

function show() {
  campaign.value = props.team?.campaign ?? null;
  error.value = '';
  modal.value!.show();

  if (isLead.value) {
    void loadCampaigns();
  }
}

async function loadCampaigns() {
  isPoc.value = false;
  campaigns.value = [];
  hasMoreCampaigns.value = false;
  campaignTotal.value = undefined;
  nextCampaignPage = 1;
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

  await loadCampaignPage(true);
}

async function loadCampaignPage(reset = false) {
  if (campaignsLoading.value || (!reset && !hasMoreCampaigns.value)) {
    return;
  }

  if (reset) {
    campaigns.value = [];
    campaignTotal.value = undefined;
    nextCampaignPage = 1;
  }

  campaignsLoading.value = true;
  try {
    const { items, total } = await tdeiUserClient.getProjectGroupCampaigns(
      workspace.tdeiProjectGroupId,
      { pageNo: nextCampaignPage, pageSize: CAMPAIGN_PAGE_SIZE }
    );
    const campaignsById = new Map(campaigns.value.map(item => [item.id, item]));
    items.forEach(item => campaignsById.set(item.id, item));
    campaigns.value = [...campaignsById.values()];
    campaignTotal.value = total;
    hasMoreCampaigns.value = total !== undefined
      ? campaigns.value.length < total
      : items.length === CAMPAIGN_PAGE_SIZE;
    if (hasMoreCampaigns.value) {
      nextCampaignPage += 1;
    }
  }
  catch (e: unknown) {
    console.warn('Could not load campaigns', e);
    error.value = 'Couldn\'t load the project group\'s campaigns from TDEI.';
  }
  finally {
    campaignsLoading.value = false;
  }
}

function loadNextCampaignPage() {
  void loadCampaignPage();
}

async function pickCampaign(value: unknown) {
  const team = props.team;
  if (!team || saving.value) {
    return;
  }

  const picked = campaigns.value.find(c => c.id === value);
  const next: WorkspaceTeamCampaign | null = picked ? { id: picked.id, code: picked.code } : null;
  if ((next?.id ?? null) === (campaign.value?.id ?? null)) {
    return;
  }

  saving.value = true;
  error.value = '';
  try {
    await workspacesClient.updateTeam(workspace.id, team.id, team.name, next);
    campaign.value = next;
    emit('updated', team.id, next);
  }
  catch (e: unknown) {
    error.value = saveErrorMessage(e);
  }
  finally {
    saving.value = false;
  }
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
      return 'Couldn\'t save the campaign. Please try again.';
  }
}

function updateQrCodeUrl(dataUrl: string) {
  qrCodeUrl.value = dataUrl;
}
</script>
