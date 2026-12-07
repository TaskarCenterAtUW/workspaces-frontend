<!--
On a phone, offers the AVIV ScoutRoute app for a team invite, like the TDEI
portal's /app-link page: on iPhone, iOS shows an "Open" banner at the top of
the page (once the app handles this site's /join links); on Android, an Open
button follows the app's link. Both offer the install link. Shows nothing on
desktop, or when nothing is configured (see .env.example, AVIV ScoutRoute).

Test outline -> generated in test/e2e/join.spec.ts
@test e2e: on Android, the invite page offers Open Android App with the invite in the app link, and Install, above the browser join
@test e2e: on iPhone, the invite page points to the Open banner and offers Install, with no Android open button
@test e2e: on desktop, the invite page shows no app card
-->

<template>
  <b-card
    v-if="handoff"
    class="aviv-card mb-3 text-center"
  >
    <h2 class="h6 mb-2">
      Continue in AVIV ScoutRoute
    </h2>
    <p class="small mb-3">
      <template v-if="handoff.banner">
        If you have the app, tap <strong>Open</strong> in the banner at the
        top of this page.
      </template>
      <template v-else-if="handoff.openUrl">
        If you have the app, tap <strong>Open Android App</strong>.
      </template>
      <template v-else>
        Collect data for this team on your phone with the AVIV ScoutRoute app.
      </template>
      <template v-if="handoff.installUrl">
        Don't have it? Install it first.
      </template>
    </p>

    <div class="d-grid gap-2">
      <a
        v-if="handoff.openUrl"
        class="btn btn-primary"
        :href="handoff.openUrl"
      >
        <app-icon variant="open_in_new" /> Open Android App
      </a>
      <a
        v-if="handoff.installUrl"
        class="btn btn-outline-secondary"
        :href="handoff.installUrl"
        target="_blank"
        rel="noopener noreferrer"
      >
        <app-icon variant="download" />
        {{ handoff.platform === 'ios' ? 'Install iOS App' : 'Install Android App' }}
      </a>
    </div>

    <template #footer>
      <span class="small text-body-secondary">Or join here in your browser.</span>
    </template>
  </b-card>
</template>

<script setup lang="ts">
import { avivHandoff, type TeamInviteParams } from '~/util/team-invite';

interface Props {
  invite: TeamInviteParams;
}

const props = defineProps<Props>();

const handoff = computed(() => avivHandoff(
  navigator.userAgent,
  navigator.maxTouchPoints,
  {
    joinLink: import.meta.env.VITE_AVIV_JOIN_LINK,
    iosInstallUrl: import.meta.env.VITE_AVIV_IOS_INSTALL_URL,
    androidInstallUrl: import.meta.env.VITE_AVIV_ANDROID_INSTALL_URL,
    iosAppLinks: import.meta.env.VITE_AVIV_IOS_APP_LINKS
  },
  props.invite
));
</script>

<style lang="scss" scoped>
.aviv-card {
  border-color: var(--bs-primary-border-subtle);
}
</style>
