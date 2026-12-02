// Workspace invite QR landing page: /join/{workspaceId}?team={teamId}&code={campaignCode}
// Sign-in is handled by middleware/auth.global.ts, which returns here with the
// query intact. Loading this page never changes membership; only the Join Team
// click does (the "user confirmation" requirement).
//
// Test outline → generated in test/e2e/join.spec.ts
// @test e2e: a link with a missing or malformed team or code shows "This invite link isn't valid" and makes no API calls
// @test e2e: a user outside the project group sees the team, workspace and project group, is told joining also adds them to the project group, and nothing is joined until they click Join Team (playwright snapshot this)
// @test e2e: a project-group member sees a confirmation that mentions only the team
// @test e2e: clicking Join Team posts the campaign code, then shows the success actions; on desktop the primary action opens /dashboard?workspace={id} (playwright snapshot this)
// @test e2e: on a phone, success offers Open in AVIV ScoutRoute when a deep link is configured, with the browser as a fallback
// @test e2e: a user already on the team sees "You're already on this team" with the success actions and no Join Team button
// @test e2e: an inactive campaign (campaignActive false) for a user outside the project group shows "This invite has expired" and no Join Team button; a project-group member can still join
// @test e2e: the invite endpoint's 404 shows "We couldn't find this invite", and its 502 shows "Couldn't load this invite" with Try again
// @test e2e: a join answered 403 (TDEI refused the code) shows "This invite has expired"
// @test e2e: a failed join (502) shows an error with Try again, and retrying sends the same request
// @test e2e: the page shows who is signed in, and Switch account signs out and keeps this page for the next sign-in

<template>
  <app-page class="join-page">
    <div class="join-card mx-auto">
      <div
        v-if="state === 'loading'"
        class="text-center py-5"
        aria-live="polite"
      >
        <app-spinner />
        <div class="mt-3">
          Loading your invite…
        </div>
      </div>

      <template v-else-if="state === 'problem'">
        <div class="text-center mt-4">
          <app-icon
            :variant="problemCopy.icon"
            size="48"
            no-margin
          />
        </div>
        <h1 class="h4 mt-2 mb-3 text-center">
          {{ problemCopy.title }}
        </h1>
        <p class="text-center mb-4">
          {{ problemCopy.body }}
        </p>
        <div class="text-center d-flex flex-column gap-2 align-items-center">
          <b-button
            v-if="problem === 'unavailable'"
            variant="primary"
            @click="load"
          >
            <app-icon variant="refresh" /> Try again
          </b-button>
          <return-to-dashboard-button />
        </div>
      </template>

      <template v-else-if="invite">
        <div class="text-center mt-4">
          <app-icon
            :variant="state === 'success' ? 'check_circle' : 'diversity_3'"
            size="48"
            no-margin
          />
        </div>

        <h1 class="h4 mt-2 mb-4 text-center">
          <template v-if="state === 'success' && alreadyOnTeam">
            You're already on this team
          </template>
          <template v-else-if="state === 'success'">
            You've joined the team
          </template>
          <template v-else>
            You've been invited to join a team
          </template>
        </h1>

        <b-card class="mb-3">
          <dl class="mb-0 invite-details">
            <dt>Team</dt>
            <dd class="h5">
              {{ invite.teamName }}
            </dd>
            <dt>Workspace</dt>
            <dd>{{ invite.workspaceTitle }}</dd>
            <template v-if="invite.projectGroupName">
              <dt>Project group</dt>
              <dd>{{ invite.projectGroupName }}</dd>
            </template>
          </dl>
        </b-card>

        <template v-if="state === 'confirm'">
          <p
            v-if="!invite.alreadyInProjectGroup"
            class="small text-body-secondary"
          >
            <template v-if="invite.projectGroupName">
              Joining also adds you to the project group
              <strong>{{ invite.projectGroupName }}</strong>.
            </template>
            <template v-else>
              Joining also adds you to the project group that owns this workspace.
            </template>
          </p>

          <b-alert
            :model-value="!!joinError"
            variant="danger"
            class="mb-3"
          >
            {{ joinError }}
          </b-alert>

          <b-button
            variant="primary"
            size="lg"
            class="w-100 mb-3"
            :disabled="joining"
            @click="join"
          >
            <app-spinner
              v-if="joining"
              size="sm"
            />
            <template v-else-if="joinError">
              <app-icon variant="refresh" /> Try again
            </template>
            <template v-else>
              <app-icon variant="how_to_reg" /> Join Team
            </template>
          </b-button>
        </template>

        <div
          v-else-if="state === 'success'"
          class="d-flex flex-column gap-2 mb-3"
        >
          <template v-if="scoutRouteLink">
            <a
              class="btn btn-primary btn-lg"
              :href="scoutRouteLink"
            >
              <app-icon variant="open_in_new" /> Open in AVIV ScoutRoute
            </a>
            <nuxt-link
              class="btn btn-link"
              :to="workspaceRoute"
            >
              Open in browser instead
            </nuxt-link>
          </template>
          <nuxt-link
            v-else
            class="btn btn-primary btn-lg"
            :to="workspaceRoute"
          >
            <app-icon variant="edit_location_alt" /> Open workspace
          </nuxt-link>
        </div>
      </template>

      <p
        v-if="state !== 'loading'"
        class="text-center small text-body-secondary mt-4 mb-0 signed-in-as"
      >
        Signed in as <strong>{{ signedInAs }}</strong>.
        <b-button
          variant="link"
          size="sm"
          class="p-0 align-baseline"
          @click="switchAccount"
        >
          Not you? Switch account
        </b-button>
      </p>
    </div>
  </app-page>
