import { test, expect, seedAuthenticatedSession, seedProjectGroupSelection } from './fixtures';
import { recordContract } from './contract';
import { findColours } from './map-pixels';
import {
  aWorkspace,
  myWorkspaces,
  projectGroups,
  PROJECT_GROUP_ID,
  TEST_API_BASE,
  USER_ID
} from '../mocks/fixtures';

// Generated from the @test outline in pages/dashboard.vue.
//
// dashboard.vue does a top-level `await` on getMyWorkspaces() +
// getMyProjectGroups(), so BOTH must be stubbed or the page 500s. The outlines
// for a selected workspace (its details, map and toolbar) are at the end.

const EMPTY = (route: import('@playwright/test').Route) => route.fulfill({ json: [] });

test.describe('dashboard', () => {
  test.describe('workspace ID in workspace information', () => {
    const workspaces = [
      {
        ...aWorkspace,
        id: 1926,
        title: 'LA-OSW Workspace',
        tdeiMetadata: JSON.stringify({
          metadata: { dataset_detail: { version: '1.2' } }
        })
      },
      {
        ...aWorkspace,
        id: 2207,
        title: 'Seattle Review Workspace',
        tdeiMetadata: null
      }
    ];

    test.beforeEach(async ({ page }) => {
      await seedAuthenticatedSession(page);
      await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
      // As the backend sends them: /mine leaves out tdeiMetadata, which the
      // dashboard reads from the selected workspace's own GET.
      await page.route(`${TEST_API_BASE}workspaces/mine`, route => route.fulfill({
        json: workspaces.map(({ tdeiMetadata: _metadata, ...listed }) => listed)
      }));
      for (const workspace of workspaces) {
        await page.route(`${TEST_API_BASE}workspaces/${workspace.id}`, route => route.fulfill({ json: workspace }));
      }
      await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, route => route.fulfill({ json: projectGroups }));
      // Empty map data keeps these metadata tests independent of WebGL.
      await page.route(`${TEST_API_BASE}workspaces/{1926,2207}/bbox{,?*}`, route =>
        route.fulfill({ status: 204 })
      );
    });

    test('redirects a dashboard workspace URL to the selected workspace', async ({ page }) => {
      await page.goto('/dashboard/workspace/1926');

      await expect(page).toHaveURL('/dashboard?workspace=1926');
    });

    test('displays the selected workspace ID in the same row as TDEI Dataset Version', async ({ page }) => {
      await page.goto('/dashboard?workspace=1926');

      const primaryRow = page.locator('.workspace-info-primary-section');
      const workspaceId = primaryRow.locator('.workspace-information-id');
      const datasetVersion = primaryRow.locator('.workspace-information-version:not(.workspace-information-id)');

      await expect(workspaceId.getByText('Workspace ID', { exact: true })).toBeVisible();
      await expect(workspaceId.locator('strong')).toHaveText('1926');
      await expect(datasetVersion.getByText('TDEI Dataset Version', { exact: true })).toBeVisible();
      await expect(datasetVersion.locator('strong')).toHaveText('1.2');

      const idBounds = await workspaceId.boundingBox();
      const versionBounds = await datasetVersion.boundingBox();
      expect(idBounds).not.toBeNull();
      expect(versionBounds).not.toBeNull();
      expect(Math.abs(
        (idBounds!.y + idBounds!.height / 2)
        - (versionBounds!.y + versionBounds!.height / 2)
      )).toBeLessThanOrEqual(2);
      expect(idBounds!.x).toBeGreaterThanOrEqual(versionBounds!.x + versionBounds!.width);
    });

    test('updates the workspace ID when a different workspace is selected', async ({ page }) => {
      await page.goto('/dashboard?workspace=1926');

      const workspaceId = page.locator('.workspace-information-id strong');
      await expect(workspaceId).toHaveText('1926');

      await page.getByRole('button', {
        name: 'Select workspace Seattle Review Workspace, ID 2207',
        exact: true
      }).click();

      await expect(workspaceId).toHaveText('2207');

      await page.getByRole('button', {
        name: 'Select workspace LA-OSW Workspace, ID 1926',
        exact: true
      }).click();

      await expect(workspaceId).toHaveText('1926');
    });

    test('displays the workspace ID even when TDEI Dataset Version is unavailable', async ({ page }) => {
      await page.goto('/dashboard?workspace=2207');

      const primaryRow = page.locator('.workspace-info-primary-section');
      await expect(primaryRow.locator('.workspace-information-id strong')).toHaveText('2207');
      await expect(primaryRow.locator('.workspace-information-version:not(.workspace-information-id) strong'))
        .toHaveText('N/A');
    });
  });

  // @test e2e: validate that all the API calls used on this page match the Swagger spec
  // The empty case: no workspace is auto-selected, so the only workspaces API
  // call is GET workspaces/mine, whose response shape the recorder validates.
  // (The populated WorkspaceResponse shape is also asserted at the unit level.)
  test('makes no API calls that violate the OpenAPI spec', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await page.route(`${TEST_API_BASE}workspaces/mine`, EMPTY);
    await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, EMPTY);

    const contract = recordContract(page);
    await page.goto('/dashboard');
    await expect(page.getByText('No workspaces exist in the selected project group.')).toBeVisible();

    expect(contract.violations()).toEqual([]);
  });

  // @test e2e: the page renders with a simulated API response with no project groups
  test('shows the empty notice when the user has no project groups', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await page.route(`${TEST_API_BASE}workspaces/mine`, EMPTY);
    await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, EMPTY);

    await page.goto('/dashboard');

    await expect(page.getByText('No workspaces exist in the selected project group.')).toBeVisible();
  });

  // @test e2e: the page renders with a simulated API response with no datasets in a project group
  test('shows the empty notice when the selected project group has no workspaces', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route(`${TEST_API_BASE}workspaces/mine`, EMPTY); // group exists, but no workspaces in it
    await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, route => route.fulfill({ json: projectGroups }));

    await page.goto('/dashboard');

    await expect(page.getByLabel('Project Group')).toHaveValue('Puget Sound');
    await expect(page.getByText('No workspaces exist in the selected project group.')).toBeVisible();
  });

  test('selection keeps list order while explicit pins persist in a prominent section', async ({ page }) => {
    const otherGroupId = '33333333-3333-3333-3333-333333333333';
    const dashboardWorkspaces = [
      {
        ...myWorkspaces[0],
        id: 1,
        title: 'Old Workspace',
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        ...myWorkspaces[0],
        id: 2,
        title: 'New Workspace',
        createdAt: '2026-03-01T00:00:00.000Z'
      },
      {
        ...myWorkspaces[0],
        id: 3,
        title: 'Middle Workspace',
        createdAt: '2026-02-01T00:00:00.000Z',
        importStatus: 'in-progress'
      },
      {
        ...myWorkspaces[0],
        id: 4,
        title: 'Other Group Workspace',
        tdeiProjectGroupId: otherGroupId
      }
    ];

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route => route.fulfill({ json: dashboardWorkspaces }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: [
      ...projectGroups,
      { ...projectGroups[0], tdei_project_group_id: otherGroupId, project_group_name: 'Other Group' }
    ] }));
    await page.route('**/workspaces/*/bbox', route => route.fulfill({ status: 204 }));

    await page.goto('/dashboard');

    const visibleWorkspaceTitles = page.locator('.dashboard-workspace-list .workspace-card-copy strong');
    await expect(visibleWorkspaceTitles).toHaveText([
      'New Workspace',
      'Middle Workspace',
      'Old Workspace'
    ]);

    const importingCard = page.locator('.workspace-card-container').filter({
      hasText: 'Middle Workspace'
    });
    const statusBounds = await importingCard.locator('.workspace-import-status-badge').boundingBox();
    const pinBounds = await importingCard.locator('.workspace-card-pin').boundingBox();
    expect(statusBounds).not.toBeNull();
    expect(pinBounds).not.toBeNull();
    expect(statusBounds!.x + statusBounds!.width).toBeLessThanOrEqual(pinBounds!.x);

    await page.getByRole('button', { name: /Select workspace Old Workspace/ }).click();
    await expect(visibleWorkspaceTitles).toHaveText([
      'New Workspace',
      'Middle Workspace',
      'Old Workspace'
    ]);

    await page.getByRole('button', { name: 'Pin workspace Old Workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Pinned Workspace', exact: true })).toBeVisible();
    await expect(
      page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong')
    ).toHaveText('Old Workspace');
    await expect(page.getByRole('heading', { name: 'All Workspaces' })).toBeVisible();
    await expect.poll(() => page.evaluate(
      key => localStorage.getItem(key),
      `tdei-pinned-workspaces:${USER_ID}`
    )).toBe('[1]');

    await page.getByRole('button', { name: 'Pin workspace New Workspace' }).click();
    await expect(
      page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong')
    ).toHaveText('New Workspace');
    await expect(page.getByRole('button', { name: 'Pin workspace Old Workspace' })).toBeVisible();
    await expect.poll(() => page.evaluate(
      key => localStorage.getItem(key),
      `tdei-pinned-workspaces:${USER_ID}`
    )).toBe('[2]');

    await page.reload();
    await expect(
      page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong')
    ).toHaveText('New Workspace');

    const groupPicker = page.getByLabel('Project Group');
    await groupPicker.click();
    await page.locator('.pg-dropdown li').filter({ hasText: 'Other Group' }).click();
    await page.getByRole('button', { name: 'Pin workspace Other Group Workspace', exact: true }).click();
    await expect(page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong'))
      .toHaveText('Other Group Workspace');

    await page.reload();
    await groupPicker.click();
    await page.locator('.pg-dropdown li').filter({ hasText: 'Other Group' }).click();
    await expect(page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong'))
      .toHaveText('Other Group Workspace');
    await groupPicker.click();
    await page.locator('.pg-dropdown li').filter({ hasText: 'Puget Sound' }).click();
    await expect(page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong'))
      .toHaveText('New Workspace');
    await page.getByRole('button', { name: 'Unpin workspace New Workspace', exact: true }).click();
    await expect(page.locator('.dashboard-pinned-workspaces')).toBeHidden();
    await groupPicker.click();
    await page.locator('.pg-dropdown li').filter({ hasText: 'Other Group' }).click();
    await expect(page.locator('.dashboard-pinned-workspaces .workspace-card-copy strong'))
      .toHaveText('Other Group Workspace');
  });

  test('shows empty-workspace and missing-dataset-area notices', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route =>
      route.fulfill({ json: [{ ...aWorkspace, tdeiMetadata: null }] })
    );
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/bbox', route => route.fulfill({ status: 204 }));

    await page.goto('/dashboard');

    await expect(page.getByText('This workspace is empty.')).toBeVisible();
    await expect(page.getByText('No dataset area has been set for this workspace.')).toBeVisible();
  });

  test('does not request or show a provisional bbox while workspace setup is in progress', async ({ page }) => {
    const importingWorkspace = {
      ...aWorkspace,
      importStatus: 'in-progress'
    };
    let bboxRequestCount = 0;

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route =>
      route.fulfill({ json: [importingWorkspace] })
    );
    await page.route('**/workspaces/1', route =>
      route.fulfill({ json: importingWorkspace })
    );
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/bbox', (route) => {
      bboxRequestCount++;
      return route.fulfill({
        json: { min_lat: -90, min_lon: -180, max_lat: 90, max_lon: 180 }
      });
    });

    await page.goto('/dashboard');

    await expect(page.getByText('Workspace setup is in progress.', { exact: true })).toBeVisible();
    await expect(page.locator('.workspace-map-surface')).toBeHidden();
    expect(bboxRequestCount).toBe(0);
  });

  test('shows the empty-workspace notice when bbox returns HTTP 200 with null coordinates', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route =>
      route.fulfill({ json: [{ ...aWorkspace, tdeiMetadata: null }] })
    );
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/bbox', route => route.fulfill({
      status: 200,
      json: { max_lat: null, max_lon: null, min_lat: null, min_lon: null }
    }));

    await page.goto('/dashboard');

    await expect(page.getByText('This workspace is empty.', { exact: true })).toBeVisible();
    await expect(page.locator('.workspace-map-surface')).toBeHidden();
    await expect(page.getByText('The map preview could not be loaded.', { exact: true })).toBeHidden();
    await expect(page.getByText('No dataset area has been set for this workspace.', { exact: true }))
      .toBeVisible();
  });

  test('falls back to the API bbox when metadata coordinates produce invalid bounds', async ({ page }) => {
    const reversedDatasetArea = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [46.3678626, -120.3228517],
            [46.3678626, -120.2938718],
            [46.3896327, -120.2938718],
            [46.3896327, -120.3228517],
            [46.3678626, -120.3228517]
          ]]
        }
      }]
    };
    let bboxRequestCount = 0;

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route => route.fulfill({ json: [aWorkspace] }));
    await page.route('**/workspaces/1', route => route.fulfill({
      json: {
        ...aWorkspace,
        tdeiMetadata: { metadata: { dataset_detail: { dataset_area: reversedDatasetArea } } }
      }
    }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/bbox', (route) => {
      bboxRequestCount++;
      return route.fulfill({ status: 204 });
    });

    await page.goto('/dashboard');

    await expect(page.getByText('This workspace is empty.', { exact: true })).toBeVisible();
    expect(bboxRequestCount).toBe(1);
  });

  test('outlines nothing when the bbox API finds no data, even if the metadata names an area', async ({ page }) => {
    // A broad default dataset area, as an empty workspace's TDEI metadata may carry.
    const broadDatasetArea = {
      type: 'Polygon',
      coordinates: [[[-170, -60], [170, -60], [170, 75], [-170, 75], [-170, -60]]]
    };

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route => route.fulfill({ json: [aWorkspace] }));
    await page.route('**/workspaces/1', route => route.fulfill({
      json: {
        ...aWorkspace,
        tdeiMetadata: { metadata: { dataset_detail: { dataset_area: broadDatasetArea } } }
      }
    }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1/bbox', route => route.fulfill({ status: 204 }));

    await page.goto('/dashboard');

    await expect(page.getByText('This workspace is empty.', { exact: true })).toBeVisible();
    await expect(page.locator('.workspace-map-surface')).toBeHidden();
  });

  test('treats a completed import with an unsuccessful response as failed', async ({ page }) => {
    const failedWorkspace = {
      id: 1769,
      type: 'osw',
      title: 'Failed import',
      description: null,
      tdeiProjectGroupId: PROJECT_GROUP_ID,
      tdeiRecordId: null,
      tdeiServiceId: null,
      tdeiMetadata: null,
      createdAt: '2026-08-14T05:44:15.816029Z',
      updatedAt: '2026-08-14T10:02:42.972197Z',
      createdBy: '22222222-2222-2222-2222-222222222222',
      createdByName: 'Tester',
      externalAppAccess: 0,
      kartaViewToken: null,
      role: 'lead',
      importStatus: 'completed'
    };
    const failureMessage = 'Step \'Create Changeset\' failed: no input file was found';

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route => route.fulfill({ json: [failedWorkspace] }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/1769/bbox', route => route.fulfill({ status: 204 }));
    await page.route('**/workspaces/1769/jobs', (route) => {
      return route.fulfill({
        json: [{
          id: 2,
          workspace_id: 1769,
          job_type: 'workspace-import',
          request: { tdei_token: 'must-not-be-rendered' },
          current_task: 'Create Changeset',
          response: {
            message: failureMessage,
            success: false,
            messageCode: 'STEP_EXECUTION_FAILED'
          },
          created_at: '2026-08-14T05:44:15.816029',
          updated_at: '2026-08-14T10:02:42.972197',
          status: 'completed',
          current_task_status: null
        }]
      });
    });

    await page.goto('/dashboard');
    const failedBadge = page.getByRole('button', { name: 'View import failure details' });
    await expect(failedBadge).toContainText(
      'Failed. Select to view details',
      { timeout: 30_000 }
    );
    await failedBadge.click();

    const dialog = page.getByRole('dialog', { name: 'Workspace import failed' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(failureMessage);
    await expect(dialog).toContainText('STEP_EXECUTION_FAILED');
    await expect(dialog).toContainText('Create Changeset');
    await expect(dialog).not.toContainText('must-not-be-rendered');
  });
  // @test e2e: the workspace list shows each import's status (Queued, Importing, Ready, Failed), and Refresh loads the latest status
  test('lists import statuses and updates them on refresh', async ({ page }) => {
    const base = { ...aWorkspace, tdeiProjectGroupId: PROJECT_GROUP_ID };
    const statuses = { 501: 'queued', 502: 'in-progress', 503: 'completed', 504: 'failed' } as Record<number, string>;
    const listed = () => Object.entries(statuses).map(([id, importStatus]) => ({
      ...base,
      id: Number(id),
      title: `Import ${id}`,
      importStatus
    }));

    await seedAuthenticatedSession(page);
    await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
    await page.route('**/workspaces/mine', route => route.fulfill({ json: listed() }));
    await page.route('**/project-group-roles/**', route => route.fulfill({ json: projectGroups }));
    await page.route('**/workspaces/*/bbox', route => route.fulfill({ status: 204 }));
    await page.route('**/workspaces/*/jobs', EMPTY);
    await page.route('**/workspaces/501', route => route.fulfill({
      json: listed().find(workspace => workspace.id === 501)
    }));

    await page.goto('/dashboard');
    const card = (id: number) => page.locator('.workspace-card', { hasText: `Import ${id}` });

    await expect(card(501)).toContainText('Queued', { timeout: 30_000 });
    await expect(card(501)).toHaveAccessibleName(/, import queued$/);
    await expect(card(502)).toContainText('Importing');
    await expect(card(503)).toContainText('Ready');
    await expect(card(504)).toContainText('Failed');

    statuses[501] = 'in-progress';
    await page.getByRole('button', { name: 'Refresh workspace status' }).click();
    await expect(card(501)).toContainText('Importing');

    statuses[501] = 'completed';
    statuses[502] = 'completed';
    await page.getByRole('button', { name: 'Refresh workspace status' }).click();
    await expect(card(501)).toContainText('Ready');
    await expect(card(502)).toContainText('Ready');
  });

  test('navigates to Create Workspace while a large dashboard is loading', async ({ page }) => {
    await seedAuthenticatedSession(page);

    const largeWorkspaceList = Array.from({ length: 1_500 }, (_, index) => ({
      ...aWorkspace,
      id: index + 1,
      title: `Workspace ${index + 1}`,
      createdAt: new Date(
        Date.UTC(2026, 0, 1, 0, 0, index)
      ).toISOString()
    }));

    let notifyMineStarted!: () => void;
    const mineStarted = new Promise<void>((resolve) => {
      notifyMineStarted = resolve;
    });

    await page.route(`${TEST_API_BASE}workspaces/mine`, async (route) => {
      notifyMineStarted();

      await new Promise(resolve => setTimeout(resolve, 3_000));
      await route.fulfill({ json: largeWorkspaceList }).catch(() => {});
    });

    await page.route(
      `${TEST_API_BASE}tdei-user/project-group-roles/**`,
      route => route.fulfill({ json: projectGroups })
    );

    await page.goto('/');

    await page
      .locator('.app-navbar')
      .getByRole('link', { name: 'Dashboard', exact: true })
      .click();

    await mineStarted;

    const createWorkspaceLink = page
      .locator('.app-navbar')
      .getByRole('link', {
        name: 'Create Workspace',
        exact: true
      });

    await expect(createWorkspaceLink).toBeVisible();
    await createWorkspaceLink.click();

    await expect(page).toHaveURL('/workspace/create');
    await expect(
      page.getByRole('heading', { name: 'Create a Workspace' })
    ).toBeVisible();

    await expect(
      page.getByText('Blank Workspace', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('From TDEI', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('From File', { exact: true })
    ).toBeVisible();
  });
  // A selected workspace: its details, its map, and its toolbar's buttons.
  test.describe('a selected workspace', () => {
    // Two workspaces with data in different places, so the map's view shows
    // which one it is showing.
    const SEATTLE = { min_lon: -122.36, min_lat: 47.6, max_lon: -122.32, max_lat: 47.62 };
    const TACOMA = { min_lon: -122.46, min_lat: 47.24, max_lon: -122.42, max_lat: 47.26 };
    const workspaces = [
      { ...aWorkspace, id: 1, title: 'Seattle Sidewalks' },
      {
        ...aWorkspace,
        id: 3,
        title: 'Tacoma Sidewalks',
        createdAt: '2026-01-01T00:00:00.000Z',
        createdByName: 'Grace Hopper',
        tdeiRecordId: '44444444-4444-4444-8444-444444444444'
      }
    ];

    // The workspace area's outline, as the dashboard map draws it.
    const AREA_LINE = '#3388ff';

    // The default editor's link (Rapid 3), which opens the editor at the map's view.
    const rapid3Link = (page: import('@playwright/test').Page) =>
      page.locator('.dashboard-editor-dropdown .dropdown-menu a', { hasText: 'Rapid 3 (default)' });

    /** The view in a link's #map=zoom/lat/lon hash, once the map has fitted the area. */
    async function linkedView(link: import('@playwright/test').Locator) {
      await expect(link).toHaveAttribute('href', /#map=/);
      const [zoom, lat, lon] = (await link.getAttribute('href'))!.split('#map=')[1]!.split('/').map(Number);
      return { zoom: zoom!, lat: lat!, lon: lon! };
    }

    test.beforeEach(async ({ page }) => {
      // Relative times ("10 days ago") are from this moment. It is set before
      // the session is seeded, whose token then expires a day after it.
      await page.clock.setFixedTime(new Date('2026-06-20T12:00:00.000Z'));
      await seedAuthenticatedSession(page);
      await seedProjectGroupSelection(page, { id: PROJECT_GROUP_ID, name: 'Puget Sound' });
      await page.route(`${TEST_API_BASE}workspaces/mine`, route => route.fulfill({ json: workspaces }));
      for (const workspace of workspaces) {
        await page.route(`${TEST_API_BASE}workspaces/${workspace.id}`, route => route.fulfill({ json: workspace }));
      }
      await page.route(`${TEST_API_BASE}workspaces/1/bbox`, route => route.fulfill({ json: SEATTLE }));
      await page.route(`${TEST_API_BASE}workspaces/3/bbox`, route => route.fulfill({ json: TACOMA }));
      await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, route => route.fulfill({ json: projectGroups }));
    });

    // @test e2e: clicking on a dataset updates the metadata panel on the right and shows the data extent in the map
    test('selecting a dataset updates the metadata panel and map extent', async ({ page }) => {
      await page.goto('/dashboard?workspace=1');

      const details = page.locator('.dashboard-workspace-details');
      const title = details.locator('.dashboard-workspace-title-text');
      const information = details.locator('.workspace-information');
      const item = (label: string) => information.locator('.workspace-information-item', { hasText: label }).locator('dd');
      const map = details.locator('.workspace-map-surface');
      await expect(title).toHaveText('Seattle Sidewalks');
      await expect(information.locator('.workspace-information-id strong')).toHaveText('1');
      await expect(item('Created By')).toHaveText('Ada Lovelace');
      await expect(item('From TDEI Dataset ID')).toHaveText('N/A');

      // The details are to the right of the list of datasets.
      const listBounds = await page.locator('.dashboard-workspace-list').boundingBox();
      const detailsBounds = await details.boundingBox();
      expect(detailsBounds!.x).toBeGreaterThanOrEqual(listBounds!.x + listBounds!.width);

      // The map is fitted to Seattle's data, and outlines it.
      await page.locator('.dashboard-editor-dropdown').getByRole('button', { name: 'Toggle dropdown' }).click();
      const seattle = await linkedView(rapid3Link(page));
      expect(seattle.lat).toBeCloseTo(47.61, 2);
      expect(seattle.lon).toBeCloseTo(-122.34, 2);
      await page.keyboard.press('Escape');
      await expect(map).toBeVisible();
      await expect.poll(async () => (await findColours(map, { line: AREA_LINE })).line.count).toBeGreaterThan(100);

      await page.getByRole('button', { name: 'Select workspace Tacoma Sidewalks, ID 3', exact: true }).click();

      await expect(title).toHaveText('Tacoma Sidewalks');
      await expect(information.locator('.workspace-information-id strong')).toHaveText('3');
      await expect(item('Created By')).toHaveText('Grace Hopper');
      await expect(item('From TDEI Dataset ID')).toHaveText('44444444-4444-4444-8444-444444444444');

      // The map moves to Tacoma's data, and outlines that.
      await page.locator('.dashboard-editor-dropdown').getByRole('button', { name: 'Toggle dropdown' }).click();
      await expect.poll(async () => (await linkedView(rapid3Link(page))).lat).toBeCloseTo(47.25, 2);
      expect((await linkedView(rapid3Link(page))).lon).toBeCloseTo(-122.44, 2);
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await findColours(map, { line: AREA_LINE })).line.count).toBeGreaterThan(100);
    });

    // @test e2e: clicking the edit button redirects to the RapID editor, in Rapid 3 (the default) for an OSW workspace
    test('clicking edit redirects to the RapID editor, in Rapid 3', async ({ page }) => {
      await page.goto('/dashboard?workspace=1');
      // The button opens the editor where the map shows the workspace's data.
      await page.locator('.dashboard-editor-dropdown').getByRole('button', { name: 'Toggle dropdown' }).click();
      await linkedView(rapid3Link(page));
      await page.keyboard.press('Escape');
      const rapid3Loaded = page.waitForRequest('**/rapid3/js/rapid-dev.min.js');

      await page.locator('.dashboard-editor-dropdown').getByRole('button', { name: 'Rapid Editor', exact: true }).click();

      await expect(page).toHaveURL(/\/workspace\/1\/edit\?datatype=osw&editor=rapid3#map=[\d.]+\/47\.61\d*\/-122\.34\d*$/);
      await rapid3Loaded;
    });

    // @test e2e: the edit button shows two RapID editor versions in a dropdown, "Rapid 3 (default)" then "Rapid 2 (legacy)" (playwright snapshot this)
    test('edit split-button shows Rapid 3 (default) / Rapid 2 (legacy) options (snapshot)', async ({ page }) => {
      await page.goto('/dashboard?workspace=1');

      await page.locator('.dashboard-editor-dropdown').getByRole('button', { name: 'Toggle dropdown' }).click();

      const menu = page.locator('.dashboard-editor-dropdown .dropdown-menu');
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem')).toHaveText(['Rapid 3 (default)', 'Rapid 2 (legacy)']);
      // Each opens the editor at the map's view, which the snapshot leaves out.
      await expect(menu).toMatchAriaSnapshot(`
        - menu "Rapid Editor":
          - menuitem "Rapid 3 (default)"
          - menuitem "Rapid 2 (legacy)"
      `);
      await expect(menu.getByRole('menuitem', { name: 'Rapid 3 (default)' }))
        .toHaveAttribute('href', /^\/workspace\/1\/edit\?datatype=osw&editor=rapid3#map=/);
      await expect(menu.getByRole('menuitem', { name: 'Rapid 2 (legacy)' }))
        .toHaveAttribute('href', /^\/workspace\/1\/edit\?datatype=osw#map=/);
    });

    // @test e2e: the "review" button opens the changeset editor, with simulated API responses (playwright snapshot this)
    test('review button opens the changeset editor (snapshot)', async ({ page }) => {
      await page.route('**/osm/api/0.6/changesets.json**', route => route.fulfill({
        json: {
          changesets: [{
            id: 4242,
            created_at: '2026-06-10T10:00:00.000Z',
            closed_at: '2026-06-10T10:05:00.000Z',
            open: false,
            user: 'mapper_jane',
            uid: 7,
            min_lat: 47.6,
            min_lon: -122.34,
            max_lat: 47.61,
            max_lon: -122.33,
            comments_count: 0,
            changes_count: 1,
            tags: { comment: 'Added sidewalk segments downtown' }
          }]
        }
      }));
      await page.route('**/osm/api/0.6/notes/search.json**', route =>
        route.fulfill({ json: { type: 'FeatureCollection', features: [] } })
      );
      await page.route('**/osm/api/0.6/changeset/*/download**', route => route.fulfill({
        contentType: 'application/xml',
        body: '<osmChange version="0.6"><create><node id="-1" lat="47.605" lon="-122.335" version="1" changeset="4242"/></create></osmChange>'
      }));
      await page.route(`${TEST_API_BASE}workspaces/1/fixmes`, EMPTY);
      await page.route(`${TEST_API_BASE}workspaces/1/teams`, EMPTY);
      await page.goto('/dashboard?workspace=1');

      await page.getByRole('button', { name: /More workspace actions/ }).click();
      await page.getByRole('menuitem', { name: /Review/ }).click();

      await expect(page).toHaveURL('/workspace/1/review');
      const sidebar = page.locator('.review-sidebar');
      await expect(sidebar.locator('.review-item')).toHaveCount(1);
      await expect(sidebar).toMatchAriaSnapshot();
    });

    // @test e2e: the "export" button opens the export screen
    test('export button opens the export screen', async ({ page }) => {
      await page.goto('/dashboard?workspace=1');

      await page.getByRole('button', { name: /More workspace actions/ }).click();
      // Export waits for the map to have found the workspace's data.
      const exportItem = page.getByRole('menuitem', { name: /Export/ });
      await expect(exportItem).toBeEnabled();
      await exportItem.click();

      await expect(page).toHaveURL('/workspace/1/export');
      await expect(page.getByRole('heading', { name: 'Export Workspace' })).toBeVisible();
    });

    // @test e2e: the "settings" button opens the settings screen
    test('settings button opens the settings screen', async ({ page }) => {
      // What the settings panels load.
      await page.route(`${TEST_API_BASE}workspaces/1/quests/long/settings`, route => route.fulfill({
        json: {
          workspace_id: 1,
          type: 'NONE',
          definition: null,
          url: null,
          modified_at: '2026-01-15T12:00:00.000Z',
          modified_by: aWorkspace.createdBy,
          modified_by_name: 'Ada Lovelace'
        }
      }));
      await page.route(`${TEST_API_BASE}workspaces/1/imagery/settings`, route => route.fulfill({
        json: {
          workspace_id: 1,
          definition: null,
          modifiedAt: '2026-01-15T12:00:00.000Z',
          modifiedBy: aWorkspace.createdBy,
          modifiedByName: 'Ada Lovelace'
        }
      }));
      await page.goto('/dashboard?workspace=1');

      await page.getByRole('button', { name: /More workspace actions/ }).click();
      await page.getByRole('menuitem', { name: /Settings/ }).click();

      await expect(page).toHaveURL('/workspace/1/settings');
      await expect(page.getByRole('heading', { name: 'Workspace Settings' })).toBeVisible();
    });
  });
});
