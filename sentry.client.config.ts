import * as Sentry from '@sentry/nuxt';

import { redactAppLinkCode } from '~/util/team-invite';

// Only report errors from scripts served by the deployed sites (prod, stage, dev)
// and by the editors' storage (Rapid 2, Rapid 3 and the Pathways editor).
const DEPLOYED_SCRIPT_URLS = [
  /^https:\/\/workspaces(-stage|-dev)?\.sidewalks\.washington\.edu\//,
  /^https:\/\/wsrapid\.blob\.core\.windows\.net\//
];

// A request that never got a response (offline, blocked, a dev server's fake
// host). HTTP errors from our API clients carry a status and are still reported.
const NETWORK_FAILURE = /Failed to fetch|NetworkError|Load failed/;

Sentry.init({
  dsn: 'https://59072b36b884fee8ff9a54c33b3c4557@o4510431738200064.ingest.us.sentry.io/4510546162614272',
  environment: useRuntimeConfig().public.sentryEnvironment,
  enabled: !import.meta.dev,
  allowUrls: DEPLOYED_SCRIPT_URLS,
  ignoreErrors: ['AbortError', /The operation was aborted/],
  beforeSend(event, hint) {
    const error = hint.originalException;
    if (error instanceof TypeError && NETWORK_FAILURE.test(error.message)) {
      return null;
    }
    // /app-link carries a sign-in token for AVIV ScoutRoute.
    if (event.request?.url) {
      event.request.url = redactAppLinkCode(event.request.url);
    }
    return event;
  },
  beforeBreadcrumb(breadcrumb) {
    for (const key of ['from', 'to', 'url']) {
      const value = breadcrumb.data?.[key];
      if (typeof value === 'string') {
        breadcrumb.data![key] = redactAppLinkCode(value);
      }
    }
    return breadcrumb;
  },
  integrations: [
    Sentry.consoleLoggingIntegration({
      levels: ['log', 'warn', 'error']
    })
  ]
});
