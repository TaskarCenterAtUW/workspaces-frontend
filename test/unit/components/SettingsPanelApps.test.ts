// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { toast } from 'vue3-toastify';

import SettingsPanelApps from '~/components/settings/panel/Apps.vue';
import { aWorkspace, TEST_API_BASE, USER_ID } from '../../mocks/fixtures';
import { server } from '../../mocks/server';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';
import type { QuestSettingsType, Workspace } from '~/types/workspaces';

// Written to the @test outline in components/settings/panel/Apps.vue.

// The real WorkspacesClient, so MSW answers its requests and failures reach the
// panel as they do in the app. The TDEI stub passes a token straight through.
vi.mock('~/services/index', async () => {
  const { WorkspacesClient } = await import('~/services/workspaces');
  const { TEST_API_BASE } = await import('../../mocks/fixtures');
  const tdeiClient = {
    sendProtectedRequest: async (
      request: (accessToken: string) => Promise<Response>
    ) => await request('test-access-token'),
    auth: { complete: false, accessToken: '' }
  } as unknown as TdeiClient;

  return { workspacesClient: new WorkspacesClient(TEST_API_BASE, tdeiClient, {} as OsmApiClient) };
});

vi.mock('vue3-toastify', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warn: vi.fn() }
}));

const WORKSPACE_URL = `${TEST_API_BASE}workspaces/1`;
const QUEST_SETTINGS_URL = `${TEST_API_BASE}workspaces/1/quests/long/settings`;
const SCHEMA_URL = 'http://api.test/quest-schema.json';
const EXAMPLE_URL = 'http://api.test/quest-example.json';

const PUBLISH = 'Publish this workspace for external apps';
const RESOLVE = 'Resolve';
const OVERRIDE = 'Override';
const JSON_TYPE = 'Define quests in Workspaces';
const URL_TYPE = 'Load quest definitions from an external URL';
const JSON_FIELD = 'JSON Quest Definition';
const URL_FIELD = 'Quest Definition URL';
const NOTICE = 'Only workspace owners can change external app settings.';
const LOAD_FAILED = 'External app settings couldn\'t be loaded.';

// A small long-form quest schema. The real one has a "version" key, which the
// panel drops before compiling it.
const QUEST_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  version: '1.0.0',
  type: 'object',
  required: ['quests'],
  properties: {
    quests: { type: 'array' }
  }
};
const VALID_DEFINITION = '{"quests":[]}';
const REJECTED_DEFINITION = '{"quests":"none"}';

type ApiRequest = { request: string; body?: unknown };

interface ApiOptions {
  type?: QuestSettingsType;
  definition?: string | null;
  url?: string | null;
  load?: () => Response;
  questPatch?: () => Response | Promise<Response>;
  workspacePatch?: () => Response | Promise<Response>;
  schema?: () => Response;
}

function noContent() {
  return new HttpResponse(null, { status: 204 });
}

function serverError() {
  return new HttpResponse(null, { status: 500, statusText: 'Internal Server Error' });
}

// Serves the panel's requests, by default stored quest settings of type NONE,
// and records the requests in the order they arrive.
function serveApi(options: ApiOptions = {}): ApiRequest[] {
  const requests: ApiRequest[] = [];
  const settings = {
    workspace_id: 1,
    type: options.type ?? 'NONE',
    definition: options.definition ?? null,
    url: options.url ?? null,
    modified_at: '2026-01-15T12:00:00.000Z',
    modified_by: USER_ID,
    modified_by_name: 'Ada Lovelace'
  };

  server.use(
    http.get(QUEST_SETTINGS_URL, () => options.load ? options.load() : HttpResponse.json(settings)),
    http.patch(QUEST_SETTINGS_URL, async ({ request }) => {
      requests.push({ request: 'PATCH quest settings', body: await request.json() });
      return (options.questPatch ?? noContent)();
    }),
    http.patch(WORKSPACE_URL, async ({ request }) => {
      requests.push({ request: 'PATCH workspace', body: await request.json() });
      return (options.workspacePatch ?? noContent)();
    }),
    http.get(SCHEMA_URL, () => {
      requests.push({ request: 'GET schema' });
      return options.schema ? options.schema() : HttpResponse.json(QUEST_SCHEMA);
    })
  );

  return requests;
}

function patches(requests: ApiRequest[]): ApiRequest[] {
  return requests.filter(({ request }) => request.startsWith('PATCH'));
}

