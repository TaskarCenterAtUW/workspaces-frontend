// Workspace invite QR landing page: /join/{workspaceId}?team={teamId}&code={campaignCode}
// Signed out, the page shows the campaign (TDEI's public lookup) with Sign in
// and Create an account, instead of going straight to SSO: a brand-new user
// signs up on the TDEI portal with the campaign code (referral registration: no
// email verification, joins the project group), and the portal sends them
// straight back here (returnTo) to sign in and join the team. Sign-in returns here with the query intact. Loading this
// page never changes membership; only the Join Team click does (the "user
// confirmation" requirement).
//
// Test outline → generated in test/e2e/join.spec.ts
// @test e2e: a link with a missing or malformed team or code shows "This invite link isn't valid" and makes no API calls
// @test e2e: a user outside the project group sees the team, workspace and project group, is told joining also adds them to the project group, and nothing is joined until they click Join Team (playwright snapshot this)
// @test e2e: a project-group member sees a confirmation that mentions only the team
// @test e2e: clicking Join Team posts the campaign code, then shows the success actions; on desktop the primary action opens /dashboard?workspace={id} (playwright snapshot this)
// @test e2e: on a phone, success offers Open in AVIV ScoutRoute, which opens the app straight from this page (iPhone: goinfogame://, Android: avivscr://; no team details, since the user has already joined), with Install and the browser as fallbacks
// @test e2e: on a phone with a sign-in link configured, Open in AVIV ScoutRoute signs the app in: the tap adds this session's refresh token (code) and SSO client (client) to the sign-in link; the page never shows the token
// @test e2e: a user already on the team sees "You're already on this team" with the success actions and no Join Team button
// @test e2e: an inactive campaign (campaignActive false) for a user outside the project group shows "This invite has expired" and no Join Team button; a project-group member can still join
// @test e2e: the invite endpoint's 404 shows "We couldn't find this invite", and its 502 shows "Couldn't load this invite" with Try again
// @test e2e: a join answered 403 (TDEI refused the code) shows "This invite has expired"
// @test e2e: a failed join (502) shows an error with Try again, and retrying sends the same request
// @test e2e: the page shows who is signed in, and Switch account signs out and keeps this page for the next sign-in
// @test e2e: signed out, the page shows the campaign code, name and description, makes no Workspaces API calls, and offers Sign in and Create an account (playwright snapshot this)
// @test e2e: signed out, Sign in goes to SSO and keeps this page for after sign-in
// @test e2e: signed out, Create an account opens the TDEI portal's /register with the campaign code and returnTo set to this invite link
// @test e2e: signed out with a code TDEI calls invalid or expired, the page says so, offers only Sign in (for project-group members), and no Create an account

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

      <template v-else-if="state === 'signed-out'">
        <div class="text-center mt-4">
          <app-icon
            variant="diversity_3"
            size="48"
            no-margin
          />
        </div>
        <h1 class="h4 mt-2 mb-4 text-center">
          You've been invited to join a team
        </h1>

        <div
          class="referral-banner mb-4"
          :class="{ 'referral-banner-expired': campaignGone }"
        >
          <div class="d-flex flex-wrap align-items-baseline gap-2">
            <span class="referral-title">Referral Code:</span>
            <span class="referral-code font-monospace">{{ params!.code.toUpperCase() }}</span>
          </div>
          <div
            v-if="campaign && (campaign.name || campaign.description)"
            class="mt-1"
          >
            <strong v-if="campaign.name">{{ campaign.name }}</strong>
            <template v-if="campaign.description">
              <template v-if="campaign.name">
                —
              </template>
              {{ campaign.description }}
            </template>
          </div>
          <div
            v-if="campaignGone"
            class="small mt-1"
          >
            This code is invalid or has expired. If you're already in the
            project group, you can still sign in and join the team.
          </div>
          <div
            v-else
            class="small text-body-secondary mt-1"
          >
            You'll join a team in TDEI Workspaces, and its project group, with
            this code.
          </div>
        </div>

        <div class="d-flex flex-column gap-2 mb-3">
          <b-button
            variant="primary"
            size="lg"
            @click="signIn"
          >
            <app-icon variant="login" /> Sign in to join
          </b-button>
          <a
            v-if="signUpUrl && !campaignGone"
            class="btn btn-outline-primary"
            :href="signUpUrl"
          >
            <app-icon variant="person_add" /> New to TDEI? Create an account
          </a>
        </div>
        <p
          v-if="signUpUrl && !campaignGone"
          class="small text-body-secondary text-center mb-0"
        >
          After you create your account, you'll come straight back here to
          sign in and join the team.
        </p>
      </template>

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
          <template v-if="avivLink">
            <a
              class="btn btn-primary btn-lg"
              :href="avivLink.openUrl"
              @click="openAviv"
            >
              <app-icon variant="open_in_new" /> Open in AVIV ScoutRoute
            </a>
            <a
              v-if="avivLink.installUrl"
              class="btn btn-outline-secondary"
              :href="avivLink.installUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              <app-icon variant="download" /> Install AVIV ScoutRoute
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
        v-if="state !== 'loading' && state !== 'signed-out'"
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
import { tdeiAuth, tdeiClient, tdeiUserClient, workspacesClient } from '~/services/index';
import { startTdeiSsoLogin, startTdeiSsoLogout } from '~/services/sso';
import {
  avivAppLink,
  avivSignInUrl,
  inviteProblemForStatus,
  parseTeamInviteParams,
  portalSignUpUrl,
  type InviteProblem
} from '~/util/team-invite';

