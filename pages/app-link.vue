<!--
AVIV ScoutRoute hand-off page, like the TDEI portal's /app-link page.

The invite page (/join) opens /app-link/?env=…&code=…&client=… on iPhone after
a team join. AVIV claims /app-link here (public/.well-known/apple-app-site-
association), so Safari shows an Open banner at the top; it opens the app with
this link, and AVIV signs in with code (a refresh token) and client (its SSO
client). On Android, Open Android App follows avivscr:// with the same values.
The page needs no sign-in and calls no API.

Test outline -> generated in test/e2e/app-link.spec.ts
@test e2e: on iPhone, the page says to tap Open in the banner at the top and offers Install iOS App, with no Android button
@test e2e: on Android, Open Android App carries env, code and client from this page's link into avivscr://, with Install Android App
@test e2e: the page needs no sign-in, calls no API, and offers a way back to Workspaces
-->

<template>
  <app-page class="app-link-page">
    <b-card class="app-link-card mx-auto mt-4 text-center">
      <template #header>
        <h1 class="h5 mb-0">
          Continue in our App
        </h1>
      </template>

      <p>
        <template v-if="platform === 'ios'">
          If you have AVIV ScoutRoute installed, tap <strong>Open</strong> in
          the banner at the top.
        </template>
        <template v-else-if="platform === 'android'">
          If you have AVIV ScoutRoute installed, tap
          <strong>Open Android App</strong> below.
        </template>
        <template v-else>
          Open this link on your phone to continue in AVIV ScoutRoute.
        </template>
        <template v-if="installUrl">
          <br>
          If you don't have the app, you can download it below.
        </template>
      </p>

      <div class="d-grid gap-2">
        <a
          v-if="platform === 'android'"
          class="btn btn-primary"
          :href="androidLink"
        >
          <app-icon variant="open_in_new" /> Open Android App
        </a>
        <a
          v-if="installUrl"
          class="btn btn-outline-secondary"
          :href="installUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          <app-icon variant="download" />
          {{ platform === 'ios' ? 'Install iOS App' : 'Install Android App' }}
        </a>
        <nuxt-link
          class="btn btn-link"
          to="/dashboard"
        >
          Back to TDEI Workspaces
        </nuxt-link>
      </div>
    </b-card>
  </app-page>
</template>

<script setup lang="ts">
import { avivAndroidLink, isIosDevice, isMobileDevice } from '~/util/team-invite';

const route = useRoute();

const platform = computed<'ios' | 'android' | null>(() => {
  if (!isMobileDevice(navigator.userAgent, navigator.maxTouchPoints)) {
    return null;
  }

  return isIosDevice(navigator.userAgent, navigator.maxTouchPoints) ? 'ios' : 'android';
});

const androidLink = computed(() => avivAndroidLink(route.query));

const installUrl = computed(() => {
  const url = platform.value === 'ios'
    ? import.meta.env.VITE_AVIV_IOS_INSTALL_URL
    : platform.value === 'android' ? import.meta.env.VITE_AVIV_ANDROID_INSTALL_URL : '';
  return url?.trim() || null;
});
</script>

<style lang="scss" scoped>
.app-link-card {
  max-width: 480px;
}
</style>
