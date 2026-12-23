import { test, expect, seedAuthenticatedSession } from './fixtures';
import {
  PROJECT_GROUP_ID,
  USER_ID,
  aWorkspace,
  projectGroups
} from '../mocks/fixtures';

const MAX_LENGTH = 10_000;

const project = {
  id: 18,
  workspace_id: 1,
  name: 'Example Project 1',
  description: 'Map pedestrian infrastructure',
  instructions: '<p>Short instructions</p>',
  status: 'draft',
  review_required: false,
  lock_timeout_hours: 4,
  task_boundary_type: 'grid',
  has_aoi: false,
  task_count: 0,
  percent_completed: 0,
  created_by: USER_ID,
  created_by_name: 'Tester',
  created_at: '2026-01-15T12:00:00.000Z',
  updated_at: '2026-01-15T12:00:00.000Z',
  custom_imagery: null
};

async function stubProjectEdit(page: import('@playwright/test').Page) {
  await seedAuthenticatedSession(page);
  await page.route('**/workspaces/1', route => route.fulfill({ json: aWorkspace }));
  await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
  await page.route('**/workspaces/1/tasking/projects/18', route => route.fulfill({ json: project }));
  await page.route('**/workspaces/1/imagery/settings', route => route.fulfill({
    json: {
      workspace_id: 1,
      definition: null,
      modifiedAt: '',
      modifiedBy: '',
      modifiedByName: ''
    }
  }));
  await page.route('**/workspaces/1/tasking/projects/18/roles', route =>
    route.fulfill({
      json: {
        results: [{
          user_id: USER_ID,
          user_name: 'Tester',
          role: 'lead',
          updated_at: '2026-01-15T12:00:00.000Z'
        }]
      }
    })
  );
}

