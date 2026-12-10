import { gate, test, expect, seedAuthenticatedSession, TEST_USER } from './fixtures';
import { recordContract } from './contract';
import { TEST_API_BASE } from '../mocks/fixtures';

// Generated from the @test outline in pages/join/[workspaceId].vue, the page
// a team invite QR opens.
//
// The page calls:
//   - GET  workspaces/{id}/teams/{teamId}/invite?code=…  to load the invite
//   - POST workspaces/{id}/teams/{teamId}/members  { campaignCode }  to join
//   - TDEI refresh-token, after a join that added the user to the project group

type Page = import('@playwright/test').Page;

const WORKSPACE_ID = 123;
const TEAM_ID = 456;
const CODE = 'ABC123';
const joinPath = `/join/${WORKSPACE_ID}?team=${TEAM_ID}&code=${CODE}`;
const inviteUrl = `${TEST_API_BASE}workspaces/${WORKSPACE_ID}/teams/${TEAM_ID}/invite**`;
const membersUrl = `${TEST_API_BASE}workspaces/${WORKSPACE_ID}/teams/${TEAM_ID}/members`;

test.beforeEach(async ({ page }) => {
  await page.route(
    `${TEST_API_BASE}tdei-user/project-group-roles/${TEST_USER.subject}?page_size=10000&page_no=1&sort_by=name`,
    route => route.fulfill({ json: [] })
  );
});

// A sample invite. An expired campaign still comes back as a 200, just with
// campaignActive false and no campaign details.
function anInvite(overrides: { inProjectGroup?: boolean; onTeam?: boolean; active?: boolean; projectGroupName?: string | null } = {}) {
  const active = overrides.active ?? true;
  return {
    workspaceId: WORKSPACE_ID,
    workspaceTitle: 'Seattle Sidewalks',
    teamId: TEAM_ID,
    teamName: 'Team A',
    projectGroupId: '0b6c1f9e-2222-4222-8222-222222222222',
    projectGroupName: overrides.projectGroupName === undefined ? 'City of Seattle' : overrides.projectGroupName,
    campaignActive: active,
    campaignName: active ? 'Team A onboarding' : null,
    campaignValidFrom: active ? '2026-11-11T18:30:00Z' : null,
    campaignValidTo: null,
    alreadyInProjectGroup: overrides.inProjectGroup ?? false,
    alreadyOnTeam: overrides.onTeam ?? false
  };
}

const joinedUser = { id: 9, auth_uid: '0b6c1f9e-3333-4333-8333-333333333333', email: 'tester@example.com', display_name: 'Tester' };

async function stubInvite(page: Page, invite: object) {
  await page.route(inviteUrl, route => route.fulfill({ json: invite }));
}

async function stubJoin(page: Page, onPost: (body: unknown) => object = () => ({ json: joinedUser })) {
  const bodies: unknown[] = [];
  await page.route(membersUrl, (route) => {
    const body = route.request().postDataJSON();
    bodies.push(body);
    return route.fulfill(onPost(body));
  });
  return bodies;
}

const joinButton = (page: Page) => page.getByRole('button', { name: /join team/i });
const card = (page: Page) => page.locator('.join-card');

// @test e2e: a link with a missing or malformed team or code shows "This invite link isn't valid" and makes no API calls
test.describe('invalid links', () => {
  for (const path of [
    `/join/${WORKSPACE_ID}?team=${TEAM_ID}`,
    `/join/${WORKSPACE_ID}?code=${CODE}`,
    `/join/${WORKSPACE_ID}?team=abc&code=${CODE}`,
    `/join/abc?team=${TEAM_ID}&code=${CODE}`
  ]) {
    test(`shows invalid for ${path}`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      let apiCalls = 0;
      await page.route(`${TEST_API_BASE}workspaces/*/teams/**`, (route) => {
        apiCalls++;
        return route.abort();
      });

      await page.goto(path);

      await expect(page.getByRole('heading', { name: /invite link isn't valid/i })).toBeVisible();
      await expect(joinButton(page)).toHaveCount(0);
      expect(apiCalls).toBe(0);
    });
  }
});

// @test e2e: a user outside the project group sees the team, workspace and project group, is told joining also adds them to the project group, and nothing is joined until they click Join Team (playwright snapshot this)
test('a user outside the project group confirms before anything is joined', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: false }));
  const bodies = await stubJoin(page);

  await page.goto(joinPath);

  await expect(joinButton(page)).toBeVisible();
  await expect(card(page).getByText('Team A')).toBeVisible();
  await expect(card(page).getByText('Seattle Sidewalks')).toBeVisible();
  await expect(card(page).getByText(/joining also adds you to the project group/i)).toBeVisible();
  await expect(card(page)).toMatchAriaSnapshot();

  // Viewing the invite must not join anything.
  expect(bodies).toHaveLength(0);
});

