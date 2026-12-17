import { test, expect, followLink, gate, seedAuthenticatedSession } from './fixtures';
import { recordContract } from './contract';
import { CSS, emitEditorEvent, PATHWAYS_SCRIPT, RAPID2_SCRIPT, RAPID3_SCRIPT } from './fake-editors';
import { findColours } from './map-pixels';
import { aWorkspace, projectGroups, USER_ID } from '../mocks/fixtures';

import type { Locator, Page, Request, Route } from '@playwright/test';

// Generated from the @test outlines in pages/workspace/[id]/projects/[projectId]/index.vue (the
// project page), components/workspace-project-details/TasksTab.vue (its e2e bullet) and
// tasks/[taskId]/editor.vue (the task editor page's).
//
// Every API call the page makes is answered from one mutable ProjectApi state, so a test can
// change what the API returns, hold a response back (hold()), or make a call fail partway
// through. The page loads the project, its area, tasks and contributors twice, once in setup and
// again on mount, so a failure or a held response applies to both loads.

// ---------------------------------------------------------------------------------------------
// API shapes (the tasking API's OpenAPI schemas)

type ProjectStatus = 'draft' | 'open' | 'done';
type TaskStatus = 'to_map' | 'to_review' | 'to_remap' | 'completed';
type ProjectRole = 'lead' | 'validator' | 'contributor';

interface Polygon {
  type: 'Polygon';
  coordinates: number[][][];
}

interface ProjectResponse {
  id: number;
  workspace_id: number;
  name: string;
  description: string | null;
  instructions: string | null;
  status: ProjectStatus;
  review_required: boolean;
  lock_timeout_hours: number;
  task_boundary_type: 'grid' | 'import' | null;
  has_aoi: boolean;
  task_count: number;
  created_by: string;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  custom_imagery: Record<string, unknown> | null;
}

interface TaskLock {
  user_id: string;
  user_name: string | null;
  locked_at: string;
  expires_at: string;
}

interface TaskResponse {
  id: number;
  task_number: number;
  status: TaskStatus;
  geometry: Polygon;
  area_sqkm: number;
  lock: TaskLock | null;
  last_mapper: { user_id: string; user_name: string | null } | null;
  created_at: string;
  updated_at: string;
}

interface RoleItem {
  user_id: string;
  user_name: string | null;
  role: ProjectRole;
  updated_at: string;
}

interface TdeiUser {
  user_id: string;
  first_name: string;
  last_name: string;
  email: string;
  username: string;
  phone: string;
  roles: string[];
}

interface TaskGrid {
  type: 'FeatureCollection';
  features: { type: 'Feature'; geometry: Polygon; properties: Record<string, never> }[];
}

// ---------------------------------------------------------------------------------------------
// Test data

const OTHER_ID = '44444444-4444-4444-8444-444444444444';
const LEAD_ID = '55555555-5555-4555-8555-555555555555';
const VALIDATOR_ID = '66666666-6666-4666-8666-666666666666';
const CONTRIBUTOR_ID = '77777777-7777-4777-8777-777777777777';
const DREW_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADA_ID = '88888888-8888-4888-8888-888888888888';
const BRAD_ID = '99999999-9999-4999-8999-999999999999';

const PROJECT_NAME = 'Downtown Curb Ramps Audit 2026';
const PROJECT_PATH = '/workspace/1/projects/18';
const PROJECT_API_PATH = '/workspaces/1/tasking/projects/18';
const TASKS_API_PATH = `${PROJECT_API_PATH}/tasks`;
const ROUTE = `**${PROJECT_API_PATH}`;
const CREATED_AT = '2026-01-15T12:00:00.000Z';

const DESCRIPTION = 'Map every curb ramp downtown.\nNote the <b>tactile</b> paving & "detectable" warnings.\n\n'
  + 'Ask the project lead about anything unclear.';
const INSTRUCTIONS = '<h3>Before you start</h3>'
  + '<ul><li>Read <a href="https://example.com/guide">the mapping guide</a></li><li>Check the imagery date</li></ul>'
  + '<p onclick="window.__instructionsClicked = true">Map one ramp per node.</p>'
  + '<script>window.__instructionsScript = true;</script>';

function projectResponse(overrides: Partial<ProjectResponse> = {}): ProjectResponse {
  return {
    id: 18,
    workspace_id: 1,
    name: PROJECT_NAME,
    description: DESCRIPTION,
    instructions: INSTRUCTIONS,
    status: 'open',
    review_required: false,
    lock_timeout_hours: 4,
    task_boundary_type: 'grid',
    has_aoi: true,
    task_count: 3,
    created_by: LEAD_ID,
    created_by_name: 'Pat Lead',
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    custom_imagery: null,
    ...overrides
  };
}

function box(west: number, south: number, width: number, height = width): Polygon {
  return {
    type: 'Polygon',
    coordinates: [[[west, south], [west + width, south], [west + width, south + height], [west, south + height], [west, south]]]
  };
}

// The project's area: about 1.5 km by 1.1 km in Seattle.
const AOI = {
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'MultiPolygon',
    coordinates: [box(-122.36, 47.6, 0.02, 0.01).coordinates]
  }
};

function taskResponse(n: number, overrides: Partial<TaskResponse> = {}): TaskResponse {
  return {
    id: 4320 + n,
    task_number: n,
    status: 'to_map',
    geometry: box(-122.36 + ((n - 1) % 10) * 0.002, 47.6 + Math.floor((n - 1) / 10) * 0.0008, 0.0015, 0.0006),
    area_sqkm: 0.008,
    lock: null,
    last_mapper: null,
    created_at: CREATED_AT,
    // A later task was updated later, so the list (latest first) runs from the highest number down.
    updated_at: new Date(Date.UTC(2026, 0, 16, 12) + n * 60_000).toISOString(),
    ...overrides
  };
}

function lockBy(userId: string, userName: string): TaskLock {
  return {
    user_id: userId,
    user_name: userName,
    locked_at: '2026-01-16T12:00:00.000Z',
    expires_at: '2099-01-16T16:00:00.000Z'
  };
}

const mappedBy = (userId: string, userName: string) => ({ last_mapper: { user_id: userId, user_name: userName } });

// One task of each kind the selected-task bar distinguishes.
function actionTasks(): TaskResponse[] {
  return [
    taskResponse(1),
    taskResponse(2, { status: 'to_remap', ...mappedBy(OTHER_ID, 'Avery Mapper') }),
    taskResponse(3, { status: 'to_review', ...mappedBy(OTHER_ID, 'Avery Mapper') }),
    taskResponse(4, { status: 'to_review', ...mappedBy(USER_ID, 'Tester') }),
    taskResponse(5, { lock: lockBy(OTHER_ID, 'Avery Mapper') }),
    taskResponse(6, { status: 'completed', ...mappedBy(OTHER_ID, 'Avery Mapper') })
  ];
}

function roleItem(userId: string, userName: string, role: ProjectRole): RoleItem {
  return { user_id: userId, user_name: userName, role, updated_at: CREATED_AT };
}

function contributors(): RoleItem[] {
  return [
    roleItem(LEAD_ID, 'Pat Lead', 'lead'),
    roleItem(VALIDATOR_ID, 'Val Idator', 'validator'),
    roleItem(CONTRIBUTOR_ID, 'Casey Contributor', 'contributor'),
    roleItem(OTHER_ID, 'Avery Mapper', 'contributor'),
    roleItem(DREW_ID, 'Drew Walker', 'contributor')
  ];
}

