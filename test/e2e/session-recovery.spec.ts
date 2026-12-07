import {
  expect,
  seedAuthenticatedSession,
  seedExpiredSession,
  seedRefreshableExpiredSession,
  test
} from './fixtures';
import { projectGroups } from '../mocks/fixtures';

const COLD_ROUTE_TIMEOUT = 30_000;

test('shows session recovery before loading a protected page', async ({ page }) => {
  await seedExpiredSession(page);
  await page.route('**/sso-logout**', route => route.abort());

  await page.goto('/dashboard');

  await expect.poll(() => new URL(page.url()).pathname).toBe('/session-expired');
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/dashboard');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Session Expired' })).toBeVisible();

  const logoutRequest = page.waitForRequest('**/sso-logout**');
  await page.getByRole('button', { name: 'Logout' }).click({ noWaitAfter: true });

  const logoutUrl = new URL((await logoutRequest).url());
  expect(logoutUrl.searchParams.get('redirect_uri'))
    .toBe(new URL('/logout/callback', page.url()).href);
});

test('shows session recovery when the server rejects the refresh token', async ({ page }) => {
  await seedRefreshableExpiredSession(page);
  await page.route('**/refresh-token', route => route.fulfill({
    status: 401,
    body: 'Unauthorized'
  }));

  await page.goto('/dashboard');

  await expect.poll(() => new URL(page.url()).pathname).toBe('/session-expired');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('starts SSO recovery and preserves the protected return route', async ({ page }) => {
  await seedExpiredSession(page);

  // Listen for the return-to value as it gets saved to localStorage.
  let capturedReturnTo: string | null = null;
  await page.exposeFunction('__captureReturnTo', (val: string) => {
    capturedReturnTo = val;
  });

  // Stub the SSO redirect so the browser stays on the page.
  await page.route('**/sso-redirect**', route => route.fulfill({ status: 200, body: '' }));

  await page.goto('/dashboard');
  await expect(page.getByRole('dialog')).toBeVisible();

  // Watch localStorage so we can see the return page when it's saved.
  await page.evaluate(() => {
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key: string, value: string) => {
      orig(key, value);
      if (key === 'tdei-sso-return-to-fallback') {
        (window as unknown as Record<string, (v: string) => void>).__captureReturnTo!(JSON.parse(value).path);
      }
    };
  });

  const ssoRequest = page.waitForRequest('**/sso-redirect**');
  await page.getByRole('button', { name: 'TDEI Login' }).click({ noWaitAfter: true });

  const requestUrl = new URL((await ssoRequest).url());
  const callbackUrl = new URL(requestUrl.searchParams.get('redirect_uri')!);
  expect(callbackUrl.origin + callbackUrl.pathname)
    .toBe(new URL('/auth/callback', page.url()).href);
  expect(callbackUrl.searchParams.get('returnAttempt')).toBeTruthy();
  expect(capturedReturnTo).toBe('/dashboard');
});

test('synchronizes logout across open tabs', async ({ page, context }) => {
  await seedAuthenticatedSession(page);
  const otherPage = await context.newPage();
  await seedAuthenticatedSession(otherPage);

  await page.goto('/help');
  await otherPage.goto('/help');
  await expect(otherPage.locator('.user-profile')).toContainText('Tester');
  await page.route('**/sso-logout**', route => route.abort());

  await page.locator('.user-profile').click();
  await page.locator('.user-dropdown .dropdown-item')
    .filter({ hasText: 'Logout' })
    .click({ noWaitAfter: true });

  await expect(otherPage).toHaveURL(/\/signin$/);
  await expect(otherPage.locator('.user-profile')).toHaveCount(0);
});

test('redirects an open sign-in tab after another tab signs in', async ({ page, context }) => {
  const otherPage = await context.newPage();
  await otherPage.route('**/workspaces/mine', route => route.fulfill({ json: [] }));
  await otherPage.route('**/project-group-roles/**', route => route.fulfill({ json: [] }));

  await page.goto('/signin');
  await otherPage.goto('/signin');

  // Ensure both apps have initialized before dispatching the storage event.
  await expect(page.getByRole('button', { name: 'TDEI Login', exact: true })).toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });
  await expect(otherPage.getByRole('button', { name: 'TDEI Login', exact: true })).toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });

  await page.evaluate(() => {
    localStorage.setItem('tdei-auth', JSON.stringify({
      username: 'tester',
      subject: '22222222-2222-2222-2222-222222222222',
      email: 'tester@example.com',
      displayName: 'Tester',
      accessToken: 'new-access-token',
      refreshToken: 'new-refresh-token',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      refreshExpiresAt: new Date(Date.now() + 7_200_000).toISOString()
    }));
  });

  await expect(otherPage).toHaveURL(/\/dashboard$/, {
    timeout: COLD_ROUTE_TIMEOUT
  });
  await expect(otherPage.locator('.user-profile')).toContainText('Tester');
  await expect(otherPage.getByRole('button', { name: 'TDEI Login' })).toHaveCount(0);
});

test('synchronizes renewed credentials and recoverable expiry across open tabs', async ({ page, context }) => {
  await seedAuthenticatedSession(page);
  const otherPage = await context.newPage();
  await seedAuthenticatedSession(otherPage);
  await otherPage.route('**/tdei-user/project-group-roles/**', route =>
    route.fulfill({ json: projectGroups })
  );

  await page.goto('/help');
  await otherPage.goto('/workspace/create');

  // Let both tabs finish initializing their seeded session and storage
  // listeners before expiring the shared credentials.
  await expect(page.locator('.user-profile')).toContainText('Tester', { timeout: COLD_ROUTE_TIMEOUT });
  await expect(otherPage.locator('.user-profile')).toContainText('Tester', { timeout: COLD_ROUTE_TIMEOUT });
  await expect(otherPage.getByRole('heading', {
    name: 'Create a Workspace',
    exact: true
  })).toBeVisible({ timeout: COLD_ROUTE_TIMEOUT });

  await page.evaluate(() => {
    localStorage.setItem('tdei-auth', JSON.stringify({ username: 'tester' }));
  });

  await expect(otherPage).toHaveURL(/\/session-expired\?returnTo=\/workspace\/create$/, {
    timeout: COLD_ROUTE_TIMEOUT
  });
  await expect(otherPage.getByRole('dialog', { name: 'Session Expired' })).toBeVisible();

  await page.evaluate(() => {
    localStorage.setItem('tdei-auth', JSON.stringify({
      username: 'tester',
      subject: '22222222-2222-2222-2222-222222222222',
      email: 'tester@example.com',
      displayName: 'Renewed Tester',
      accessToken: 'renewed-access-token',
      refreshToken: 'renewed-refresh-token',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      refreshExpiresAt: new Date(Date.now() + 7_200_000).toISOString()
    }));
  });

  await expect(otherPage).toHaveURL(/\/workspace\/create$/, {
    timeout: COLD_ROUTE_TIMEOUT
  });
  await expect(otherPage.getByRole('dialog', { name: 'Session Expired' })).toBeHidden();
  await expect(otherPage.locator('.user-profile')).toContainText('Renewed Tester');
});
