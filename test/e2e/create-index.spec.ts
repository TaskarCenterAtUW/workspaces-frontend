import { test, expect, seedAuthenticatedSession } from './fixtures';
import { recordContract } from './contract';
import { projectGroups } from '../mocks/fixtures';

const PATHWAYS_ZIP = Buffer.from(
  'UEsDBBQACAgIANmTFV0AAAAAAAAAAAAAAAAJAC0Ac3RvcHMudHh0VVQFAAEDTIhqCgAgAAAAAAABABgAUEELGG0x3QFQQQsYbTHdAVBBCxhtMd0BqwAAgxbcjAMAAAABAAAAUEsBAgADFAAICAgA2ZMVXYMW3IwDAAAAAQAAAAkALQAAAAAAAAAAAKQBAAAAAHN0b3BzLnR4dFVUBQABA0yIagoAIAAAAAAAAQAYAFBBCxhtMd0BUEELGG0x3QFQQQsYbTHdAVBLBQYAAAAAAQABAGQAAABjAAAAAAA=',
  'base64'
);

// Generated from the @test outline in pages/workspace/create/index.vue.
//
// The create landing page (/workspace/create) is a static set of four cards,
// each linking to a create form. These tests assert the landing page itself and
// that each named create link navigates to the right form, then assert what the
// outline says each destination form must contain. Auth is required for every
// flow (seedAuthenticatedSession FIRST).
//
// Stubs the forms need:
//   - GET tdei-user/project-group-roles/{subject}  -> projectGroups (ProjectGroupPicker)
//   - POST workspaces                              -> { workspaceId: <int> } (createBlankWorkspace)
//   - POST workspaces/from-file                    -> { workspaceId: <int> } (file import)
//   - PUT osm/workspaces/{id}                      -> 200 (blank workspace provisioning)

// Fulfils GET project-group-roles with the canned project groups so the
// ProjectGroupPicker mounts, auto-selects "Puget Sound", and shows its name.
async function stubProjectGroups(page: import('@playwright/test').Page) {
  await page.route('**/tdei-user/project-group-roles/**', route =>
    route.fulfill({ json: projectGroups })
  );
}

// POST /workspaces returns an object whose `workspaceId` the client reads; the
// OpenAPI 201 schema is "object with integer values", so {workspaceId: 123}
// conforms.
async function stubCreateWorkspaceOk(page: import('@playwright/test').Page, id = 123) {
  await page.route('**/api.test/workspaces', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: { workspaceId: id } });
    }
    return route.continue();
  });
}

async function stubCreateWorkspaceFromFileOk(page: import('@playwright/test').Page, id = 456) {
  await page.route('**/api.test/workspaces/from-file', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, json: { workspaceId: id } });
    }
    return route.continue();
  });
}