function tdeiUser(userId: string, firstName: string, lastName: string): TdeiUser {
  const username = `${firstName}.${lastName}`.toLowerCase();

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

const GROUP_USERS = [
  tdeiUser(ADA_ID, 'Ada', 'Lovelace'),
  tdeiUser(BRAD_ID, 'Brad', 'Adler'),
  tdeiUser(CONTRIBUTOR_ID, 'Casey', 'Contributor')
];

function gridOf(cells: Polygon[]): TaskGrid {
  return {
    type: 'FeatureCollection',
    features: cells.map(geometry => ({ type: 'Feature', geometry, properties: {} }))
  };
}

// Three regular cells (about 0.2 km² each) inside the area.
const REGULAR_CELLS = [0, 1, 2].map(index => box(-122.36 + index * 0.005, 47.6, 0.005));
// Two slivers under the 0.002 km² small-task threshold (about 0.0003 km² each).
const TINY_CELLS = [box(-122.345, 47.6, 0.0002), box(-122.344, 47.6, 0.0002)];

// ---------------------------------------------------------------------------------------------
// The stubbed API

type Failure
  = | 'tdeiRoles' | 'project' | 'projectMissing' | 'aoi' | 'tasks' | 'roles' | 'myRole' | 'users'
    | 'activate' | 'lock' | 'unlock' | 'grid' | 'save' | 'addRole' | 'updateRole' | 'removeRole';

const FAILURES: Record<Failure, { status: number; detail: unknown }> = {
  tdeiRoles: { status: 500, detail: 'Internal Server Error' },
  project: { status: 500, detail: 'Internal Server Error' },
  projectMissing: { status: 404, detail: 'Project 18 not found' },
  aoi: { status: 500, detail: 'Internal Server Error' },
  tasks: { status: 500, detail: 'Internal Server Error' },
  roles: { status: 500, detail: 'Internal Server Error' },
  myRole: { status: 500, detail: 'Internal Server Error' },
  users: { status: 503, detail: 'The user directory is unavailable.' },
  activate: { status: 422, detail: 'Project must have at least one task' },
  lock: {
    status: 409,
    detail: {
      message: 'User already holds a lock in this project',
      existing_lock: { task_number: 3, locked_at: '2026-01-16T12:00:00.000Z', expires_at: '2099-01-16T16:00:00.000Z' }
    }
  },
  unlock: { status: 409, detail: 'Task has no active lock' },
  grid: { status: 422, detail: 'The area of interest is too large for this task size.' },
  save: { status: 409, detail: 'Tasks have already been saved for this project.' },
  addRole: { status: 409, detail: 'This user is already assigned a role on the project' },
  updateRole: { status: 403, detail: 'Only project leads can change roles.' },
  removeRole: { status: 403, detail: 'Only project leads can remove contributors.' }
};

interface RecordedRequest {
  method: string;
  path: string;
  params: URLSearchParams;
  body: unknown;
}

interface ProjectApi {
  workspaceRole: 'lead' | 'validator' | 'contributor';
  workspaceType: 'osw' | 'pathways' | 'flex';
  /** The user's TDEI roles in the workspace's project group. */
  tdeiRoles: readonly string[];
  project: ProjectResponse;
  aoi: unknown;
  tasks: TaskResponse[];
  roles: RoleItem[];
  /** The user's own project role; null answers 404 (no role). */
  myRole: ProjectRole | null;
  users: TdeiUser[];
  grid: TaskGrid;
  failing: Set<Failure>;
  /** Held responses, by Failure name or `users:<search text>`. */
  gates: Map<string, Promise<void>>;
  /** Responses sent, by Failure name. */
  served: Partial<Record<Failure, number>>;
  requests: RecordedRequest[];
}

type ApiSetup = Partial<Omit<ProjectApi, 'failing' | 'gates' | 'served' | 'requests'>> & { failing?: Failure[] };

/** Holds back the response for `key` until the returned function is called. */
function hold(api: ProjectApi, key: string) {
  let release!: () => void;
  api.gates.set(key, new Promise<void>((resolve) => {
    release = resolve;
  }));

  return () => {
    api.gates.delete(key);
    release();
  };
}

function fail(route: Route, failure: Failure) {
  const { status, detail } = FAILURES[failure];

  return route.fulfill({ status, json: { detail } });
}

async function reply(route: Route, api: ProjectApi, key: Failure, body: () => unknown, status = 200) {
  await api.gates.get(key);
  api.served[key] = (api.served[key] ?? 0) + 1;

  if (api.failing.has(key)) {
    return fail(route, key);
  }

  return route.fulfill({ status, json: body() });
}

function lastSegment(route: Route) {
  return new URL(route.request().url()).pathname.split('/').filter(Boolean).pop()!;
}

function taskNumberOf(route: Route) {
  // .../tasks/<n>/lock
  return Number(new URL(route.request().url()).pathname.split('/').at(-2));
}

function recordRequest(api: ProjectApi, request: Request) {
  const url = new URL(request.url());

  if (url.hostname !== 'api.test') {
    return;
  }

  let body: unknown = request.postData();
  try {
    body = request.postDataJSON();
  }
  catch {
    // Not JSON: keep the raw body.
  }

  api.requests.push({ method: request.method(), path: url.pathname, params: url.searchParams, body });
}

function requestsTo(api: ProjectApi, method: string, path: string | RegExp) {
  return api.requests.filter(request =>
    request.method === method
    && (typeof path === 'string' ? request.path === path : path.test(request.path))
  );
}

function userSearches(api: ProjectApi, searchText?: string) {
  return requestsTo(api, 'GET', /\/project-group\/[^/]+\/users$/)
    .filter(request => searchText === undefined || request.params.get('searchText') === searchText);
}

async function stubProjectApi(page: Page, setup: ApiSetup = {}): Promise<ProjectApi> {
  const { failing = [], ...state } = setup;
  const api: ProjectApi = {
    workspaceRole: 'lead',
    workspaceType: 'osw',
    tdeiRoles: [],
    project: projectResponse(),
    aoi: AOI,
    tasks: [taskResponse(1), taskResponse(2, { status: 'completed' }), taskResponse(3, { status: 'completed' })],
    roles: contributors(),
    myRole: null,
    users: GROUP_USERS,
    grid: gridOf(REGULAR_CELLS),
    ...state,
    failing: new Set(failing),
    gates: new Map(),
    served: {},
    requests: []
  };

  await seedAuthenticatedSession(page);
  page.on('request', request => recordRequest(api, request));

  // Registered first, so every stub below wins over it: anything else gets a 404 rather than
  // going to the network. workspaces/mine falls through to the test fixture's stub.
  await page.route('http://api.test/**', (route) => {
    if (route.request().url().endsWith('/workspaces/mine')) {
      return route.fallback();
    }

    return route.fulfill({ status: 404, json: { detail: 'Not found' } });
  });

  await page.route('**/workspaces/1', route =>
    route.fulfill({ json: { ...aWorkspace, role: api.workspaceRole, type: api.workspaceType } })
  );
  await page.route('**/tdei-user/project-group-roles/**', route =>
    reply(route, api, 'tdeiRoles', () => [{ ...projectGroups[0], roles: api.tdeiRoles }])
  );
  await page.route(ROUTE, async (route) => {
    if (api.failing.has('projectMissing')) {
      return fail(route, 'projectMissing');
    }

    return reply(route, api, 'project', () => api.project);
  });
  await page.route(`${ROUTE}/aoi`, route => reply(route, api, 'aoi', () => api.aoi));
  await page.route(`${ROUTE}/tasks?**`, route =>
    reply(route, api, 'tasks', () => ({
      tasks: api.tasks,
      pagination: { page: 1, page_size: 1000, total: api.tasks.length }
    }))
  );
  // A task's detail, which the task editor loads. Registered before the tasks/<name> routes below,
  // since `*` also matches "grid?…" and "save".
  await page.route(`${ROUTE}/tasks/*`, (route) => {
    const task = api.tasks.find(item => item.task_number === Number(lastSegment(route)));

    return task
      ? route.fulfill({ json: task })
      : route.fulfill({ status: 404, json: { detail: 'Task not found' } });
  });
  await page.route(`${ROUTE}/tasks/grid?**`, route => reply(route, api, 'grid', () => api.grid));
  await page.route(`${ROUTE}/tasks/save`, route => saveTasks(route, api));
  await page.route(`${ROUTE}/tasks/*/lock`, route => lockTask(route, api));
  await page.route(`${ROUTE}/tasks/*/lock?**`, route => unlockTask(route, api));
  await page.route(`${ROUTE}/activate`, route =>
    reply(route, api, 'activate', () => {
      api.project = { ...api.project, status: 'open' };

      return api.project;
    })
  );
  await page.route(`${ROUTE}/roles`, (route) => {
    if (route.request().method() === 'POST') {
      return addRole(route, api);
    }

    return reply(route, api, 'roles', () => ({ results: api.roles }));
  });
  await page.route(`${ROUTE}/roles/*`, (route) => {
    switch (route.request().method()) {
      case 'PUT':
        return updateRole(route, api);
      case 'DELETE':
        return removeRole(route, api);
      default:
        return myRole(route, api);
    }
  });
  await page.route('**/tdei-user/project-group/*/users?**', route => listUsers(route, api));

  return api;
}

async function myRole(route: Route, api: ProjectApi) {
  await api.gates.get('myRole');
  api.served.myRole = (api.served.myRole ?? 0) + 1;

  if (api.failing.has('myRole')) {
    return fail(route, 'myRole');
  }

  if (!api.myRole) {
    return route.fulfill({ status: 404, json: { detail: 'The user has no role on this project' } });
  }

  return route.fulfill({ json: roleItem(USER_ID, 'Tester', api.myRole) });
}

async function lockTask(route: Route, api: ProjectApi) {
  const taskNumber = taskNumberOf(route);

  return reply(route, api, 'lock', () => {
    api.tasks = api.tasks.map(task =>
      task.task_number === taskNumber ? { ...task, lock: lockBy(USER_ID, 'Tester') } : task
    );

    return api.tasks.find(task => task.task_number === taskNumber);
  });
}

async function unlockTask(route: Route, api: ProjectApi) {
  const taskNumber = taskNumberOf(route);

  await api.gates.get('unlock');
  api.served.unlock = (api.served.unlock ?? 0) + 1;

  if (api.failing.has('unlock')) {
    return fail(route, 'unlock');
  }

  api.tasks = api.tasks.map(task => (task.task_number === taskNumber ? { ...task, lock: null } : task));

  return route.fulfill({ status: 204 });
}

async function saveTasks(route: Route, api: ProjectApi) {
  const { feature_collection: grid } = route.request().postDataJSON() as { feature_collection: TaskGrid };

  return reply(route, api, 'save', () => {
    const tasks = grid.features.map((feature, index) => taskResponse(index + 1, { geometry: feature.geometry }));

    api.tasks = tasks;
    api.project = { ...api.project, task_count: tasks.length };

    return {
      project_id: 18,
      task_boundary_type: 'grid',
      task_count: tasks.length,
      tasks,
      idempotency_key: null,
      replayed: false
    };
  });
}

async function addRole(route: Route, api: ProjectApi) {
  const { user_id: userId, role } = route.request().postDataJSON() as { user_id: string; role: ProjectRole };

  return reply(route, api, 'addRole', () => {
    const user = api.users.find(item => item.user_id === userId);
    const added = roleItem(userId, user ? `${user.first_name} ${user.last_name}` : userId, role);

    api.roles = [...api.roles, added];

    return added;
  }, 201);
}

async function updateRole(route: Route, api: ProjectApi) {
  const userId = lastSegment(route);
  const { role } = route.request().postDataJSON() as { role: ProjectRole };

  return reply(route, api, 'updateRole', () => {
    api.roles = api.roles.map(item => (item.user_id === userId ? { ...item, role } : item));

    return api.roles.find(item => item.user_id === userId);
  });
}

async function removeRole(route: Route, api: ProjectApi) {
  const userId = lastSegment(route);

  await api.gates.get('removeRole');
  api.served.removeRole = (api.served.removeRole ?? 0) + 1;

  if (api.failing.has('removeRole')) {
    return fail(route, 'removeRole');
  }

  api.roles = api.roles.filter(item => item.user_id !== userId);

  return route.fulfill({ status: 204 });
}

async function listUsers(route: Route, api: ProjectApi) {
  const searchText = new URL(route.request().url()).searchParams.get('searchText') ?? '';

  await api.gates.get(`users:${searchText}`);

  return reply(route, api, 'users', () => {
    const needle = searchText.toLowerCase();

    return api.users.filter(user =>
      [user.first_name, user.last_name, user.email].some(value => value.toLowerCase().includes(needle))
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Page helpers

/** Opens the project page and waits for both of its loads (setup, then mount) to be answered. */
async function openProject(page: Page, api: ProjectApi, query = '') {
  await page.goto(`${PROJECT_PATH}${query}`);
  await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
  await waitForBothLoads(api);
}

async function waitForBothLoads(api: ProjectApi) {
  await expect.poll(() =>
    Math.min(api.served.project ?? 0, api.served.aoi ?? 0, api.served.tasks ?? 0, api.served.roles ?? 0)
  ).toBeGreaterThanOrEqual(2);
}

/** The query with which the project page opens a task in Rapid 3, the default for an OSW workspace. */
const RAPID3_QUERY = '?datatype=osw&editor=rapid3';

/** A task's editor URL, with `query`. Once loaded, the editor adds the map's view to it as a #hash. */
const editorUrl = (n: number, query = '') =>
  new RegExp(`/workspace/1/projects/18/tasks/${n}/editor${query.replace(/[?]/g, '\\?')}(#.*)?$`);

const tabNav = (page: Page) => page.getByRole('navigation', { name: 'Project detail sections' });
const selectedTaskBar = (page: Page) => page.getByRole('region', { name: 'Selected task actions' });
// Alerts in the page's content column (not the map's, nor toasts).
const contentAlerts = (page: Page) => page.locator('.project-detail-content').getByRole('alert');
const barAction = (page: Page) => selectedTaskBar(page).locator('.project-detail-task-action-primary');
// The action's menu of editors, and its choices (which the dropdown teleports to the body).
const barActionMenu = (page: Page) => selectedTaskBar(page).getByRole('button', { name: 'Toggle dropdown' });
const editorChoices = (page: Page) => page.getByRole('menuitem');
const statusDialog = (page: Page, title: string) => page.getByRole('dialog', { name: title });
// The error page's heading. (In development, Nuxt also overlays a failure's details, repeating it.)
const errorHeading = (page: Page, title: string) => page.getByRole('alert').getByRole('heading', { level: 1, name: title });
const summaryItem = (page: Page, label: string) =>
  page.locator('.project-detail-summary-item').filter({ has: page.getByText(label, { exact: true }) });
const taskRow = (page: Page, n: number) =>
  page.locator('li.project-detail-task-item').filter({ has: page.getByRole('button', { name: `Task #${n}`, exact: true }) });
const roleSelect = (page: Page, name: string) => page.getByRole('combobox', { name: new RegExp(`^Change role for ${name}:`) });
const contributorNames = (page: Page) => page.locator('.project-detail-contributors-person h3');

async function selectTask(page: Page, n: number) {
  await page.getByRole('button', { name: `Task #${n}`, exact: true }).click();
  await expect(selectedTaskBar(page).getByText(`Task #${n}`, { exact: true })).toBeVisible();
}

async function openUnlockMenu(page: Page, n: number, lockName: string) {
  await taskRow(page, n).getByRole('button', { name: lockName, exact: true }).click();
  await taskRow(page, n).getByRole('menuitem', { name: 'Unlock task' }).click();
}

async function openContributorsTab(page: Page, api: ProjectApi) {
  await openProject(page, api, '?tab=contributors');
  await expect(page.getByRole('heading', { name: /^Contributors \(\d+\)$/ })).toBeVisible();
}

async function openAddContributor(page: Page) {
  await page.getByRole('button', { name: /Add Contributor$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Contributor' });
  await expect(dialog).toBeVisible();
  // The dialog takes focus once it has opened; typing before then would be cut off.
  await expect(dialog).toBeFocused();

  return dialog;
}

/** Closes the dialog with its own Cancel. */
async function cancelAddContributor(dialog: Locator) {
  await dialog.locator('.project-detail-add-contributor-actions').getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
}

async function chooseOption(page: Page, combobox: Locator, option: string) {
  await combobox.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

const generateButton = (page: Page) => page.getByRole('button', { name: /Generate (Tasks|Again)$/ });

async function generateOnTasksTab(page: Page, api: ProjectApi) {
  await openProject(page, api, '?tab=tasks');
  await expect(page.getByRole('heading', { name: 'Tasks generation' })).toBeVisible();
  await generateButton(page).click();
  await expect(page.getByText('Tasks created')).toBeVisible();
}

// ---------------------------------------------------------------------------------------------

test.describe('project page header', () => {
  test('shows the breadcrumb, the full name as the heading and "<name> | Projects" as the title', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api);

    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs).toHaveText(/^\s*Workspaces\s*>\s*Seattle Sidewalks\s*>\s*Downtown Curb Ramps Audi\.\.\.\s*$/);
    await expect(crumbs.getByRole('link', { name: 'Workspaces' })).toHaveAttribute('href', '/dashboard');
    await expect(crumbs.getByRole('link', { name: 'Seattle Sidewalks' })).toHaveAttribute('href', '/workspace/1/projects');
    await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
    await expect(page).toHaveTitle(`${PROJECT_NAME} | Projects`);

    // A name of 24 characters fits.
    api.project = projectResponse({ name: 'Sidewalk Gaps, Northgate' });
    await page.reload();

    await expect(crumbs).toHaveText(/>\s*Sidewalk Gaps, Northgate\s*$/);
  });

  test('the project\'s edit page has the same breadcrumb, "Workspaces" also leading to /dashboard', async ({ page }) => {
    await stubProjectApi(page);

    await page.goto(`${PROJECT_PATH}/edit`);

    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs).toHaveText(/^\s*Workspaces\s*>\s*Seattle Sidewalks\s*>\s*Downtown Curb Ramps Audi\.\.\.\s*$/);
    await expect(crumbs.getByRole('link', { name: 'Workspaces' })).toHaveAttribute('href', '/dashboard');
    await expect(crumbs.getByRole('link', { name: 'Seattle Sidewalks' })).toHaveAttribute('href', '/workspace/1/projects');
    await expect(crumbs.getByRole('link', { name: 'Downtown Curb Ramps Audi...' })).toHaveAttribute('href', PROJECT_PATH);
  });

  const progressCases = [
    {
      name: '2 of 3 tasks completed',
      taskCount: 3,
      tasks: [taskResponse(1), taskResponse(2, { status: 'completed' }), taskResponse(3, { status: 'completed' })],
      label: '2/3 Tasks Completed',
      percent: 67
    },
    {
      name: 'more tasks in the project than listed',
      taskCount: 5,
      tasks: [taskResponse(1, { status: 'completed' }), taskResponse(2, { status: 'completed' }), taskResponse(3)],
      label: '2/5 Tasks Completed',
      percent: 40
    },
    {
      name: 'a large project, still counted exactly',
      taskCount: 120,
      tasks: Array.from({ length: 120 }, (_, index) =>
        taskResponse(index + 1, index % 3 === 0 ? { status: 'completed' } : {})
      ),
      label: '40/120 Tasks Completed',
      percent: 33
    },
    { name: 'a project without tasks', taskCount: 0, tasks: [], label: '0/0 Tasks Completed', percent: 0 }
  ];

  for (const { name, taskCount, tasks, label, percent } of progressCases) {
    test(`shows the completed task count and percent for ${name}`, async ({ page }) => {
      const api = await stubProjectApi(page, { project: projectResponse({ task_count: taskCount }), tasks });
      await openProject(page, api);

      const progress = page.locator('.project-detail-progress-copy');
      await expect(progress).toHaveText(new RegExp(`^\\s*${label}\\s*${percent}%\\s*$`));
      await expect(progress).not.toContainText('About');
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', String(percent));
    });
  }
});

test.describe('project page Overview and Instructions', () => {
  test('the Overview tab, shown by default, lists the project summary and its description as plain text', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api);

    await expect(tabNav(page).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.project-detail-tab-panel')).toMatchAriaSnapshot({ name: 'overview.aria.yml' });

    // The markup shows as typed, and the line breaks stay.
    const paragraphs = page.locator('.project-detail-copy-card .project-detail-rich-text p');
    await expect(paragraphs).toHaveCount(2);
    await expect(paragraphs.first()).toContainText('Note the <b>tactile</b> paving & "detectable" warnings.');
    await expect(paragraphs.locator('b')).toHaveCount(0);
    await expect(paragraphs.first().locator('br')).toHaveCount(1);
  });

  test('the Overview tab shows each API status, "Unknown" for a missing creator and a fallback for a blank description', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ status: 'draft' }) });
    await openProject(page, api);
    await expect(summaryItem(page, 'Status')).toContainText('Draft');

    api.project = projectResponse({ status: 'done', created_by_name: null, description: '   \n  ' });
    await page.reload();

    await expect(summaryItem(page, 'Status')).toContainText('Completed');
    await expect(summaryItem(page, 'Created By')).toContainText('Unknown');
    await expect(page.locator('.project-detail-copy-card')).toContainText('Project description is not available.');

    api.project = projectResponse({ status: 'open', description: null });
    await page.reload();

    await expect(summaryItem(page, 'Status')).toContainText('In Progress');
    await expect(page.locator('.project-detail-copy-card')).toContainText('Project description is not available.');
  });

  test('the Instructions tab renders the instructions\' formatting with scripts and event handlers stripped', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api, '?tab=instructions');

    const instructions = page.locator('.project-detail-tab-panel .project-detail-rich-text');
    await expect(instructions.getByRole('heading', { name: 'Before you start' })).toBeVisible();
    await expect(instructions.getByRole('listitem')).toHaveText(['Read the mapping guide', 'Check the imagery date']);
    await expect(instructions.getByRole('link', { name: 'the mapping guide' }))
      .toHaveAttribute('href', 'https://example.com/guide');
    await expect(instructions.locator('script')).toHaveCount(0);
    await expect(instructions.locator('[onclick]')).toHaveCount(0);

    await instructions.getByText('Map one ramp per node.').click();

    expect(await page.evaluate(() => {
      const flags = window as unknown as Record<string, unknown>;

      return [flags.__instructionsScript ?? null, flags.__instructionsClicked ?? null];
    })).toEqual([null, null]);
  });

  test('the Instructions tab says so when the instructions are blank or only whitespace', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ instructions: '' }) });
    await openProject(page, api, '?tab=instructions');

    await expect(page.locator('.project-detail-tab-panel')).toHaveText('Project instructions are not available.');

    api.project = projectResponse({ instructions: '  \n\t ' });
    await page.reload();

    await expect(page.locator('.project-detail-tab-panel')).toHaveText('Project instructions are not available.');
  });
});