// @test e2e: a project-group member sees a confirmation that mentions only the team
test('a project-group member is not told about joining the project group', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: true }));

  await page.goto(joinPath);

  await expect(joinButton(page)).toBeVisible();
  await expect(card(page).getByText(/joining also adds you to the project group/i)).toHaveCount(0);
});

// @test e2e: clicking Join Team posts the campaign code, then shows the success actions; on desktop the primary action opens /dashboard?workspace={id} (playwright snapshot this)
test('joining posts the code and offers to open the workspace on desktop', async ({ page }) => {
  // The deployed OpenAPI fixture does not expose the invite-read route yet.
  // Keep validating the join request while excluding only that known route.
  const contract = recordContract(page, {
    ignoredPaths: [`workspaces/${WORKSPACE_ID}/teams/${TEAM_ID}/invite`]
  });
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: false }));
  const bodies = await stubJoin(page);
  let refreshed = false;
  await page.route('**/tdei/refresh-token', (route) => {
    refreshed = true;
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return route.fulfill({ json: {
      // Same user as the seeded session: a different sub would count as an
      // account switch, and the page would reload instead of showing success.
      access_token: `${b64({ alg: 'none' })}.${b64({ sub: TEST_USER.subject, email: 'tester@example.com', name: 'Tester' })}.sig`,
      refresh_token: 'new-refresh-token',
      expires_in: 3600,
      refresh_expires_in: 7200
    } });
  });

  await page.goto(joinPath);
  await joinButton(page).click();

  await expect(page.getByRole('heading', { name: /you've joined the team/i })).toBeVisible();
  expect(bodies).toEqual([{ campaignCode: CODE }]);
  expect(refreshed).toBe(true);

  const open = page.getByRole('link', { name: /open workspace/i });
  await expect(open).toHaveAttribute('href', `/dashboard?workspace=${WORKSPACE_ID}`);
  await expect(page.getByRole('link', { name: /scoutroute/i })).toHaveCount(0);
  await expect(card(page)).toMatchAriaSnapshot();
  expect(contract.violations()).toEqual([]);
});

// projectGroupName is null when TDEI can't give us the group's name.
test('an unnamed project group is described without a name', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: false, projectGroupName: null }));

  await page.goto(joinPath);

  await expect(card(page).getByText(/joining also adds you to the project group that owns this workspace/i)).toBeVisible();
  await expect(card(page).getByText('Project group', { exact: true })).toHaveCount(0);
});

