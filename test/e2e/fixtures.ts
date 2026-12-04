import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { myWorkspaces, USER_ID, TEST_API_BASE } from '../mocks/fixtures';

// nyc merges every istanbul JSON in this dir; coverage:combine folds the unit
// (Vitest) coverage in here too before producing the combined report.
const NYC_OUTPUT_DIR = resolve(process.cwd(), '.nyc_output');

// Harvest the istanbul counters the instrumented bundle accumulates on
// window.__coverage__. Present only when the dev server was started with
// COVERAGE=true (vite-plugin-istanbul); a no-op otherwise, so plain e2e runs are
// unaffected. Called at end of test while the page is still open.
async function collectCoverage(page: Page) {
  let coverage: unknown;
  try {
    coverage = await page.evaluate(() => (window as unknown as { __coverage__?: unknown }).__coverage__);
  }
  catch {
    return; // page already closed or navigated away
  }
  if (!coverage) return;

  if (!existsSync(NYC_OUTPUT_DIR)) mkdirSync(NYC_OUTPUT_DIR, { recursive: true });
  writeFileSync(resolve(NYC_OUTPUT_DIR, `e2e-${randomUUID()}.json`), JSON.stringify(coverage));
}

// The display name shown in the navbar for the seeded session.
export const TEST_USER = { subject: USER_ID, displayName: 'Tester' };

// Seeds a valid TDEI session into localStorage before any app code runs, so
// services/index.ts constructs tdeiAuth in an authenticated state. The access
// token expires a day after the page loads, so it stays valid for the whole test
// and the auto-refresh timer never fires. Don't push it past about 24 days: the
// refresh delay goes to setTimeout, which fires at once for any delay above
// 2^31-1 ms, and the app would then retry the refresh in a loop.
export async function seedAuthenticatedSession(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem('tdei-auth', JSON.stringify({
      username: 'tester',
      subject: user.subject,
      email: 'tester@example.com',
      displayName: user.displayName,
      accessToken: 'fake-access-token',
      refreshToken: 'fake-refresh-token',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      refreshExpiresAt: '2099-01-01T00:00:00.000Z'
    }));
  }, TEST_USER);
}

export async function seedExpiredSession(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem('tdei-auth', JSON.stringify({
      username: 'tester',
      subject: user.subject,
      email: 'tester@example.com',
      displayName: user.displayName,
      accessToken: 'expired-access-token',
      refreshToken: 'expired-refresh-token',
      expiresAt: '2000-01-01T00:00:00.000Z',
      refreshExpiresAt: '2000-01-01T00:00:00.000Z'
    }));
  }, TEST_USER);
}

export async function seedRefreshableExpiredSession(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem('tdei-auth', JSON.stringify({
      username: 'tester',
      subject: user.subject,
      email: 'tester@example.com',
      displayName: user.displayName,
      accessToken: 'expired-access-token',
      refreshToken: 'server-rejected-refresh-token',
      expiresAt: '2000-01-01T00:00:00.000Z',
      refreshExpiresAt: '2099-01-01T00:00:00.000Z'
    }));
  }, TEST_USER);
}

// Pre-selects a project group in sessionStorage so dashboard.vue's
// getLastProjectGroupId() restores it on load (the dashboard reads this
// synchronously during setup).
/**
 * A gate for a route handler to wait at: `reached` settles once a request has arrived at
 * `pass()`, which returns once `open()` is called.
 */
export function gate() {
  let open!: () => void;
  let arrive!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });

  return {
    reached,
    open,
    pass: async () => {
      arrive();
      await opened;
    }
  };
}

/** Follows a link within the app (no reload), as the app's own links do. */
export async function followLink(page: Page, url: string) {
  await page.evaluate(to => (document.querySelector('#__nuxt') as any).__vue_app__
    .config.globalProperties.$router.push(to), url);
}

export async function seedProjectGroupSelection(page: Page, group: { id: string; name: string }) {
  await page.addInitScript((g) => {
    sessionStorage.setItem('tdei-selected-project-group', JSON.stringify(g));
  }, group);
}

// A blank map style, served in place of OpenFreeMap's (util/map-style.ts
// OPENFREEMAP_STYLE_URL). `glyphs` lets a map add a text (symbol) layer, which
// the style spec rejects without it; no glyph is requested unless one does.
export const BLANK_MAP_STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {},
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#ffffff' } }
  ]
};

// A 1x1 opaque grey PNG, served for every Bing imagery tile (review and merge maps).
const GREY_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNoaGgAAAMEAYFL09IQAAAAAElFTkSuQmCC',
  'base64'
);

// Headless Chromium renders maplibre through SwiftShader (software WebGL2), so
// maps really load in e2e. These stubs keep them off the network: maplibre
// fires 'load' only once every style and tile request has settled, so none may
// hang. Sentry's reports are swallowed too. Tests can override any of these
// routes, since a route registered later wins.
export async function stubMapNetwork(page: Page) {
  await page.route('https://tiles.openfreemap.org/styles/**', route =>
    route.fulfill({ json: BLANK_MAP_STYLE })
  );
  await page.route('https://ecn.*.tiles.virtualearth.net/**', route =>
    route.fulfill({ contentType: 'image/png', body: GREY_TILE })
  );
  await page.route('https://*.ingest.us.sentry.io/**', route =>
    route.fulfill({ status: 200, body: '' })
  );
}

// Playwright test fixture that stubs the API in the browser, reusing the same
// canned data as the Vitest MSW handlers (test/mocks/fixtures.ts). This keeps a
// single source of truth for response payloads across both test layers.
//
// We use page.route() rather than running MSW's browser worker so no test-only
// code has to ship in the app bundle. If you later want literal MSW handler
// reuse in the browser, add `playwright-msw` or start the MSW worker behind a
// test flag.
export const test = base.extend({
  page: async ({ page }, use) => {
    await stubMapNetwork(page);

    // On the dev server, a runtime error in any open page makes Nuxt push its
    // error overlay into every open page, including other workers' tests. The
    // overlay takes the focus when it mounts, which closes an open list or menu
    // mid-test. Production builds have no overlay, so this changes nothing there.
    await page.route('**/__nuxt_dev__/error-overlay/**', route => route.fulfill({ status: 404 }));

    await page.route(`${TEST_API_BASE}workspaces/mine`, route =>
      route.fulfill({ json: myWorkspaces })
    );

    // Add further stubs here as flows need them, e.g.:
    // await page.route(`${TEST_API_BASE}workspaces/ws-1`, route => route.fulfill({ json: ... }))

    await use(page);

    // Runs during fixture teardown, before Playwright closes the page.
    await collectCoverage(page);
  }
});

export { expect };
