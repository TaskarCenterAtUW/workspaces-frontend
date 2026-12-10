// The deployed Rapid 3 build. On an OSW workspace (where it is the default
// editor): it loads the workspace's data through our sign-in, and Rapid's own
// checks run on it without throwing. On a GTFS Pathways workspace: what our
// code (services/rapid3*.ts, util/rapid-background.ts) relies on in Rapid is
// still there, and the pathways tools built on it still work. Several of our
// hooks quietly do nothing when Rapid changes underneath them, so each check
// here looks for the hook's effect rather than for an error.
import { BACKGROUND_PATHS, closeEditor, expect, missingPaths, openEditor, rapidNamesUsedIn, SIDEWALK, STATION, test, waitForEditor } from './harness';
import type { Page } from '@playwright/test';

const SOURCES = ['services/rapid3.ts', 'services/rapid3-levels.ts', 'services/rapid3-tag-labels.ts',
  'services/rapid3-validation.ts', 'util/rapid-background.ts'];

// Rapid's members that our code reads or calls, from the editor's context. A
// path with "|" needs only one of its alternatives.
const CONTEXT_PATHS = [
  // Loading the workspace and signing its requests (services/rapid3.ts)
  'services.osm._apiroot', 'services.osm._connectionID', 'services.osm._oauth',
  'systems.network.fetchEnvelope', 'systems.editor.merge',
  // Wording, imagery and styles (services/rapid3.ts)
  'systems.l10n._store', 'systems.l10n.localeCode', 'systems.l10n.prependListener',
  'systems.imagery.merge', 'systems.imagery._overlayLayers',
  'systems.settings.get', 'systems.settings.set', 'systems.styles.merge', 'systems.schema.merge',
  // A project task's unsaved edits, uploads, hashtags and imagery (services/rapid3.ts)
  'systems.editor.changes', 'systems.uploader.on', 'systems.uploader.clearDraft', 'systems.uploader.hashtags',
  'systems.imagery.setSourceByID',
  // The level tools (services/rapid3-levels.ts)
  'systems.editor.staging.graph', 'systems.editor.perform', 'systems.editor.commit',
  'systems.editor.commitAppend', 'systems.editor.on',
  'systems.editor.getUndoAnnotation|systems.editor.getUndoEdit', // before 3.0.0-pre.5 | from it
  'systems.editor.restoreSessionAsync', 'systems.editor.dismissRestore',
  'systems.filters.isHidden', 'systems.filters.filterScene', 'systems.filters.emit', 'systems.filters._forceVisible',
  'systems.gfx.on', 'systems.gfx.deferredRedraw', 'systems.gfx.immediateRedraw', 'systems.gfx.origin',
  'systems.gfx.scene.groups', 'systems.gfx.scene.layers',
  'systems.map.extent', 'systems.map.fitEntitiesEase', 'selectedIDs', 'enter',
  // The GTFS validators (services/rapid3-validation.ts)
  'systems.validator._validators', 'systems.validator._head', 'systems.validator._base',
  'systems.validator.getValidatorIDs', 'systems.validator.isValidatorEnabled',
  'systems.validator.on', 'systems.validator.emit', 'systems.ui.Overmap.MapPanes.Issues.sections',
  // GTFS values in the tag editor (services/rapid3-tag-labels.ts)
  'services.taginfo.values'
];

// Rapid members that our code reads from Rapid's classes.
const RAPID_PATHS = [
  'sdk.projWgs84ToWorld', 'services.available', 'PixiFeaturePoint.prototype',
  'UiCombobox.prototype._render', 'UiFieldCombo.prototype._setTaginfoValues',
  'UiSectionRawTagEditor.prototype.renderDisclosureContent', 'UiSuccess.prototype'
];

// Our validators, by id (services/rapid3-validation.ts), and Rapid's
// close_nodes, which ours wraps.
const VALIDATOR_IDS = ['gtfs_references', 'gtfs_required_fields', 'gtfs_incomplete', 'gtfs_connectivity', 'gtfs_levels', 'close_nodes'];

// The station's own entities (not the outlines' corner nodes), for the views.
const STATION_IDS = ['n1', 'n2', 'n3', 'n4', 'n5', 'w101', 'w102', 'w201', 'w202'];

/**
 * The station's entities that the map draws, each with the opacity of its
 * point (1 for a way), as Rapid's OSM layer holds them.
 */
function drawn(page: Page): Promise<Record<string, number>> {
  return page.evaluate((ids) => {
    const scene = (window as any).rapidContext.systems.gfx.scene;
    const shown: Record<string, number> = {};
    for (const feature of scene.layers.get('osm').features.values()) {
      const id = feature.data?.id;
      if (!ids.includes(id) || feature.visible === false || feature.container?.visible === false) continue;
      const opacity = Math.round((feature.style?.marker?.opacity ?? 1) * 100) / 100;
      shown[id] = Math.min(shown[id] ?? 1, opacity);
    }
    return shown;
  }, STATION_IDS);
}

