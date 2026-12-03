import type { Page, Request } from '@playwright/test';
import { test, expect, seedAuthenticatedSession } from './fixtures';
import {
  PROJECT_GROUP_ID,
  USER_ID,
  aWorkspace,
  projectGroups
} from '../mocks/fixtures';

// e2e spec generated from the @test e2e outline in
// components/workspace-project-details/ContributorsTab.vue: the Contributors tab
// and the Add Contributor dialog on a project's page.
//
// The page (pages/workspace/[id]/projects/[projectId]/index.vue) loads the
// project's people twice as it opens: once while it sets up, and again once it
// has mounted. It loads the project group's TDEI users the first time Add
// Contributor opens, and searches them as the lead types in the dialog.

const PROJECT_PATH = '/workspaces/1/tasking/projects/18';
const ROLES_PATH = `${PROJECT_PATH}/roles`;
const USERS_PATH = `/tdei-user/project-group/${PROJECT_GROUP_ID}/users`;

const VIC_ID = '44444444-4444-4444-8444-444444444444';
const CARA_ID = '55555555-5555-4555-8555-555555555555';
const ANN_ID = '66666666-6666-4666-8666-666666666666';
const BOB_ID = '77777777-7777-4777-8777-777777777777';

type ProjectRole = 'lead' | 'validator' | 'contributor';

interface RoleRow {
  user_id: string;
  user_name: string;
  role: ProjectRole;
  updated_at: string;
}

const project = {
  id: 18,
  workspace_id: 1,
  name: 'Example Project 1',
  description: 'Map pedestrian infrastructure',
  instructions: '<p>Short instructions</p>',
  status: 'open',
  review_required: false,
  lock_timeout_hours: 4,
  task_boundary_type: 'grid',
  has_aoi: true,
  task_count: 0,
  percent_completed: 0,
  created_by: USER_ID,
  created_by_name: 'Tester',
  created_at: '2026-01-15T12:00:00.000Z',
  updated_at: '2026-01-15T12:00:00.000Z',
  custom_imagery: null
};

const aoi = {
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [[
      [-122.34, 47.6],
      [-122.33, 47.6],
      [-122.33, 47.61],
      [-122.34, 47.61],
      [-122.34, 47.6]
    ]]
  },
  properties: {}
};

function roleRow(userId: string, userName: string, role: ProjectRole): RoleRow {
  return { user_id: userId, user_name: userName, role, updated_at: '2026-01-15T12:00:00.000Z' };
}

// The project's people: Tester, the workspace lead, leads it.
const TEAM = [
  roleRow(USER_ID, 'Tester', 'lead'),
  roleRow(VIC_ID, 'Vic Validator', 'validator'),
  roleRow(CARA_ID, 'Cara Contributor', 'contributor')
];

function tdeiUser(userId: string, firstName: string, lastName: string | null) {
  const username = firstName.toLowerCase();
  return {
    user_id: userId,
    first_name: firstName,
    last_name: lastName,
    email: `${username}@example.com`,
    username,
    phone: '',
    roles: []
  };
}

// The project group's TDEI users. Tester and Vic are already on the project.
const PROJECT_GROUP_USERS = [
  tdeiUser(USER_ID, 'Tester', null),
  tdeiUser(VIC_ID, 'Vic', 'Validator'),
  tdeiUser(ANN_ID, 'Ann', 'Andrews'),
  tdeiUser(BOB_ID, 'Bob', 'Baker')
];

function displayName(user: (typeof PROJECT_GROUP_USERS)[number]) {
  return [user.first_name, user.last_name].filter(Boolean).join(' ');
}

function isRolesUrl(url: URL) {
  return url.pathname === ROLES_PATH;
}

function isRoleUrl(url: URL) {
  return url.pathname.startsWith(`${ROLES_PATH}/`);
}

function isUsersUrl(url: URL) {
  return url.pathname === USERS_PATH;
}

function searchTextOf(request: Request) {
  return new URL(request.url()).searchParams.get('searchText');
}

// A response the test holds back until it calls open().
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

