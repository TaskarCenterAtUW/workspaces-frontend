import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { Polygon } from 'geojson';
import { resolveHttpErrorMessage } from '~/services/http';
import { ProjectWizardClient, ProjectWizardClientError } from '~/services/project-wizard';
import { createDefaultProjectWizardDraft } from '~/services/project-wizard-definitions';
import { buildProjectWizardCreatePayload } from '~/services/project-wizard-payload';
import { createProjectWizardTaskAoiSignature } from '~/services/project-wizard-tasks';
import { server } from '../../mocks/server';
import { TEST_API_BASE, USER_ID } from '../../mocks/fixtures';

import type { TdeiClient } from '~/services/tdei';
import type {
  ProjectWizardAreaFeature,
  ProjectWizardDraft,
  ProjectWizardGeneratedTaskFeatureCollection
} from '~/types/project-wizard';

const ACCESS_TOKEN = 'test-access-token';
const PROJECTS_URL = `${TEST_API_BASE}workspaces/7/tasking/projects`;

const square: Polygon = {
  type: 'Polygon',
  coordinates: [[[-122.3, 47.6], [-122.29, 47.6], [-122.29, 47.61], [-122.3, 47.61], [-122.3, 47.6]]]
};
const aoi: ProjectWizardAreaFeature = { type: 'Feature', geometry: square, properties: {} };

function makeClient(signal?: AbortSignal) {
  const sendProtectedRequest = vi.fn(
    async (send: (accessToken: string) => Promise<Response>) => await send(ACCESS_TOKEN)
  );
  const auth = { complete: true, accessToken: ACCESS_TOKEN };
  const tdeiClient = { sendProtectedRequest, auth } as unknown as TdeiClient;

  return { auth, client: new ProjectWizardClient(TEST_API_BASE, tdeiClient, signal), sendProtectedRequest };
}

function makeDraft(): ProjectWizardDraft {
  const draft = createDefaultProjectWizardDraft();

  draft.details.name = '  Main Street  ';
  draft.details.description = 'Sidewalks downtown';
  draft.area.aoi = aoi;
  draft.settings.instructions = '<p>Map the curb ramps.</p>';
  draft.settings.roleAssignments = [{
    displayName: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'validator',
    userId: USER_ID
  }];

  return draft;
}

/** A ProjectResponse as the API returns it, with the given overrides. */
function projectResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    workspace_id: 7,
    name: 'Main Street',
    instructions: '<p>Map the curb ramps.</p>',
    status: 'draft',
    review_required: false,
    lock_timeout_hours: 2,
    task_boundary_type: null,
    has_aoi: true,
    task_count: 0,
    created_by: USER_ID,
    created_by_name: 'Tester',
    created_at: '2026-11-19T12:00:00Z',
    updated_at: '2026-11-19T12:00:00Z',
    custom_imagery: null,
    description: 'Sidewalks downtown',
    ...overrides
  };
}

const generatedGrid = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: square, properties: { cellIndex: 0 } },
    { type: 'Feature', geometry: square, properties: { cellIndex: 1 } },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [[-122.3, 47.6], [-122.29, 47.6]] }, properties: {} }
  ]
};

const taskGrid: ProjectWizardGeneratedTaskFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: square, properties: { cellIndex: 0 } },
    { type: 'Feature', geometry: square, properties: { cellIndex: 1 } }
  ]
};

function savedTask(id: number, taskNumber: number) {
  return {
    id,
    task_number: taskNumber,
    status: 'to_map',
    geometry: square,
    area_sqkm: 0.45,
    lock: null,
    last_mapper: null,
    created_at: '2026-11-19T12:00:00Z',
    updated_at: `2026-11-19T12:0${taskNumber}:00Z`
  };
}

const saveResponse = {
  idempotency_key: 'grid-42-abc',
  project_id: 42,
  replayed: false,
  task_boundary_type: 'grid',
  task_count: 2,
  tasks: [savedTask(501, 1), savedTask(502, 2)]
};