test.describe('project page tabs', () => {
  test('the tabs are links that switch the panel through ?tab=, and a reload keeps the tab', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api);

    const tabs = tabNav(page);
    await expect(tabs.getByRole('link')).toHaveText(['Overview', 'Instructions', 'Tasks', 'Contributions', 'Contributors']);

    const panels = [
      ['Instructions', 'instructions', page.getByRole('heading', { name: 'Before you start' })],
      ['Tasks', 'tasks', page.getByRole('searchbox', { name: 'Search tasks by id' })],
      ['Contributions', 'contributions', page.getByRole('heading', { name: 'Total Contributors' })],
      ['Contributors', 'contributors', page.getByRole('heading', { name: 'Contributors (5)' })],
      ['Overview', 'overview', page.getByRole('heading', { name: 'Description' })]
    ] as const;

    for (const [name, id, content] of panels) {
      await tabs.getByRole('link', { name }).click();

      await expect(page).toHaveURL(new RegExp(`${PROJECT_PATH}\\?tab=${id}$`));
      await expect(content).toBeVisible();
      await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    }

    await tabs.getByRole('link', { name: 'Instructions' }).click();
    await expect(page).toHaveURL(/\?tab=instructions$/);
    await page.reload();

    await expect(page.getByRole('heading', { name: 'Before you start' })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Instructions' })).toHaveAttribute('aria-current', 'page');
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
  });

  test('an unknown ?tab shows Overview', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api, '?tab=history');

    await expect(page.getByRole('heading', { name: 'Description' })).toBeVisible();
    await expect(tabNav(page).locator('[aria-current="page"]')).toHaveText('Overview');
  });

  test('someone who can\'t manage contributors gets no Contributors tab, and ?tab=contributors shows them Overview', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'validator', myRole: 'validator' });
    await openProject(page, api, '?tab=contributors');

    await expect(tabNav(page).getByRole('link')).toHaveText(['Overview', 'Instructions', 'Tasks', 'Contributions']);
    await expect(page.getByRole('heading', { name: 'Description' })).toBeVisible();
    await expect(tabNav(page).locator('[aria-current="page"]')).toHaveText('Overview');
  });

  const managers = [
    { who: 'a project lead', setup: { workspaceRole: 'contributor', myRole: 'lead' } },
    { who: 'a project-group POC', setup: { workspaceRole: 'contributor', tdeiRoles: ['poc'] } }
  ] as const;

  for (const { who, setup } of managers) {
    test(`${who} gets the Contributors tab`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...setup });
      await openProject(page, api, '?tab=contributors');

      await expect(tabNav(page).getByRole('link'))
        .toHaveText(['Overview', 'Instructions', 'Tasks', 'Contributions', 'Contributors']);
      await expect(page.getByRole('heading', { name: 'Contributors (5)' })).toBeVisible();
    });
  }
});

test.describe('project page lifecycle actions', () => {
  const viewers = [
    { who: 'a workspace lead', setup: { workspaceRole: 'lead' }, manages: true },
    { who: 'a project-group POC', setup: { workspaceRole: 'contributor', tdeiRoles: ['poc'] }, manages: true },
    { who: 'a project lead', setup: { workspaceRole: 'contributor', myRole: 'lead' }, manages: false },
    { who: 'a workspace validator', setup: { workspaceRole: 'validator' }, manages: false }
  ] as const;

  for (const { who, setup, manages } of viewers) {
    test(`${who} ${manages ? 'sees' : 'sees neither'} "Edit project" ${manages ? 'and' : 'nor'} "Activate Project" on a draft project`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...setup, project: projectResponse({ status: 'draft' }) });
      await openProject(page, api);

      await expect(page.getByRole('button', { name: 'Edit project' })).toHaveCount(manages ? 1 : 0);
      await expect(page.getByRole('button', { name: 'Activate Project' })).toHaveCount(manages ? 1 : 0);
    });
  }

  test('"Edit project" opens the project\'s edit page, and an active project offers no "Activate Project"', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api);

    await expect(page.getByRole('button', { name: 'Activate Project' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit project' }).click();

    await expect(page).toHaveURL(/\/workspace\/1\/projects\/18\/edit$/);
  });

  test('"Activate Project" posts to activate with a spinner, then the project shows In Progress', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ status: 'draft' }) });
    await openProject(page, api);
    await expect(summaryItem(page, 'Status')).toContainText('Draft');

    const release = hold(api, 'activate');
    await page.getByRole('button', { name: 'Activate Project' }).click();

    const button = page.locator('.project-detail-activate-button');
    await expect(button).toBeDisabled();
    await expect(button.getByRole('status')).toBeVisible();
    await expect.poll(() => requestsTo(api, 'POST', `${PROJECT_API_PATH}/activate`).length).toBe(1);

    release();

    await expect(summaryItem(page, 'Status')).toContainText('In Progress');
    await expect(button).toHaveCount(0);
  });

  test('a refused activation shows an "Activation failed" dialog with the API\'s message and leaves the project a draft', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ status: 'draft' }), failing: ['activate'] });
    await openProject(page, api);

    await page.getByRole('button', { name: 'Activate Project' }).click();

    const dialog = statusDialog(page, 'Activation failed');
    await expect(dialog).toContainText('Project must have at least one task');
    await expect(statusDialog(page, 'Task update failed')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Close', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(summaryItem(page, 'Status')).toContainText('Draft');
    await expect(page.getByRole('button', { name: 'Activate Project' })).toBeEnabled();
  });
});

test.describe('project page permissions', () => {
  test('a project role that can\'t be loaded shows an alert, and the page works from the workspace role', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', failing: ['myRole'], tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');

    await expect(contentAlerts(page))
      .toHaveText('Your project role could not be loaded. Refresh the page to try again.');

    // A workspace contributor can still map.
    await selectTask(page, 1);
    await expect(barAction(page)).toHaveText('Map a Task');
    await expect(barAction(page)).toBeEnabled();
  });

  test('a failed TDEI project-group roles lookup alone shows no alert', async ({ page }) => {
    const api = await stubProjectApi(page, { failing: ['tdeiRoles'] });
    await openProject(page, api);

    await expect.poll(() => api.served.tdeiRoles ?? 0).toBeGreaterThanOrEqual(1);
    await expect(page.getByRole('button', { name: 'Edit project' })).toBeVisible();
    await expect(contentAlerts(page)).toHaveCount(0);
  });
});

