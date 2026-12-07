<!--
  Test outline → generated in test/unit/components/SigninForm.test.ts and test/e2e/signin.spec.ts
  @test e2e: an unauthenticated user starts TDEI SSO from the TDEI Login button
  @test e2e: registration and password recovery link back to the configured TDEI Portal pages
  @test unit: shows the "Welcome!" heading, "Sign in with your TDEI account." and an enabled "TDEI Login" button, with no username or password fields and no Sign In button
  @test unit: clicking "TDEI Login" disables it, relabels it "Redirecting...", and starts TDEI single sign-on set to return to /dashboard, or to the full path of the page the sign-in guard remembered when there is one
  @test unit: when the browser restores the sign-in page from its back-forward cache (e.g. the user pressed Back on TDEI's login page), "TDEI Login" is enabled and reads "TDEI Login" again
  @test unit: in the "TDEI account" navigation, "Register Now" and "Forgot Password?" link to /register and /ForgotPassword on VITE_TDEI_PORTAL_URL; if that setting is missing or not an absolute URL, the card still renders and both links have an empty href
-->
<template>
  <div class="signin-card card">
    <form
      class="card-body signin-card-body"
      @submit.prevent
    >
      <div class="signin-header">
        <app-logo />
        <h1 class="signin-title">
          Welcome!
        </h1>
        <p class="signin-subtitle">
          Sign in with your TDEI account.
        </p>
      </div>

      <button
        type="button"
        class="btn btn-primary signin-submit"
        :disabled="ssoPending"
        @click="handleSsoLogin"
      >
        {{ ssoPending ? 'Redirecting...' : 'TDEI Login' }}
      </button>

      <nav
        class="signin-account-links"
        aria-label="TDEI account"
      >
        <p class="signin-register-prompt">
          New to TDEI?
          <a :href="registerUrl">Register Now</a>
        </p>
        <a :href="forgotPasswordUrl">Forgot Password?</a>
      </nav>
    </form>
  </div>
</template>

<script setup lang="ts">
import { LoadingContext } from '~/services/loading'
import { tdeiClient, osmClient } from '~/services/index'
import { getStoredSsoReturnTo, startTdeiSsoLogin } from '~/services/sso'


const ssoPending = ref(false)
const tdeiPortalUrl = import.meta.env.VITE_TDEI_PORTAL_URL

// Build a portal link defensively: a missing or non-absolute VITE_TDEI_PORTAL_URL
// makes `new URL()` throw, and since this runs at <script setup> top level it
// would take down the entire signin page. Fall back to an empty href instead.
function portalLink(path: string): string {
  try {
    return new URL(path, tdeiPortalUrl).toString();
  }
  catch {
    return '';
  }
}

const registerUrl = portalLink('/register')
const forgotPasswordUrl = portalLink('/ForgotPassword')

function handleSsoLogin() {
  ssoPending.value = true

  // "Switch account" reloads the page, so use the page we saved before logging out.
  const rememberedRoute = window.rememberRoute
  const returnTo = typeof rememberedRoute?.fullPath === 'string'
    ? rememberedRoute.fullPath
    : getStoredSsoReturnTo()
  startTdeiSsoLogin(returnTo)
}

// Back from TDEI's login page can restore this page from the browser's
// back-forward cache just as it was left, still "Redirecting...".
function onPageShow(event: PageTransitionEvent) {
  if (event.persisted) {
    ssoPending.value = false;
  }
}

onMounted(() => window.addEventListener('pageshow', onPageShow));
onBeforeUnmount(() => window.removeEventListener('pageshow', onPageShow));
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.signin-card {
  width: 100%;
  max-width: 450px;
  margin: 0 auto;
  border: 1px solid rgba($text-navy, 0.18);
  border-radius: 10px;
  box-shadow: $box-shadow-lg;
  background: rgba(255, 255, 255, 0.96);
}

.signin-card-body {
  padding: 2rem 1.5rem 1.75rem;
}

.signin-header {
  margin-bottom: 2rem;
}

.signin-header .app-logo {
  width: 80px;
  margin: 0 0 15px;
}

.signin-title {
  margin-bottom: 2px;
  font-size: 26px;
  font-weight: 300;
  color: $text-navy;
}

.signin-subtitle {
  margin-bottom: 0;
  font-size: 0.875rem;
  color: var(--secondary-color);
}

.signin-submit {
  width: 100%;
  min-height: 52px;
  margin-top: 0.75rem;
  font-size: 0.9375rem;

  &:disabled {
    background-color: #8b72b4;
    border-color: #8b72b4;
    color: #ffffff;
    opacity: 0.8;
    cursor: not-allowed;
  }
}

.signin-account-links {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  margin-top: 2rem;
  font-size: 0.9375rem;
  line-height: 1.5;
  color: $text-navy;

  a {
    color: $primary;
    font-weight: 600;
    text-decoration: none;

    &:hover {
      color: $primary-hover;
      text-decoration: none;
    }
  }
}

.signin-register-prompt {
  margin: 0;
}

@include media-breakpoint-down(sm) {
  .signin-card {
    max-width: 100%;
    border: none;
    border-radius: 0;
    box-shadow: none;
    min-height: calc(100vh - 60px);
    background: rgba(255, 255, 255, 0.92);
  }

  .signin-card-body {
    padding: 1.5rem 1rem 1.5rem;
  }
}
</style>