// @test e2e: on a phone, success offers Open in AVIV ScoutRoute (iPhone: this site's /app-link/ page, like the portal's; Android: avivscr://; no team details, since the user has already joined), with Install and the browser as fallbacks
// @test e2e: with AVIV sign-in on, Open in AVIV ScoutRoute signs the app in: the tap adds this session's refresh token (code) and SSO client (client) to the link, then takes the token back out of the page
// The AVIV settings for these tests are in playwright.config.ts.
test.describe('on a phone', () => {
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const openInAviv = (page: Page) => page.getByRole('link', { name: /open in aviv scoutroute/i });
  const signedIn = 'code=fake-refresh-token&client=tdei-workspaces';

  // Clicks the button and returns the link it went to, without leaving the page.
  async function tapOpenInAviv(page: Page): Promise<string> {
    await page.evaluate(() => {
      document.addEventListener('click', (e) => {
        const a = (e.target as Element).closest('a');
        (window as unknown as { __tapped: string }).__tapped = a?.href ?? '';
        e.preventDefault();
      }, { once: true });
    });
    await openInAviv(page).click();
    return page.evaluate(() => (window as unknown as { __tapped: string }).__tapped);
  }

  async function joinOnPhone(page: Page) {
    await seedAuthenticatedSession(page);
    await stubInvite(page, anInvite({ inProjectGroup: true }));
    await stubJoin(page);

    await page.goto(joinPath);
    await expect(openInAviv(page)).toHaveCount(0);
    await joinButton(page).click();
  }

  test.describe('iPhone', () => {
    test.use({ ...phone, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });

    test('success opens this site\'s /app-link/ page, with Install and a browser fallback', async ({ page }) => {
      await joinOnPhone(page);

      await expect(openInAviv(page)).toHaveAttribute('href', '/app-link/?env=test');
      await expect(page.getByRole('link', { name: /install aviv scoutroute/i }))
        .toHaveAttribute('href', 'https://install.test/ios');
      await expect(page.getByRole('link', { name: /open in browser instead/i }))
        .toHaveAttribute('href', `/dashboard?workspace=${WORKSPACE_ID}`);
    });

    test('tapping Open signs AVIV in through /app-link/, then takes the token back out of the page', async ({ page, baseURL }) => {
      await joinOnPhone(page);

      expect(await tapOpenInAviv(page)).toBe(`${baseURL}/app-link/?env=test&${signedIn}`);
      await expect(openInAviv(page)).toHaveAttribute('href', '/app-link/?env=test');
      expect(await page.content()).not.toContain('fake-refresh-token');
    });
  });

  test.describe('Android', () => {
    test.use({ ...phone, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36' });

    test('success opens AVIV with avivscr://, with Install and a browser fallback', async ({ page }) => {
      await joinOnPhone(page);

      await expect(openInAviv(page)).toHaveAttribute('href', 'avivscr://?env=test');
      await expect(page.getByRole('link', { name: /install aviv scoutroute/i }))
        .toHaveAttribute('href', 'https://install.test/android');
      await expect(page.getByRole('link', { name: /open in browser instead/i })).toBeVisible();
    });

    test('tapping Open signs AVIV in straight through avivscr://', async ({ page }) => {
      await joinOnPhone(page);

      expect(await tapOpenInAviv(page)).toBe(`avivscr://?env=test&${signedIn}`);
      await expect(openInAviv(page)).toHaveAttribute('href', 'avivscr://?env=test');
    });
  });
});

// @test e2e: a user already on the team sees "You're already on this team" with the success actions and no Join Team button
test('a user already on the team skips straight to the success actions', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: true, onTeam: true }));
  const bodies = await stubJoin(page);

  await page.goto(joinPath);

  await expect(page.getByRole('heading', { name: /already on this team/i })).toBeVisible();
  await expect(joinButton(page)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /open workspace/i })).toBeVisible();
  expect(bodies).toHaveLength(0);
});

// @test e2e: an inactive campaign (campaignActive false) for a user outside the project group shows "This invite has expired" and no Join Team button; a project-group member can still join
test('an expired campaign blocks a user outside the project group', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: false, active: false }));

  await page.goto(joinPath);

  await expect(page.getByRole('heading', { name: /invite has expired/i })).toBeVisible();
  await expect(joinButton(page)).toHaveCount(0);
});

test('an expired campaign still lets a project-group member join the team', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: true, active: false }));

  await page.goto(joinPath);

  await expect(joinButton(page)).toBeVisible();
});