test.describe('project page Tasks tab', () => {
  test('lists the project\'s tasks, and a task\'s ID selects it in the bottom bar until Close', async ({ page }) => {
    const api = await stubProjectApi(page, {
      tasks: [
        taskResponse(1),
        taskResponse(2, { status: 'to_review', lock: lockBy(OTHER_ID, 'Avery Mapper') }),
        taskResponse(3, { lock: lockBy(OTHER_ID, 'Avery Mapper') })
      ]
    });
    await openProject(page, api, '?tab=tasks');

    await expect(taskRow(page, 1)).toContainText(/Ready for mapping[\s\S]*Not locked[\s\S]*Jan 16, 2026/);
    await expect(taskRow(page, 2)).toContainText(/Validating[\s\S]*Avery Mapper[\s\S]*Jan 16, 2026/);
    await expect(taskRow(page, 3)).toContainText(/Mapping[\s\S]*Avery Mapper/);
    await expect(selectedTaskBar(page)).toHaveCount(0);

    await selectTask(page, 3);

    await expect(selectedTaskBar(page)).toMatchAriaSnapshot({ name: 'selected-task-bar.aria.yml' });

    await selectTask(page, 2);
    await expect(selectedTaskBar(page)).toContainText('Validating');

    await selectTask(page, 1);
    await expect(selectedTaskBar(page)).toContainText('Ready for mapping');

    await selectedTaskBar(page).getByRole('button', { name: /Close$/ }).click();

    await expect(selectedTaskBar(page)).toHaveCount(0);
  });

  test('a reloaded task list without the selected task clears the selection', async ({ page }) => {
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
    });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);

    // Task #1 is gone from the list the unlock reloads.
    api.tasks = [taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })];
    await openUnlockMenu(page, 7, 'Locked by you');

    await expect(taskRow(page, 1)).toHaveCount(0);
    await expect(selectedTaskBar(page)).toHaveCount(0);
  });

  test('each row names its columns to assistive technology at every width', async ({ page }) => {
    const api = await stubProjectApi(page, {
      tasks: [
        taskResponse(1),
        taskResponse(2, { status: 'to_review', lock: lockBy(OTHER_ID, 'Avery Mapper') }),
        taskResponse(3, { status: 'completed' })
      ]
    });
    // The task list takes half the page beside the map, so it gets its wide layout only on a wide screen.
    await page.setViewportSize({ width: 1600, height: 900 });
    await openProject(page, api, '?tab=tasks');

    const list = page.locator('ul.project-detail-task-list');
    // The wide layout shows the column names in a header row.
    await expect(page.locator('.project-detail-task-list-header')).toBeVisible();
    await expect(list).toMatchAriaSnapshot({ name: 'task-list.aria.yml' });

    await page.setViewportSize({ width: 480, height: 900 });

    await expect(page.locator('.project-detail-task-list-header')).toBeHidden();
    await expect(list).toMatchAriaSnapshot({ name: 'task-list.aria.yml' });
  });

  const roleCases = [
    { who: 'a workspace lead, whatever their project role', setup: { workspaceRole: 'lead', myRole: 'contributor' }, validates: true },
    { who: 'a workspace validator', setup: { workspaceRole: 'validator' }, validates: true },
    { who: 'a workspace contributor', setup: { workspaceRole: 'contributor' }, validates: false },
    { who: 'a workspace contributor who validates this project', setup: { workspaceRole: 'contributor', myRole: 'validator' }, validates: true },
    { who: 'a workspace validator who only contributes to this project', setup: { workspaceRole: 'validator', myRole: 'contributor' }, validates: false },
    { who: 'a project-group POC', setup: { workspaceRole: 'contributor', tdeiRoles: ['poc'], myRole: 'contributor' }, validates: true }
  ] as const;

  for (const { who, setup, validates } of roleCases) {
    test(`the bar's action follows the role of ${who}`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...setup, tasks: actionTasks() });
      await openProject(page, api, '?tab=tasks');

      const expected: [number, string | null, boolean][] = [
        [1, 'Map a Task', true],
        [2, 'Map a Task', true],
        [3, validates ? 'Validate Task' : null, true],
        [4, validates ? 'Cannot Validate Own Mapping' : null, false],
        [5, 'Task Locked', false],
        [6, null, false]
      ];

      for (const [n, label, enabled] of expected) {
        await selectTask(page, n);

        if (label === null) {
          await expect(barAction(page), `Task #${n}`).toHaveCount(0);
          continue;
        }

        await expect(barAction(page), `Task #${n}`).toHaveText(label);
        await (enabled ? expect(barAction(page)).toBeEnabled() : expect(barAction(page)).toBeDisabled());
      }
    });
  }

  test('a draft project offers no task action', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ status: 'draft' }), tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');

    for (const n of [1, 2, 3, 5]) {
      await selectTask(page, n);
      await expect(barAction(page), `Task #${n}`).toHaveCount(0);
    }
  });
});

test.describe('project page task locks', () => {
  test('the action locks an unlocked task, with a spinner meanwhile, and opens its editor without reloading the list', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);
    const listLoads = requestsTo(api, 'GET', TASKS_API_PATH).length;

    const release = hold(api, 'lock');
    await barAction(page).click();

    await expect(barAction(page)).toBeDisabled();
    await expect(barAction(page).getByRole('status')).toBeVisible();
    await expect.poll(() => requestsTo(api, 'POST', `${TASKS_API_PATH}/1/lock`).length).toBe(1);

    release();

    await expect(page).toHaveURL(editorUrl(1, RAPID3_QUERY));
    expect(requestsTo(api, 'GET', TASKS_API_PATH)).toHaveLength(listLoads);
  });

  test('the action on a task the user already holds opens its editor without a lock request', async ({ page }) => {
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
    });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 7);

    await expect(barAction(page)).toHaveText('Map a Task');
    await barAction(page).click();

    await expect(page).toHaveURL(editorUrl(7, RAPID3_QUERY));
    expect(requestsTo(api, 'POST', /\/lock$/)).toHaveLength(0);
  });

  test('a refused lock stays on the page with a "Task update failed" dialog that Close, the X and Escape dismiss', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks(), failing: ['lock'] });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);

    const dialog = statusDialog(page, 'Task update failed');
    const dismissals = [
      () => dialog.getByRole('button', { name: 'Close', exact: true }).click(),
      () => dialog.getByRole('button', { name: 'Close dialog' }).click(),
      () => page.keyboard.press('Escape')
    ];

    for (const dismiss of dismissals) {
      await barAction(page).click();

      await expect(dialog).toContainText('User already holds a lock in this project. Existing lock: Task #3.');
      await expect(page).toHaveURL(/\/workspace\/1\/projects\/18\?tab=tasks$/);

      await dismiss();

      await expect(dialog).toBeHidden();
    }
  });

  test('the holder unlocks their own task from the list, which then shows it "Not locked"', async ({ page }) => {
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
    });
    await openProject(page, api, '?tab=tasks');
    await expect(taskRow(page, 7)).toContainText('Tester');

    await openUnlockMenu(page, 7, 'Locked by you');

    await expect(taskRow(page, 7)).toContainText('Not locked');
    const unlocks = requestsTo(api, 'DELETE', `${TASKS_API_PATH}/7/lock`);
    expect(unlocks).toHaveLength(1);
    expect(unlocks[0]!.params.get('force')).toBe('false');
    await expect(statusDialog(page, 'Task update failed')).toHaveCount(0);
  });

  test('anyone else sees only a lock indicator on other people\'s locks', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'validator', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');

    await expect(taskRow(page, 5).getByRole('button', { name: /Locked by/ })).toHaveCount(0);
    await expect(taskRow(page, 5).locator('[title="Locked by Avery Mapper"]')).toBeVisible();
  });

  const forceUnlockers = [
    { who: 'a workspace lead', setup: { workspaceRole: 'lead' } },
    { who: 'a project-group POC', setup: { workspaceRole: 'contributor', tdeiRoles: ['poc'] } }
  ] as const;

  for (const { who, setup } of forceUnlockers) {
    test(`${who} unlocks someone else's task after confirming whose lock it is`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...setup, tasks: actionTasks() });
      await openProject(page, api, '?tab=tasks');

      const confirm = page.getByRole('dialog', { name: 'Unlock Task' });

      await openUnlockMenu(page, 5, 'Locked by Avery Mapper');
      await expect(confirm).toContainText('Task #5 is locked by Avery Mapper. Unlock it?');
      await confirm.getByRole('button', { name: 'Cancel' }).click();

      await expect(confirm).toBeHidden();
      await expect(taskRow(page, 5)).toContainText('Avery Mapper');
      expect(requestsTo(api, 'DELETE', /\/lock$/)).toHaveLength(0);

      await openUnlockMenu(page, 5, 'Locked by Avery Mapper');
      await confirm.getByRole('button', { name: 'Unlock', exact: true }).click();

      await expect(taskRow(page, 5)).toContainText('Not locked');
      const unlocks = requestsTo(api, 'DELETE', `${TASKS_API_PATH}/5/lock`);
      expect(unlocks).toHaveLength(1);
      expect(unlocks[0]!.params.get('force')).toBe('true');
    });
  }

  test('a failed unlock shows the "Task update failed" dialog with the API\'s message', async ({ page }) => {
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tasks: [taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })],
      failing: ['unlock']
    });
    await openProject(page, api, '?tab=tasks');

    await openUnlockMenu(page, 7, 'Locked by you');

    await expect(statusDialog(page, 'Task update failed')).toContainText('Task has no active lock');
    await expect(taskRow(page, 7)).toContainText('Tester');
  });
});

// For an OSW workspace the bar's action is a dropdown of the editors to open the task in.
test.describe('project page task action editors', () => {
  test('the action offers "Rapid 3 (default)" then "Rapid 2 (legacy)", and Rapid 3 opens the task in Rapid 3', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);

    await barActionMenu(page).click();
    await expect(editorChoices(page)).toHaveText(['Rapid 3 (default)', 'Rapid 2 (legacy)']);
    await editorChoices(page).filter({ hasText: 'Rapid 3 (default)' }).click();

    await expect(page).toHaveURL(editorUrl(1, RAPID3_QUERY));
    expect(requestsTo(api, 'POST', `${TASKS_API_PATH}/1/lock`)).toHaveLength(1);
  });

  test('"Rapid 2 (legacy)" locks the task and opens it in Rapid 2', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);

    await barActionMenu(page).click();
    await editorChoices(page).filter({ hasText: 'Rapid 2 (legacy)' }).click();

    await expect(page).toHaveURL(editorUrl(1, '?datatype=osw'));
    expect(requestsTo(api, 'POST', `${TASKS_API_PATH}/1/lock`)).toHaveLength(1);
  });

  test('for a flex workspace, the action is a plain button that opens the task in the Pathways editor', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', workspaceType: 'flex', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);

    await expect(barActionMenu(page)).toHaveCount(0);
    await barAction(page).click();

    await expect(page).toHaveURL(editorUrl(1, '?datatype=flex'));
  });

  test('a disabled action disables its menu too', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 5);

    await expect(barAction(page)).toHaveText('Task Locked');
    await expect(barAction(page)).toBeDisabled();
    await expect(barActionMenu(page)).toBeDisabled();
  });
});