// Stubs every API call the project page makes. The project's people are kept in
// `api.roles`, which adds, role changes and removals update like the server
// would. `api.roleWrites` records each POST, PUT and DELETE sent for a role, and
// `api.userSearches` the search text of each request for the project group's
// users. Tests override a route to hold or fail it: a route added later wins.
async function stubProjectPage(page: Page, team: RoleRow[] = TEAM) {
  const api = {
    roles: team.map(row => ({ ...row })),
    rolesLoads: 0,
    roleWrites: [] as { method: string; path: string; body: unknown }[],
    userSearches: [] as (string | null)[]
  };

  page.on('request', (request) => {
    const url = new URL(request.url());
    if ((isRolesUrl(url) || isRoleUrl(url)) && request.method() !== 'GET') {
      api.roleWrites.push({ method: request.method(), path: url.pathname, body: request.postDataJSON() });
    }
    if (isRolesUrl(url) && request.method() === 'GET') {
      api.rolesLoads += 1;
    }
    if (isUsersUrl(url)) {
      api.userSearches.push(searchTextOf(request));
    }
  });

  await seedAuthenticatedSession(page);
  await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
  await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route(`**${PROJECT_PATH}`, route => route.fulfill({ json: project }));
  await page.route(`**${PROJECT_PATH}/aoi`, route => route.fulfill({ json: aoi }));
  await page.route(url => url.pathname === `${PROJECT_PATH}/tasks`, route =>
    route.fulfill({ json: { tasks: [], pagination: { page: 1, page_size: 100, total: 0 } } })
  );

  await page.route(isRolesUrl, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { user_id: string; role: ProjectRole };
      const user = PROJECT_GROUP_USERS.find(candidate => candidate.user_id === body.user_id)!;
      const row = roleRow(body.user_id, displayName(user), body.role);
      api.roles.push(row);
      await route.fulfill({ status: 201, json: row });
      return;
    }
    await route.fulfill({ json: { results: api.roles } });
  });

  await page.route(isRoleUrl, async (route) => {
    const request = route.request();
    const userId = new URL(request.url()).pathname.split('/').pop();
    if (request.method() === 'DELETE') {
      api.roles = api.roles.filter(row => row.user_id !== userId);
      await route.fulfill({ status: 204 });
      return;
    }
    const { role } = request.postDataJSON() as { role: ProjectRole };
    api.roles = api.roles.map(row => (row.user_id === userId ? { ...row, role } : row));
    await route.fulfill({ json: api.roles.find(row => row.user_id === userId) });
  });

  await page.route(isUsersUrl, async (route) => {
    const searchText = (searchTextOf(route.request()) ?? '').toLowerCase();
    await route.fulfill({
      json: PROJECT_GROUP_USERS.filter(user =>
        `${displayName(user)} ${user.email}`.toLowerCase().includes(searchText)
      )
    });
  });

  return api;
}

async function openContributorsTab(page: Page, team: RoleRow[] = TEAM) {
  const api = await stubProjectPage(page, team);
  await page.goto('/workspace/1/projects/18?tab=contributors');
  await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText(`Contributors (${team.length})`);
  return api;
}

function contributorsCard(page: Page) {
  return page.locator('.project-detail-contributors-card');
}

