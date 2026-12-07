import { test, expect, followLink, gate, seedAuthenticatedSession } from './fixtures';
import { recordContract } from './contract';
import { EDITOR_SCRIPT_WITH, PATHWAYS_SCRIPT, RAPID2_SCRIPT, RAPID3_SCRIPT, stubAllEditors } from './fake-editors';

import type { Route } from '@playwright/test';

// Generated from the @test outline in pages/workspace/[id]/edit.vue.
//
// edit.vue mounts one of three external editors (Rapid 2 / Rapid 3 / Pathways)
// chosen from the route's `editor` and `datatype` query params. The chosen
// manager (services/{rapid,rapid3,pathways}.ts) injects a <script>/<link> from
// VITE_RAPID_URL / VITE_RAPID3_URL / VITE_PATHWAYS_EDITOR_URL — all pointing at
// http://api.test/{rapid,rapid3,pathways}/ in E2E (playwright.config.ts). On
// script load each manager builds a global editor context (`Rapid` / `window.iD`),
// flips `manager.loaded`, and the page appends `manager.containerNode` into
// `.editorContainer` and calls `manager.init(workspaceId)`.
//
// The fake editors in fake-editors.ts stand in for the real scripts: each loads and
// starts far enough to paint a recognizable editor surface (so we can snapshot its UI).
//
// The page's own workspaces API calls are the workspace itself (to check the user can see it) and, when the URL has no map
// location, its bbox; stubAllEditors answers both, with spec-shaped bodies, so the contract test should see an empty
// violation list.