// The workspace the settings page provides: reactive, a lead's, published (1).
function aSharedWorkspace(overrides: Record<string, unknown> = {}): Workspace {
  return reactive({
    ...aWorkspace,
    role: 'lead',
    externalAppAccess: 1,
    overrideConflicts: false,
    ...overrides
  }) as unknown as Workspace;
}

enableAutoUnmount(afterEach);

async function mountPanel(workspace: Workspace = aSharedWorkspace()) {
  return await mountSuspended(SettingsPanelApps, {
    attachTo: document.body,
    global: { provide: { workspace } }
  });
}

type PanelWrapper = Awaited<ReturnType<typeof mountPanel>>;

// The control a label holds, found by the label's text.
function control(wrapper: PanelWrapper, labelText: string) {
  const label = wrapper.findAll('label').find(candidate => candidate.text().includes(labelText));
  return label?.find<HTMLInputElement>('input, textarea');
}

function element(wrapper: PanelWrapper, labelText: string): HTMLInputElement {
  return control(wrapper, labelText)!.element;
}

function hasControl(wrapper: PanelWrapper, labelText: string): boolean {
  return !!control(wrapper, labelText);
}

function saveButton(wrapper: PanelWrapper): HTMLButtonElement | undefined {
  const button = wrapper.find<HTMLButtonElement>('button[type="submit"]');
  return button.exists() ? button.element : undefined;
}

function fieldError(wrapper: PanelWrapper): string | undefined {
  const error = wrapper.find('.form-text.text-danger');
  return error.exists() ? error.text() : undefined;
}

async function setPublished(wrapper: PanelWrapper, on: boolean) {
  await control(wrapper, PUBLISH)!.setValue(on);
}

async function choose(wrapper: PanelWrapper, labelText: string) {
  await control(wrapper, labelText)!.setValue();
}

async function type(wrapper: PanelWrapper, labelText: string, text: string) {
  await control(wrapper, labelText)!.setValue(text);
}

async function submit(wrapper: PanelWrapper) {
  await wrapper.find('form').trigger('submit');
}