function contributorRow(page: Page, name: string) {
  return contributorsCard(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

function addContributorDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Add Contributor' });
}

// The dialog's own Cancel and Add buttons. They are found by place, because a spinner
// replaces Add's label while saving.
function dialogActions(page: Page) {
  return addContributorDialog(page).locator('.project-detail-add-contributor-actions');
}

function cancelButton(page: Page) {
  return dialogActions(page).getByRole('button', { name: 'Cancel' });
}

function saveButton(page: Page) {
  return dialogActions(page).locator('.btn-primary');
}

async function openAddContributor(page: Page) {
  await contributorsCard(page).getByRole('button', { name: /Add Contributor/ }).click();
  await expect(addContributorDialog(page)).toBeVisible();
  // The dialog takes focus once it has opened; typing before then would be cut off.
  await expect(addContributorDialog(page)).toBeFocused();
}

async function pickDialogRole(page: Page, role: 'Validator' | 'Contributor') {
  await addContributorDialog(page).getByRole('combobox', { name: /^Select contributor role/ }).click();
  await addContributorDialog(page).getByRole('option', { name: role, exact: true }).click();
}

async function pickRowRole(page: Page, name: string, role: 'Validator' | 'Contributor') {
  await contributorRow(page, name).getByRole('combobox', { name: /^Change role for/ }).click();
  await contributorRow(page, name).getByRole('option', { name: role, exact: true }).click();
}

test.describe('project contributors', () => {
  test('a workspace lead sees the project\'s people with their access, and the lead read-only', async ({ page }) => {
    await openContributorsTab(page);

    await expect(contributorsCard(page).getByRole('listitem')).toHaveCount(3);
    await expect(contributorRow(page, 'Tester')).toContainText('Lead access');
    await expect(contributorRow(page, 'Vic Validator')).toContainText('Validator access');
    await expect(contributorRow(page, 'Cara Contributor')).toContainText('Contributor access');

    const lead = contributorRow(page, 'Tester');
    await expect(lead.getByText('Lead', { exact: true })).toBeVisible();
    await expect(lead.getByRole('combobox')).toHaveCount(0);
    await expect(lead.getByRole('button', { name: /Remove/ })).toHaveCount(0);

    await expect(contributorRow(page, 'Vic Validator').getByRole('combobox'))
      .toHaveAccessibleName('Change role for Vic Validator: Validator');
    await expect(contributorRow(page, 'Vic Validator').getByRole('button', { name: 'Remove Vic Validator' })).toBeVisible();
    await expect(contributorRow(page, 'Cara Contributor').getByRole('combobox'))
      .toHaveAccessibleName('Change role for Cara Contributor: Contributor');
    await expect(contributorRow(page, 'Cara Contributor').getByRole('button', { name: 'Remove Cara Contributor' })).toBeVisible();
  });

  test.describe('Add Contributor', () => {
    test('opening it the first time loads the project group\'s users, marking people on the project "Already added"', async ({ page }) => {
      const api = await openContributorsTab(page);
      expect(api.userSearches).toEqual([]);

      await openAddContributor(page);

      const dialog = addContributorDialog(page);
      // No Bootstrap footer under the dialog's own actions: one Cancel, and no OK.
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
      await expect(dialog.getByRole('button', { name: 'OK', exact: true })).toHaveCount(0);
      await expect(saveButton(page)).toHaveText('Add Contributor');
      await expect(dialog.getByRole('listbox', { name: 'Available users' })).toBeVisible();
      await expect(dialog.getByRole('option')).toHaveCount(4);
      expect(api.userSearches).toEqual(['']);

      for (const name of ['Tester', 'Vic Validator']) {
        const option = dialog.getByRole('option', { name: new RegExp(name) });
        await expect(option).toBeDisabled();
        await expect(option).toContainText('Already added');
      }
      for (const name of ['Ann Andrews', 'Bob Baker']) {
        const option = dialog.getByRole('option', { name: new RegExp(name) });
        await expect(option).toBeEnabled();
        await expect(option).not.toContainText('Already added');
      }
    });

    test('if loading the users fails, an error toast shows the API\'s message and opening it again tries again', async ({ page }) => {
      const api = await openContributorsTab(page);
      let failed = false;
      await page.route(isUsersUrl, async (route) => {
        if (failed) {
          await route.fallback();
          return;
        }
        failed = true;
        await route.fulfill({ status: 503, json: { detail: 'The user directory is unavailable.' } });
      });

      await openAddContributor(page);
      await expect(page.locator('.Toastify__toast--error')).toContainText('The user directory is unavailable.');
      await expect(addContributorDialog(page).getByRole('option')).toHaveCount(0);

      await cancelButton(page).click();
      await expect(addContributorDialog(page)).toBeHidden();
      await openAddContributor(page);

      await expect(addContributorDialog(page).getByRole('option', { name: /Ann Andrews/ })).toBeVisible();
      expect(api.userSearches.length).toBeGreaterThan(1);
    });

    test('a search goes out once typing pauses, and an older, slower search never replaces newer results', async ({ page }) => {
      const api = await openContributorsTab(page);
      const slowSearch = gate();
      await page.route(isUsersUrl, async (route) => {
        if (searchTextOf(route.request()) === 'an') {
          await slowSearch.opened;
        }
        await route.fallback();
      });

      await openAddContributor(page);
      const dialog = addContributorDialog(page);
      await expect(dialog.getByRole('option')).toHaveCount(4);

      // Two keys typed without a pause send one search, for both.
      await dialog.getByLabel('Search users').pressSequentially('an');
      await expect.poll(() => api.userSearches).toEqual(['', 'an']);

      // A newer search answers while the one for "an" is still out.
      await dialog.getByLabel('Search users').fill('bob');
      await expect.poll(() => api.userSearches).toEqual(['', 'an', 'bob']);
      await expect(dialog.getByRole('option')).toHaveText([/Bob Baker/]);

      const slowResponse = page.waitForResponse(response => searchTextOf(response.request()) === 'an');
      slowSearch.open();
      await (await slowResponse).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

      await expect(dialog.getByRole('option')).toHaveText([/Bob Baker/]);
    });

    test('while a search loads, Add is disabled, even with someone picked from the previous results', async ({ page }) => {
      const api = await openContributorsTab(page);
      const slowSearch = gate();
      await page.route(isUsersUrl, async (route) => {
        if (searchTextOf(route.request()) === 'an') {
          await slowSearch.opened;
        }
        await route.fallback();
      });

      await openAddContributor(page);
      const dialog = addContributorDialog(page);
      await dialog.getByRole('option', { name: /Ann Andrews/ }).click();
      await expect(saveButton(page)).toBeEnabled();

      await dialog.getByLabel('Search users').fill('an');
      await expect.poll(() => api.userSearches).toEqual(['', 'an']);
      await expect(dialog.getByText('Loading users...')).toBeVisible();
      await expect(saveButton(page)).toBeDisabled();

      // The results for "an" still offer Ann, so she stays picked.
      slowSearch.open();

      await expect(dialog.getByRole('option')).toHaveText([/Ann Andrews/]);
      await expect(dialog.getByRole('option', { name: /Ann Andrews/ })).toHaveAttribute('aria-selected', 'true');
      await expect(saveButton(page)).toBeEnabled();
      expect(api.roleWrites).toEqual([]);
    });

    test('adding someone as Validator saves { user_id, role }, keeps the dialog open and busy while it saves, then closes and lists them', async ({ page }) => {
      const api = await openContributorsTab(page);
      const saving = gate();
      await page.route(isRolesUrl, async (route) => {
        if (route.request().method() === 'POST') {
          await saving.opened;
        }
        await route.fallback();
      });

      await openAddContributor(page);
      const dialog = addContributorDialog(page);
      await dialog.getByRole('option', { name: /Ann Andrews/ }).click();
      await pickDialogRole(page, 'Validator');
      await expect(saveButton(page)).toHaveText('Add Contributor');
      await saveButton(page).click();

      await expect.poll(() => api.roleWrites).toEqual([
        { method: 'POST', path: ROLES_PATH, body: { user_id: ANN_ID, role: 'validator' } }
      ]);
      await expect(dialog).toBeVisible();
      await expect(saveButton(page)).toBeDisabled();
      await expect(saveButton(page).getByRole('status')).toBeVisible();
      await expect(saveButton(page)).not.toContainText('Add Contributor');
      await expect(cancelButton(page)).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();

      // Neither Escape (from inside the dialog) nor a click outside it closes it while it saves.
      // A close would drop the modal's "show" class at once and hide it after its fade.
      await dialog.getByLabel('Search users').press('Escape');
      await page.mouse.click(5, 5);
      await page.waitForTimeout(600);
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveClass(/(^|\s)show(\s|$)/);
      await expect(dialog.getByRole('option', { name: /Ann Andrews/ })).toHaveAttribute('aria-selected', 'true');

      saving.open();

      await expect(dialog).toBeHidden();
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (4)');
      await expect(contributorRow(page, 'Ann Andrews')).toContainText('Validator access');
    });

    test('a failed add keeps the dialog open with the person and role chosen, and shows the API\'s message', async ({ page }) => {
      const api = await openContributorsTab(page);
      await page.route(isRolesUrl, async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fallback();
          return;
        }
        await route.fulfill({ status: 409, json: { detail: 'This user is already assigned a role on the project.' } });
      });

      await openAddContributor(page);
      const dialog = addContributorDialog(page);
      await dialog.getByRole('option', { name: /Bob Baker/ }).click();
      await pickDialogRole(page, 'Validator');
      await saveButton(page).click();

      await expect(page.locator('.Toastify__toast--error')).toContainText('This user is already assigned a role on the project.');
      expect(api.roleWrites).toEqual([
        { method: 'POST', path: ROLES_PATH, body: { user_id: BOB_ID, role: 'validator' } }
      ]);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('option', { name: /Bob Baker/ })).toHaveAttribute('aria-selected', 'true');
      await expect(dialog.getByRole('combobox', { name: /^Select contributor role/ }))
        .toHaveAccessibleName('Select contributor role: Validator');
      await expect(saveButton(page)).toBeEnabled();
      await expect(saveButton(page)).toHaveText('Add Contributor');
      await expect(cancelButton(page)).toBeEnabled();
    });

    test('if the add is saved but the list can\'t be reloaded, the dialog still closes with a warning, and lists them anyway', async ({ page }) => {
      const api = await openContributorsTab(page);
      // Both loads as the page opens are done, so the next one is the reload after the add.
      await expect.poll(() => api.rolesLoads).toBe(2);
      await page.route(isRolesUrl, async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({ status: 503, json: { detail: 'Service unavailable' } });
      });

      await openAddContributor(page);
      const dialog = addContributorDialog(page);
      await dialog.getByRole('option', { name: /Ann Andrews/ }).click();
      await pickDialogRole(page, 'Validator');
      await saveButton(page).click();

      await expect(page.locator('.Toastify__toast--warning'))
        .toContainText('Contributor added, but the list could not be refreshed.');
      await expect(dialog).toBeHidden();
      expect(api.roleWrites).toEqual([
        { method: 'POST', path: ROLES_PATH, body: { user_id: ANN_ID, role: 'validator' } }
      ]);
      expect(api.rolesLoads).toBe(3);
      // Counted at once: toHaveCount(0) would wait out an error toast's auto-close.
      expect(await page.locator('.Toastify__toast--error').count()).toBe(0);

      // The add is saved, so Ann is listed with her new role, though the list wasn't reloaded.
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (4)');
      await expect(contributorRow(page, 'Ann Andrews')).toContainText('Validator access');
      await expect(contributorRow(page, 'Ann Andrews').getByRole('combobox'))
        .toHaveAccessibleName('Change role for Ann Andrews: Validator');

      // So the dialog shows her as already added, rather than offering her again.
      await openAddContributor(page);
      const ann = dialog.getByRole('option', { name: /Ann Andrews/ });
      await expect(ann).toBeDisabled();
      await expect(ann).toContainText('Already added');
      expect(api.roleWrites).toHaveLength(1);
    });
  });

  test.describe('role changes', () => {
    test('a new role shows at once and is saved with PUT .../roles/<userId>', async ({ page }) => {
      const api = await openContributorsTab(page);
      const saving = gate();
      await page.route(isRoleUrl, async (route) => {
        await saving.opened;
        await route.fallback();
      });

      await pickRowRole(page, 'Cara Contributor', 'Validator');

      const row = contributorRow(page, 'Cara Contributor');
      await expect(row.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(row).toContainText('Validator access');
      await expect.poll(() => api.roleWrites).toEqual([
        { method: 'PUT', path: `${ROLES_PATH}/${CARA_ID}`, body: { role: 'validator' } }
      ]);

      saving.open();
      await expect.poll(() => api.rolesLoads).toBe(3);
      await expect(row.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(row.getByRole('combobox')).toBeEnabled();
      await expect(row).toContainText('Validator access');
    });

    test('if the API refuses a role change, the row goes back to the old role and the API\'s message shows', async ({ page }) => {
      await openContributorsTab(page);
      await page.route(isRoleUrl, route =>
        route.fulfill({ status: 403, json: { detail: 'Only a project lead can change roles.' } })
      );

      await pickRowRole(page, 'Vic Validator', 'Contributor');

      await expect(page.locator('.Toastify__toast--error')).toContainText('Only a project lead can change roles.');
      const row = contributorRow(page, 'Vic Validator');
      await expect(row.getByRole('combobox')).toHaveAccessibleName('Change role for Vic Validator: Validator');
      await expect(row).toContainText('Validator access');
    });
  });

  test.describe('Remove', () => {
    test('asks first: Cancel changes nothing, and Remove sends DELETE .../roles/<userId> and drops them', async ({ page }) => {
      const api = await openContributorsTab(page);
      const confirm = page.getByRole('dialog', { name: 'Remove Contributor' });

      await contributorRow(page, 'Vic Validator').getByRole('button', { name: 'Remove Vic Validator' }).click();
      await expect(confirm).toContainText('Remove Vic Validator from this project?');
      await confirm.getByRole('button', { name: 'Cancel' }).click();
      await expect(confirm).toBeHidden();
      await expect(contributorRow(page, 'Vic Validator')).toBeVisible();
      expect(api.roleWrites).toEqual([]);

      await contributorRow(page, 'Vic Validator').getByRole('button', { name: 'Remove Vic Validator' }).click();
      await confirm.getByRole('button', { name: 'Remove', exact: true }).click();

      await expect(contributorRow(page, 'Vic Validator')).toHaveCount(0);
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (2)');
      expect(api.roleWrites).toEqual([
        { method: 'DELETE', path: `${ROLES_PATH}/${VIC_ID}`, body: null }
      ]);
    });

    test('a failed removal shows an error toast and keeps them', async ({ page }) => {
      await openContributorsTab(page);
      await page.route(isRoleUrl, route =>
        route.fulfill({ status: 500, json: { detail: 'The project could not be updated.' } })
      );

      await contributorRow(page, 'Cara Contributor').getByRole('button', { name: 'Remove Cara Contributor' }).click();
      await page.getByRole('dialog', { name: 'Remove Contributor' }).getByRole('button', { name: 'Remove', exact: true }).click();

      await expect(page.locator('.Toastify__toast--error')).toContainText('The project could not be updated.');
      await expect(contributorRow(page, 'Cara Contributor')).toBeVisible();
      await expect(contributorRow(page, 'Cara Contributor').getByRole('button', { name: 'Remove Cara Contributor' })).toBeEnabled();
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (3)');
    });
  });

  test.describe('two people at once', () => {
    test('a role change and a removal saving together each keep their row busy until their own ends', async ({ page }) => {
      const api = await openContributorsTab(page);
      const caraSave = gate();
      const vicRemoval = gate();
      await page.route(isRoleUrl, async (route) => {
        const userId = new URL(route.request().url()).pathname.split('/').pop();
        await (userId === CARA_ID ? caraSave.opened : vicRemoval.opened);
        await route.fallback();
      });
      const cara = contributorRow(page, 'Cara Contributor');
      const vic = contributorRow(page, 'Vic Validator');

      await pickRowRole(page, 'Cara Contributor', 'Validator');
      await expect(cara.getByRole('combobox')).toBeDisabled();
      await expect(cara.getByRole('button', { name: 'Remove Cara Contributor' })).toBeDisabled();

      // Vic's removal starts while Cara's role change is still saving.
      await vic.getByRole('button', { name: 'Remove Vic Validator' }).click();
      await page.getByRole('dialog', { name: 'Remove Contributor' }).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect.poll(() => api.roleWrites.map(write => write.method)).toEqual(['PUT', 'DELETE']);

      await expect(vic.getByRole('combobox')).toBeDisabled();
      await expect(vic.getByRole('button', { name: 'Remove Vic Validator' })).toBeDisabled();
      await expect(cara.getByRole('combobox')).toBeDisabled();
      await expect(cara.getByRole('button', { name: 'Remove Cara Contributor' })).toBeDisabled();

      // Cara's change ends first: her row is free once the list has reloaded, and Vic's stays busy.
      caraSave.open();
      await expect.poll(() => api.rolesLoads).toBe(3);
      await expect(cara.getByRole('combobox')).toBeEnabled();
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(cara.getByRole('button', { name: 'Remove Cara Contributor' })).toBeEnabled();
      await expect(vic.getByRole('combobox')).toBeDisabled();
      await expect(vic.getByRole('button', { name: 'Remove Vic Validator' })).toBeDisabled();

      vicRemoval.open();
      await expect(vic).toHaveCount(0);
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (2)');
      await expect(cara.getByRole('combobox')).toBeEnabled();
    });

    test('a role change still saving keeps its new role when another person\'s change reloads the list, and if it fails only that person\'s old role comes back', async ({ page }) => {
      const api = await openContributorsTab(page);
      const caraSave = gate();
      // Cara's save never reaches the stubbed team, so every reload has her old role.
      await page.route(url => url.pathname === `${ROLES_PATH}/${CARA_ID}`, async (route) => {
        await caraSave.opened;
        await route.fulfill({ status: 500, json: { detail: 'The role could not be saved.' } });
      });
      const cara = contributorRow(page, 'Cara Contributor');
      const vic = contributorRow(page, 'Vic Validator');

      await pickRowRole(page, 'Cara Contributor', 'Validator');
      await expect(cara.getByRole('combobox')).toBeDisabled();

      // Vic's role change is saved, and the list reloaded after it still has Cara as a contributor.
      await pickRowRole(page, 'Vic Validator', 'Contributor');
      await expect.poll(() => api.rolesLoads).toBe(3);
      await expect(vic.getByRole('combobox')).toBeEnabled();
      await expect(vic).toContainText('Contributor access');
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(cara).toContainText('Validator access');

      // Cara's save fails: only her old role comes back, and Vic keeps his new one.
      caraSave.open();
      await expect(page.locator('.Toastify__toast--error')).toContainText('The role could not be saved.');
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Contributor');
      await expect(cara).toContainText('Contributor access');
      await expect(cara.getByRole('combobox')).toBeEnabled();
      await expect(vic.getByRole('combobox')).toHaveAccessibleName('Change role for Vic Validator: Contributor');
      await expect(vic).toContainText('Contributor access');

      // Her change has ended, so the next reload shows her role from the API again.
      await pickRowRole(page, 'Vic Validator', 'Validator');
      await expect.poll(() => api.rolesLoads).toBe(4);
      await expect(vic.getByRole('combobox')).toBeEnabled();
      await expect(vic.getByRole('combobox')).toHaveAccessibleName('Change role for Vic Validator: Validator');
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Contributor');
      expect(api.roleWrites).toEqual([
        { method: 'PUT', path: `${ROLES_PATH}/${CARA_ID}`, body: { role: 'validator' } },
        { method: 'PUT', path: `${ROLES_PATH}/${VIC_ID}`, body: { role: 'contributor' } },
        { method: 'PUT', path: `${ROLES_PATH}/${VIC_ID}`, body: { role: 'validator' } }
      ]);
    });

    test('a role change saved while someone was added meanwhile keeps its new role, even if the reload after it fails', async ({ page }) => {
      const api = await openContributorsTab(page);
      const caraSave = gate();
      let reloadsFail = false;
      // Cara's save reaches the stubbed team only once released, so the reload after Ann's add
      // has her old role.
      await page.route(url => url.pathname === `${ROLES_PATH}/${CARA_ID}`, async (route) => {
        await caraSave.opened;
        reloadsFail = true;
        await route.fallback();
      });
      // From Cara's save on, the list can't be reloaded.
      await page.route(isRolesUrl, async (route) => {
        if (reloadsFail && route.request().method() === 'GET') {
          await route.fulfill({ status: 503, json: { detail: 'Service unavailable' } });
          return;
        }
        await route.fallback();
      });
      const cara = contributorRow(page, 'Cara Contributor');

      await pickRowRole(page, 'Cara Contributor', 'Validator');
      await expect(cara.getByRole('combobox')).toBeDisabled();

      // While Cara's change is still saving, the lead adds Ann.
      await openAddContributor(page);
      await addContributorDialog(page).getByRole('option', { name: /Ann Andrews/ }).click();
      await saveButton(page).click();
      await expect(addContributorDialog(page)).toBeHidden();
      await expect(contributorsCard(page).getByRole('heading', { level: 2 })).toHaveText('Contributors (4)');
      expect(api.rolesLoads).toBe(3);
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(cara).toContainText('Validator access');

      caraSave.open();

      await expect(page.locator('.Toastify__toast--warning'))
        .toContainText('Role changed, but the contributor list could not be refreshed.');
      await expect(cara.getByRole('combobox')).toBeEnabled();
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Validator');
      await expect(cara).toContainText('Validator access');
      expect(api.rolesLoads).toBe(4);
      expect(await page.locator('.Toastify__toast--error').count()).toBe(0);

      // Her change has ended, so a later reload shows her role from the API: here, someone else
      // has set it back to Contributor.
      reloadsFail = false;
      api.roles = api.roles.map(row => (row.user_id === CARA_ID ? roleRow(CARA_ID, 'Cara Contributor', 'contributor') : row));
      await pickRowRole(page, 'Vic Validator', 'Contributor');
      await expect.poll(() => api.rolesLoads).toBe(5);
      await expect(contributorRow(page, 'Vic Validator').getByRole('combobox')).toBeEnabled();
      await expect(cara.getByRole('combobox')).toHaveAccessibleName('Change role for Cara Contributor: Contributor');
    });
  });

  test.describe('when the contributor list can\'t be loaded', () => {
    const LOAD_ERROR = 'Contributors couldn\'t be loaded. Refresh the page to try again.';

    test('the Contributors and Contributions tabs say so, with no count and no Add Contributor', async ({ page }) => {
      const api = await stubProjectPage(page);
      await page.route(isRolesUrl, route => route.fulfill({ status: 500, body: '' }));

      await page.goto('/workspace/1/projects/18?tab=contributors');
      // The reload as the page opens fails too.
      await expect.poll(() => api.rolesLoads).toBe(2);

      const card = contributorsCard(page);
      await expect(card.getByRole('alert')).toHaveText(LOAD_ERROR);
      await expect(card.getByRole('heading', { level: 2 })).toHaveText('Contributors');
      await expect(card.getByRole('button', { name: /Add Contributor/ })).toHaveCount(0);
      await expect(card.getByRole('listitem')).toHaveCount(0);
      await expect(card.getByText('No contributors match these filters.')).toHaveCount(0);

      await page.getByRole('navigation', { name: 'Project detail sections' })
        .getByRole('link', { name: 'Contributions', exact: true })
        .click();
      const contributions = page.locator('.project-detail-contributions');
      await expect(contributions.getByRole('alert')).toHaveText(LOAD_ERROR);
      await expect(contributions.getByText('Total Contributors')).toHaveCount(0);
    });

    test('the list shows once the reload as the page opens succeeds', async ({ page }) => {
      const api = await stubProjectPage(page);
      let failed = false;
      await page.route(isRolesUrl, async (route) => {
        if (failed) {
          await route.fallback();
          return;
        }
        failed = true;
        await route.fulfill({ status: 500, body: '' });
      });

      await page.goto('/workspace/1/projects/18?tab=contributors');

      const card = contributorsCard(page);
      await expect(card.getByRole('heading', { level: 2 })).toHaveText('Contributors (3)');
      expect(api.rolesLoads).toBe(2);
      await expect(card.getByRole('listitem')).toHaveCount(3);
      await expect(card.getByRole('alert')).toHaveCount(0);
      await expect(card.getByRole('button', { name: /Add Contributor/ })).toBeVisible();
    });
  });
});