const ALL_SHOWN = Object.fromEntries(STATION_IDS.map(id => [id, 1]));

test('Rapid 3 opens an OSW workspace', async ({ page, editorEnv }) => {
  const soft = expect.configure({ soft: true });
  const session = await openEditor(page, { editor: 'rapid3', env: editorEnv, datatype: 'osw', elements: SIDEWALK });

  await test.step('the editor starts and loads the workspace', async () => {
    await waitForEditor(page);
    await page.waitForFunction(() => (window as any).rapidContext?.systems?.editor?.staging?.graph?.hasEntity?.('w301'),
      null, { timeout: 60_000 });
  });

  await test.step('requests for workspace data carry the workspace and the sign-in', async () => {
    expect(session.mapRequests.length).toBeGreaterThan(0);
    const headers = await session.mapRequests[0]!.allHeaders();
    soft(headers['x-workspace']).toBe('1');
    soft(headers['authorization']).toBe('Bearer fake-access-token');
  });

  await test.step('Rapid still has what picks the background imagery', async () => {
    soft(await missingPaths(page, 'context', BACKGROUND_PATHS)).toEqual([]);
  });

  await test.step('nothing threw, Rapid\'s checks of the loaded data included', async () => {
    // Rapid validates what it loads (its validator's _base, which it starts
    // using then), and only logs a validator that throws.
    await page.waitForFunction(() => {
      const base = (window as any).rapidContext.systems.validator._base;
      return !!base?.graph && !base.queuePromise && !base.queue?.length;
    }, null, { timeout: 30_000 });
    soft(session.errors).toEqual([]);
  });

  await closeEditor(page, session);
});