</template>

<script setup lang="ts">
import { tdeiAuth, tdeiClient, workspacesClient } from '~/services/index';
import { startTdeiSsoLogout } from '~/services/sso';
import {
  buildScoutRouteLink,
  inviteProblemForStatus,
  isMobileDevice,
  parseTeamInviteParams,
  type InviteProblem
} from '~/util/team-invite';

import type { TeamInvite } from '~/types/workspaces';

type State = 'loading' | 'problem' | 'confirm' | 'success';

const PROBLEM_COPY: Record<InviteProblem, { icon: string; title: string; body: string }> = {
  'invalid': {
    icon: 'link_off',
    title: 'This invite link isn\'t valid',
    body: 'Check that you scanned the whole QR code, or ask your workspace lead for a new one.'
  },
  'expired': {
    icon: 'event_busy',
    title: 'This invite has expired',
    body: 'Its campaign has ended or was turned off. Ask your workspace lead for a new QR code.'
  },
  'not-found': {
    icon: 'search_off',
    title: 'We couldn\'t find this invite',
    body: 'The team may have been deleted or given a new QR code. Ask your workspace lead for a new one.'
  },
  'unavailable': {
    icon: 'cloud_off',
    title: 'Couldn\'t load this invite',
    body: 'Something went wrong on our side. Please try again in a moment.'
  }
};

const route = useRoute();
const params = parseTeamInviteParams(route.params.workspaceId, route.query.team, route.query.code);

const state = ref<State>('loading');
const problem = ref<InviteProblem>('invalid');
const invite = ref<TeamInvite | null>(null);
const alreadyOnTeam = ref(false);
const joining = ref(false);
const joinError = ref('');

const problemCopy = computed(() => PROBLEM_COPY[problem.value]);
const signedInAs = computed(() => tdeiAuth.email || tdeiAuth.displayName || tdeiAuth.username);
const workspaceRoute = computed(() => `/dashboard?workspace=${params?.workspaceId}`);
const scoutRouteLink = computed(() => {
  if (!params || !isMobileDevice(navigator.userAgent, navigator.maxTouchPoints)) {
    return null;
  }

  return buildScoutRouteLink(import.meta.env.VITE_SCOUTROUTE_WORKSPACE_LINK, params.workspaceId);
});

function statusOf(e: unknown): number | undefined {
  const response = (e as { response?: unknown } | null)?.response;
  return response instanceof Response ? response.status : undefined;
}

function showProblem(p: InviteProblem) {
  problem.value = p;
  state.value = 'problem';
}

async function load() {
  if (!params) {
    showProblem('invalid');
    return;
  }

  state.value = 'loading';

  try {
    invite.value = await workspacesClient.getTeamInvite(params.workspaceId, params.teamId, params.code);
  }
  catch (e: unknown) {
    showProblem(inviteProblemForStatus(statusOf(e), 'invite'));
    return;
  }

  if (invite.value.alreadyOnTeam) {
    alreadyOnTeam.value = true;
    state.value = 'success';
  }
  else if (!invite.value.campaignActive && !invite.value.alreadyInProjectGroup) {
    // Project-group members don't need the campaign: the backend skips TDEI
    // for them, so their join still works.
    showProblem('expired');
  }
  else {
    state.value = 'confirm';
  }
}

async function join() {
  if (!params || !invite.value || joining.value) {
    return;
  }

  joining.value = true;
  joinError.value = '';

  try {
    await workspacesClient.joinTeam(params.workspaceId, params.teamId, params.code);
  }
  catch (e: unknown) {
    const p = inviteProblemForStatus(statusOf(e), 'join');
    if (p === 'unavailable') {
      joinError.value = 'Couldn\'t join right now. Please try again.';
    }
    else {
      showProblem(p);
    }
    return;
  }
  finally {
    joining.value = false;
  }

  if (!invite.value.alreadyInProjectGroup) {
    // The backend drops its cached copy of the user's project groups; refresh
    // the TDEI session too so this app sees the new membership.
    try {
      await tdeiClient.refreshToken();
    }
    catch (e: unknown) {
      console.warn('Joined, but could not refresh the TDEI session.', e);
    }
  }

  state.value = 'success';
}

function switchAccount() {
  tdeiClient.logout();
  startTdeiSsoLogout(route.fullPath);
}

onMounted(load);
</script>

<style lang="scss" scoped>
.join-card {
  max-width: 480px;
}

.invite-details {
  dt {
    font-weight: normal;
    font-size: 0.8125rem;
    color: var(--bs-secondary-color);
  }

  dd {
    margin-bottom: 0.75rem;

    &:last-child {
      margin-bottom: 0;
    }
  }
}
</style>