describe('ProjectWizardClient', () => {
  it('sends every request with a Bearer token obtained through tdeiClient.sendProtectedRequest', async () => {
    const authorizations: (string | null)[] = [];
    const record = (request: Request) => authorizations.push(request.headers.get('Authorization'));

    server.use(
      http.get(`${PROJECTS_URL}/validate-name`, ({ request }) => {
        record(request);
        return HttpResponse.json({ exists: false });
      }),
      http.post(PROJECTS_URL, ({ request }) => {
        record(request);
        return HttpResponse.json(projectResponse(), { status: 201 });
      }),
      http.post(`${PROJECTS_URL}/42/tasks/grid`, ({ request }) => {
        record(request);
        return HttpResponse.json(generatedGrid);
      }),
      http.post(`${PROJECTS_URL}/42/tasks/save`, ({ request }) => {
        record(request);
        return HttpResponse.json(saveResponse);
      })
    );

    const { client, sendProtectedRequest } = makeClient();

    await client.checkProjectNameAvailability(7, 'Main Street');
    await client.createProject(7, makeDraft());
    await client.generateProjectTasks(7, '42', aoi, 0.45);
    await client.saveProjectTasks(7, '42', taskGrid);

    expect(authorizations).toEqual(Array(4).fill(`Bearer ${ACCESS_TOKEN}`));
    expect(sendProtectedRequest).toHaveBeenCalledTimes(4);
  });

  describe('checkProjectNameAvailability', () => {
    it('resolves "Enter at least 3 characters" for a trimmed name under 3 characters, without a request', async () => {
      const { client, sendProtectedRequest } = makeClient();

      await expect(client.checkProjectNameAvailability(7, '  ab  '))
        .resolves.toEqual({ available: false, message: 'Enter at least 3 characters' });
      expect(sendProtectedRequest).not.toHaveBeenCalled();
    });

    it('GETs validate-name with the trimmed name and reports whether it is taken', async () => {
      const requestedNames: (string | null)[] = [];
      let exists = true;

      server.use(
        http.get(`${PROJECTS_URL}/validate-name`, ({ request }) => {
          requestedNames.push(new URL(request.url).searchParams.get('name'));
          return HttpResponse.json({ exists });
        })
      );

      const { client } = makeClient();

      await expect(client.checkProjectNameAvailability(7, '  Main Street  '))
        .resolves.toEqual({ available: false, message: 'Project name already exists' });

      exists = false;

      await expect(client.checkProjectNameAvailability(7, 'Elm Street'))
        .resolves.toEqual({ available: true, message: 'Name available' });
      expect(requestedNames).toEqual(['Main Street', 'Elm Street']);
    });
  });

  describe('createProject', () => {
    function stubCreate(response: Record<string, unknown>) {
      const bodies: unknown[] = [];

      server.use(
        http.post(PROJECTS_URL, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json(response, { status: 201 });
        })
      );

      return bodies;
    }

    it('POSTs the create payload built from the draft and resolves the new id and status', async () => {
      const bodies = stubCreate(projectResponse());
      const draft = makeDraft();

      await expect(makeClient().client.createProject(7, draft))
        .resolves.toEqual({ projectId: '42', status: 'draft' });
      expect(bodies).toEqual([buildProjectWizardCreatePayload(draft)]);
    });

    it('resolves the status the API returns', async () => {
      stubCreate(projectResponse({ status: 'open' }));

      await expect(makeClient().client.createProject(7, makeDraft()))
        .resolves.toEqual({ projectId: '42', status: 'open' });
    });

    it('falls back to the draft status when the response has none', async () => {
      const { status: _status, ...withoutStatus } = projectResponse();

      stubCreate(withoutStatus);

      await expect(makeClient().client.createProject(7, makeDraft()))
        .resolves.toEqual({ projectId: '42', status: 'draft' });
    });

    it('rejects when the response has no id, reading neither projectId nor project_id', async () => {
      const { id: _id, ...withoutId } = projectResponse();
      const message = 'Project creation response did not include a project id.';

      stubCreate(withoutId);
      await expect(makeClient().client.createProject(7, makeDraft())).rejects.toThrow(message);

      stubCreate({ ...withoutId, projectId: 42, project_id: 42 });
      await expect(makeClient().client.createProject(7, makeDraft())).rejects.toThrow(message);
    });
  });

  describe('generateProjectTasks', () => {
    it('POSTs tasks/grid with the cell size of the normalized area and summarizes the grid', async () => {
      const requests: { method: string; url: URL }[] = [];

      server.use(
        http.post(`${PROJECTS_URL}/42/tasks/grid`, ({ request }) => {
          requests.push({ method: request.method, url: new URL(request.url) });
          return HttpResponse.json(generatedGrid);
        })
      );

      // 0.47 km² normalizes to 0.45 km², a 671 m cell.
      const summary = await makeClient().client.generateProjectTasks(7, '42', aoi, 0.47);

      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('POST');
      expect(requests[0]!.url.searchParams.get('cell_size_meters')).toBe('671');
      expect(summary).toEqual({
        aoiSignature: createProjectWizardTaskAoiSignature(aoi),
        approximateTaskAreaSquareKilometers: 0.45,
        generatedAt: expect.any(String),
        requestedTaskAreaSquareKilometers: 0.45,
        taskGrid: generatedGrid,
        totalTasks: 2
      });
      expect(new Date(summary.generatedAt).toISOString()).toBe(summary.generatedAt);
    });
  });

  describe('saveProjectTasks', () => {
    it('POSTs the grid to tasks/save and maps the saved tasks', async () => {
      const bodies: unknown[] = [];

      server.use(
        http.post(`${PROJECTS_URL}/42/tasks/save`, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json(saveResponse);
        })
      );

      const summary = await makeClient().client.saveProjectTasks(7, '42', taskGrid);

      expect(bodies).toEqual([{ source: 'grid', feature_collection: taskGrid }]);
      expect(summary).toEqual({
        idempotencyKey: 'grid-42-abc',
        replayed: false,
        savedAt: expect.any(String),
        source: 'grid',
        taskBoundaryType: 'grid',
        taskCount: 2,
        taskGrid: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: square,
              properties: { areaSqkm: 0.45, status: 'to_map', taskId: 501, taskNumber: 1, updatedAt: '2026-11-19T12:01:00Z' }
            },
            {
              type: 'Feature',
              geometry: square,
              properties: { areaSqkm: 0.45, status: 'to_map', taskId: 502, taskNumber: 2, updatedAt: '2026-11-19T12:02:00Z' }
            }
          ]
        }
      });
    });
  });

  describe('errors', () => {
    it('rejects a non-2xx response with ProjectWizardClientError carrying the Response', async () => {
      server.use(
        http.post(PROJECTS_URL, () => HttpResponse.json(
          { detail: 'A project with this name already exists.' },
          { status: 409, statusText: 'Conflict' }
        ))
      );

      const error = await makeClient().client.createProject(7, makeDraft()).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProjectWizardClientError);
      expect((error as ProjectWizardClientError).response.status).toBe(409);
      await expect(resolveHttpErrorMessage(error, 'Project could not be created.'))
        .resolves.toBe('A project with this name already exists.');
    });

    it('passes other errors through unchanged', async () => {
      const sessionExpired = new Error('The session expired and cannot be restored.');
      const tdeiClient = {
        sendProtectedRequest: vi.fn().mockRejectedValue(sessionExpired),
        auth: {}
      } as unknown as TdeiClient;
      const client = new ProjectWizardClient(TEST_API_BASE, tdeiClient);

      await expect(client.checkProjectNameAvailability(7, 'Main Street')).rejects.toBe(sessionExpired);
    });
  });

  describe('clone', () => {
    it('keeps the base URL and auth', async () => {
      server.use(http.get(`${PROJECTS_URL}/validate-name`, () => HttpResponse.json({ exists: false })));

      const { auth, client, sendProtectedRequest } = makeClient();
      const clone = client.clone(new AbortController().signal);

      expect(clone).toBeInstanceOf(ProjectWizardClient);
      expect(clone.auth).toBe(auth);
      await expect(clone.checkProjectNameAvailability(7, 'Main Street'))
        .resolves.toEqual({ available: true, message: 'Name available' });
      expect(sendProtectedRequest).toHaveBeenCalledTimes(1);
    });

    it('aborts requests with the new signal', async () => {
      server.use(http.get(`${PROJECTS_URL}/validate-name`, () => HttpResponse.json({ exists: false })));

      const { client } = makeClient();
      const controller = new AbortController();
      const clone = client.clone(controller.signal);

      controller.abort();

      await expect(clone.checkProjectNameAvailability(7, 'Main Street')).rejects.toThrow(/abort/i);
      await expect(client.checkProjectNameAvailability(7, 'Main Street'))
        .resolves.toEqual({ available: true, message: 'Name available' });
    });

    it('keeps the original signal when given none', async () => {
      const controller = new AbortController();
      const { client } = makeClient(controller.signal);

      controller.abort();

      await expect(client.clone().checkProjectNameAvailability(7, 'Main Street')).rejects.toThrow(/abort/i);
    });
  });
});