test.describe('create landing page', () => {
  // @test e2e: there are four buttons on this screen--blank workspace, from tdei, from file and from OSM region (playwright snapshot this)
  test('shows the four create cards with links to each form (snapshot)', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    await page.goto('/workspace/create');

    await expect(page.getByRole('heading', { name: 'Create a Workspace' })).toBeVisible();

    const blank = page.getByRole('link', { name: /^Create Blank Workspace/ });
    const tdei = page.getByRole('link', { name: /^Create From TDEI/ });
    const file = page.getByRole('link', { name: /^Create From File/ });
    const osm = page.getByRole('link', { name: /^Create From OSM/ });

    await expect(page.getByText('Blank Workspace', { exact: true })).toBeVisible();
    await expect(page.getByText('From TDEI', { exact: true })).toBeVisible();
    await expect(page.getByText('From File', { exact: true })).toBeVisible();
    await expect(page.getByText('From OSM Region', { exact: true })).toBeVisible();

    await expect(blank).toHaveAttribute('href', '/workspace/create/blank');
    await expect(tdei).toHaveAttribute('href', '/workspace/create/tdei');
    await expect(file).toHaveAttribute('href', '/workspace/create/file');
    await expect(osm).toHaveAttribute('href', '/workspace/create/osm');

    // ARIA snapshot of the four-card grid (stable structure, no images).
    await expect(page.locator('.row.row-cols-1')).toMatchAriaSnapshot();
  });

  // @test e2e: clicking the "from tdei" button takes the user to a form that allows one to set a title and pick a dataset
  //            from a project group in the TDEI. The available values should match the simulated API response
  test('the "from tdei" button opens the TDEI import form with title + project group from the API', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);

    await page.goto('/workspace/create');
    await page.getByRole('link', { name: /^Create From TDEI/ }).click();

    await expect(page).toHaveURL(/\/workspace\/create\/tdei$/);
    await expect(page.getByRole('heading', { name: 'Create a Workspace from TDEI' })).toBeVisible();

    // Title field present.
    await expect(page.getByText('Workspace Title')).toBeVisible();
    // Dataset picker present (no preselected tdeiRecordId in the query).
    await expect(page.getByLabel('Dataset Selection')).toBeVisible();

    // Project group picker auto-selects the first (and only) group from the
    // simulated API response: "Puget Sound".
    const pgInput = page.locator('#create_tdei_project_group');
    await expect(pgInput).toHaveValue('Puget Sound');
  });

  // @test e2e: the "from blank workspace" button takes you to a form that allows you to set the title, workspace type and
  //            project group, and submitting creates a new workspace and takes you to the dashboard with the new workspace
  //            selected (playwright snapshot the form and loading state)
  test('the "from blank workspace" button opens the blank form, creates a workspace, and redirects to the dashboard (snapshot)', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    await stubCreateWorkspaceOk(page, 123);
    // osmClient.createWorkspace(id) after the POST.
    await page.route('**/osm/api/0.6/workspaces/**', route => route.fulfill({ status: 200, body: '' }));

    await page.goto('/workspace/create');
    await page.getByRole('link', { name: /^Create Blank Workspace/ }).click();

    await expect(page).toHaveURL(/\/workspace\/create\/blank$/);
    await expect(page.getByRole('heading', { name: 'Create a Blank Workspace' })).toBeVisible();

    // Form fields: title, project group, dataset type radios.
    await expect(page.getByText('Workspace Title')).toBeVisible();
    await expect(page.locator('#create_blank_project_group')).toHaveValue('Puget Sound');
    await expect(page.getByRole('radio', { name: 'OpenSidewalks' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'GTFS Pathways' })).toBeVisible();

    const submit = page.getByRole('button', { name: 'Create Workspace' });
    // Snapshot the completed form before submitting.
    await expect(page.locator('.create-workspace-blank-page .create-workspace-card')).toMatchAriaSnapshot();

    await page.getByLabel('Workspace Title').fill('My Blank Workspace');
    await expect(submit).toBeEnabled();

    // Hold the POST open to capture the loading (spinner) state.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/api.test/workspaces', async (route) => {
      if (route.request().method() === 'POST') {
        await gate;
        return route.fulfill({ status: 201, json: { workspaceId: 123 } });
      }
      return route.continue();
    });

    await submit.click();
    // Loading state: spinner shown inside the submit button.
    await expect(page.locator('.create-workspace-blank-page .spinner-border, .create-workspace-blank-page [role="status"]')).toBeVisible();
    await expect(page.locator('.create-workspace-blank-page .card-footer')).toMatchAriaSnapshot();

    release();
    // Redirects to the dashboard with the new workspace selected.
    await expect(page).toHaveURL(/\/dashboard/);
  });

  // @test e2e: the "from file" button takes you to a form that allows you to set a title, workspace type, project group, and upload a file,
  //            and submitting creates a new workspace and takes you to the dashboard with the new workspace selected (playwright
  //            snapshot the form and loading state)
  test('the "from file" button opens the file form, uploads + creates a workspace, and redirects to the dashboard (snapshot)', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    await stubCreateWorkspaceFromFileOk(page);

    await page.goto('/workspace/create');
    await page.getByRole('link', { name: /^Create From File/ }).click();

    await expect(page).toHaveURL(/\/workspace\/create\/file$/);
    await expect(page.getByRole('heading', { name: 'Create a Workspace from a File' })).toBeVisible();

    // Form fields: title, project group, dataset type, file upload.
    await expect(page.getByText('Workspace Title')).toBeVisible();
    await expect(page.locator('#create_file_project_group')).toHaveValue('Puget Sound');
    await expect(page.getByText('Dataset Type')).toBeVisible();
    await expect(page.getByText('Dataset File')).toBeVisible();

    // Snapshot the empty form.
    await expect(page.locator('.create-workspace-file-page .create-workspace-card')).toMatchAriaSnapshot();

    await page.getByLabel('Workspace Title').fill('My File Workspace');
    // Select the dataset type included in the multipart upload.
    await page.getByText('GTFS Pathways', { exact: true }).click();
    await page.getByLabel('Dataset File').setInputFiles({
      name: 'data.zip',
      mimeType: 'application/zip',
      buffer: PATHWAYS_ZIP
    });

    const submit = page.getByRole('button', { name: 'Create Workspace' });
    await expect(submit).toBeEnabled();

    // Hold the POST open to capture the loading state.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/api.test/workspaces/from-file', async (route) => {
      if (route.request().method() === 'POST') {
        await gate;
        return route.fulfill({ status: 201, json: { workspaceId: 456 } });
      }
      return route.continue();
    });

    await submit.click();
    // Loading state: spinner + status text in the footer.
    await expect(page.locator('.create-workspace-file-page .spinner-border, .create-workspace-file-page [role="status"]')).toBeVisible();
    await expect(page.locator('.create-workspace-file-page .card-footer')).toMatchAriaSnapshot();

    release();
    const confirmation = page.getByRole('dialog');
    await expect(confirmation).toContainText('Workspace creation initiated');
    await page.getByRole('link', { name: 'Go to Dashboard' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  // @test e2e: if an API error occurs when creating a workspace from either form, an error message and "try again" button are shown, and clicking the "try again"
  //            button resets the form (playwright snapshot the error state)
  test('the file form shows an error + "Try again" on API failure, and "Try again" resets the form (snapshot)', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    // Fail the workspace creation. A body with no Content-Type isn't a reason to show
    // (only JSON or plain text is), so the page gives its own message.
    await page.route('**/api.test/workspaces/from-file', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({ status: 500, body: 'boom' });
      }
      return route.continue();
    });

    await page.goto('/workspace/create/file');
    await expect(page.getByRole('heading', { name: 'Create a Workspace from a File' })).toBeVisible();

    await page.getByLabel('Workspace Title').fill('Will Fail');
    await page.getByText('GTFS Pathways', { exact: true }).click();
    await page.getByLabel('Dataset File').setInputFiles({
      name: 'data.zip',
      mimeType: 'application/zip',
      buffer: PATHWAYS_ZIP
    });

    await page.getByRole('button', { name: 'Create Workspace' }).click();

    // Error UI: alert + "Try again".
    const footer = page.locator('.create-workspace-file-page .card-footer');
    const alert = footer.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('An error occurred:');
    const tryAgain = page.getByRole('button', { name: 'Try again' });
    await expect(tryAgain).toBeVisible();

    // Snapshot the error state.
    await expect(footer).toMatchAriaSnapshot();

    // Clicking "Try again" resets the form back to the editable Create button.
    await tryAgain.click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create Workspace' })).toBeVisible();
  });

  // @test e2e (blank form): the same create-from-either-form outline applies to the blank
  //            form too — on API error an error message (toast) is shown.
  test('the blank form shows an error toast on API failure', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    await page.route('**/api.test/workspaces', (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({ status: 500, body: 'boom' });
      }
      return route.continue();
    });

    await page.goto('/workspace/create/blank');
    await expect(page.getByRole('heading', { name: 'Create a Blank Workspace' })).toBeVisible();

    await page.getByLabel('Workspace Title').fill('Will Fail');
    await page.getByRole('button', { name: 'Create Workspace' }).click();

    // The blank form shows an error toast on failure and stays on the page.
    const errorToast = page.locator('.Toastify__toast--error');
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toContainText(/error creating workspace/i);
    await expect(page).toHaveURL(/\/workspace\/create\/blank$/);
  });

  // @test e2e: validate that all the API calls used on this page (the blank create flow) match the Swagger spec.
  test('the blank create flow makes only Swagger-conformant API calls', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubProjectGroups(page);
    await stubCreateWorkspaceOk(page, 123);
    await page.route('**/osm/api/0.6/workspaces/**', route => route.fulfill({ status: 200, body: '' }));

    const contract = recordContract(page);

    await page.goto('/workspace/create/blank');
    await page.getByLabel('Workspace Title').fill('Contract Check');
    await page.getByRole('button', { name: 'Create Workspace' }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    expect(contract.violations()).toEqual([]);
  });
});
