import { test, expect } from './fixtures';

// Generated from the @test outline in pages/app-link.vue (the AVIV ScoutRoute
// hand-off page, like the TDEI portal's /app-link). Install links come from
// playwright.config.ts.

type Page = import('@playwright/test').Page;

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const appLinkPath = '/app-link/?env=dev&code=tok%2Ben&client=tdei-workspaces';

const card = (page: Page) => page.locator('.app-link-card');
const openAndroid = (page: Page) => page.getByRole('link', { name: /open android app/i });

// Records every call to the test API hosts: the page must make none.
function recordApiCalls(page: Page) {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('http://api.test/')) {
      calls.push(`${r.method()} ${r.url()}`);
    }
  });
  return calls;
}

test.describe('iPhone', () => {
  test.use({ ...phone, userAgent: IPHONE_UA });

  // @test e2e: on iPhone, the page says to tap Open in the banner at the top and offers Install iOS App, with no Android button
  test('points to the Open banner and offers Install iOS App', async ({ page }) => {
    await page.goto(appLinkPath);

    await expect(card(page).getByRole('heading', { name: /continue in our app/i })).toBeVisible();
    await expect(card(page).getByText(/tap open in the banner at the top/i)).toBeVisible();
    await expect(card(page).getByRole('link', { name: /install ios app/i }))
      .toHaveAttribute('href', 'https://install.test/ios');
    await expect(openAndroid(page)).toHaveCount(0);
  });
});

test.describe('Android', () => {
  test.use({ ...phone, userAgent: ANDROID_UA });

  // @test e2e: on Android, Open Android App carries env, code and client from this page's link into avivscr://, with Install Android App
  test('Open Android App carries the sign-in into avivscr://', async ({ page }) => {
    await page.goto(appLinkPath);

    await expect(openAndroid(page))
      .toHaveAttribute('href', 'avivscr://?env=dev&code=tok%2Ben&client=tdei-workspaces');
    await expect(card(page).getByRole('link', { name: /install android app/i }))
      .toHaveAttribute('href', 'https://install.test/android');
  });
});

// @test e2e: the page needs no sign-in, calls no API, and offers a way back to Workspaces
test('needs no sign-in, calls no API, and links back to Workspaces', async ({ page }) => {
  const calls = recordApiCalls(page);

  await page.goto(appLinkPath);

  await expect(page).toHaveURL(/\/app-link\/\?env=dev/);
  await expect(card(page).getByText(/open this link on your phone/i)).toBeVisible();
  await expect(card(page).getByRole('link', { name: /back to tdei workspaces/i }))
    .toHaveAttribute('href', '/dashboard');
  expect(calls).toEqual([]);
});

// The iOS half of the hand-off: AVIV claims /app-link on this site.
test('serves the iOS app-link file claiming /app-link for AVIV ScoutRoute', async ({ request }) => {
  const response = await request.get('/.well-known/apple-app-site-association');

  expect(response.ok()).toBe(true);
  const body = await response.json();
  expect(body.applinks.details).toEqual([
    { appID: 'G8MQVE5WWW.tech.opentoall.aviv.scoutroute', paths: ['/app-link', '/app-link/*'] }
  ]);
});