test.describe('project page changes whose reload fails', () => {
  test('a granted lock still opens the editor', async ({ page }) => {
    const api = await stubProjectApi(page, { workspaceRole: 'contributor', tasks: actionTasks() });
    await openProject(page, api, '?tab=tasks');
    await selectTask(page, 1);
    api.failing.add('tasks');

    await barAction(page).click();

    await expect(page).toHaveURL(editorUrl(1, RAPID3_QUERY));
  });

  test('an activated project shows In Progress without "Activate Project"', async ({ page }) => {
    const api = await stubProjectApi(page, { project: projectResponse({ status: 'draft' }) });
    await openProject(page, api);
    api.failing.add('project');

    await page.getByRole('button', { name: 'Activate Project' }).click();

    await expect(summaryItem(page, 'Status')).toContainText('In Progress');
    await expect(page.getByRole('button', { name: 'Activate Project' })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('an unlocked task gets a warning that the list couldn\'t be refreshed, not an error dialog', async ({ page }) => {
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tasks: [taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
    });
    await openProject(page, api, '?tab=tasks');
    api.failing.add('tasks');

    await openUnlockMenu(page, 7, 'Locked by you');

    await expect(page.getByText('Task unlocked, but the task list could not be refreshed. Refresh the page to see it.'))
      .toBeVisible();
    await expect(statusDialog(page, 'Task update failed')).toHaveCount(0);
    expect(requestsTo(api, 'DELETE', `${TASKS_API_PATH}/7/lock`)).toHaveLength(1);
  });

  test('a changed role keeps its new value, with a warning that the list couldn\'t be refreshed', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    api.failing.add('roles');

    await chooseOption(page, roleSelect(page, 'Val Idator'), 'Contributor');

    await expect(page.getByText('Role changed, but the contributor list could not be refreshed.')).toBeVisible();
    await expect(roleSelect(page, 'Val Idator')).toHaveAccessibleName('Change role for Val Idator: Contributor');
  });
});

test.describe('project page task generation', () => {
  const noTasks = { project: projectResponse({ status: 'draft', task_count: 0 }), tasks: [] };

  const viewers = [
    { who: 'a workspace lead', setup: { workspaceRole: 'lead' }, generates: true },
    { who: 'a project-group POC', setup: { workspaceRole: 'contributor', tdeiRoles: ['poc'] }, generates: true },
    { who: 'a project lead', setup: { workspaceRole: 'contributor', myRole: 'lead' }, generates: false },
    { who: 'a workspace contributor', setup: { workspaceRole: 'contributor' }, generates: false }
  ] as const;

  for (const { who, setup, generates } of viewers) {
    test(`on a project with no tasks, ${who} gets ${generates ? 'the "Tasks generation" panel' : 'the empty task list'}`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...setup, ...noTasks });
      await openProject(page, api, '?tab=tasks');

      if (generates) {
        await expect(page.getByRole('heading', { name: 'Tasks generation' })).toBeVisible();
        await expect(page.getByText('No tasks match these filters.')).toHaveCount(0);
      }
      else {
        await expect(page.getByText('No tasks match these filters.')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Tasks generation' })).toHaveCount(0);
      }
    });
  }

  test('a task list that can\'t be loaded says so in place, offers no generation and claims no progress', async ({ page }) => {
    const api = await stubProjectApi(page, { ...noTasks, failing: ['tasks'] });
    await openProject(page, api, '?tab=tasks');

    await expect(contentAlerts(page)).toHaveText('Tasks couldn\'t be loaded. Refresh the page to try again.');
    await expect(page.getByText('No tasks match these filters.')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Tasks generation' })).toHaveCount(0);
    await expect(page.getByText(/Tasks Completed/)).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveCount(0);

    // The rest of the page renders.
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
    await tabNav(page).getByRole('link', { name: 'Overview' }).click();
    await expect(summaryItem(page, 'Status')).toContainText('Draft');
  });

  const unusableAreas = [
    { name: 'its request fails', setup: { failing: ['aoi'] as Failure[] } },
    {
      name: 'its geometry is unusable',
      setup: { aoi: { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[[[-122.36, 47.6], [-122.35, 47.61]]]] } } }
    }
  ];

  for (const { name, setup } of unusableAreas) {
    test(`when the project's area can't be used because ${name}, Generate Tasks stays disabled`, async ({ page }) => {
      const api = await stubProjectApi(page, { ...noTasks, ...setup });
      await openProject(page, api, '?tab=tasks');

      await expect(page.getByText('Area of interest unavailable')).toBeVisible();
      await expect(generateButton(page)).toBeDisabled();
      await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
      await expect(page.locator('.project-detail-progress-copy')).toContainText('0/0 Tasks Completed');
    });
  }

  test('"Generate Tasks" sends the slider\'s task area as cell_size_meters; moving the slider or Reset drops the grid', async ({ page }) => {
    const api = await stubProjectApi(page, noTasks);
    await generateOnTasksTab(page, api);

    const grids = () => requestsTo(api, 'POST', `${TASKS_API_PATH}/grid`);
    expect(grids().map(request => request.params.get('cell_size_meters'))).toEqual(['671']);
    await expect(page.getByText('This project will be created with 3 tasks.')).toBeVisible();
    await expect(generateButton(page)).toHaveText(/Generate Again$/);

    const slider = page.getByLabel('Set task area');
    await slider.fill('1');

    await expect(page.getByText('Tasks created')).toHaveCount(0);
    await expect(generateButton(page)).toHaveText(/Generate Tasks$/);

    await generateButton(page).click();

    await expect(page.getByText('Tasks created')).toBeVisible();
    expect(grids().map(request => request.params.get('cell_size_meters'))).toEqual(['671', '1000']);

    await page.getByRole('button', { name: /Reset$/ }).click();

    await expect(page.getByText('Tasks created')).toHaveCount(0);
    await expect(generateButton(page)).toHaveText(/Generate Tasks$/);
    await expect(slider).toHaveValue('0.45');
  });

  test('a failed generate shows "Generate failed" with the API\'s message, and "Try Again" resends it', async ({ page }) => {
    const api = await stubProjectApi(page, { ...noTasks, failing: ['grid'] });
    await openProject(page, api, '?tab=tasks');

    await generateButton(page).click();

    const dialog = statusDialog(page, 'Generate failed');
    await expect(dialog).toContainText('The area of interest is too large for this task size.');

    api.failing.delete('grid');
    await dialog.getByRole('button', { name: 'Try Again' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText('Tasks created')).toBeVisible();
    expect(requestsTo(api, 'POST', `${TASKS_API_PATH}/grid`)).toHaveLength(2);
  });

  test('tasks under 0.002 km² are flagged for review, and "Discard Remaining & Save" saves the regular and kept ones', async ({ page }) => {
    const api = await stubProjectApi(page, { ...noTasks, grid: gridOf([...REGULAR_CELLS, ...TINY_CELLS]) });
    await generateOnTasksTab(page, api);

    const warning = page.getByTestId('small-task-warning');
    await expect(warning).toContainText(/2 tasks are smaller than/);

    // Reset clears the grid and the review.
    await warning.getByRole('button', { name: /Review tasks on map$/ }).click();
    await expect(warning).toContainText('Task 1 of 2');
    await page.getByRole('button', { name: /Reset$/ }).click();
    await expect(warning).toHaveCount(0);

    await generateButton(page).click();
    await warning.getByRole('button', { name: /Review tasks on map$/ }).click();
    await expect(warning).toContainText('Task 1 of 2');

    await warning.getByRole('button', { name: 'Review next small task' }).click();
    await expect(warning).toContainText('Task 2 of 2');
    await warning.getByRole('button', { name: 'Review previous small task' }).click();
    await expect(warning).toContainText('Task 1 of 2');

    await warning.getByLabel('Keep this task').check();
    await expect(warning).toContainText(/1\s*kept\s*·\s*1\s*will be discarded/);

    await page.getByRole('button', { name: /Discard Remaining & Save$/ }).click();

    await expect(statusDialog(page, 'Tasks saved')).toContainText('4 tasks are now available for this project.');
    const [save] = requestsTo(api, 'POST', `${TASKS_API_PATH}/save`);
    const saved = (save!.body as { feature_collection: TaskGrid }).feature_collection.features.map(feature => feature.geometry);
    expect(saved).toEqual([...REGULAR_CELLS, TINY_CELLS[0]]);
  });

  test('"Save Tasks" keeps the saved grid until the reloaded list arrives, then lists the saved tasks', async ({ page }) => {
    const api = await stubProjectApi(page, noTasks);
    await generateOnTasksTab(page, api);

    const release = hold(api, 'tasks');
    await page.getByRole('button', { name: /Save Tasks$/ }).click();

    // The panel keeps the saved grid while the reload is held back.
    await expect(page.getByText('This project now has 3 tasks.')).toBeVisible();
    await expect(page.getByText('No tasks match these filters.')).toHaveCount(0);
    expect(requestsTo(api, 'POST', `${TASKS_API_PATH}/save`)).toHaveLength(1);

    release();

    const dialog = statusDialog(page, 'Tasks saved');
    await expect(dialog).toContainText('3 tasks are now available for this project.');
    await dialog.getByRole('button', { name: 'Continue' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.locator('li.project-detail-task-item')).toHaveCount(3);
    await expect(page.locator('.project-detail-progress-copy')).toContainText('0/3 Tasks Completed');
    await tabNav(page).getByRole('link', { name: 'Overview' }).click();
    await expect(summaryItem(page, 'Total Tasks')).toContainText('3');
  });

  test('the map shows a task grid only during setup, the saved one until the reloaded list has the tasks, then the tasks alone', async ({ page }) => {
    // Drawn over the area's fill: a task grid's grey lines, and a Ready for mapping task's fill,
    // alone or tinted by the pale-yellow fill of a task grid under it.
    const GRID_LINE = '#6f7c99';
    const TASK_FILL = '#fef4d5';
    const TINTED_TASK_FILL = '#fef0c4';
    const map = page.getByRole('region', { name: 'Project tasks map' });
    const mask = [page.getByLabel('Task legend')];
    const gridLines = async () => (await findColours(map, { line: GRID_LINE }, { mask })).line.count;

    const api = await stubProjectApi(page, noTasks);
    await generateOnTasksTab(page, api);
    // The generated grid. Drawing has no DOM signal, so wait for it.
    await expect.poll(gridLines).toBeGreaterThan(1000);

    const release = hold(api, 'tasks');
    await page.getByRole('button', { name: /Save Tasks$/ }).click();
    await expect(page.getByText('This project now has 3 tasks.')).toBeVisible();
    // The saved grid stays while the reload is held back.
    await expect.poll(gridLines).toBeGreaterThan(1000);

    release();
    await statusDialog(page, 'Tasks saved').getByRole('button', { name: 'Continue' }).click();
    await expect(page.locator('li.project-detail-task-item')).toHaveCount(3);

    // Then the tasks alone: no grey grid lines, and their fill untinted by a grid's. The two
    // yellows are a few points apart, so match them closely.
    await expect.poll(async () => {
      const fills = await findColours(map, { alone: TASK_FILL, tinted: TINTED_TASK_FILL }, { mask, tolerance: 2 });
      return { gridLines: await gridLines(), alone: fills.alone.count > 50_000, tinted: fills.tinted.count };
    }).toEqual({ gridLines: 0, alone: true, tinted: 0 });
  });

  test('saved tasks whose reload fails stay on the panel as saved, not an empty list', async ({ page }) => {
    const api = await stubProjectApi(page, noTasks);
    await generateOnTasksTab(page, api);
    api.failing.add('tasks');

    await page.getByRole('button', { name: /Save Tasks$/ }).click();

    const dialog = statusDialog(page, 'Tasks saved');
    await expect(dialog).toContainText('3 tasks are now available for this project.');
    await dialog.getByRole('button', { name: 'Continue' }).click();

    await expect(page.getByText('This project now has 3 tasks.')).toBeVisible();
    await expect(page.getByText('No tasks match these filters.')).toHaveCount(0);
    await expect(page.locator('.project-detail-progress-copy')).toContainText('0/3 Tasks Completed');
  });

  test('a failed save shows "Save failed" with the API\'s message, and "Try Again" resends it', async ({ page }) => {
    const api = await stubProjectApi(page, { ...noTasks, failing: ['save'] });
    await generateOnTasksTab(page, api);

    await page.getByRole('button', { name: /Save Tasks$/ }).click();

    const dialog = statusDialog(page, 'Save failed');
    await expect(dialog).toContainText('Tasks have already been saved for this project.');

    api.failing.delete('save');
    await dialog.getByRole('button', { name: 'Try Again' }).click();

    await expect(statusDialog(page, 'Tasks saved')).toContainText('3 tasks are now available for this project.');
    expect(requestsTo(api, 'POST', `${TASKS_API_PATH}/save`)).toHaveLength(2);
  });
});