import type { TdeiReferralCodeDetails } from '~/types/tdei';
import type { TeamInvite } from '~/types/workspaces';

type State = 'loading' | 'signed-out' | 'problem' | 'confirm' | 'success';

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
// Signed out: the campaign from TDEI's public lookup; campaignGone when TDEI
// calls the code invalid or expired.
const campaign = ref<TdeiReferralCodeDetails | null>(null);
const campaignGone = ref(false);

const problemCopy = computed(() => PROBLEM_COPY[problem.value]);
const signedInAs = computed(() => tdeiAuth.email || tdeiAuth.displayName || tdeiAuth.username);
const workspaceRoute = computed(() => `/dashboard?workspace=${params?.workspaceId}`);
const avivLink = computed(() => avivAppLink(navigator.userAgent, navigator.maxTouchPoints, {
  iosLink: import.meta.env.VITE_AVIV_IOS_LINK,
  iosSignInLink: import.meta.env.VITE_AVIV_IOS_SIGN_IN_LINK,
  iosInstallUrl: import.meta.env.VITE_AVIV_IOS_INSTALL_URL,
  androidLink: import.meta.env.VITE_AVIV_ANDROID_LINK,
  androidSignInLink: import.meta.env.VITE_AVIV_ANDROID_SIGN_IN_LINK,
  androidInstallUrl: import.meta.env.VITE_AVIV_ANDROID_INSTALL_URL
}));

const signUpUrl = computed(() => portalSignUpUrl(import.meta.env.VITE_TDEI_PORTAL_URL, params?.code ?? '', window.location.href));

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

  if (!tdeiClient.auth.ok) {
    await loadSignedOut();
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

async function loadSignedOut() {
  try {
    campaign.value = await tdeiUserClient.getReferralCodeDetails(params!.code);
    campaignGone.value = campaign.value === null;
  }
  catch (e: unknown) {
    // The banner still shows the code; sign-in and sign-up still work.
    console.warn('Could not look up the campaign', e);
  }

  state.value = 'signed-out';
}

function signIn() {
  startTdeiSsoLogin(route.fullPath);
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

// Signs AVIV in with this session, like the portal's hand-off: the tap points
// the link at the sign-in link with the refresh token added. It is set on the
// tap itself and removed straight after, so the token is current and doesn't
// sit in the page, and the navigation is still the user's tap (iOS opens app
// links only from a tap). With no sign-in link or session, the plain link opens.
function openAviv(event: MouseEvent) {
  const link = avivLink.value;
  if (!link?.signInLink || tdeiAuth.refreshTokenExpired) {
    return;
  }

  const anchor = event.currentTarget as HTMLAnchorElement;
  anchor.href = avivSignInUrl(link.signInLink, tdeiAuth.refreshToken, import.meta.env.VITE_KEYCLOAK_CLIENT_ID);
  // The navigation has its URL by now; take the token back out of the page.
  setTimeout(() => {
    anchor.href = link.openUrl;
  });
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

.referral-banner {
  padding: 0.875rem 1rem;
  border: 1px solid var(--bs-primary-border-subtle);
  border-left: 4px solid var(--bs-primary);
  border-radius: var(--bs-border-radius);
  background: var(--bs-primary-bg-subtle);

  &.referral-banner-expired {
    border-color: var(--bs-warning-border-subtle);
    border-left-color: var(--bs-warning);
    background: var(--bs-warning-bg-subtle);
  }
}

.referral-title {
  font-weight: 600;
}

.referral-code {
  font-size: 1.125rem;
  letter-spacing: 0.04em;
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