test.describe('workspace edit (editor host)', () => {
  // @test e2e: loading this page successfully loads the Rapid editor with the workspace data, and shows the editor UI (playwright snapshot this)
  test('loads the Rapid editor and shows the editor UI', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    // Default (no datatype) is the Pathways editor; pass datatype=osw to get Rapid.
    await page.goto('/workspace/1/edit?datatype=osw');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Rapid 2 editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading this page with each value of the "editor" query param (e.g. rapid vs rapid3) loads the correct editor version (playwright snapshot each version's UI)
  test('editor=rapid loads Rapid 2', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=osw&editor=rapid');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Rapid 2 editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading this page with each value of the "editor" query param (e.g. rapid vs rapid3) loads the correct editor version (playwright snapshot each version's UI)
  test('editor=rapid3 loads Rapid 3', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=osw&editor=rapid3');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Rapid 3 editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading this page with the "osw" datatype query param loads the OpenSidewalks editor, and without it loads the Pathways editor (playwright snapshot each editor's UI)
  test('datatype=osw loads the OpenSidewalks (Rapid) editor', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=osw');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Rapid 2 editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading this page with the "osw" datatype query param loads the OpenSidewalks editor, and without it loads the Pathways editor (playwright snapshot each editor's UI)
  test('without datatype loads the Pathways editor', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Pathways editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading this page with editor=rapid3 and a non-osw datatype (e.g. pathways) loads Rapid 3 instead of the Pathways editor (playwright snapshot this)
  test('editor=rapid3 with datatype=pathways loads Rapid 3', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');

    const editor = page.locator('.editorContainer .fake-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('aria-label', 'Rapid 3 editor');
    await expect(page.locator('.editorContainer')).toMatchAriaSnapshot();
  });

  // @test e2e: loading Rapid 3 for a pathways workspace swaps in the GTFS Pathways presets; loading it for an osw workspace keeps the OSM presets
  test('Rapid 3 merges the GTFS Pathways schema for pathways workspaces', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');

    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__schemaMerges ?? []))
      .toEqual(['tdei-pathways-schema']);
  });

  // @test e2e: loading Rapid 3 for a pathways workspace swaps in the GTFS Pathways presets; loading it for an osw workspace keeps the OSM presets
  test('Rapid 3 keeps the OSM schema for osw workspaces', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=osw&editor=rapid3');

    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    // #preStart runs after the editor paints; once styles are merged, the schema
    // step (which runs synchronously right after) has had its chance to merge.
    await expect.poll(() => page.evaluate(() => (window as any).__stylesMerged === true)).toBe(true);
    expect(await page.evaluate(() => (window as any).__schemaMerges ?? [])).toEqual([]);
  });

  // @test e2e: Rapid 3 on a pathways workspace marks the editor as GTFS Pathways (hiding Rapid's generic Point/Line/Area/Relation presets, which GTFS has no equivalent for)
  test('hides Rapid\'s generic fallback presets for Rapid 3 on a pathways workspace', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();

    // Stand-in preset list items, classed the way Rapid classes them.
    await page.locator('.editorContainer .fake-editor').evaluate((editor) => {
      editor.insertAdjacentHTML('beforeend', ['point', 'line', 'area', 'relation', 'platform']
        .map(id => `<div class="preset-list-item preset-${id}">${id}</div>`).join(''));
    });
    for (const id of ['point', 'line', 'area', 'relation']) {
      await expect(page.locator(`.preset-${id}`)).toBeHidden();
    }
    await expect(page.locator('.preset-platform')).toBeVisible();
  });

  // @test e2e: Rapid 3 on a pathways workspace marks the editor as GTFS Pathways (hiding Rapid's generic Point/Line/Area/Relation presets, which GTFS has no equivalent for)
  test('places a tag value\'s label clear of the dropdown arrow', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();

    // A raw tag editor row as Rapid renders it (no whitespace between elements,
    // as d3 builds it), with the combobox caret styled as Rapid's CSS does: 30px
    // wide, pulled back over the full-width input's right edge.
    await page.locator('.editorContainer .fake-editor').evaluate((editor) => {
      editor.insertAdjacentHTML('beforeend', [
        '<ul style="width: 320px"><li class="tag-row"><div class="inner-wrap" style="display: flex">',
        '<div class="key-wrap" style="flex: 1 1 50%"><input class="key" value="location_type" style="width: 100%"></div>',
        '<div class="value-wrap" style="flex: 1 1 50%">',
        '<input class="value" value="2" style="width: 100%; box-sizing: border-box">',
        '<div class="combobox-caret" style="display: inline-block; position: relative; width: 30px; height: 30px; ',
        'margin-left: -30px; vertical-align: middle"></div>',
        '<span class="gtfs-value-label">Entrance / Exit</span>',
        '</div></div></li></ul>'
      ].join(''));
    });

    const input = (await page.locator('.tag-row input.value').boundingBox())!;
    const label = (await page.locator('.gtfs-value-label').boundingBox())!;
    const caret = (await page.locator('.combobox-caret').boundingBox())!;
    expect(label.width).toBeGreaterThan(0);
    // The arrow sits on the input's line (overlapping it vertically)...
    expect(caret.y).toBeLessThan(input.y + input.height);
    expect(caret.y + caret.height).toBeGreaterThan(input.y);
    // ...and the label ends before it.
    expect(label.x + label.width).toBeLessThanOrEqual(caret.x);
  });

  test('keeps the generic presets for Rapid 3 on an osw workspace', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=osw&editor=rapid3');
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();

    await page.locator('.editorContainer .fake-editor').evaluate((editor) => {
      editor.insertAdjacentHTML('beforeend', '<div class="preset-list-item preset-point">point</div>');
    });
    await expect(page.locator('.preset-point')).toBeVisible();
  });

  // @test e2e: Rapid 3 on a pathways workspace shows a level panel next to the editor; other editors and datatypes don't
  test('shows the level panel for Rapid 3 on a pathways workspace', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);

    await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');

    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    const panel = page.getByRole('complementary', { name: 'Stations' });
    await expect(panel).toBeVisible();
    await expect(panel).toMatchAriaSnapshot();
  });

  // @test e2e: Rapid 3 on a pathways workspace shows a level panel next to the editor; other editors and datatypes don't
  for (const query of ['datatype=osw&editor=rapid3', 'datatype=osw', 'datatype=pathways']) {
    test(`does not show the level panel for ${query}`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);

      await page.goto(`/workspace/1/edit?${query}`);

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Stations' })).toHaveCount(0);
    });
  }

  // @test e2e: while the editor is loading, the page shows a loading spinner over the editor area; it goes away once the editor has started
  for (const [query, script, fake] of [
    ['datatype=osw', '**/rapid/rapid.js', RAPID2_SCRIPT],
    ['datatype=pathways&editor=rapid3', '**/rapid3/js/rapid-dev.min.js', RAPID3_SCRIPT],
    ['datatype=pathways', '**/pathways/iD.js', PATHWAYS_SCRIPT]
  ] as const) {
    test(`shows a loading spinner until the editor has started (${query})`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);

      // Hold the editor's script back so the page stays loading until released.
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(script, async (route) => {
        await held;
        await fake(route);
      });

      // Don't wait for `load`: the held script could hold it back until released.
      await page.goto(`/workspace/1/edit?${query}`, { waitUntil: 'domcontentloaded' });

      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('status')).toBeVisible();
      await expect(loading).toContainText('Loading the editor');

      release();

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      await expect(loading).toHaveCount(0);
    });
  }

  // @test e2e: leaving this page and coming back while the editor is still starting shows the spinner again until it has started; coming back while the editor's script is still loading (Rapid 2, Rapid 3 or the Pathways editor) waits for that same script, which is added to the page only once
  test('shows the spinner again on coming back while the editor is still starting', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    await page.addInitScript(() => {
      (window as any).__holdEditorInit = new Promise((resolve) => {
        (window as any).__releaseEditorInit = resolve;
      });
    });

    await page.goto('/workspace/1/edit?datatype=osw');
    const loading = page.locator('.edit-page .editor-loading');
    await expect(loading.getByRole('status')).toBeVisible();
    // The editor is starting for workspace 1 (init sets the workspace first, then waits on the held start).
    await expect.poll(() => page.evaluate(() => (window as any).__fakeRapidContext?.workspaceId)).toBe(1);

    // Leave for another workspace's editor in the app (no reload), while the editor is still starting.
    await followLink(page, '/workspace/2/edit?datatype=osw');
    await expect(page).toHaveURL(/\/workspace\/2\/edit/);
    // The new page has mounted once it has switched the editor to workspace 2.
    await expect.poll(() => page.evaluate(() => (window as any).__fakeRapidContext?.workspaceId)).toBe(2);
    await expect(page.locator('.edit-page')).toHaveCount(1);
    await expect(loading.getByRole('status')).toBeVisible();

    await page.evaluate(() => (window as any).__releaseEditorInit());

    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    await expect(loading).toHaveCount(0);
  });

  // @test e2e: leaving this page and coming back while the editor is still starting shows the spinner again until it has started; coming back while the editor's script is still loading (Rapid 2, Rapid 3 or the Pathways editor) waits for that same script, which is added to the page only once
  for (const [name, query, script, stylesheet, fake, startedWorkspace] of [
    ['Rapid 2', 'datatype=osw', '/rapid/rapid.js', '/rapid/rapid.css', RAPID2_SCRIPT,
      () => (window as any).__fakeRapidContext.workspaceId],
    ['Rapid 3', 'datatype=osw&editor=rapid3', '/rapid3/js/rapid-dev.min.js', '/rapid3/css/rapid.css', RAPID3_SCRIPT,
      () => (window as any).rapidContext.workspaceId],
    ['Pathways editor', 'datatype=pathways', '/pathways/iD.js', '/pathways/iD.css', PATHWAYS_SCRIPT,
      () => (window as any).iD.coreContext().workspaceId]
  ] as const) {
    test(`waits on the same ${name} script on coming back while it is still loading`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      // Workspace 2 has data, so its page puts the extent in the URL just before
      // it loads the editor: a sign it's waiting.
      await page.route(/\/workspaces\/2\/bbox/, route => route.fulfill({
        json: { min_lat: 47.6, min_lon: -122.34, max_lat: 47.62, max_lon: -122.32 }
      }));
      // Hold the editor's script back until released.
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let scriptRequests = 0;
      await page.route(`**${script}`, async (route) => {
        scriptRequests++;
        await held;
        await fake(route);
      });

      // Don't wait for `load`: the held script could hold it back until released.
      await page.goto(`/workspace/1/edit?${query}`, { waitUntil: 'domcontentloaded' });
      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('status')).toBeVisible();

      // Leave for another workspace's editor in the app (no reload) while the script is still loading.
      await followLink(page, `/workspace/2/edit?${query}`);
      await expect(page).toHaveURL(/\/workspace\/2\/edit\?.*#map=/);
      await expect(page.locator('.edit-page')).toHaveCount(1);
      await expect(loading.getByRole('status')).toBeVisible();

      release();

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      await expect(loading).toHaveCount(0);
      expect(await page.evaluate(startedWorkspace)).toBe(2);
      // The script and stylesheet were added once.
      await expect(page.locator(`script[src$="${script}"]`)).toHaveCount(1);
      await expect(page.locator(`link[href$="${stylesheet}"]`)).toHaveCount(1);
      expect(scriptRequests).toBe(1);
    });
  }

  // @test e2e: leaving this page and coming back while the editor is still starting shows the spinner again until it has started; coming back while the editor's script is still loading (Rapid 2, Rapid 3 or the Pathways editor) waits for that same script, which is added to the page only once; if that script finishes loading after the page that added it was left, before an editor page waits for it (the next one is still looking up its workspace's extent, or isn't open yet), that page starts the editor, with the spinner until it has started
  for (const [name, query, script, fake, loaded, startedWorkspace] of [
    ['Rapid 2', 'datatype=osw', '/rapid/rapid.js', RAPID2_SCRIPT,
      () => !!(window as any).__fakeRapidContext, () => (window as any).__fakeRapidContext.workspaceId],
    ['Rapid 3', 'datatype=osw&editor=rapid3', '/rapid3/js/rapid-dev.min.js', RAPID3_SCRIPT,
      () => !!(window as any).rapidContext, () => (window as any).rapidContext.workspaceId],
    ['Pathways editor', 'datatype=pathways', '/pathways/iD.js', PATHWAYS_SCRIPT,
      () => !!(window as any).__fakePathwaysContext, () => (window as any).__fakePathwaysContext.workspaceId]
  ] as const) {
    test(`starts ${name} when its script loads after the page that added it was left, while the next page looks up its extent`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      const scriptGate = gate();
      await page.route(`**${script}`, async (route) => {
        await scriptGate.pass();
        await fake(route);
      });
      const extentGate = gate();
      await page.route(/\/workspaces\/2\/bbox/, async (route) => {
        await extentGate.pass();
        await route.fulfill({ status: 204 });
      });

      // Don't wait for `load`: the held script could hold it back until released.
      await page.goto(`/workspace/1/edit?${query}`, { waitUntil: 'domcontentloaded' });
      await scriptGate.reached;

      // Leave for another workspace's editor in the app (no reload), and let the script load
      // while that page is still looking up its extent, before it waits for the script.
      await followLink(page, `/workspace/2/edit?${query}`);
      await extentGate.reached;
      scriptGate.open();
      await expect.poll(() => page.evaluate(loaded)).toBe(true);
      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('status')).toBeVisible();

      extentGate.open();

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      await expect(loading).toHaveCount(0);
      expect(await page.evaluate(startedWorkspace)).toBe(2);
    });
  }

  // @test e2e: leaving this page and coming back while the editor is still starting shows the spinner again until it has started; coming back while the editor's script is still loading (Rapid 2, Rapid 3 or the Pathways editor) waits for that same script, which is added to the page only once; if that script finishes loading after the page that added it was left, before an editor page waits for it (the next one is still looking up its workspace's extent, or isn't open yet), that page starts the editor, with the spinner until it has started
  test('starts the editor, with the spinner until it has, on an editor page opened after its script loaded with none open', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    const scriptGate = gate();
    await page.route('**/rapid/rapid.js', async (route) => {
      await scriptGate.pass();
      await RAPID2_SCRIPT(route);
    });
    const extentGate = gate();
    await page.route(/\/workspaces\/2\/bbox/, async (route) => {
      await extentGate.pass();
      await route.fulfill({ status: 204 });
    });

    await page.goto('/workspace/1/edit?datatype=osw', { waitUntil: 'domcontentloaded' });
    await scriptGate.reached;

    // Leave for a page without an editor, and let the script load there.
    await followLink(page, '/help');
    await expect(page.locator('.edit-page')).toHaveCount(0);
    scriptGate.open();
    await expect.poll(() => page.evaluate(() => !!(window as any).__fakeRapidContext)).toBe(true);

    await followLink(page, '/workspace/2/edit?datatype=osw');
    await extentGate.reached;
    const loading = page.locator('.edit-page .editor-loading');
    await expect(loading.getByRole('status')).toBeVisible();

    extentGate.open();

    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    await expect(loading).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__fakeRapidContext.workspaceId)).toBe(2);
  });

  // @test e2e: if the editor fails to start, the page says so in place of the spinner; when the editor's script can't load, it also says so, naming the editor ("The Rapid script failed to load. Reload the page to try again." for Rapid 2 and Rapid 3, "The Pathways editor script failed to load. Reload the page to try again." for the Pathways editor), and says it again on coming back, without adding the script again; when the browser can't run Rapid 3, it says why
  test('says so when the editor fails to start', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    await page.addInitScript(() => {
      (window as any).__failEditorInit = true;
    });

    await page.goto('/workspace/1/edit?datatype=osw');

    const loading = page.locator('.edit-page .editor-loading');
    await expect(loading.getByRole('alert')).toHaveText(/The editor couldn't start/);
    await expect(loading.getByRole('status')).toHaveCount(0);
  });

  // @test e2e: if the editor fails to start, the page says so in place of the spinner; when the editor's script can't load, it also says so, naming the editor ("The Rapid script failed to load. Reload the page to try again." for Rapid 2 and Rapid 3, "The Pathways editor script failed to load. Reload the page to try again." for the Pathways editor), and says it again on coming back, without adding the script again; when the browser can't run Rapid 3, it says why
  for (const [name, query, script, reason] of [
    ['Rapid 2', 'datatype=osw', '**/rapid/rapid.js', 'The Rapid script failed to load. Reload the page to try again.'],
    ['the Pathways editor', 'datatype=pathways', '**/pathways/iD.js',
      'The Pathways editor script failed to load. Reload the page to try again.']
  ] as const) {
    test(`says why ${name} couldn't start when its script can't load, also on coming back`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      let scriptRequests = 0;
      await page.route(script, (route) => {
        scriptRequests++;
        return route.abort();
      });

      await page.goto(`/workspace/1/edit?${query}`);

      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('alert')).toHaveText(`The editor couldn't start. ${reason}`);
      await expect(loading.getByRole('status')).toHaveCount(0);

      // Another workspace's editor in the app (no reload) can't start either: the script isn't added again.
      await followLink(page, `/workspace/2/edit?${query}`);
      await expect(page).toHaveURL(/\/workspace\/2\/edit/);
      await expect(page.locator('.edit-page')).toHaveCount(1);
      await expect(loading.getByRole('alert')).toHaveText(`The editor couldn't start. ${reason}`);
      await expect(loading.getByRole('status')).toHaveCount(0);
      expect(scriptRequests).toBe(1);
    });
  }

  // @test e2e: if the editor fails to start, the page says so in place of the spinner; when the editor's script can't load, it also says so, naming the editor ("The Rapid script failed to load. Reload the page to try again." for Rapid 2 and Rapid 3, "The Pathways editor script failed to load. Reload the page to try again." for the Pathways editor), and says it again on coming back, without adding the script again; when the browser can't run Rapid 3, it says why
  for (const [when, serve, reason] of [
    ['its script can\'t load', (route: Route) => route.abort(), 'The Rapid script failed to load. Reload the page to try again.'],
    ['the browser can\'t run it', EDITOR_SCRIPT_WITH('window.Rapid = { utilDetect: () => ({ isSupported: false }) };'),
      'Your browser is currently unsupported.']
  ] as const) {
    test(`says why Rapid 3 couldn't start when ${when}`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      await page.route('**/rapid3/js/rapid-dev.min.js', serve);

      await page.goto('/workspace/1/edit?datatype=pathways&editor=rapid3');

      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('alert')).toHaveText(`The editor couldn't start. ${reason}`);
      await expect(loading.getByRole('status')).toHaveCount(0);
    });
  }

  // @test e2e: when the editor's script loads but doesn't define the editor, the page says so in place of the spinner ("Rapid script was not loaded." for Rapid 2 and Rapid 3, "Pathways editor script was not loaded." for the Pathways editor); when the editor can't be set up from its script, it says that ("Rapid couldn't be set up. Reload the page to try again." for Rapid 2 and Rapid 3, "The Pathways editor couldn't be set up. Reload the page to try again." for the Pathways editor), and the error the setup threw is left uncaught on the page, as thrown, for Sentry to report
  for (const [name, query, script, when, body, reason, uncaught] of [
    ['Rapid 2', 'datatype=osw', '**/rapid/rapid.js', 'its script doesn\'t define it', '', 'Rapid script was not loaded.', []],
    ['Rapid 3', 'datatype=pathways&editor=rapid3', '**/rapid3/js/rapid-dev.min.js', 'its script doesn\'t define it', '',
      'Rapid script was not loaded.', []],
    ['the Pathways editor', 'datatype=pathways', '**/pathways/iD.js', 'its script doesn\'t define it', '',
      'Pathways editor script was not loaded.', []],
    ['Rapid 2', 'datatype=osw', '**/rapid/rapid.js', 'it can\'t be set up from its script',
      'window.Rapid = { Context: class { embed() { throw new Error(\'Rapid 2 broke\'); } } };',
      'Rapid couldn\'t be set up. Reload the page to try again.', ['Rapid 2 broke']],
    ['Rapid 3', 'datatype=pathways&editor=rapid3', '**/rapid3/js/rapid-dev.min.js', 'it can\'t be set up from its script',
      'window.Rapid = { utilDetect: () => ({ isSupported: true }), Context: class { embed() { throw new Error(\'Rapid 3 broke\'); } } };',
      'Rapid couldn\'t be set up. Reload the page to try again.', ['Rapid 3 broke']],
    ['the Pathways editor', 'datatype=pathways', '**/pathways/iD.js', 'it can\'t be set up from its script',
      'window.iD = { coreContext: () => { throw new Error(\'Pathways editor broke\'); } };',
      'The Pathways editor couldn\'t be set up. Reload the page to try again.', ['Pathways editor broke']]
  ] as const) {
    test(`says why ${name} couldn't start when ${when}`, async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      await page.route(script, EDITOR_SCRIPT_WITH(body));
      const pageErrors: string[] = [];
      page.on('pageerror', error => pageErrors.push(error.message));

      await page.goto(`/workspace/1/edit?${query}`);

      const loading = page.locator('.edit-page .editor-loading');
      await expect(loading.getByRole('alert')).toHaveText(`The editor couldn't start. ${reason}`);
      await expect(loading.getByRole('status')).toHaveCount(0);
      // The setup's own error, uncaught, is what Sentry reports.
      await expect.poll(() => pageErrors).toEqual(uncaught);
    });
  }

  // @test e2e: opening this page with no map location in the URL starts the editor at the extent of the workspace's data; a location in the URL is kept, and an empty workspace keeps the editor's default
  test.describe('starting location', () => {
    const hashAtStart = (page: import('@playwright/test').Page) =>
      page.evaluate(() => (window as any).__hashAtStart);

    test('starts at the data extent when the URL has no location', async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      await page.route(/\/workspaces\/1\/bbox/, route => route.fulfill({
        json: { min_lat: 47.6, min_lon: -122.34, max_lat: 47.62, max_lon: -122.32 }
      }));

      await page.goto('/workspace/1/edit?datatype=osw');

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      expect(await hashAtStart(page)).toMatch(/^#map=[\d.]+\/47\.61\d*\/-122\.33\d*$/);
      await expect(page).toHaveURL(/\/workspace\/1\/edit\?datatype=osw#map=/);
    });

    test('keeps the rest of the URL\'s hash when adding the location', async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      await page.route(/\/workspaces\/1\/bbox/, route => route.fulfill({
        json: { min_lat: 47.6, min_lon: -122.34, max_lat: 47.62, max_lon: -122.32 }
      }));

      await page.goto('/workspace/1/edit?datatype=osw#background=Bing');

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      expect(await hashAtStart(page)).toMatch(/^#map=.+&background=Bing$/);
    });

    test('keeps a location already in the URL', async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      let lookedUp = false;
      await page.route(/\/workspaces\/1\/bbox/, (route) => {
        lookedUp = true;
        return route.fulfill({ status: 204 });
      });

      await page.goto('/workspace/1/edit?datatype=osw#map=15/40/-70');

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      expect(await hashAtStart(page)).toBe('#map=15/40/-70');
      expect(lookedUp).toBe(false);
    });

    test('keeps the default location for an empty workspace', async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);

      await page.goto('/workspace/1/edit?datatype=osw');

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      expect(await hashAtStart(page)).toBe('');
    });

    test('still opens the editor when the extent lookup fails', async ({ page }) => {
      await seedAuthenticatedSession(page);
      await stubAllEditors(page);
      await page.route(/\/workspaces\/1\/bbox/, route => route.fulfill({ status: 500 }));

      await page.goto('/workspace/1/edit?datatype=osw');

      await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
      expect(await hashAtStart(page)).toBe('');
    });
  });

  // @test e2e: opening this page for a workspace the API answers 404 to (it doesn't exist, or it's in a project group the user isn't in) shows "Workspace not found" in place of the editor, without loading the editor's script
  test('shows "Workspace not found", and loads no editor, for a workspace the API answers 404 to', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    await page.route(/\/workspaces\/1(\/bbox)?$/, route =>
      route.fulfill({ status: 404, json: { detail: 'Workspace with id 1 not found' } })
    );
    const editorRequests: string[] = [];
    page.on('request', (request) => {
      if (/\/(rapid|rapid3|pathways)\//.test(new URL(request.url()).pathname)) {
        editorRequests.push(request.url());
      }
    });

    await page.goto('/workspace/1/edit?datatype=osw');

    await expect(page.getByRole('heading', { level: 1, name: 'Workspace not found' })).toBeVisible();
    await expect(page.getByRole('alert'))
      .toContainText('This workspace does not exist or you do not have permission to access it.');
    await expect(page.locator('.editorContainer')).toHaveCount(0);
    expect(editorRequests).toEqual([]);
  });

  // @test e2e: following a link to this page whose hash holds the editor's parameters (#map=…, #id=…), whether loading the page or within the app, logs no Vue Router warning: the hash isn't read as a page anchor
  test('logs no Vue Router warning for the editor\'s parameters in the hash', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    // e.g. [VUE_ROUTER_R0041] The selector "#map=…" is invalid. (Vue Router warns only in development.)
    const routerWarnings: string[] = [];
    page.on('console', (message) => {
      if (/vue.?router/i.test(message.text())) {
        routerWarnings.push(message.text());
      }
    });

    await page.goto('/workspace/1/edit?datatype=osw#map=15/40/-70');
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    // Within the app: another workspace's editor, an element on that page, then back.
    await followLink(page, '/workspace/2/edit?datatype=osw#map=16/41/-71&id=n5');
    await expect.poll(() => page.evaluate(() => (window as any).__fakeRapidContext.workspaceId)).toBe(2);
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();
    await followLink(page, '/workspace/2/edit?datatype=osw#id=n6');
    await expect(page).toHaveURL(/#id=n6$/);
    await page.goBack();
    await expect(page).toHaveURL(/#map=16\/41\/-71&id=n5$/);

    // A page anchor is still scrolled to, as Nuxt does; by then the router has
    // handled the links above.
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
      '<div style="height: 200vh"></div><p id="anchor">An anchor</p>'));
    await expect(page.locator('#anchor')).not.toBeInViewport();
    await followLink(page, '/workspace/2/edit?datatype=osw#anchor');
    await expect(page.locator('#anchor')).toBeInViewport();
    expect(routerWarnings).toEqual([]);
  });

  // @test e2e: validate that all the API calls used on this page match the Swagger spec
  test('all API calls conform to the OpenAPI spec', async ({ page }) => {
    await seedAuthenticatedSession(page);
    await stubAllEditors(page);
    const contract = recordContract(page);

    await page.goto('/workspace/1/edit?datatype=osw');
    await expect(page.locator('.editorContainer .fake-editor')).toBeVisible();

    expect(contract.violations()).toEqual([]);
  });
});