test.describe('project edit', () => {
  test('selects workspace imagery and saves it as one project imagery object', async ({ page }) => {
    const countyImagery = {
      id: 'county-2024',
      name: 'County 2024',
      description: 'Leaf-off county aerials',
      url: 'https://county.example/{z}/{x}/{y}.png',
      type: 'xyz',
      icon: '',
      attribution: { required: true, text: 'County', url: 'https://county.example' },
      extent: { max_zoom: 20, polygon: [] }
    };
    await stubProjectEdit(page);
    await page.route('**/workspaces/1/imagery/settings', route => route.fulfill({
      json: {
        workspace_id: 1,
        definition: [countyImagery],
        modifiedAt: '',
        modifiedBy: '',
        modifiedByName: ''
      }
    }));
    await page.route('**/imagery-schema.json', route => route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'name', 'type', 'url'],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string' },
            url: { type: 'string' }
          }
        }
      }
    }));

    await page.goto('/workspace/1/projects/18/edit?section=imagery');
    await expect(page.getByText('Leaf-off county aerials')).toBeVisible();
    await page.getByLabel(/County 2024/).check();

    const manualJson = page.getByLabel('Enter imagery JSON manually');
    expect(JSON.parse(await manualJson.inputValue())).toEqual(countyImagery);
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();

    const update = page.waitForRequest(request => request.method() === 'PATCH');
    await page.getByRole('button', { name: 'Save' }).click();
    expect((await update).postDataJSON()).toMatchObject({ custom_imagery: countyImagery });
  });

  // @test e2e: the breadcrumb reads "Workspaces > {workspace title} > {project name}" (a name over 24 characters cut to 24 + "...");
  //            "Workspaces" leads to the workspace list (/dashboard), as on the project page, the workspace title to
  //            /workspace/{id}/projects and the project name to the project page
  test('the breadcrumb\'s "Workspaces" leads to the workspace list', async ({ page }) => {
    await stubProjectEdit(page);
    // A name over 24 characters, which the breadcrumb cuts short.
    await page.route('**/workspaces/1/tasking/projects/18', route =>
      route.fulfill({ json: { ...project, name: 'Downtown Curb Ramps Audit 2026' } })
    );
    // An empty list keeps the dashboard on its empty state.
    await page.route('**/workspaces/mine', route => route.fulfill({ json: [] }));

    await page.goto('/workspace/1/projects/18/edit');

    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs).toHaveText(/^\s*Workspaces\s*>\s*Seattle Sidewalks\s*>\s*Downtown Curb Ramps Audi\.\.\.\s*$/);
    await expect(crumbs.getByRole('link', { name: 'Seattle Sidewalks' })).toHaveAttribute('href', '/workspace/1/projects');
    await expect(crumbs.getByRole('link', { name: 'Downtown Curb Ramps Audi...' })).toHaveAttribute('href', '/workspace/1/projects/18');
    const workspaces = crumbs.getByRole('link', { name: 'Workspaces' });
    await expect(workspaces).toHaveAttribute('href', '/dashboard');

    await workspaces.click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'No workspaces yet' })).toBeVisible();
  });

  // The API rejects a description/instructions over 10000 characters. The error must appear on the
  // field that is too long, not on whichever section the user happens to be viewing when saving.
  test('flags an over-long Instructions field on its own tab, not on Project details', async ({ page }) => {
    await stubProjectEdit(page);
    await page.goto('/workspace/1/projects/18/edit?section=instructions');

    // @test e2e: the instructions text box is named for its heading: "Detailed Task Instructions" on the project edit page
    const editor = page.getByRole('textbox', { name: 'Detailed Task Instructions' });
    await expect(editor).toBeVisible();
    await editor.evaluate((el, text) => {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }, 'x'.repeat(MAX_LENGTH + 1));

    await expect(page.getByRole('alert').filter({ hasText: /at most 10000 characters/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Instructions/ }).getByLabel('Instructions has an error')).toBeVisible();

    await page.getByRole('button', { name: /Project details/ }).click();
    await expect(page.getByLabel('Project Description')).toBeVisible();
    await expect(page.locator('#project-edit-description-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Project details/ }).getByLabel('Project details has an error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  // @test e2e: on the project edit page, a table added to empty instructions enables Save, and Save sends the table as the instructions
  test('saves a table added to empty instructions', async ({ page }) => {
    await stubProjectEdit(page);
    await page.route('**/workspaces/1/tasking/projects/18', route =>
      route.fulfill({ json: { ...project, instructions: null } })
    );
    await page.goto('/workspace/1/projects/18/edit?section=instructions');

    const editor = page.getByRole('textbox', { name: 'Detailed Task Instructions' });
    const save = page.getByRole('button', { name: 'Save' });
    await expect(editor).toBeVisible();
    await expect(save).toBeDisabled();

    await page.getByRole('toolbar', { name: 'Instruction formatting' }).getByRole('button', { name: 'Table' }).click();

    await expect(editor.locator('table tr')).toHaveCount(3);
    await expect(save).toBeEnabled();

    const update = page.waitForRequest(request => request.method() === 'PATCH');
    await save.click();
    const { instructions } = (await update).postDataJSON() as { instructions: string };
    expect(instructions).toContain('<table');
    expect(instructions.match(/<th\b/g)).toHaveLength(3);
    expect(instructions.match(/<td\b/g)).toHaveLength(6);
  });

  test('flags an over-long Description on the Project details tab', async ({ page }) => {
    await stubProjectEdit(page);
    await page.goto('/workspace/1/projects/18/edit?section=details');

    await page.getByLabel('Project Description').fill('x'.repeat(MAX_LENGTH + 1));

    await expect(page.locator('#project-edit-description-error')).toContainText('at most 10000 characters');
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();

    await page.getByLabel('Project Description').fill('x'.repeat(MAX_LENGTH));

    await expect(page.locator('#project-edit-description-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

// The Team Members section (composables/useProjectEditMembers.ts @test e2e).
const ROLES_PATH = '/workspaces/1/tasking/projects/18/roles';
const USERS_PATH = `/tdei-user/project-group/${PROJECT_GROUP_ID}/users`;
const ANN_ID = '66666666-6666-4666-8666-666666666666';
const BOB_ID = '77777777-7777-4777-8777-777777777777';

type ProjectRole = 'lead' | 'validator' | 'contributor';

function teamRow(userId: string, userName: string, role: ProjectRole) {
  return { user_id: userId, user_name: userName, role, updated_at: '2026-01-15T12:00:00.000Z' };
}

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

const PROJECT_GROUP_USERS = [
  tdeiUser(USER_ID, 'Tester', null),
  tdeiUser(ANN_ID, 'Ann', 'Andrews'),
  tdeiUser(BOB_ID, 'Bob', 'Baker')
];

function displayName(user: (typeof PROJECT_GROUP_USERS)[number]) {
  return [user.first_name, user.last_name].filter(Boolean).join(' ');
}

function searchTextOf(url: string) {
  return new URL(url).searchParams.get('searchText') ?? '';
}

// A response the test holds back until it calls open().
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

// Stubs the Team Members API on top of stubProjectEdit: the project's people (Tester
// leads, Ann contributes), whom an add updates as the server would, and the project
// group's TDEI users, which a search filters by name or e-mail. Routes added later win.
async function stubTeamMembers(page: import('@playwright/test').Page) {
  const team = [teamRow(USER_ID, 'Tester', 'lead'), teamRow(ANN_ID, 'Ann Andrews', 'contributor')];

  await page.route(url => url.pathname === ROLES_PATH, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { user_id: string; role: ProjectRole };
      const user = PROJECT_GROUP_USERS.find(candidate => candidate.user_id === body.user_id)!;
      const row = teamRow(body.user_id, displayName(user), body.role);
      team.push(row);
      await route.fulfill({ status: 201, json: row });
      return;
    }
    await route.fulfill({ json: { results: team } });
  });

  await page.route(url => url.pathname === USERS_PATH, async (route) => {
    const searchText = searchTextOf(route.request().url()).toLowerCase();
    await route.fulfill({
      json: PROJECT_GROUP_USERS.filter(user =>
        `${displayName(user)} ${user.email}`.toLowerCase().includes(searchText)
      )
    });
  });
}

test.describe('project edit team members', () => {
  test('a failed user search shows the API\'s message, not "No users match your search."', async ({ page }) => {
    await stubProjectEdit(page);
    await stubTeamMembers(page);
    // The users still load as the page opens; only the search fails.
    await page.route(url => url.pathname === USERS_PATH, async (route) => {
      if (searchTextOf(route.request().url()) === '') {
        await route.fallback();
        return;
      }
      await route.fulfill({ status: 503, json: { detail: 'The user directory is unavailable.' } });
    });
    await page.goto('/workspace/1/projects/18/edit?section=team');

    await page.getByLabel('Search users').fill('zed');

    await expect(page.locator('.Toastify__toast--error')).toContainText('The user directory is unavailable.');
    await expect(page.getByText('Searching users...')).toHaveCount(0);
    await expect(page.getByText('No users match your search.')).toHaveCount(0);
  });

  test('a role change still saving while someone is added keeps its new role and stays busy until it ends, and if it fails puts back only that role', async ({ page }) => {
    await stubProjectEdit(page);
    await stubTeamMembers(page);
    const roleChange = gate();
    await page.route(url => url.pathname === `${ROLES_PATH}/${ANN_ID}`, async (route) => {
      await roleChange.opened;
      await route.fulfill({ status: 500, json: { detail: 'The role could not be saved.' } });
    });
    await page.goto('/workspace/1/projects/18/edit?section=team');

    const annRole = page.getByRole('combobox', { name: /^Change role for Ann Andrews/ });
    const roleChangeSent = page.waitForRequest(request => request.method() === 'PUT');
    await annRole.click();
    await page.getByRole('option', { name: 'Validator', exact: true }).click();
    await expect(annRole).toHaveAccessibleName('Change role for Ann Andrews: Validator');
    expect((await roleChangeSent).postDataJSON()).toEqual({ role: 'validator' });

    // While Ann's change is still saving, the lead adds Bob.
    await page.getByLabel('Search users').fill('bob');
    await page.locator('.project-edit-search-result')
      .filter({ hasText: 'Bob Baker' })
      .getByRole('button', { name: 'Add', exact: true })
      .click();
    // Bob's controls come back once his add and the reload after it are done.
    await expect(page.getByRole('button', { name: 'Remove Bob Baker' })).toBeEnabled();
    await expect(page.getByRole('combobox', { name: /^Change role for Bob Baker/ })).toBeEnabled();
    // That reload still has Ann as a contributor, but her new role shows until her change ends.
    await expect(annRole).toHaveAccessibleName('Change role for Ann Andrews: Validator');
    // Ann's change is still saving, so her controls, and Cancel, stay disabled.
    await expect(annRole).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Remove Ann Andrews' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();

    roleChange.open();

    await expect(page.locator('.Toastify__toast--error')).toContainText('The role could not be saved.');
    await expect(annRole).toHaveAccessibleName('Change role for Ann Andrews: Contributor');
    await expect(page.locator('.project-edit-member-item').filter({ hasText: 'Bob Baker' })).toBeVisible();
    await expect(page.locator('.project-edit-member-item')).toHaveCount(3);
    await expect(annRole).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Remove Ann Andrews' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeEnabled();
  });

  test('a role change saved after someone was added meanwhile keeps its new role, even if the reload after it fails', async ({ page }) => {
    await stubProjectEdit(page);
    await stubTeamMembers(page);
    const roleChange = gate();
    let roleSaved = false;
    // The stubbed team keeps Ann as a contributor, so the reload after Bob's add has her old role.
    await page.route(url => url.pathname === `${ROLES_PATH}/${ANN_ID}`, async (route) => {
      await roleChange.opened;
      roleSaved = true;
      await route.fulfill({ json: teamRow(ANN_ID, 'Ann Andrews', 'validator') });
    });
    // Once Ann's role is saved, the members can't be reloaded.
    await page.route(url => url.pathname === ROLES_PATH, async (route) => {
      if (roleSaved && route.request().method() === 'GET') {
        await route.fulfill({ status: 503, json: { detail: 'Service unavailable' } });
        return;
      }
      await route.fallback();
    });
    await page.goto('/workspace/1/projects/18/edit?section=team');

    const annRole = page.getByRole('combobox', { name: /^Change role for Ann Andrews/ });
    await annRole.click();
    await page.getByRole('option', { name: 'Validator', exact: true }).click();
    await expect(annRole).toBeDisabled();

    // While Ann's change is still saving, the lead adds Bob.
    await page.getByLabel('Search users').fill('bob');
    await page.locator('.project-edit-search-result')
      .filter({ hasText: 'Bob Baker' })
      .getByRole('button', { name: 'Add', exact: true })
      .click();
    await expect(page.getByRole('button', { name: 'Remove Bob Baker' })).toBeEnabled();
    await expect(annRole).toHaveAccessibleName('Change role for Ann Andrews: Validator');

    roleChange.open();

    await expect(page.locator('.Toastify__toast--warning'))
      .toContainText('Contributor role updated, but the team list could not be refreshed.');
    await expect(annRole).toBeEnabled();
    await expect(annRole).toHaveAccessibleName('Change role for Ann Andrews: Validator');
    expect(await page.locator('.Toastify__toast--error').count()).toBe(0);
  });
});
