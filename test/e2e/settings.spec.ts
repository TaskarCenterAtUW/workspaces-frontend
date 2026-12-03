import { test, expect, seedAuthenticatedSession } from './fixtures';
import { recordContract } from './contract';
import { aWorkspace, projectGroups, TEST_API_BASE } from '../mocks/fixtures';

// Real e2e spec generated from the @test outline in pages/workspace/[id]/settings.vue.
//
// Routing: there is exactly one settings child route — pages/.../settings/index.vue —
// and it renders ALL FOUR panels stacked together:
//   <settings-panel-general/> <settings-panel-apps/> <settings-panel-imagery/> <settings-panel-delete/>
// (the Nav links — General "", Members "/members", Teams "/teams" — only point at
// those, and General has no sub-path; Apps/Imagery/Delete are not separate routes).
// So every test below navigates to /workspace/1/settings and scopes to the panel
// card it cares about.
//
// settings.vue does a top-level `await workspacesClient.getWorkspace(1)` and
// provide('workspace', ...). The panels additionally fetch on load:
//   - Apps.vue: await getLongFormQuestSettings(1)  -> GET workspaces/1/quests/long/settings
//   - Imagery.vue: onMounted getImagerySettings(1) -> GET workspaces/1/imagery/settings
// All of these must be stubbed or the page 500s. The navbar also loads the
// user's TDEI project groups (useUserCapabilities), stubbed for every test below.
//
// CONVENTION: tests are written to the @test outline (intended behavior), not to
// the current code. Where the implementation diverges the test is left to FAIL
// (red), documenting the bug. Divergences are called out at each test.

type Page = import('@playwright/test').Page;

// A WorkspaceImagery (the GET imagery/settings response) with no custom list yet.
const emptyImagerySettings = {
  workspace_id: 1,
  definition: null,
  modifiedAt: '2026-01-15T12:00:00.000Z',
  modifiedBy: aWorkspace.createdBy,
  modifiedByName: 'Ada Lovelace'
};

// A QuestSettingsResponse (GET quests/long/settings) with nothing configured.
const emptyQuestSettings = {
  workspace_id: 1,
  type: 'NONE',
  definition: null,
  url: null,
  modified_at: '2026-01-15T12:00:00.000Z',
  modified_by: aWorkspace.createdBy,
  modified_by_name: 'Ada Lovelace'
};

// A minimal JSON Schema served at VITE_IMAGERY_SCHEMA (http://api.test/imagery-schema.json).
// util/schema.validateJson fetches this URL and compiles it with ajv. We control
// its content here; the sample below validates against it.
const imagerySchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'array',
  items: {
    type: 'object',
    required: ['id', 'name', 'type', 'url'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      type: { type: 'string', enum: ['tms', 'wmts', 'xyz'] },
      url: { type: 'string' }
    }
  }
};

// A valid imagery definition (an array, matching ImagerySettingsPatch.definition).
const validImageryDef = [
  {
    id: 'example-source',
    name: 'Example Source',
    type: 'tms',
    url: 'https://tiles.example.com/{z}/{x}/{y}.png'
  }
];

// Stub everything the settings page touches on load so it renders without 500s.
async function stubSettings(page: Page) {
  await page.route('**/workspaces/1', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: aWorkspace });
    }
    return route.fallback();
  });
  await page.route('**/workspaces/1/quests/long/settings', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: emptyQuestSettings });
    }
    return route.fallback();
  });
  await page.route('**/workspaces/1/imagery/settings', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: emptyImagerySettings });
    }
    return route.fallback();
  });
  await page.route(/(?:imagery-schema|schema)\.json$/, route =>
    route.fulfill({ json: imagerySchema })
  );
}

// The navbar's TDEI project-groups request (useUserCapabilities), on every page.
test.beforeEach(async ({ page }) => {
  await page.route(`${TEST_API_BASE}tdei-user/project-group-roles/**`, route =>
    route.fulfill({ json: projectGroups })
  );
});

// vue3-toastify renders each toast as role="alert" with a variant class.
function successToast(page: Page) {
  return page.locator('.Toastify__toast--success');
}
function errorToast(page: Page) {
  return page.locator('.Toastify__toast--error');
}
function infoToast(page: Page) {
  return page.locator('.Toastify__toast--info');
}