// Submits the form and waits until the save has finished.
async function save(wrapper: PanelWrapper) {
  await submit(wrapper);
  await vi.waitFor(() => expect(saveButton(wrapper)!.textContent!.trim()).toBe('Save'));
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('SettingsPanelApps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_LONG_FORM_QUEST_SCHEMA', SCHEMA_URL);
    vi.stubEnv('VITE_LONG_FORM_QUEST_EXAMPLE_URL', EXAMPLE_URL);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('on load', () => {
    it('selects "Define quests in Workspaces" and shows the definition for type JSON', async () => {
      serveApi({ type: 'JSON', definition: VALID_DEFINITION });
      const wrapper = await mountPanel();

      expect(element(wrapper, JSON_TYPE).checked).toBe(true);
      expect(element(wrapper, URL_TYPE).checked).toBe(false);
      expect(element(wrapper, JSON_FIELD).value).toBe(VALID_DEFINITION);
      expect(hasControl(wrapper, URL_FIELD)).toBe(false);
    });

    it('selects "Load quest definitions from an external URL" and shows the URL for type URL', async () => {
      serveApi({ type: 'URL', url: 'https://example.com/quests.json' });
      const wrapper = await mountPanel();

      expect(element(wrapper, URL_TYPE).checked).toBe(true);
      expect(element(wrapper, JSON_TYPE).checked).toBe(false);
      expect(element(wrapper, URL_FIELD).value).toBe('https://example.com/quests.json');
      expect(hasControl(wrapper, JSON_FIELD)).toBe(false);
    });

    it('selects neither quest type and shows no field for type NONE', async () => {
      serveApi({ type: 'NONE' });
      const wrapper = await mountPanel();

      expect(element(wrapper, JSON_TYPE).checked).toBe(false);
      expect(element(wrapper, URL_TYPE).checked).toBe(false);
      expect(hasControl(wrapper, JSON_FIELD)).toBe(false);
      expect(hasControl(wrapper, URL_FIELD)).toBe(false);
    });

    it.each([
      [true, OVERRIDE, RESOLVE],
      [false, RESOLVE, OVERRIDE],
      [undefined, RESOLVE, OVERRIDE]
    ])('with overrideConflicts %s, selects "%s"', async (overrideConflicts, selected, other) => {
      serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ overrideConflicts }));

      expect(element(wrapper, selected).checked).toBe(true);
      expect(element(wrapper, other).checked).toBe(false);
    });
  });

  describe('schema and example links', () => {
    it.each(['JSON', 'URL'] as const)('open in a new tab under the %s field', async (questType) => {
      serveApi({ type: questType, definition: VALID_DEFINITION, url: 'https://example.com/quests.json' });
      const wrapper = await mountPanel();

      const links = wrapper.findAll('a').map(link => [link.text(), link.attributes('href'), link.attributes('target')]);

      expect(links).toEqual([
        ['JSON Schema', SCHEMA_URL, '_blank'],
        ['example', EXAMPLE_URL, '_blank']
      ]);
    });

    // text() trims, so this reads textContent: a space inside a link is drawn
    // as part of it, underlined ("example .").
    it.each([
      ['JSON', 'Paste the JSON content directly or drag and drop a JSON file. See the JSON Schema for the required format and an example.'],
      ['URL', 'Enter the address of a quest definition JSON document. See the JSON Schema for the required format and an example.']
    ] as const)('read as a sentence under the %s field, with no space inside either link', async (questType, help) => {
      serveApi({ type: questType, definition: VALID_DEFINITION, url: 'https://example.com/quests.json' });
      const wrapper = await mountPanel();

      const links = wrapper.findAll('a').map(link => link.element);

      expect(links.map(link => link.textContent)).toEqual(['JSON Schema', 'example']);
      expect(links[0]!.parentElement!.textContent!.trim()).toBe(help);
    });
  });

  describe('Publish switch', () => {
    it.each([
      [0, false],
      [1, true],
      [2, true]
    ])('with externalAppAccess %s, is on: %s', async (externalAppAccess, on) => {
      serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess }));

      expect(element(wrapper, PUBLISH).checked).toBe(on);
    });

    it.each([0, 1, 2])('left alone, Save sends the stored value %s', async (externalAppAccess) => {
      const requests = serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess }));

      await save(wrapper);

      expect(requests.find(({ request }) => request === 'PATCH workspace')!.body)
        .toEqual({ externalAppAccess, overrideConflicts: false });
    });

    it('turned on, Save sends 1', async () => {
      const requests = serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess: 0 }));

      await setPublished(wrapper, true);
      await save(wrapper);

      expect(requests.find(({ request }) => request === 'PATCH workspace')!.body)
        .toEqual({ externalAppAccess: 1, overrideConflicts: false });
    });

    it.each([1, 2])('turned off from %s, Save sends 0', async (externalAppAccess) => {
      const requests = serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess }));

      await setPublished(wrapper, false);
      await save(wrapper);

      expect(requests.find(({ request }) => request === 'PATCH workspace')!.body)
        .toEqual({ externalAppAccess: 0, overrideConflicts: false });
    });
  });

  describe('roles', () => {
    it.each(['validator', 'contributor'])('a %s sees the notice, and every control and Save are disabled', async (role) => {
      serveApi({ type: 'JSON', definition: VALID_DEFINITION });
      const wrapper = await mountPanel(aSharedWorkspace({ role }));

      expect(wrapper.text()).toContain(NOTICE);
      for (const label of [PUBLISH, RESOLVE, OVERRIDE, JSON_TYPE, URL_TYPE, JSON_FIELD]) {
        expect(element(wrapper, label).disabled, label).toBe(true);
      }
      expect(saveButton(wrapper)!.disabled).toBe(true);
    });

    it('a lead sees no notice, and every control and Save are enabled', async () => {
      serveApi({ type: 'JSON', definition: VALID_DEFINITION });
      const wrapper = await mountPanel();

      expect(wrapper.text()).not.toContain(NOTICE);
      for (const label of [PUBLISH, RESOLVE, OVERRIDE, JSON_TYPE, URL_TYPE, JSON_FIELD]) {
        expect(element(wrapper, label).disabled, label).toBe(false);
      }
      expect(saveButton(wrapper)!.disabled).toBe(false);
    });
  });

  describe('for a lead with Publish off', () => {
    it('disables the radios and the quest field but not Save, until the switch is turned on', async () => {
      serveApi({ type: 'JSON', definition: VALID_DEFINITION });
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess: 0 }));

      for (const label of [RESOLVE, OVERRIDE, JSON_TYPE, URL_TYPE, JSON_FIELD]) {
        expect(element(wrapper, label).disabled, label).toBe(true);
      }
      expect(element(wrapper, PUBLISH).disabled).toBe(false);
      expect(saveButton(wrapper)!.disabled).toBe(false);

      await setPublished(wrapper, true);

      for (const label of [RESOLVE, OVERRIDE, JSON_TYPE, URL_TYPE, JSON_FIELD]) {
        expect(element(wrapper, label).disabled, label).toBe(false);
      }
    });
  });

  describe('saving with Publish on', () => {
    it('sends the quest settings, then Publish and conflict handling, then says "Changes saved."', async () => {
      const requests = serveApi({ type: 'JSON', definition: VALID_DEFINITION });
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess: 2 }));

      await choose(wrapper, OVERRIDE);
      await save(wrapper);

      expect(patches(requests)).toEqual([
        { request: 'PATCH quest settings', body: { type: 'JSON', definition: VALID_DEFINITION } },
        { request: 'PATCH workspace', body: { externalAppAccess: 2, overrideConflicts: true } }
      ]);
      expect(toast.success).toHaveBeenCalledWith('Changes saved.');
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('sends Resolve as overrideConflicts false', async () => {
      const requests = serveApi();
      const wrapper = await mountPanel(aSharedWorkspace({ overrideConflicts: true }));

      await choose(wrapper, RESOLVE);
      await save(wrapper);

      expect(patches(requests)[1]!.body).toEqual({ externalAppAccess: 1, overrideConflicts: false });
    });

    it('sends a definition typed after choosing "Define quests in Workspaces"', async () => {
      const requests = serveApi({ type: 'NONE' });
      const wrapper = await mountPanel();

      await choose(wrapper, JSON_TYPE);
      await type(wrapper, JSON_FIELD, VALID_DEFINITION);
      await save(wrapper);

      expect(patches(requests)[0]!.body).toEqual({ type: 'JSON', definition: VALID_DEFINITION });
      expect(element(wrapper, JSON_TYPE).checked).toBe(true);
    });

    it('checks a JSON definition against the schema, then sends it trimmed, with no url', async () => {
      const requests = serveApi({ type: 'JSON', definition: '{}', url: 'https://example.com/old.json' });
      const wrapper = await mountPanel();

      await type(wrapper, JSON_FIELD, `  ${VALID_DEFINITION}\n`);
      await save(wrapper);

      expect(requests.map(({ request }) => request)).toEqual(['GET schema', 'PATCH quest settings', 'PATCH workspace']);
      expect(requests[1]!.body).toEqual({ type: 'JSON', definition: VALID_DEFINITION });
      expect(requests[1]!.body).not.toHaveProperty('url');
    });
  });

  describe('a quest definition that can\'t be saved', () => {
    it('shows why a definition that isn\'t JSON can\'t be saved, and saves nothing', async () => {
      const requests = serveApi({ type: 'JSON', definition: '{not json' });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(fieldError(wrapper)).toMatch(/^Long form quest definition is not valid JSON: ./);
      expect(patches(requests)).toEqual([]);
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('shows why a definition that fails the schema can\'t be saved, and saves nothing', async () => {
      const requests = serveApi({ type: 'JSON', definition: REJECTED_DEFINITION });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(fieldError(wrapper)).toBe('Long form quest definition JSON is not valid: data/quests must be array');
      expect(patches(requests)).toEqual([]);
    });

    it('says the definition couldn\'t be checked when the schema can\'t be fetched, and saves nothing', async () => {
      const requests = serveApi({ type: 'JSON', definition: VALID_DEFINITION, schema: serverError });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(fieldError(wrapper)).toBe(
        'Failed to validate long form quest definition: Could not fetch long form quest definition schema: Internal Server Error'
      );
      expect(patches(requests)).toEqual([]);
    });

    it.each([
      ['quest type', (wrapper: PanelWrapper) => choose(wrapper, URL_TYPE)],
      ['definition', (wrapper: PanelWrapper) => type(wrapper, JSON_FIELD, VALID_DEFINITION)],
      ['switch', (wrapper: PanelWrapper) => setPublished(wrapper, false)]
    ])('clears the message when the %s changes', async (_change, change) => {
      serveApi({ type: 'JSON', definition: REJECTED_DEFINITION });
      const wrapper = await mountPanel();
      await save(wrapper);
      expect(fieldError(wrapper)).toBeDefined();

      await change(wrapper);

      expect(fieldError(wrapper)).toBeUndefined();
    });

    it('clears the message when the URL changes', async () => {
      serveApi({ type: 'URL', url: 'example.com' });
      const wrapper = await mountPanel();
      await save(wrapper);
      expect(fieldError(wrapper)).toBe('The URL is not valid.');

      await type(wrapper, URL_FIELD, 'https://example.com/quests.json');

      expect(fieldError(wrapper)).toBeUndefined();
    });
  });

  describe('a quest definition URL', () => {
    it('is saved normalized, with no definition, and the field then shows it', async () => {
      const requests = serveApi({ type: 'URL', url: 'https://example.com/old.json', definition: '{}' });
      const wrapper = await mountPanel();

      await type(wrapper, URL_FIELD, 'HTTPS://Example.com/quests.json');
      await save(wrapper);

      expect(patches(requests)[0]!.body).toEqual({ type: 'URL', url: 'https://example.com/quests.json' });
      expect(patches(requests)[0]!.body).not.toHaveProperty('definition');
      expect(element(wrapper, URL_FIELD).value).toBe('https://example.com/quests.json');
    });

    it.each(['example.com', 'ftp://host/q.json'])('"%s" shows "The URL is not valid." and nothing is saved', async (url) => {
      const requests = serveApi({ type: 'URL', url: 'https://example.com/quests.json' });
      const wrapper = await mountPanel();

      await type(wrapper, URL_FIELD, url);
      await save(wrapper);

      expect(fieldError(wrapper)).toBe('The URL is not valid.');
      expect(requests).toEqual([]);
    });
  });

  describe('an empty quest field', () => {
    it.each([
      ['JSON', JSON_FIELD],
      ['URL', URL_FIELD]
    ] as const)('saves type %s as NONE, then selects neither quest type and shows no field', async (questType, field) => {
      const requests = serveApi({ type: questType, definition: VALID_DEFINITION, url: 'https://example.com/quests.json' });
      const wrapper = await mountPanel();

      await type(wrapper, field, '');
      await save(wrapper);

      const body = patches(requests)[0]!.body as Record<string, unknown>;
      expect(body.type).toBe('NONE');
      expect(body.definition ?? '').toBe('');
      expect(body.url ?? '').toBe('');
      expect(element(wrapper, JSON_TYPE).checked).toBe(false);
      expect(element(wrapper, URL_TYPE).checked).toBe(false);
      expect(hasControl(wrapper, JSON_FIELD)).toBe(false);
      expect(hasControl(wrapper, URL_FIELD)).toBe(false);
    });
  });

  describe('saving with Publish off', () => {
    it.each([
      ['the stored definition fails the schema', {}],
      ['the schema can\'t be fetched', { schema: serverError }]
    ])('unpublishes without checking or sending the quest settings when %s', async (_case, options) => {
      const requests = serveApi({ type: 'JSON', definition: REJECTED_DEFINITION, ...options });
      const wrapper = await mountPanel(aSharedWorkspace({ overrideConflicts: true }));

      await setPublished(wrapper, false);
      await save(wrapper);

      expect(requests).toEqual([
        { request: 'PATCH workspace', body: { externalAppAccess: 0, overrideConflicts: true } }
      ]);
      expect(toast.success).toHaveBeenCalledWith('Changes saved.');
      expect(fieldError(wrapper)).toBeUndefined();
    });

    it('sends only Publish and conflict handling for a workspace that stays unpublished', async () => {
      const requests = serveApi({ type: 'URL', url: 'not a url' });
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess: 0, overrideConflicts: true }));

      await save(wrapper);

      expect(requests).toEqual([
        { request: 'PATCH workspace', body: { externalAppAccess: 0, overrideConflicts: true } }
      ]);
      expect(toast.success).toHaveBeenCalledWith('Changes saved.');
    });
  });

  describe('while saving', () => {
    it('reads "Saving…", disables the form, and sends nothing more when submitted again', async () => {
      const held = deferred();
      const requests = serveApi({
        type: 'JSON',
        definition: VALID_DEFINITION,
        questPatch: async () => {
          await held.promise;
          return noContent();
        }
      });
      const wrapper = await mountPanel();

      await submit(wrapper);
      await vi.waitFor(() => expect(patches(requests)).toHaveLength(1));

      expect(saveButton(wrapper)!.textContent!.trim()).toBe('Saving…');
      expect(saveButton(wrapper)!.getAttribute('aria-busy')).toBe('true');
      expect(saveButton(wrapper)!.disabled).toBe(true);
      for (const label of [PUBLISH, RESOLVE, OVERRIDE, JSON_TYPE, URL_TYPE, JSON_FIELD]) {
        expect(element(wrapper, label).disabled, label).toBe(true);
      }

      await submit(wrapper);
      held.resolve();
      await vi.waitFor(() => expect(saveButton(wrapper)!.textContent!.trim()).toBe('Save'));

      expect(patches(requests).map(({ request }) => request)).toEqual(['PATCH quest settings', 'PATCH workspace']);
      expect(saveButton(wrapper)!.getAttribute('aria-busy')).toBe('false');
      expect(element(wrapper, JSON_FIELD).disabled).toBe(false);
    });
  });

  describe('a failed save', () => {
    it('sends nothing else when the quest settings can\'t be saved, and says nothing was saved', async () => {
      const requests = serveApi({ type: 'JSON', definition: VALID_DEFINITION, questPatch: serverError });
      const wrapper = await mountPanel();
      await choose(wrapper, OVERRIDE);

      await save(wrapper);

      expect(patches(requests).map(({ request }) => request)).toEqual(['PATCH quest settings']);
      expect(toast.error).toHaveBeenCalledWith(
        `Nothing was saved: Workspaces request failed: Internal Server Error (${QUEST_SETTINGS_URL})`
      );
      expect(toast.success).not.toHaveBeenCalled();
      expect(element(wrapper, OVERRIDE).checked).toBe(true);
      expect(element(wrapper, JSON_FIELD).value).toBe(VALID_DEFINITION);
      expect(saveButton(wrapper)!.disabled).toBe(false);
    });

    it('says exactly what was saved when Publish and conflict handling fail after the quest settings', async () => {
      const requests = serveApi({ type: 'JSON', definition: VALID_DEFINITION, workspacePatch: serverError });
      const wrapper = await mountPanel(aSharedWorkspace({ externalAppAccess: 0 }));
      await setPublished(wrapper, true);
      await choose(wrapper, OVERRIDE);

      await save(wrapper);

      expect(patches(requests).map(({ request }) => request)).toEqual(['PATCH quest settings', 'PATCH workspace']);
      expect(toast.error).toHaveBeenCalledWith(
        `Quest definition saved, but Publish and conflict handling were not: Workspaces request failed: Internal Server Error (${WORKSPACE_URL}).`
      );
      expect(element(wrapper, PUBLISH).checked).toBe(true);
      expect(element(wrapper, OVERRIDE).checked).toBe(true);
      expect(saveButton(wrapper)!.disabled).toBe(false);
    });

    it('says nothing was saved when Publish is off and its save fails', async () => {
      serveApi({ workspacePatch: serverError });
      const wrapper = await mountPanel();
      await setPublished(wrapper, false);

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith(
        `Nothing was saved: Workspaces request failed: Internal Server Error (${WORKSPACE_URL})`
      );
      expect(element(wrapper, PUBLISH).checked).toBe(false);
      expect(element(wrapper, PUBLISH).disabled).toBe(false);
    });

    it('gives the server\'s reason when it rejects the quest definition', async () => {
      const requests = serveApi({
        type: 'JSON',
        definition: VALID_DEFINITION,
        questPatch: () => HttpResponse.json(
          { detail: 'The quest definition has no quests' },
          { status: 400, statusText: 'Bad Request' }
        )
      });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(patches(requests).map(({ request }) => request)).toEqual(['PATCH quest settings']);
      expect(toast.error).toHaveBeenCalledWith('Nothing was saved: The quest definition has no quests');
      expect(element(wrapper, JSON_FIELD).value).toBe(VALID_DEFINITION);
    });

    it('gives the server\'s reasons when Publish and conflict handling fail after the quest settings', async () => {
      serveApi({
        type: 'JSON',
        definition: VALID_DEFINITION,
        workspacePatch: () => HttpResponse.json({
          detail: [
            { loc: ['body', 'externalAppAccess'], msg: 'Input should be 0, 1 or 2', type: 'enum' },
            { loc: ['body', 'overrideConflicts'], msg: 'Input should be a valid boolean', type: 'bool_type' }
          ]
        }, { status: 422, statusText: 'Unprocessable Entity' })
      });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith(
        'Quest definition saved, but Publish and conflict handling were not: '
        + 'externalAppAccess: Input should be 0, 1 or 2; '
        + 'overrideConflicts: Input should be a valid boolean.'
      );
    });

    it('adds no second period after a reason that ends a sentence', async () => {
      serveApi({
        workspacePatch: () => HttpResponse.json(
          { detail: 'Only the workspace lead can change these settings.' },
          { status: 403, statusText: 'Forbidden' }
        )
      });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith(
        'Quest definition saved, but Publish and conflict handling were not: '
        + 'Only the workspace lead can change these settings.'
      );
    });

    it('adds no period after a reason cut short with "…"', async () => {
      const longReason = `Conflict handling can't change while ${'a quest is open, '.repeat(30)}`;
      serveApi({
        workspacePatch: () => HttpResponse.json({ detail: longReason }, { status: 409, statusText: 'Conflict' })
      });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(
        /^Quest definition saved, but Publish and conflict handling were not: Conflict handling can't change while a quest is open, .*[a-z]…$/
      ));
    });

    it('gives the error message, not the markup, when a proxy answers with an HTML error page', async () => {
      serveApi({
        type: 'JSON',
        definition: VALID_DEFINITION,
        questPatch: () => HttpResponse.html(
          '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
          { status: 502, statusText: 'Bad Gateway' }
        )
      });
      const wrapper = await mountPanel();

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith(
        `Nothing was saved: Workspaces request failed: Bad Gateway (${QUEST_SETTINGS_URL})`
      );
    });

    it('gives the server\'s reason when Publish is off and its save fails', async () => {
      serveApi({
        workspacePatch: () => HttpResponse.json(
          { message: 'Workspace is locked' },
          { status: 409, statusText: 'Conflict' }
        )
      });
      const wrapper = await mountPanel();
      await setPublished(wrapper, false);

      await save(wrapper);

      expect(toast.error).toHaveBeenCalledWith('Nothing was saved: Workspace is locked');
    });
  });

  describe('leaving the panel and coming back', () => {
    it('shows a Resolve/Override choice saved before leaving, and saves it again unchanged', async () => {
      const requests = serveApi();
      const workspace = aSharedWorkspace({ overrideConflicts: false });
      const first = await mountPanel(workspace);
      await choose(first, OVERRIDE);
      await save(first);
      first.unmount();

      const again = await mountPanel(workspace);
      expect(element(again, OVERRIDE).checked).toBe(true);
      await save(again);

      expect(patches(requests).filter(({ request }) => request === 'PATCH workspace').map(({ body }) => body)).toEqual([
        { externalAppAccess: 1, overrideConflicts: true },
        { externalAppAccess: 1, overrideConflicts: true }
      ]);
    });

    it('shows a Publish change saved before leaving', async () => {
      serveApi();
      const workspace = aSharedWorkspace({ externalAppAccess: 2 });
      const first = await mountPanel(workspace);
      await setPublished(first, false);
      await save(first);
      first.unmount();

      const again = await mountPanel(workspace);

      expect(element(again, PUBLISH).checked).toBe(false);
    });

    it('doesn\'t show a Publish change that was never saved', async () => {
      serveApi();
      const workspace = aSharedWorkspace({ externalAppAccess: 2 });
      const first = await mountPanel(workspace);
      await setPublished(first, false);
      first.unmount();

      const again = await mountPanel(workspace);

      expect(element(again, PUBLISH).checked).toBe(true);
    });

    it('doesn\'t show a Publish change that failed to save', async () => {
      serveApi({ workspacePatch: serverError });
      const workspace = aSharedWorkspace({ externalAppAccess: 0 });
      const first = await mountPanel(workspace);
      await setPublished(first, true);
      await save(first);
      first.unmount();

      const again = await mountPanel(workspace);

      expect(element(again, PUBLISH).checked).toBe(false);
    });
  });

  describe('settings that can\'t be loaded', () => {
    it('shows "External app settings couldn\'t be loaded." with "Try again" in place of the settings, and no Save', async () => {
      serveApi({ load: () => new HttpResponse(null, { status: 503, statusText: 'Service Unavailable' }) });
      const wrapper = await mountPanel();

      const alert = wrapper.find('[role="alert"]');
      expect(alert.text()).toContain(LOAD_FAILED);
      expect(alert.find('button').text()).toBe('Try again');
      expect(wrapper.find('h2').text()).toBe('External Apps');
      expect(hasControl(wrapper, PUBLISH)).toBe(false);
      expect(hasControl(wrapper, RESOLVE)).toBe(false);
      expect(saveButton(wrapper)).toBeUndefined();
      // The server gave no reason, so the notice stands alone.
      expect(alert.findAll('p').map(paragraph => paragraph.text())).toEqual([LOAD_FAILED]);
    });

    it('gives the server\'s reason under the notice', async () => {
      serveApi({
        load: () => HttpResponse.json(
          { detail: 'You are not a member of this workspace.' },
          { status: 403, statusText: 'Forbidden' }
        )
      });
      const wrapper = await mountPanel();

      const alert = wrapper.find('[role="alert"]');
      expect(alert.findAll('p').map(paragraph => paragraph.text())).toEqual([
        LOAD_FAILED,
        'You are not a member of this workspace.'
      ]);
      expect(alert.find('button').text()).toBe('Try again');
      expect(saveButton(wrapper)).toBeUndefined();
    });

    it('gives no reason under the notice for a proxy\'s HTML error page', async () => {
      serveApi({
        load: () => HttpResponse.html(
          '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1></body></html>',
          { status: 502, statusText: 'Bad Gateway' }
        )
      });
      const wrapper = await mountPanel();

      const alert = wrapper.find('[role="alert"]');
      expect(alert.findAll('p').map(paragraph => paragraph.text())).toEqual([LOAD_FAILED]);
      expect(alert.find('button').text()).toBe('Try again');
    });

    it('gives the error under the notice when the request gets no answer', async () => {
      serveApi({ load: () => HttpResponse.error() });
      const wrapper = await mountPanel();

      expect(wrapper.find('[role="alert"]').findAll('p').map(paragraph => paragraph.text())).toEqual([
        LOAD_FAILED,
        'Failed to fetch'
      ]);
    });

    it('loads and shows the settings on "Try again"', async () => {
      const settings = {
        workspace_id: 1,
        type: 'URL',
        definition: null,
        url: 'https://example.com/quests.json',
        modified_at: '2026-01-15T12:00:00.000Z',
        modified_by: USER_ID,
        modified_by_name: 'Ada Lovelace'
      };
      let available = false;
      serveApi({
        load: () => available
          ? HttpResponse.json(settings)
          : new HttpResponse(null, { status: 503, statusText: 'Service Unavailable' })
      });
      const wrapper = await mountPanel();
      expect(wrapper.text()).toContain(LOAD_FAILED);

      available = true;
      await wrapper.find('[role="alert"] button').trigger('click');

      await vi.waitFor(() => expect(hasControl(wrapper, URL_FIELD)).toBe(true));
      expect(element(wrapper, URL_FIELD).value).toBe('https://example.com/quests.json');
      expect(element(wrapper, URL_TYPE).checked).toBe(true);
      expect(saveButton(wrapper)!.disabled).toBe(false);
      expect(wrapper.text()).not.toContain(LOAD_FAILED);
    });
  });

  describe('dropping a file on "JSON Quest Definition"', () => {
    async function drop(wrapper: PanelWrapper, file: File) {
      await control(wrapper, JSON_FIELD)!.trigger('drop', { dataTransfer: { files: [file] } });
    }

    it.each([
      ['named .json', new File([VALID_DEFINITION], 'quests.json')],
      ['typed as JSON', new File([VALID_DEFINITION], 'quests', { type: 'application/json' })]
    ])('fills it with the JSON of a file %s, pretty-printed', async (_case, file) => {
      serveApi({ type: 'JSON', definition: '{}' });
      const wrapper = await mountPanel();

      await drop(wrapper, file);

      await vi.waitFor(() => expect(element(wrapper, JSON_FIELD).value).toBe('{\n  "quests": []\n}'));
      expect(toast.success).toHaveBeenCalledWith('JSON file loaded successfully.');
    });

    it('puts in a .json file that isn\'t valid JSON as is, with a warning', async () => {
      serveApi({ type: 'JSON', definition: '{}' });
      const wrapper = await mountPanel();

      await drop(wrapper, new File(['{oops'], 'quests.json'));

      await vi.waitFor(() => expect(element(wrapper, JSON_FIELD).value).toBe('{oops'));
      expect(toast.warn).toHaveBeenCalledWith('The selected file is not valid JSON.');
    });

    it('refuses any other file and leaves the text unchanged', async () => {
      serveApi({ type: 'JSON', definition: '{}' });
      const wrapper = await mountPanel();

      await drop(wrapper, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
      await nextTick();

      expect(toast.error).toHaveBeenCalledWith('Please drop a valid JSON file.');
      expect(element(wrapper, JSON_FIELD).value).toBe('{}');
    });
  });

  // The e2e test checks the highlight's style; here only its class.
  describe('dragging a file over "JSON Quest Definition"', () => {
    it('marks the field while the file is over it, until it leaves or is dropped', async () => {
      serveApi({ type: 'JSON', definition: '{}' });
      const wrapper = await mountPanel();
      const field = control(wrapper, JSON_FIELD)!;

      await field.trigger('dragover');
      expect(field.classes()).toContain('drag-over');

      await field.trigger('dragleave');
      expect(field.classes()).not.toContain('drag-over');

      await field.trigger('dragover');
      await field.trigger('drop');
      expect(field.classes()).not.toContain('drag-over');
    });
  });
});