test('Rapid 3 runs our pathways tools', async ({ page, editorEnv }) => {
  const soft = expect.configure({ soft: true });
  const session = await openEditor(page, { editor: 'rapid3', env: editorEnv, datatype: 'pathways', elements: STATION });

  await test.step('the editor starts and loads the workspace', async () => {
    await waitForEditor(page);
    await page.waitForFunction(() => (window as any).rapidContext?.systems?.editor?.staging?.graph?.hasEntity?.('w102'),
      null, { timeout: 60_000 });
    await expect(page.locator('.level-panel')).toContainText('Concourse', { timeout: 60_000 });
    await page.getByText('Edit now').click({ timeout: 5_000 }).catch(() => {}); // Rapid's welcome, when it shows
  });

  await test.step('the whole workspace loads, beyond the view', async () => {
    // services/rapid3.ts loads it all, for the Stations panel and the GTFS checks.
    await soft.poll(() => page.evaluate(() => !!(window as any).rapidContext.systems.editor.staging.graph.hasEntity('n6')),
      { timeout: 30_000 }).toBe(true);
  });

  await test.step('requests for workspace data carry the workspace and the sign-in', async () => {
    expect(session.mapRequests.length).toBeGreaterThan(0);
    const headers = await session.mapRequests[0]!.allHeaders();
    soft(headers['x-workspace']).toBe('1');
    soft(headers['authorization']).toBe('Bearer fake-access-token');
  });

  await test.step('Rapid still has everything our code uses', async () => {
    const names = rapidNamesUsedIn(SOURCES);
    soft(await missingPaths(page, 'Rapid', names), 'Rapid.* names our code uses').toEqual([]);
    soft(await missingPaths(page, 'Rapid', RAPID_PATHS), 'members of Rapid\'s classes').toEqual([]);
    soft(await missingPaths(page, 'context', CONTEXT_PATHS), 'members of the editor\'s context').toEqual([]);
    soft(await missingPaths(page, 'context', BACKGROUND_PATHS), 'what picks the background imagery').toEqual([]);
  });

  await test.step('each of our hooks into Rapid is installed', async () => {
    const hooks = await page.evaluate((validatorIds) => {
      const Rapid = (window as any).Rapid;
      const context = (window as any).rapidContext;
      const validators = context.systems.validator._validators;
      return {
        farEndFading: !!Rapid.PixiFeaturePoint?.prototype?.__gtfsFarEndFading,
        singleChoiceDropdowns: !!Rapid.UiCombobox?.prototype?.__gtfsSingleChoice,
        comboDescriptions: !!Rapid.UiFieldCombo?.prototype?.__gtfsComboDescriptions,
        tagValueSuggestions: !!context.services.taginfo?.__gtfsValueSuggestions,
        workspaceRevalidation: !!context.systems.validator.__gtfsWorkspaceRevalidation,
        validators: validatorIds.filter((id: string) => !validators?.has?.(id))
      };
    }, VALIDATOR_IDS);
    soft(hooks).toEqual({
      farEndFading: true,
      singleChoiceDropdowns: true,
      comboDescriptions: true,
      tagValueSuggestions: true,
      workspaceRevalidation: true,
      validators: [] // the ones missing
    });
  });

  await test.step('showing a level hides the others and fades the far ends of its pathways', async () => {
    const level = (name: string) => page.locator('.level-panel [role=radio]', { hasText: name });
    await soft.poll(() => drawn(page), { message: 'everything', timeout: 30_000 }).toEqual(ALL_SHOWN);

    await level('Concourse').click();
    await soft.poll(() => drawn(page), { message: 'Concourse (L-1)', timeout: 30_000 })
      .toEqual({ n1: 1, n2: 0.35, n3: 1, w102: 1, w201: 1 });

    await level('Street').click();
    await soft.poll(() => drawn(page), { message: 'Street (L0)', timeout: 30_000 })
      .toEqual({ n1: 1, n2: 1, n3: 0.35, n4: 1, w101: 1, w201: 1, w202: 1 });

    await level('Street').click(); // again: everything
    await soft.poll(() => drawn(page), { message: 'everything again', timeout: 30_000 }).toEqual(ALL_SHOWN);
  });

  await test.step('selecting a station highlights it', async () => {
    await page.locator('.level-station-link').first().click();
    await soft.poll(() => page.evaluate(() => {
      const group = (window as any).rapidContext.systems.gfx.scene.groups.get('debug-under');
      return (group?.children ?? []).filter((c: any) => c.visible).map((c: any) => c.label).sort();
    }), { timeout: 15_000 }).toEqual(['gtfs-station-highlight', 'gtfs-station-highlight-labels']);
    await page.keyboard.press('Escape');
  });

  await test.step('the inspector shows a stop with our preset and value labels', async () => {
    await page.locator('.level-panel .level-row', { hasText: 'Street' }).locator('.level-expand').click();
    await page.locator('.level-panel').getByText('Platform A').first().click();
    const inspector = page.locator('.inspector-wrap');
    await soft(inspector.locator('.preset-list-button .label-inner').first()).toHaveText('Platform');
    await soft(inspector.locator('.tag-row .gtfs-value-label')).toHaveText(['Stop / Platform']); // location_type=0
    await page.keyboard.press('Escape');
  });

  await test.step('the GTFS validators report problems', async () => {
    await soft.poll(() => page.evaluate(() => {
      const validator = (window as any).rapidContext.systems.validator;
      return validator.getIssues({ what: 'all', where: 'all', includeIgnored: true })
        .map((issue: any) => `${issue.type}/${issue.subtype} ${issue.entityIds.join(',')}`);
    }), { timeout: 30_000 }).toContain('gtfs_connectivity/dead_end n3');
  });

  await test.step('a level with stops but no outline gets one, as an undoable edit', async () => {
    // services/rapid3.ts outlines them once the whole workspace has loaded.
    await soft.poll(() => page.evaluate(() => {
      const editor = (window as any).rapidContext.systems.editor;
      const graph = editor.staging.graph;
      const local: Map<string, any> = graph.localEntities?.() ?? graph.local?.entities; // 3.0.0-pre.4 renamed it
      const outlines = [...local.values()]
        .filter((entity: any) => entity?.type === 'way' && entity.tags.level_id === 'L1')
        .map((entity: any) => entity.tags);
      const label = editor.getUndoAnnotation?.() ?? editor.getUndoEdit?.()?.label;
      return { outlines, label };
    }), { timeout: 15_000 }).toEqual({
      outlines: [expect.objectContaining({ area: 'yes', level_id: 'L1' })],
      label: 'Outlined level L1'
    });
  });

  await test.step('a stop moved to another level refits the outlines, in the same undo step', async () => {
    // services/rapid3-levels.ts appends the refit to the user's edit, keeping its undo label.
    const corner = () => page.evaluate(() => {
      const graph = (window as any).rapidContext.systems.editor.staging.graph;
      return graph.childNodes(graph.entity('w102'))[0].loc.join(','); // Concourse's outline
    });
    const before = await corner();
    await page.evaluate(() => {
      const { Rapid, rapidContext } = window as any;
      const editor = rapidContext.systems.editor;
      const entrance = editor.staging.graph.entity('n4');
      editor.perform(Rapid.actionChangeTags('n4', { ...entrance.tags, level_id: 'L-1' }));
      editor.commit({ annotation: 'Moved the entrance down' });
    });
    await soft.poll(corner, { message: 'Concourse (L-1) refit', timeout: 15_000 }).not.toBe(before);
    soft(await page.evaluate(() => {
      const editor = (window as any).rapidContext.systems.editor;
      return editor.getUndoAnnotation?.() ?? editor.getUndoEdit?.()?.label;
    })).toBe('Moved the entrance down');
  });

  await test.step('nothing threw', async () => {
    soft(session.errors).toEqual([]);
  });

  await closeEditor(page, session);
});