test.describe('workspace settings', () => {
  // @test e2e: the workspace can be renamed with the "Workspace Title" field, then clicking "Rename";
  //            on success a success toast appears (snapshot the success state).
  test('renames the workspace and shows a success toast', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    let patchBody: unknown = null;
    let releaseRename: () => void = () => {};
    const renameGate = new Promise<void>((resolve) => {
      releaseRename = resolve;
    });
    await page.route('**/workspaces/1', async (route) => {
      const req = route.request();
      if (req.method() === 'PATCH') {
        patchBody = JSON.parse(req.postData() ?? '{}');
        await renameGate;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const general = page.locator('section.card').first();
    const titleField = general.getByLabel('Workspace Title');
    await expect(titleField).toHaveValue(aWorkspace.title);
    await titleField.fill('Renamed Workspace');
    await general.getByRole('button', { name: 'Rename' }).click();

    await expect(general.getByRole('button', { name: /Renaming/ })).toBeDisabled();
    await expect(titleField).toBeDisabled();
    releaseRename();
    await expect(successToast(page)).toBeVisible();
    await expect(successToast(page)).toContainText('Workspace renamed successfully.');
    expect(patchBody).toEqual({ title: 'Renamed Workspace' });
  });

  // @test e2e: on error an error toast appears (snapshot the error state). [General form]
  test('shows an error toast when renaming fails', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    await page.route('**/workspaces/1', (route) => {
      if (route.request().method() === 'PATCH') {
        return route.fulfill({ status: 500, body: 'boom' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const general = page.locator('section.card').first();
    await general.getByLabel('Workspace Title').fill('Renamed Workspace');
    await general.getByRole('button', { name: 'Rename' }).click();

    await expect(errorToast(page)).toBeVisible();
    await expect(errorToast(page)).toContainText(/Rename failed/i);
  });

  // @test e2e: Under "External Apps", turning OFF "Publish this workspace" disables the other
  //            buttons and when clicking "Save" shows a confirmation and sends the proper API call.
  test('unpublishing disables app controls, saves, and confirms', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    let patchBody: unknown = null;
    await page.route('**/workspaces/1', (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        // Published (externalAppAccess 1), so the switch starts checked.
        // overrideConflicts seeded true; this test doesn't touch the "During
        // conflicts" radios, so the value should pass through unchanged.
        return route.fulfill({ json: { ...aWorkspace, externalAppAccess: 1, overrideConflicts: true } });
      }
      if (req.method() === 'PATCH') {
        patchBody = JSON.parse(req.postData() ?? '{}');
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'PATCH') {
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    const publish = apps.getByLabel(/Publish this workspace/i);
    // externalAppAccess 1 (published), so it starts checked.
    await expect(publish).toBeChecked();

    await publish.uncheck();

    // Outline: turning OFF disables the other (quest-definition) controls.
    await expect(apps.getByLabel('Define quests in Workspaces')).toBeDisabled();
    await expect(apps.getByLabel('Load quest definitions from an external URL')).toBeDisabled();

    await apps.getByRole('button', { name: 'Save' }).click();

    // Outline: a confirmation is shown (the page renders a success toast).
    await expect(successToast(page)).toBeVisible();
    // Proper API call: PATCH workspaces/1 with externalAppAccess set to 0 (off),
    // plus the unchanged overrideConflicts value seeded above.
    expect(patchBody).toEqual({ externalAppAccess: 0, overrideConflicts: true });
  });

  // @test e2e: While External Apps settings are being saved, the Save button is
  //            disabled and displays "Saving..." to prevent duplicate submissions.
  test('external apps save shows a disabled saving state', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    let releaseSave: () => void = () => {};
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    await page.route('**/workspaces/1', async (route) => {
      if (route.request().method() === 'PATCH') {
        await saveGate;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', async (route) => {
      if (route.request().method() === 'PATCH') {
        await saveGate;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    const c = recordContract(page);
    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    const saveButton = apps.getByRole('button', { name: 'Save' });
    await saveButton.click();

    await expect(apps.getByRole('button', { name: /Saving/ })).toBeDisabled();

    releaseSave();
    await expect(successToast(page)).toBeVisible();
    await expect.poll(() => c.violations()).toEqual([]);
  });

  // @test e2e: Under "External Apps", turning ON "Publish this workspace" enables the other
  //            buttons and when clicking "Save" shows a confirmation and sends the proper API call.
  test('publishing enables app controls, saves, and confirms', async ({ page }) => {
    await seedAuthenticatedSession(page);
    let patchBody: unknown = null;
    // Start from an UNpublished workspace so we can toggle it on.
    await page.route('**/workspaces/1', (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        // overrideConflicts seeded false; this test doesn't touch the "During
        // conflicts" radios, so the value should pass through unchanged.
        return route.fulfill({ json: { ...aWorkspace, externalAppAccess: 0, overrideConflicts: false } });
      }
      if (req.method() === 'PATCH') {
        patchBody = JSON.parse(req.postData() ?? '{}');
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: emptyQuestSettings });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    await page.route('**/workspaces/1/imagery/settings', route =>
      route.fulfill({ json: emptyImagerySettings })
    );
    await page.route(/(?:imagery-schema|schema)\.json$/, route =>
      route.fulfill({ json: imagerySchema })
    );

    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    const publish = apps.getByLabel(/Publish this workspace/i);
    await expect(publish).not.toBeChecked();

    await publish.check();

    // Outline: turning ON enables the other controls.
    await expect(apps.getByLabel('Define quests in Workspaces')).toBeEnabled();
    await expect(apps.getByLabel('Load quest definitions from an external URL')).toBeEnabled();

    await apps.getByRole('button', { name: 'Save' }).click();

    await expect(successToast(page)).toBeVisible();
    // Proper API call: externalAppAccess turned on (enabled === 1), plus the
    // unchanged overrideConflicts value seeded above.
    expect(patchBody).toEqual({ externalAppAccess: 1, overrideConflicts: false });
  });

  // @test e2e: Under "External Apps" > "During conflicts", choosing "Override" (vs. the default
  //            "Resolve") and clicking "Save" sends the proper API call with the chosen value.
  test('choosing "Override" under During Conflicts and saving sends overrideConflicts: true', async ({ page }) => {
    await seedAuthenticatedSession(page);
    let patchBody: unknown = null;
    // Published, with overrideConflicts seeded false so "Resolve" starts selected.
    await page.route('**/workspaces/1', (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return route.fulfill({ json: { ...aWorkspace, externalAppAccess: 1, overrideConflicts: false } });
      }
      if (req.method() === 'PATCH') {
        patchBody = JSON.parse(req.postData() ?? '{}');
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: emptyQuestSettings });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    await page.route('**/workspaces/1/imagery/settings', route =>
      route.fulfill({ json: emptyImagerySettings })
    );
    await page.route(/(?:imagery-schema|schema)\.json$/, route =>
      route.fulfill({ json: imagerySchema })
    );

    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    const resolve = apps.getByLabel('Resolve');
    const override = apps.getByLabel('Override');
    // Seeded overrideConflicts: false, so "Resolve" starts selected.
    await expect(resolve).toBeChecked();
    await expect(override).not.toBeChecked();

    await override.check();
    await apps.getByRole('button', { name: 'Save' }).click();

    await expect(successToast(page)).toBeVisible();
    // Proper API call: PATCH workspaces/1 with the chosen overrideConflicts value.
    expect(patchBody).toEqual({ externalAppAccess: 1, overrideConflicts: true });
  });

  // @test e2e: the "Custom Imagery" box is validated against the JSON schema, and a toast shown
  //            when it passes and the API call to set its value is successful on the backend.
  test('validates custom imagery JSON and toasts on success', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    let imageryPatch: unknown = null;
    let releaseImagerySave: () => void = () => {};
    const imagerySaveGate = new Promise<void>((resolve) => {
      releaseImagerySave = resolve;
    });
    await page.route('**/workspaces/1/imagery/settings', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return route.fulfill({ json: emptyImagerySettings });
      }
      if (req.method() === 'PATCH') {
        imageryPatch = JSON.parse(req.postData() ?? '{}');
        await imagerySaveGate;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const imagery = page.locator('form.card', { hasText: 'Custom Imagery' });
    await imagery.getByLabel('Imagery JSON Definition').fill(JSON.stringify(validImageryDef));
    await imagery.getByRole('button', { name: 'Save' }).click();

    await expect(imagery.getByRole('button', { name: /Saving/ })).toBeDisabled();
    await expect(imagery.getByLabel('Imagery JSON Definition')).toBeDisabled();
    releaseImagerySave();
    // Outline: a toast is shown when validation passes and the save succeeds.
    await expect(successToast(page)).toBeVisible();
    // Proper API call: PATCH imagery/settings with the parsed definition array.
    expect(imageryPatch).toEqual({ definition: validImageryDef });
  });

  // @test e2e: Clicking "I understand and want to delete this workspace" shows a modal that
  //            requires the user to type "delete" to confirm, and when confirmed sends the
  //            proper API call and redirects to the dashboard.
  test('deletes the workspace after typing "delete" and redirects', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    let deleteCalled = false;
    let releaseDelete: () => void = () => {};
    const deleteGate = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    await page.route('**/workspaces/1', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true;
        await deleteGate;
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    // deleteWorkspace also calls the OSM API (osmClient.deleteWorkspace).
    await page.route('**/osm/**', route => route.fulfill({ status: 204, body: '' }));

    await page.goto('/workspace/1/settings');

    const del = page.locator('div.card', { hasText: 'Delete Workspace' });
    await del.getByRole('button', { name: /^I understand/ }).click();

    // The confirmation requires typing the literal word "delete".
    const confirmField = del.getByRole('textbox');
    await confirmField.fill('delete');
    await del.getByRole('button', { name: 'Delete this workspace', exact: true }).click();

    await expect(del.getByRole('button', { name: /Deleting/ })).toBeDisabled();
    releaseDelete();
    await expect.poll(() => deleteCalled).toBe(true);
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('shows an info toast when deletion succeeds but OSM cleanup fails', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    await page.route('**/workspaces/1', async (route) => {
      if (route.request().method() === 'DELETE') {
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/osm/**', (route) => {
      return route.fulfill({ status: 403, body: 'Forbidden' });
    });

    await page.goto('/workspace/1/settings');

    const del = page.locator('div.card', { hasText: 'Delete Workspace' });
    await del.getByRole('button', { name: /^I understand/ }).click();
    await del.getByRole('textbox').fill('delete');
    await del.getByRole('button', { name: 'Delete this workspace', exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(infoToast(page)).toContainText(
      'The workspace has been deleted, but the data may persist for some more time.'
    );
    await expect(errorToast(page)).toHaveCount(0);
  });

  // @test e2e: validate that all the API calls used on this page match the Swagger spec and that
  //            success and error states are handled properly with toasts (snapshot these).
  test('all API calls conform to the OpenAPI spec', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    const contract = recordContract(page);

    // Drive the page through the write flows so their requests are recorded too.
    await page.route('**/workspaces/1', (route) => {
      const m = route.request().method();
      if (m === 'PATCH') {
        return route.fulfill({ status: 204, body: '' });
      }
      if (m === 'DELETE') {
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/imagery/settings', (route) => {
      if (route.request().method() === 'PATCH') {
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'PATCH') {
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    // Rename (PATCH workspaces/1 -> WorkspacePatch { title }).
    const general = page.locator('section.card').first();
    await general.getByLabel('Workspace Title').fill('Renamed Workspace');
    await general.getByRole('button', { name: 'Rename' }).click();
    await expect(successToast(page)).toBeVisible();

    // External apps save (PATCH quests/long/settings, then PATCH workspaces/1).
    // aWorkspace is published, and Save sends the quest settings only while
    // Publish is on, so leave it on.
    const apps = page.locator('form.card', { hasText: 'External Apps' });
    await apps.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => contract.calls
      .filter(call => call.method === 'PATCH')
      .map(call => call.recordedPath)
      .sort()
    ).toEqual(['workspaces/1', 'workspaces/1', 'workspaces/1/quests/long/settings']);

    // Imagery save (PATCH imagery/settings -> ImagerySettingsPatch { definition }).
    const imagery = page.locator('form.card', { hasText: 'Custom Imagery' });
    await imagery.getByLabel('Imagery JSON Definition').fill(JSON.stringify(validImageryDef));
    await imagery.getByRole('button', { name: 'Save' }).click();

    await expect.poll(() => contract.violations()).toEqual([]);
  });
});

// --- from components/settings/panel/Apps.vue ---------------------------------
test.describe('external apps panel', () => {
  // @test e2e: dragging a file over "JSON Quest Definition" shows the dashed drop highlight,
  //            which clears when the drag leaves or the file is dropped
  test('highlights "JSON Quest Definition" while a file is dragged over it', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);
    // Published, with a JSON quest definition, so the field is shown and enabled.
    await page.route('**/workspaces/1', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: { ...aWorkspace, externalAppAccess: 1 } });
      }
      return route.fallback();
    });
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: { ...emptyQuestSettings, type: 'JSON', definition: '{}' } });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    const field = apps.getByLabel('JSON Quest Definition');
    await expect(field).toBeEnabled();
    await expect(field).toHaveCSS('border-top-style', 'solid');

    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['{"quests":[]}'], 'quests.json', { type: 'application/json' }));
      return transfer;
    });

    await field.dispatchEvent('dragover', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'dashed');

    await field.dispatchEvent('dragleave', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'solid');

    await field.dispatchEvent('dragover', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'dashed');

    await field.dispatchEvent('drop', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'solid');
    await expect(field).toHaveValue('{\n  "quests": []\n}');
  });

  // @test e2e: when its settings can't be loaded, the settings page still shows General, Custom Imagery
  //            and Delete, and External Apps shows "External app settings couldn't be loaded." with
  //            "Try again" and no Save; "Try again" loads the settings
  test('keeps the settings page working when the External Apps settings can\'t be loaded', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);
    let questSettingsAvailable = false;
    await page.route('**/workspaces/1/quests/long/settings', (route) => {
      if (route.request().method() === 'GET') {
        return questSettingsAvailable
          ? route.fulfill({ json: emptyQuestSettings })
          : route.fulfill({ status: 503, body: 'Service Unavailable' });
      }
      return route.fallback();
    });

    await page.goto('/workspace/1/settings');

    const apps = page.locator('form.card', { hasText: 'External Apps' });
    await expect(apps.getByRole('alert')).toContainText('External app settings couldn\'t be loaded.');
    await expect(apps.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await expect(apps.getByLabel(/Publish this workspace/i)).toHaveCount(0);

    await expect(page.locator('section.card').first().getByLabel('Workspace Title')).toHaveValue(aWorkspace.title);
    await expect(page.locator('form.card', { hasText: 'Custom Imagery' }).getByLabel('Imagery JSON Definition')).toBeEnabled();
    await expect(page.locator('div.card', { hasText: 'Delete Workspace' }).getByRole('button', { name: /^I understand/ })).toBeEnabled();

    questSettingsAvailable = true;
    await apps.getByRole('button', { name: 'Try again' }).click();

    await expect(apps.getByLabel(/Publish this workspace/i)).toBeChecked();
    await expect(apps.getByRole('button', { name: 'Save' })).toBeEnabled();
    await expect(apps.getByRole('alert')).toHaveCount(0);
  });
});

// --- from components/settings/panel/Imagery.vue ------------------------------
test.describe('custom imagery panel', () => {
  // @test e2e: dragging a file over "Imagery JSON Definition" shows the dashed drop highlight,
  //            which clears when the drag leaves or the file is dropped
  test('highlights "Imagery JSON Definition" while a file is dragged over it', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubSettings(page);

    await page.goto('/workspace/1/settings');

    const imagery = page.locator('form.card', { hasText: 'Custom Imagery' });
    const field = imagery.getByLabel('Imagery JSON Definition');
    await expect(field).toBeEnabled();
    await expect(field).toHaveCSS('border-top-style', 'solid');

    const dataTransfer = await page.evaluateHandle((definition) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([JSON.stringify(definition)], 'imagery.json', { type: 'application/json' }));
      return transfer;
    }, validImageryDef);

    await field.dispatchEvent('dragover', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'dashed');

    await field.dispatchEvent('dragleave', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'solid');

    await field.dispatchEvent('dragover', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'dashed');

    await field.dispatchEvent('drop', { dataTransfer });
    await expect(field).toHaveCSS('border-top-style', 'solid');
    await expect(field).toHaveValue(JSON.stringify(validImageryDef, null, 2));
  });
});