test.describe('project page contributors', () => {
  test('the Contributions tab counts the people on the project by role, zero-padded', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openProject(page, api, '?tab=contributions');

    const count = (label: string) =>
      page.locator('.project-detail-contribution-count-card').filter({ has: page.getByRole('heading', { name: label, exact: true }) });
    await expect(count('Total Contributors')).toContainText('05');
    await expect(count('Leads')).toContainText('01');
    await expect(count('Validators')).toContainText('01');
    await expect(count('Contributors')).toContainText('03');
  });

  test('the Contributors tab lists each person\'s role, the lead read-only', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);

    await expect(page.getByRole('heading', { name: 'Contributors (5)' })).toBeVisible();
    const lead = page.locator('.project-detail-contributors-item').filter({ hasText: 'Pat Lead' });
    await expect(lead).toContainText('Lead');
    await expect(lead.getByRole('combobox')).toHaveCount(0);
    await expect(lead.getByRole('button')).toHaveCount(0);
    await expect(roleSelect(page, 'Val Idator')).toHaveAccessibleName('Change role for Val Idator: Validator');
    await expect(roleSelect(page, 'Casey Contributor')).toHaveAccessibleName('Change role for Casey Contributor: Contributor');
    await expect(page.getByRole('button', { name: 'Remove Casey Contributor' })).toBeVisible();
  });

  test('"Add Contributor" loads the project group\'s users on first open, and closing or reopening it doesn\'t load them again', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);

    let dialog = await openAddContributor(page);
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    expect(userSearches(api)).toHaveLength(1);

    // Closing sends no search, even once typing would have paused (250 ms).
    await cancelAddContributor(dialog);
    await page.waitForTimeout(500);
    expect(userSearches(api)).toHaveLength(1);

    dialog = await openAddContributor(page);

    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    expect(userSearches(api)).toHaveLength(1);
  });

  test('a failed user load shows the API\'s message, and reopening the dialog tries again', async ({ page }) => {
    const api = await stubProjectApi(page, { failing: ['users'] });
    await openContributorsTab(page, api);

    let dialog = await openAddContributor(page);
    await expect(page.getByText('The user directory is unavailable.')).toBeVisible();
    await expect(dialog.getByText('Ada Lovelace')).toHaveCount(0);

    // Closing sends no search; reopening loads the users again.
    await cancelAddContributor(dialog);
    api.failing.delete('users');
    dialog = await openAddContributor(page);

    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    expect(userSearches(api).map(request => request.params.get('searchText'))).toEqual(['', '']);
  });

  test('closing the dialog after a search sends no search, and it reopens listing the unfiltered users', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    let dialog = await openAddContributor(page);
    await expect(dialog.getByText('Brad Adler')).toBeVisible();

    await dialog.getByLabel('Search users').fill('ada');
    await expect(dialog.getByText('Brad Adler')).toHaveCount(0);
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    // A search sent on close would now fail, and say so after the dialog had closed.
    api.failing.add('users');

    await cancelAddContributor(dialog);
    await page.waitForTimeout(500);

    expect(userSearches(api).map(request => request.params.get('searchText'))).toEqual(['', 'ada']);
    expect(await page.getByText('The user directory is unavailable.').count()).toBe(0);

    // The users "ada" found don't match the empty search box it reopens with.
    api.failing.delete('users');
    dialog = await openAddContributor(page);

    await expect(dialog.getByLabel('Search users')).toHaveValue('');
    await expect(dialog.getByText('Brad Adler')).toBeVisible();
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    expect(userSearches(api).map(request => request.params.get('searchText'))).toEqual(['', 'ada', '']);
  });

  test('closing the dialog drops a search still loading or waiting to go out, so no error shows once it has closed', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    let dialog = await openAddContributor(page);
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();

    // A search still loading when the dialog closes: its failure says nothing.
    const releaseAd = hold(api, 'users:ad');
    const adSearch = page.waitForRequest(request => new URL(request.url()).searchParams.get('searchText') === 'ad');
    await dialog.getByLabel('Search users').fill('ad');
    await adSearch;
    await cancelAddContributor(dialog);
    api.failing.add('users');
    const adResponse = page.waitForResponse(response => new URL(response.url()).searchParams.get('searchText') === 'ad');
    releaseAd();
    await adResponse;
    // Give the page time to handle the late response. Count the toasts now, rather than wait
    // for none: a toast closes by itself after a few seconds.
    await page.waitForTimeout(300);

    expect(await page.getByText('The user directory is unavailable.').count()).toBe(0);

    // A search typed just before the dialog closes never goes out (and would fail if it did).
    // Typing and Escape are sent in one go, well within the 250 ms the search waits for typing
    // to pause.
    dialog = await openAddContributor(page);
    await expect(dialog.getByText('Brad Adler')).toBeVisible();
    await dialog.getByLabel('Search users').evaluate((input: HTMLInputElement) => {
      input.value = 'br';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(500);

    expect(userSearches(api).map(request => request.params.get('searchText'))).toEqual(['', 'ad']);
    expect(await page.getByText('The user directory is unavailable.').count()).toBe(0);
  });

  test('a user search goes out once typing pauses, and an older, slower search never replaces newer results', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    const dialog = await openAddContributor(page);
    const search = dialog.getByLabel('Search users');
    await expect(dialog.getByText('Brad Adler')).toBeVisible();

    // Hold back the results for "ad" until after those for "ada".
    const releaseAd = hold(api, 'users:ad');
    const adSearch = page.waitForRequest(request => new URL(request.url()).searchParams.get('searchText') === 'ad');
    await search.pressSequentially('ad');
    const typedAt = Date.now();
    await adSearch;

    expect(Date.now() - typedAt).toBeGreaterThanOrEqual(200);
    expect(userSearches(api, 'a')).toHaveLength(0);

    await search.pressSequentially('a');

    await expect(dialog.getByText('Brad Adler')).toHaveCount(0);
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();

    const stale = page.waitForResponse(response => new URL(response.url()).searchParams.get('searchText') === 'ad');
    releaseAd();
    await stale;
    // Give the page time to handle the late response.
    await page.waitForTimeout(300);

    await expect(dialog.getByText('Brad Adler')).toHaveCount(0);
    await expect(dialog.getByText('Ada Lovelace')).toBeVisible();
    expect(userSearches(api).map(request => request.params.get('searchText'))).toEqual(['', 'ad', 'ada']);
  });

  test('people already on the project show "Already added"', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    const dialog = await openAddContributor(page);

    const people = dialog.locator('.project-detail-add-contributor-user');
    await expect(people.filter({ hasText: 'Casey Contributor' })).toContainText('Already added');
    await expect(people.filter({ hasText: 'Ada Lovelace' })).not.toContainText('Already added');
    await expect(people.filter({ hasText: 'Brad Adler' })).not.toContainText('Already added');
  });

  test('adding someone posts {user_id, role}, then the dialog closes and the reloaded list shows them', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    const dialog = await openAddContributor(page);

    await dialog.getByText('Ada Lovelace').click();
    await chooseOption(page, dialog.getByRole('combobox', { name: /^Select contributor role/ }), 'Validator');
    await dialog.getByRole('button', { name: 'Add Contributor', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(roleSelect(page, 'Ada Lovelace')).toHaveAccessibleName('Change role for Ada Lovelace: Validator');
    await expect(page.getByRole('heading', { name: 'Contributors (6)' })).toBeVisible();
    expect(requestsTo(api, 'POST', `${PROJECT_API_PATH}/roles`).map(request => request.body))
      .toEqual([{ user_id: ADA_ID, role: 'validator' }]);
  });

  test('an add whose reload fails still closes with a warning, and lists the person with their new role anyway', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    const dialog = await openAddContributor(page);
    api.failing.add('roles');

    await dialog.getByText('Ada Lovelace').click();
    await chooseOption(page, dialog.getByRole('combobox', { name: /^Select contributor role/ }), 'Validator');
    await dialog.getByRole('button', { name: 'Add Contributor', exact: true }).click();

    await expect(page.getByText('Contributor added, but the list could not be refreshed.')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Contributors (6)' })).toBeVisible();
    await expect(roleSelect(page, 'Ada Lovelace')).toHaveAccessibleName('Change role for Ada Lovelace: Validator');
    expect(requestsTo(api, 'POST', `${PROJECT_API_PATH}/roles`).map(request => request.body))
      .toEqual([{ user_id: ADA_ID, role: 'validator' }]);
  });

  test('removing a contributor asks first; Remove deletes them and Cancel changes nothing', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);
    const confirm = page.getByRole('dialog', { name: 'Remove Contributor' });

    await page.getByRole('button', { name: 'Remove Casey Contributor' }).click();
    await expect(confirm).toContainText('Remove Casey Contributor from this project?');
    await confirm.getByRole('button', { name: 'Cancel' }).click();

    await expect(confirm).toBeHidden();
    await expect(contributorNames(page)).toContainText(['Casey Contributor']);
    expect(requestsTo(api, 'DELETE', /\/roles\//)).toHaveLength(0);

    await page.getByRole('button', { name: 'Remove Casey Contributor' }).click();
    await confirm.getByRole('button', { name: 'Remove', exact: true }).click();

    await expect(contributorNames(page).filter({ hasText: 'Casey Contributor' })).toHaveCount(0);
    expect(requestsTo(api, 'DELETE', `${PROJECT_API_PATH}/roles/${CONTRIBUTOR_ID}`)).toHaveLength(1);
  });

  test('a failed removal shows an error toast and keeps the contributor', async ({ page }) => {
    const api = await stubProjectApi(page, { failing: ['removeRole'] });
    await openContributorsTab(page, api);

    await page.getByRole('button', { name: 'Remove Casey Contributor' }).click();
    await page.getByRole('dialog', { name: 'Remove Contributor' }).getByRole('button', { name: 'Remove', exact: true }).click();

    await expect(page.getByText('Only project leads can remove contributors.')).toBeVisible();
    await expect(contributorNames(page).filter({ hasText: 'Casey Contributor' })).toHaveCount(1);
  });

  test('a contributor\'s new role shows at once and is sent with PUT', async ({ page }) => {
    const api = await stubProjectApi(page);
    await openContributorsTab(page, api);

    const release = hold(api, 'updateRole');
    await chooseOption(page, roleSelect(page, 'Val Idator'), 'Contributor');

    await expect(roleSelect(page, 'Val Idator')).toHaveAccessibleName('Change role for Val Idator: Contributor');
    await expect.poll(() => requestsTo(api, 'PUT', `${PROJECT_API_PATH}/roles/${VALIDATOR_ID}`).map(request => request.body))
      .toEqual([{ role: 'contributor' }]);

    release();

    await expect(roleSelect(page, 'Val Idator')).toBeEnabled();
    await expect(roleSelect(page, 'Val Idator')).toHaveAccessibleName('Change role for Val Idator: Contributor');
  });

  test('a refused role change puts the old role back and shows the API\'s message', async ({ page }) => {
    const api = await stubProjectApi(page, { failing: ['updateRole'] });
    await openContributorsTab(page, api);

    await chooseOption(page, roleSelect(page, 'Val Idator'), 'Contributor');

    await expect(page.getByText('Only project leads can change roles.')).toBeVisible();
    await expect(roleSelect(page, 'Val Idator')).toHaveAccessibleName('Change role for Val Idator: Validator');
  });
});

