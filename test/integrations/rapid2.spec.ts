// The deployed Rapid 2 build, on an OSW workspace: what our code
// (services/rapid.ts, util/rapid-background.ts) relies on in Rapid is still
// there, and the editor loads the workspace's data through our sign-in.
import { BACKGROUND_PATHS, closeEditor, expect, missingPaths, openEditor, rapidNamesUsedIn, SIDEWALK, test, waitForEditor } from './harness';

// Rapid's members that services/rapid.ts reads or calls, from the editor's
// context. A path with "|" needs only one of its alternatives.
const CONTEXT_PATHS = [
  'initAsync', 'resetAsync', 'embed', 'services.osm._oauth.fetch',
  'systems.urlhash.initialHashParams|initialHashParams',
  'systems.imagery._imageryIndex.sources', 'systems.imagery.setSourceByID',
  'systems.editor.on', 'systems.editor.changes', 'systems.uploader.on'
];

test('Rapid 2 opens an OSW workspace', async ({ page, editorEnv }) => {
  const soft = expect.configure({ soft: true });
  const session = await openEditor(page, { editor: 'rapid2', env: editorEnv, datatype: 'osw', elements: SIDEWALK });

  await test.step('the editor starts and loads the workspace', async () => {
    await waitForEditor(page);
    await page.waitForFunction(() => {
      const context = (window as any).rapidContext;
      const editor = context?.systems?.editor;
      const graph = editor?.staging?.graph ?? editor?.current?.graph ?? context?.graph?.();
      return graph?.hasEntity?.('w301');
    }, null, { timeout: 60_000 });
  });

  await test.step('requests for workspace data carry the workspace and the sign-in', async () => {
    expect(session.mapRequests.length).toBeGreaterThan(0);
    const headers = await session.mapRequests[0]!.allHeaders();
    soft(headers['x-workspace']).toBe('1');
    soft(headers['authorization']).toBe('Bearer fake-access-token');
  });

  await test.step('Rapid still has everything our code uses', async () => {
    const names = rapidNamesUsedIn(['services/rapid.ts', 'util/rapid-background.ts']);
    soft(await missingPaths(page, 'Rapid', names), 'Rapid.* names our code uses').toEqual([]);
    soft(await missingPaths(page, 'context', CONTEXT_PATHS), 'members of the editor\'s context').toEqual([]);
    soft(await missingPaths(page, 'context', BACKGROUND_PATHS), 'what picks the background imagery').toEqual([]);
  });

  await test.step('nothing threw', async () => {
    soft(session.errors).toEqual([]);
  });

  await closeEditor(page, session);
});