// @test e2e: the invite endpoint's 404 shows "We couldn't find this invite", and its 502 shows "Couldn't load this invite" with Try again
test('an invite 404 shows that the invite was not found', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await page.route(inviteUrl, route => route.fulfill({ status: 404, json: { detail: 'Invite not found' } }));

  await page.goto(joinPath);

  await expect(page.getByRole('heading', { name: /couldn't find this invite/i })).toBeVisible();
  await expect(joinButton(page)).toHaveCount(0);
});

test('an invite 502 can be retried', async ({ page }) => {
  await seedAuthenticatedSession(page);
  let attempt = 0;
  await page.route(inviteUrl, route => (++attempt === 1
    ? route.fulfill({ status: 502, json: { detail: 'Could not reach TDEI' } })
    : route.fulfill({ json: anInvite() })));

  await page.goto(joinPath);
  await expect(page.getByRole('heading', { name: /couldn't load this invite/i })).toBeVisible();
  await page.getByRole('button', { name: /try again/i }).click();

  await expect(joinButton(page)).toBeVisible();
});

// @test e2e: a join answered 403 (TDEI refused the code) shows "This invite has expired"
test('a join refused by TDEI shows that the invite has expired', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: false }));
  await stubJoin(page, () => ({ status: 403, json: { detail: 'This invite has expired. Ask your lead for a new QR code.' } }));

  await page.goto(joinPath);
  await joinButton(page).click();

  await expect(page.getByRole('heading', { name: /invite has expired/i })).toBeVisible();
  await expect(joinButton(page)).toHaveCount(0);
});

// @test e2e: a failed join (502) shows an error with Try again, and retrying sends the same request
test('a failed join can be retried', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite({ inProjectGroup: true }));
  let attempt = 0;
  const bodies = await stubJoin(page, () => (++attempt === 1 ? { status: 502, json: { detail: 'TDEI unreachable' } } : { json: joinedUser }));

  await page.goto(joinPath);
  await joinButton(page).click();

  await expect(page.getByText(/couldn't join right now/i)).toBeVisible();
  await page.getByRole('button', { name: /try again/i }).click();

  await expect(page.getByRole('heading', { name: /you've joined the team/i })).toBeVisible();
  expect(bodies).toEqual([{ campaignCode: CODE }, { campaignCode: CODE }]);
});

// @test e2e: the page shows who is signed in, and Switch account signs out and keeps this page for the next sign-in
test('Switch account signs out and keeps this page for the next sign-in', async ({ page }) => {
  await seedAuthenticatedSession(page);
  await stubInvite(page, anInvite());
  // Stop the logout redirect so we stay on the page.
  await page.route('**/tdei/sso-logout**', route => route.abort());

  // Signing out leaves the page, so grab the saved return page as it's written.
  let storedPath: string | null = null;
  await page.exposeFunction('__captureReturnTo', (v: string) => {
    storedPath = JSON.parse(v).path;
  });

  await page.goto(joinPath);
  await expect(page.getByText('tester@example.com')).toBeVisible();

  await page.evaluate(() => {
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key: string, value: string) => {
      orig(key, value);
      if (key === 'tdei-sso-return-to-fallback') {
        (window as unknown as Record<string, (v: string) => void>).__captureReturnTo!(value);
      }
    };
  });

  const logout = page.waitForRequest('**/tdei/sso-logout**');
  await page.getByRole('button', { name: /switch account/i }).click({ noWaitAfter: true });
  await logout;

  expect(storedPath).toBe(joinPath);
});

test.describe('signed out', () => {
  const lookupUrl = `**/tdei-user/referral-codes/${CODE}`;
  const campaign = {
    name: 'June Campaign Fest', type: 1, valid_from: '2026-06-07T18:30:00.000Z', valid_to: null,
    code: CODE, instructions_url: null, description: 'Map the sidewalks near you', redirect_url: null
  };

  // Collects Workspaces API calls; signed out, there should be none.
  function recordWorkspacesCalls(page: Page) {
    const calls: string[] = [];
    page.on('request', (r) => {
      const url = r.url();
      if (url.startsWith(TEST_API_BASE) && !url.includes('/tdei-user/') && !url.includes('/tdei/')) {
        calls.push(`${r.method()} ${url}`);
      }
    });
    return calls;
  }

  test('reloads for a new session and ignores the older signed-out lookup', async ({ page }) => {
    const oldLookup = gate();
    await page.route(lookupUrl, async (route) => {
      await oldLookup.pass();
      return route.fulfill({ json: campaign });
    });
    await stubInvite(page, anInvite({ inProjectGroup: true }));

    await page.goto(joinPath);
    await oldLookup.reached;
    await page.evaluate((user) => {
      const value = JSON.stringify({
        username: 'tester',
        subject: user.subject,
        email: 'tester@example.com',
        displayName: user.displayName,
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        refreshExpiresAt: new Date(Date.now() + 7_200_000).toISOString()
      });
      localStorage.setItem('tdei-auth', value);
      // A real cross-tab event says which storage changed; the app ignores
      // events that aren't for localStorage.
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'tdei-auth',
        newValue: value,
        storageArea: localStorage
      }));
    }, TEST_USER);

    await expect(joinButton(page)).toBeVisible();
    oldLookup.open();

    await expect(joinButton(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in to join/i })).toHaveCount(0);
  });

  // @test e2e: signed out, the page shows the campaign code, name and description, makes no Workspaces API calls, and offers Sign in and Create an account (playwright snapshot this)
  test('shows the campaign and offers sign-in and sign-up', async ({ page }) => {
    await page.route(lookupUrl, route => route.fulfill({ json: campaign }));
    const calls = recordWorkspacesCalls(page);

    await page.goto(joinPath);

    await expect(page.getByRole('heading', { name: /you've been invited to join a team/i })).toBeVisible();
    await expect(card(page).getByText(CODE)).toBeVisible();
    await expect(card(page).getByText('June Campaign Fest')).toBeVisible();
    await expect(card(page).getByText(/map the sidewalks near you/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in to join/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /create an account/i })).toBeVisible();
    await expect(joinButton(page)).toHaveCount(0);
    await expect(card(page)).toMatchAriaSnapshot({ name: 'join-signed-out.aria.yml' });
    expect(calls).toEqual([]);
  });

  test('a failed campaign lookup can be retried', async ({ page }) => {
    let attempts = 0;
    await page.route(lookupUrl, route => (++attempts === 1
      ? route.fulfill({ status: 502, json: { detail: 'Unavailable' } })
      : route.fulfill({ json: campaign })));

    await page.goto(joinPath);

    await expect(card(page).getByText(/couldn't load the campaign details/i)).toBeVisible();
    await expect(page.locator('.signed-in-as')).toHaveCount(0);
    await card(page).getByRole('button', { name: /try again/i }).click();

    await expect(card(page).getByText('June Campaign Fest')).toBeVisible();
    expect(attempts).toBe(2);
  });

  // @test e2e: signed out, Sign in goes to SSO and keeps this page for after sign-in
  test('Sign in goes to SSO and comes back to this invite', async ({ page }) => {
    await page.route(lookupUrl, route => route.fulfill({ json: campaign }));
    await page.route('**/tdei/sso-redirect**', route => route.abort());

    // Signing in leaves the page, so grab the saved return page as it's written.
    let storedPath: string | null = null;
    await page.exposeFunction('__captureReturnTo', (v: string) => {
      storedPath = JSON.parse(v).path;
    });

    await page.goto(joinPath);
    await page.evaluate(() => {
      const orig = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (key: string, value: string) => {
        orig(key, value);
        if (key === 'tdei-sso-return-to-fallback') {
          (window as unknown as Record<string, (v: string) => void>).__captureReturnTo!(value);
        }
      };
    });

    const sso = page.waitForRequest('**/tdei/sso-redirect**');
    await page.getByRole('button', { name: /sign in to join/i }).click({ noWaitAfter: true });
    await sso;

    await expect.poll(() => storedPath).toBe(joinPath);
  });

  // @test e2e: signed out, Create an account opens the TDEI portal's /register with the campaign code and returnTo set to this invite link
  test('Create an account opens referral registration that returns to this invite', async ({ page }) => {
    await page.route(lookupUrl, route => route.fulfill({ json: campaign }));

    await page.goto(joinPath);
    const href = await page.getByRole('link', { name: /create an account/i }).getAttribute('href');
    const url = new URL(href!);

    expect(url.origin + url.pathname).toBe('https://portal.test/register');
    expect(url.searchParams.get('code')).toBe(CODE);
    expect(url.searchParams.get('returnTo')).toBe(new URL(joinPath, page.url()).toString());
  });

  // @test e2e: signed out with a code TDEI calls invalid or expired, the page says so, offers only Sign in (for project-group members), and no Create an account
  test('an expired code offers only sign-in', async ({ page }) => {
    await page.route(lookupUrl, route => route.fulfill({ status: 410, body: 'Invalid/Expired referral code' }));

    await page.goto(joinPath);

    await expect(card(page).getByText(/invalid or has expired/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in to join/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /create an account/i })).toHaveCount(0);
  });
});