test.describe('project page load failures', () => {
  const NOT_FOUND = 'This project does not exist or has been deleted.';

  test('a project the API can\'t load shows "Failed to load project details" when opened directly', async ({ page }) => {
    await stubProjectApi(page, { failing: ['project'] });

    await page.goto(PROJECT_PATH);

    await expect(errorHeading(page, 'Failed to load project details')).toBeVisible();
  });

  test('a project the API can\'t load shows "Failed to load project details" when opened from the project list', async ({ page }) => {
    await stubProjectApi(page, { failing: ['project'] });
    await page.route('**/workspaces/1/tasking/projects?**', route => route.fulfill({
      json: {
        results: [{
          id: 18,
          name: PROJECT_NAME,
          status: 'open',
          task_count: 3,
          percent_completed: 0,
          created_by: LEAD_ID,
          created_by_name: 'Pat Lead',
          created_at: CREATED_AT,
          updated_at: CREATED_AT
        }],
        pagination: { page: 1, page_size: 10, total: 1 }
      }
    }));

    await page.goto('/workspace/1/projects');
    await page.getByRole('link', { name: `Open project ${PROJECT_NAME}` }).click();

    await expect(errorHeading(page, 'Failed to load project details')).toBeVisible();
    await expect(page).toHaveURL(/\/workspace\/1\/projects\/18$/);
  });

  test('a project the API answers 404 to shows "Project not found" with "View my workspaces"', async ({ page }) => {
    await stubProjectApi(page, { failing: ['projectMissing'] });

    await page.goto(PROJECT_PATH);

    await expect(errorHeading(page, 'Project not found')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(NOT_FOUND);
    await expect(page.getByRole('link', { name: 'View my workspaces' })).toBeVisible();
  });

  test('a project id that isn\'t a number shows "Project not found" without asking the API', async ({ page }) => {
    const api = await stubProjectApi(page);

    await page.goto('/workspace/1/projects/abc');

    await expect(errorHeading(page, 'Project not found')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(NOT_FOUND);
    expect(requestsTo(api, 'GET', /\/tasking\/projects\/abc/)).toHaveLength(0);
  });

  const otherPages = [
    { name: 'edit page', path: `${PROJECT_PATH}/edit` },
    { name: 'task editor page', path: `${PROJECT_PATH}/tasks/1/editor` }
  ];

  for (const { name, path } of otherPages) {
    test(`the project's ${name} shows "Project not found" for a project the API answers 404 to`, async ({ page }) => {
      await stubProjectApi(page, { failing: ['projectMissing'], tasks: [] });

      await page.goto(path);

      await expect(errorHeading(page, 'Project not found')).toBeVisible();
      await expect(page.getByRole('alert')).toContainText(NOT_FOUND);
    });

    test(`the project's ${name} shows "Failed to load project details" for a project the API can't load`, async ({ page }) => {
      await stubProjectApi(page, { failing: ['project'] });

      await page.goto(path);

      await expect(errorHeading(page, 'Failed to load project details')).toBeVisible();
    });
  }

  // The task editor page's outline. Both ways, since Nuxt handles an error thrown in a page's
  // setup differently on the app's first load and after in-app navigation.
  for (const opened of ['directly', 'from the project page'] as const) {
    test(`a task whose details the API can't load shows "Failed to load task details" when its editor is opened ${opened}`, async ({ page }) => {
      const api = await stubProjectApi(page, {
        workspaceRole: 'contributor',
        tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
      });
      // Registered after the stub's task details, so it wins over them.
      const failTaskDetails = () => page.route(`${ROUTE}/tasks/7`, route =>
        route.fulfill({ status: 500, json: { detail: 'Internal Server Error' } })
      );

      if (opened === 'directly') {
        await failTaskDetails();
        await page.goto(`${PROJECT_PATH}/tasks/7/editor`);
      }
      else {
        await openProject(page, api, '?tab=tasks');
        await failTaskDetails();
        await selectTask(page, 7);
        await barAction(page).click();
      }

      await expect(errorHeading(page, 'Failed to load task details')).toBeVisible();
      await expect(page).toHaveURL(editorUrl(7, opened === 'directly' ? '' : RAPID3_QUERY));
    });
  }

  // The editor's address may give a task's number rather than its id: when the API answers 404
  // to it as an id, the page looks the number up in the project's task list. That lookup failing
  // is a failed load too.
  for (const opened of ['directly', 'from the project page'] as const) {
    test(`a task the API answers 404 to by id and can't look up by number shows "Failed to load task details" when its editor is opened ${opened}`, async ({ page }) => {
      const api = await stubProjectApi(page, {
        workspaceRole: 'contributor',
        tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
      });
      // Registered after the stub's task details, so it wins over them.
      const failTaskLookup = async () => {
        await page.route(`${ROUTE}/tasks/7`, route =>
          route.fulfill({ status: 404, json: { detail: 'Task not found' } })
        );
        api.failing.add('tasks');
      };
      let listLoads: number;

      if (opened === 'directly') {
        await failTaskLookup();
        listLoads = requestsTo(api, 'GET', TASKS_API_PATH).length;
        await page.goto(`${PROJECT_PATH}/tasks/7/editor`);
      }
      else {
        await openProject(page, api, '?tab=tasks');
        await selectTask(page, 7);
        await failTaskLookup();
        listLoads = requestsTo(api, 'GET', TASKS_API_PATH).length;
        await barAction(page).click();
      }

      await expect(errorHeading(page, 'Failed to load task details')).toBeVisible();
      await expect(page).toHaveURL(editorUrl(7, opened === 'directly' ? '' : RAPID3_QUERY));
      // The page did try to look the task up by its number.
      expect(requestsTo(api, 'GET', TASKS_API_PATH).length).toBeGreaterThan(listLoads);
    });
  }

  // A task that doesn't exist: the API answers 404 to it as an id, and no task in the project has
  // that number.
  for (const opened of ['directly', 'from the project page'] as const) {
    test(`a task that doesn't exist shows "Task not found" when its editor is opened ${opened}`, async ({ page }) => {
      const api = await stubProjectApi(page, {
        workspaceRole: 'contributor',
        tasks: [taskResponse(1), taskResponse(7, { lock: lockBy(USER_ID, 'Tester') })]
      });
      let taskNumber: number;

      if (opened === 'directly') {
        taskNumber = 99;
        await page.goto(`${PROJECT_PATH}/tasks/${taskNumber}/editor`);
      }
      else {
        taskNumber = 7;
        await openProject(page, api, '?tab=tasks');
        await selectTask(page, taskNumber);
        // Meanwhile, the task is deleted.
        api.tasks = api.tasks.filter(task => task.task_number !== taskNumber);
        await barAction(page).click();
      }

      await expect(errorHeading(page, 'Task not found')).toBeVisible();
      await expect(page.getByRole('alert')).toContainText('This task does not exist or has been deleted.');
      await expect(page.getByRole('link', { name: 'View my workspaces' })).toBeVisible();
      await expect(page).toHaveURL(editorUrl(taskNumber, opened === 'directly' ? '' : RAPID3_QUERY));
    });
  }

  // As a project id that isn't a number names no project. The app's own links always give a task
  // number, so within the app this address is reached by following a link to it.
  for (const opened of ['directly', 'from within the app'] as const) {
    test(`a task address that isn't a number shows "Task not found" without asking the API, opened ${opened}`, async ({ page }) => {
      const api = await stubProjectApi(page);
      // Were it asked, the API would refuse a task number that isn't a number, as its spec says.
      await page.route(`${ROUTE}/tasks/abc`, route => route.fulfill({
        status: 422,
        json: { detail: [{ loc: ['path', 'task_number'], msg: 'Input should be a valid integer', type: 'int_parsing' }] }
      }));
      const editorPath = `${PROJECT_PATH}/tasks/abc/editor`;
      const taskRequests = () => requestsTo(api, 'GET', new RegExp(`^${TASKS_API_PATH}(/|$)`)).length;
      let taskRequestsBefore = 0;

      if (opened === 'directly') {
        await page.goto(editorPath);
      }
      else {
        await openProject(page, api);
        taskRequestsBefore = taskRequests();
        await page.evaluate(to => (document.querySelector('#__nuxt') as any).__vue_app__
          .config.globalProperties.$router.push(to), editorPath);
      }

      await expect(errorHeading(page, 'Task not found')).toBeVisible();
      await expect(page.getByRole('alert')).toContainText('This task does not exist or has been deleted.');
      await expect(page).toHaveURL(editorPath);
      expect(taskRequests()).toBe(taskRequestsBefore);
    });
  }

  // The edit page's own loads (its outline), opened from the project page ("Edit project"): Nuxt
  // shows a non-fatal error thrown in a page's setup only during the app's first load.
  const editPageFailures = [
    {
      when: 'the user\'s TDEI roles can\'t be loaded',
      breakApi: (api: ProjectApi) => api.failing.add('tdeiRoles'),
      title: 'Failed to load TDEI project group roles'
    },
    {
      when: 'the user may no longer edit the project',
      breakApi: (api: ProjectApi) => {
        api.workspaceRole = 'contributor';
      },
      title: 'You can\'t edit this project',
      detail: 'Only workspace leads or project group POCs can edit this project.'
    },
    {
      when: 'the team members can\'t be loaded',
      breakApi: (api: ProjectApi) => api.failing.add('roles'),
      title: 'Failed to load project team members'
    }
  ];

  for (const { when, breakApi, title, detail } of editPageFailures) {
    test(`opened from the project page, the edit page shows "${title}" when ${when}`, async ({ page }) => {
      const api = await stubProjectApi(page);
      await openProject(page, api);
      breakApi(api);

      await page.getByRole('button', { name: 'Edit project' }).click();

      await expect(page).toHaveURL(`${PROJECT_PATH}/edit`);
      await expect(errorHeading(page, title)).toBeVisible();
      if (detail) {
        await expect(page.getByRole('alert').filter({ has: page.getByRole('heading', { level: 1, name: title }) }))
          .toContainText(detail);
      }
      // Inside the app's layout, so the navbar is still there to get around.
      await expect(page.getByRole('navigation').first()).toBeVisible();
    });
  }
});

// The task editor page's outline: Rapid 2 that can't start (cases as in edit.spec.ts), and Rapid 2 that no page started.
test.describe('task editor page', () => {
  const rapidScriptWith = (body: string) => (route: Route) => route.fulfill({
    contentType: 'application/javascript',
    headers: { 'Access-Control-Allow-Origin': '*' }, // the app loads editor scripts with CORS
    body
  });
  const startFailures = [
    {
      when: 'its script can\'t load',
      serve: (route: Route) => route.abort(),
      reason: 'The Rapid script failed to load. Reload the page to try again.'
    },
    {
      when: 'its script doesn\'t define Rapid',
      serve: rapidScriptWith(''),
      reason: 'Rapid script was not loaded.'
    },
    {
      when: 'Rapid can\'t be set up from its script',
      serve: rapidScriptWith('window.Rapid = { Context: class { embed() { throw new Error(\'Rapid 2 broke\'); } } };'),
      reason: 'Rapid couldn\'t be set up. Reload the page to try again.'
    }
  ];

  for (const { when, serve, reason } of startFailures) {
    test(`says Rapid could not start, and why, when ${when}`, async ({ page }) => {
      await stubProjectApi(page);
      await page.route('**/rapid/rapid.js', serve);

      await page.goto(`${PROJECT_PATH}/tasks/1/editor`);

      await expect(page.getByRole('alert').filter({ hasText: 'Rapid could not start.' }))
        .toHaveText(`Rapid could not start. ${reason}`);
      // The rest of the page is there: the task, and the way back to the project's tasks.
      await expect(page.getByText('Task #1', { exact: true }).first()).toBeVisible();
    });
  }

  test('says the Pathways editor could not start, and why, when its script can\'t load', async ({ page }) => {
    await stubProjectApi(page);
    await page.route('**/pathways/iD.js', route => route.abort());

    await page.goto(`${PROJECT_PATH}/tasks/1/editor?datatype=flex`);

    await expect(page.getByRole('alert').filter({ hasText: 'The Pathways editor could not start.' }))
      .toHaveText('The Pathways editor could not start. The Pathways editor script failed to load. Reload the page to try again.');
    await expect(page.getByText('Task #1', { exact: true }).first()).toBeVisible();
  });

  // @test e2e: if Rapid's script finishes loading after the page that added it was left, before this page opens (e.g. while the
  //            user is back on the project page), this page starts Rapid for its task, rather than waiting for a start no page made
  test('starts Rapid for its task when its script loaded after the page that added it was left', async ({ page }) => {
    await stubProjectApi(page);
    await page.route('**/rapid/rapid.css', CSS);
    const scriptGate = gate();
    await page.route('**/rapid/rapid.js', async (route) => {
      await scriptGate.pass();
      await RAPID2_SCRIPT(route);
    });

    // Don't wait for `load`: the held script could hold it back until released.
    await page.goto(`${PROJECT_PATH}/tasks/1/editor`, { waitUntil: 'domcontentloaded' });
    await scriptGate.reached;

    // Back to the project page within the app (no reload), and let the script load there.
    await followLink(page, PROJECT_PATH);
    await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
    scriptGate.open();
    await expect.poll(() => page.evaluate(() => !!(window as any).__fakeRapidContext)).toBe(true);

    await followLink(page, `${PROJECT_PATH}/tasks/2/editor`);

    await expect(page.locator('.fake-editor')).toBeVisible();
    await expect(page.getByText('Task #2', { exact: true }).first()).toBeVisible();
    // Started for task 2: its changeset hashtag.
    expect(await page.evaluate(() => (window as any).__fakeRapidContext.systems.urlhash.initialHashParams.get('hashtags')))
      .toBe('#tm-18-2');
  });

  /** Serves the editors' fakes (fake-editors.ts). */
  async function stubRapids(page: Page) {
    await page.route('**/rapid/rapid.css', CSS);
    await page.route('**/rapid/rapid.js', RAPID2_SCRIPT);
    await page.route('**/rapid3/css/rapid.css', CSS);
    await page.route('**/rapid3/js/rapid-dev.min.js', RAPID3_SCRIPT);
    await page.route('**/pathways/iD.css', CSS);
    await page.route('**/pathways/iD.js', PATHWAYS_SCRIPT);
  }

  const editorSurface = (page: Page) => page.locator('.task-editor-canvas .fake-editor');

  const COUNTY_IMAGERY = {
    id: 'county-2024',
    name: 'County 2024',
    description: 'Leaf-off aerials',
    url: 'https://tiles.example/{z}/{x}/{y}.png',
    type: 'xyz',
    icon: '',
    attribution: { required: true, text: '© County', url: 'https://county.example' },
    extent: { max_zoom: 20, polygon: [] }
  };

  // @test e2e: the query picks the editor as on the workspace edit page: with editor=rapid3 (and the workspace's datatype) the task opens
  //            in Rapid 3, started for the task's workspace and datatype; with a datatype other than osw (flex, or pathways without
  //            editor=rapid3 or where no Rapid 3 is deployed) in the Pathways editor; otherwise (datatype=osw, or none) in Rapid 2. Each
  //            gets the task's changeset hashtag (#tm-{projectId}-{n}) and the project's imagery, and the page counts its unsaved edits
  //            (it warns before leaving with any) and attaches each uploaded changeset to the task
  test('with editor=rapid3, opens the task in Rapid 3 with its changeset hashtag and the project\'s imagery', async ({ page }) => {
    await stubProjectApi(page, { project: projectResponse({ custom_imagery: COUNTY_IMAGERY }) });
    await stubRapids(page);

    await page.goto(`${PROJECT_PATH}/tasks/1/editor${RAPID3_QUERY}`);

    await expect(editorSurface(page)).toHaveAttribute('aria-label', 'Rapid 3 editor');
    await expect(page.locator('.task-editor-canvas')).toHaveClass(/\brapid3\b/);
    await expect.poll(() => page.evaluate(() => (window as any).__imagerySourceID)).toBe('county-2024');
    expect(await page.evaluate(() => (window as any).__imageryMerges.at(-1))).toEqual({
      assetID: 'tdei-custom-imagery-1',
      scopes: [{
        scope: 'osm',
        imagery: {
          'county-2024': {
            name: 'County 2024',
            description: 'Leaf-off aerials',
            template: 'https://tiles.example/{z}/{x}/{y}.png',
            projection: 'EPSG:3857',
            zoomExtent: [12, 20],
            overlay: false
          }
        }
      }]
    });
    expect(await page.evaluate(() => {
      const context = (window as any).rapidContext;
      return [context.workspaceId, context.systems.uploader.hashtags];
    })).toEqual([1, '#tm-18-1']);
    // An OSW workspace keeps the OSM presets.
    expect(await page.evaluate(() => (window as any).__schemaMerges ?? [])).toEqual([]);
  });

  test('with editor=rapid3 and datatype=pathways, starts Rapid 3 for a pathways workspace', async ({ page }) => {
    await stubProjectApi(page);
    await stubRapids(page);

    await page.goto(`${PROJECT_PATH}/tasks/1/editor?datatype=pathways&editor=rapid3`);

    await expect(editorSurface(page)).toHaveAttribute('aria-label', 'Rapid 3 editor');
    await expect(page.locator('.task-editor-canvas')).toHaveClass(/\bgtfs-pathways\b/);
    await expect.poll(() => page.evaluate(() => (window as any).__schemaMerges ?? [])).toEqual(['tdei-pathways-schema']);
  });

  test('collapsing the task details panel expands and resizes Rapid\'s viewport', async ({ page }) => {
    await stubProjectApi(page);
    await stubRapids(page);
    await page.goto(`${PROJECT_PATH}/tasks/1/editor${RAPID3_QUERY}`);
    await expect(editorSurface(page)).toBeVisible();

    const canvas = page.locator('.task-editor-canvas');
    const widthBefore = await canvas.evaluate(element => element.getBoundingClientRect().width);
    await page.evaluate(() => {
      (window as any).__editorWidthsOnResize = [];
      window.addEventListener('resize', () => {
        (window as any).__editorWidthsOnResize.push(
          document.querySelector('.task-editor-canvas')?.getBoundingClientRect().width
        );
      });
    });

    await page.getByRole('button', { name: 'Hide task details panel' }).click();

    await expect.poll(() => canvas.evaluate(element => element.getBoundingClientRect().width))
      .toBeGreaterThan(widthBefore);
    await expect.poll(() => page.evaluate(() => (window as any).__editorWidthsOnResize.at(-1)))
      .toBeGreaterThan(widthBefore);
  });

  for (const { datatype, query } of [{ datatype: 'flex', query: '?datatype=flex' }, { datatype: 'pathways', query: '?datatype=pathways' }]) {
    test(`with datatype=${datatype} and no editor=rapid3, opens the task in the Pathways editor with its hashtag and the project's imagery`, async ({ page }) => {
      await stubProjectApi(page, { project: projectResponse({ custom_imagery: COUNTY_IMAGERY }) });
      await stubRapids(page);

      await page.goto(`${PROJECT_PATH}/tasks/1/editor${query}`);

      await expect(editorSurface(page)).toHaveAttribute('aria-label', 'Pathways editor');
      await expect(page.locator('.task-editor-canvas')).not.toHaveClass(/\brapid3\b/);
      expect(await page.evaluate(() => {
        const context = (window as any).__fakePathwaysContext;
        return [context.workspaceId, context.defaultChangesetHashtags()];
      })).toEqual([1, '#tm-18-1']);
      expect(await page.evaluate(() => (window as any).__pathwaysBackground)).toEqual({
        fakeSource: true,
        id: 'county-2024',
        name: 'County 2024',
        description: 'Leaf-off aerials',
        template: 'https://tiles.example/{z}/{x}/{y}.png',
        projection: 'EPSG:3857',
        zoomExtent: [12, 20],
        overlay: false
      });
    });
  }

  test('with datatype=osw and no editor=rapid3, or no query at all, opens the task in Rapid 2', async ({ page }) => {
    await stubProjectApi(page);
    await stubRapids(page);

    await page.goto(`${PROJECT_PATH}/tasks/1/editor?datatype=osw`);
    await expect(editorSurface(page)).toHaveAttribute('aria-label', 'Rapid 2 editor');

    await page.goto(`${PROJECT_PATH}/tasks/1/editor`);
    await expect(editorSurface(page)).toHaveAttribute('aria-label', 'Rapid 2 editor');
  });

  const editorCases = [
    { editor: 'Rapid 3', query: RAPID3_QUERY, changeSource: 'editor', changeEvent: 'stablechange' },
    { editor: 'Rapid 2', query: '', changeSource: 'editor', changeEvent: 'stablechange' },
    { editor: 'Pathways', query: '?datatype=flex', changeSource: 'history', changeEvent: 'change' }
  ] as const;
  for (const { editor, query, changeSource, changeEvent } of editorCases) {
    test(`in the ${editor} editor, warns before leaving with unsaved edits and attaches each uploaded changeset to the task`, async ({ page }) => {
      const api = await stubProjectApi(page);
      await stubRapids(page);
      await page.route(`${ROUTE}/tasks/1/submit-changeset`, route => route.fulfill({
        json: { osm_changeset_id: 777, task_number: 1, project_id: 18, workspace_id: 1, inserted_id: 1 }
      }));

      await page.goto(`${PROJECT_PATH}/tasks/1/editor${query}`);
      await expect(editorSurface(page)).toHaveAttribute('aria-label', `${editor} editor`);

      await page.evaluate(() => {
        (window as any).__fakeChanges = { created: [{}], modified: [{}], deleted: [{}] };
      });
      await emitEditorEvent(page, changeSource, changeEvent);
      await page.getByRole('button', { name: /Go back/ }).click();
      const dialog = page.getByRole('dialog', { name: 'You have unsaved edits' });
      await expect(dialog).toContainText('You have 3 active edits that will be discarded if you leave. Are you sure?');
      await dialog.getByRole('button', { name: 'Stay on page' }).click();
      await expect(page).toHaveURL(editorUrl(1, query));

      await emitEditorEvent(page, 'uploader', 'resultSuccess', { id: '777', tags: {} });
      await expect.poll(() => requestsTo(api, 'POST', `${TASKS_API_PATH}/1/submit-changeset`).map(request => request.body))
        .toEqual([{ osm_changeset_id: 777 }]);
    });
  }

  // @test e2e: Rapid 2 and Rapid 3 can't share a page, so opening a task in one after the other has loaded reloads the page, as does
  //            opening a task in Rapid 3 after it was started for another datatype
  const swaps = [
    { from: 'Rapid 2', fromQuery: '', to: 'Rapid 3', toQuery: RAPID3_QUERY },
    { from: 'Rapid 3', fromQuery: RAPID3_QUERY, to: 'Rapid 2', toQuery: '' },
    { from: 'Rapid 3 for pathways', fromQuery: '?datatype=pathways&editor=rapid3', to: 'Rapid 3', toQuery: RAPID3_QUERY }
  ];
  for (const { from, fromQuery, to, toQuery } of swaps) {
    test(`reloads to open a task in ${to} after ${from} has loaded`, async ({ page }) => {
      await stubProjectApi(page);
      await stubRapids(page);
      await page.goto(`${PROJECT_PATH}/tasks/1/editor${fromQuery}`);
      await expect(editorSurface(page)).toBeVisible();

      // Back to the project, and on to another task, within the app.
      await followLink(page, PROJECT_PATH);
      await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
      await page.evaluate(() => {
        (window as any).__beforeReload = true;
      });
      await followLink(page, `${PROJECT_PATH}/tasks/2/editor${toQuery}`);

      await expect(editorSurface(page)).toHaveAttribute('aria-label', `${to} editor`);
      await expect(page.getByText('Task #2', { exact: true }).first()).toBeVisible();
      expect(await page.evaluate(() => (window as any).__beforeReload)).toBeUndefined();
    });
  }
});

test.describe('project page API contract', () => {
  test('the page\'s task, lock and contributor calls match the OpenAPI spec', async ({ page }) => {
    const contract = recordContract(page);
    const api = await stubProjectApi(page, { tasks: actionTasks() });
    await openProject(page, api, '?tab=contributors');

    await chooseOption(page, roleSelect(page, 'Val Idator'), 'Contributor');
    await expect(roleSelect(page, 'Val Idator')).toBeEnabled();

    await page.getByRole('button', { name: 'Remove Drew Walker' }).click();
    await page.getByRole('dialog', { name: 'Remove Contributor' }).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(contributorNames(page).filter({ hasText: 'Drew Walker' })).toHaveCount(0);

    const dialog = await openAddContributor(page);
    await dialog.getByText('Ada Lovelace').click();
    await dialog.getByRole('button', { name: 'Add Contributor', exact: true }).click();
    await expect(contributorNames(page).filter({ hasText: 'Ada Lovelace' })).toHaveCount(1);

    await tabNav(page).getByRole('link', { name: 'Tasks' }).click();
    await openUnlockMenu(page, 5, 'Locked by Avery Mapper');
    await page.getByRole('dialog', { name: 'Unlock Task' }).getByRole('button', { name: 'Unlock', exact: true }).click();
    await expect(taskRow(page, 5)).toContainText('Not locked');

    await selectTask(page, 1);
    await barAction(page).click();
    await expect(page).toHaveURL(editorUrl(1, RAPID3_QUERY));
    await expect.poll(() => requestsTo(api, 'GET', `${TASKS_API_PATH}/1`).length).toBe(1);

    expect(contract.calls.map(call => `${call.method} ${call.recordedPath}`)).toEqual(expect.arrayContaining([
      'GET workspaces/1/tasking/projects/18',
      'GET workspaces/1/tasking/projects/18/aoi',
      'GET workspaces/1/tasking/projects/18/tasks',
      'GET workspaces/1/tasking/projects/18/roles',
      'PUT workspaces/1/tasking/projects/18/roles/66666666-6666-4666-8666-666666666666',
      'DELETE workspaces/1/tasking/projects/18/roles/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'POST workspaces/1/tasking/projects/18/roles',
      'DELETE workspaces/1/tasking/projects/18/tasks/5/lock',
      'POST workspaces/1/tasking/projects/18/tasks/1/lock'
    ]));
    expect(contract.violations()).toEqual([]);
  });

  test('the page\'s project role, activation and task generation calls match the OpenAPI spec', async ({ page }) => {
    const contract = recordContract(page);
    const api = await stubProjectApi(page, {
      workspaceRole: 'contributor',
      tdeiRoles: ['poc'],
      project: projectResponse({ status: 'draft', task_count: 0 }),
      tasks: [],
      grid: gridOf([...REGULAR_CELLS, ...TINY_CELLS])
    });
    await generateOnTasksTab(page, api);

    await page.getByRole('button', { name: /Discard Remaining & Save$/ }).click();
    await statusDialog(page, 'Tasks saved').getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Activate Project' }).click();
    await expect(page.getByRole('button', { name: 'Activate Project' })).toHaveCount(0);
    // Let the recorder read the activation's response before the reload discards it.
    await expect.poll(() => contract.calls.some(call => call.recordedPath.endsWith('/activate'))).toBe(true);

    // A non-lead's project role.
    api.tdeiRoles = [];
    api.myRole = 'validator';
    await page.reload();
    await expect(page.getByRole('heading', { level: 2, name: PROJECT_NAME })).toBeVisible();
    await expect.poll(() => api.served.myRole).toBe(1);

    expect(contract.calls.map(call => `${call.method} ${call.recordedPath}`)).toEqual(expect.arrayContaining([
      'POST workspaces/1/tasking/projects/18/tasks/grid',
      'POST workspaces/1/tasking/projects/18/tasks/save',
      'POST workspaces/1/tasking/projects/18/activate',
      `GET workspaces/1/tasking/projects/18/roles/${USER_ID}`
    ]));
    expect(contract.violations()).toEqual([]);
  });
});
