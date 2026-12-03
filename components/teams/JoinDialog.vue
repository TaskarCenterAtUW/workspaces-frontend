<!--
Team invite dialog: the QR a lead downloads or prints for an event.

With a TDEI campaign linked to the team, the QR is the invite link
/join/{workspaceId}?team={teamId}&code={campaignCode}, which also admits
people outside the project group, and the dialog shows the campaign and team
codes. Without one it is the team page, which only project-group members can
use. The campaign is picked in Team Settings, not here.

Test outline -> generated in test/e2e/settings-teams.spec.ts
@test e2e: a team with a campaign shows the /join invite QR with its campaign code and team code
@test e2e: a team without a campaign shows the team-page QR, no codes, and a note that only project-group members can use it
-->

<template>
  <b-modal
    ref="modal"
    :title="title"
  >
    <template v-if="props.team">
      <p
        v-if="!props.team.campaign"
        class="small text-body-secondary"
      >
        This QR works only for people already in the project group.
        <template v-if="isLead">
          To let anyone join, link a campaign in Team Settings.
        </template>
      </p>

      <teams-qr-code
        :workspace-id="workspace.id"
        :team-id="props.team.id"
        :campaign-code="props.team.campaign?.code"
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

import type { Workspace, WorkspaceTeam } from '~/types/workspaces';

interface Props {
  team?: WorkspaceTeam;
}

const props = defineProps<Props>();
const workspace = inject<Workspace>('workspace')!;
const { isLead } = useWorkspaceRole();
const modal = useTemplateRef<ComponentExposed<typeof BModal>>('modal');

const qrCodeUrl = ref('');

const title = computed(() => props.team ? `Invite to ${props.team.name}` : 'Invite to team');
const teamNameSlug = computed(() => slugify(props.team?.name ?? ''));
const qrCodeFilename = computed(() => `team-${teamNameSlug.value}-qr-code.png`);

defineExpose({ show });

function show() {
  modal.value!.show();
}

function updateQrCodeUrl(dataUrl: string) {
  qrCodeUrl.value = dataUrl;
}
</script>
