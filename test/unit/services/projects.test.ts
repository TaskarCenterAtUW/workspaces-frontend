import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProjectsClient, WorkspaceProjectsClientError } from '~/services/projects';
import { server } from '../../mocks/server';
import { TEST_API_BASE, USER_ID } from '../../mocks/fixtures';

import type { TdeiClient } from '~/services/tdei';
import type {
  WorkspaceProjectApiItem,
  WorkspaceProjectDetailApiItem,
  WorkspaceProjectSort,
  WorkspaceProjectTaskApiItem,
  WorkspaceProjectUpdatePayload
} from '~/types/projects';

const tdeiClient = {
  sendProtectedRequest: async (
    request: (accessToken: string) => Promise<Response>
  ) => await request('test-access-token'),
  auth: { complete: false, accessToken: '' },
} as unknown as TdeiClient;

function makeClient() {
  return new WorkspaceProjectsClient(TEST_API_BASE, tdeiClient);
}

function makeTask(taskNumber: number): WorkspaceProjectTaskApiItem {
  return {
    id: 13_563 + taskNumber,
    task_number: taskNumber,
    status: 'to_map',
    geometry: {
      type: 'Polygon',
      coordinates: [],
    },
    area_sqkm: 0.001,
    lock: null,
    last_mapper: null,
    created_at: '2026-07-23T09:07:38.988772Z',
    updated_at: '2026-07-23T09:07:38.989055Z',
  };
}

describe('WorkspaceProjectsClient.getWorkspaceProjectTasks', () => {
  it('uses the maximum supported API page size', async () => {
    const allTasks = Array.from({ length: 450 }, (_, index) => makeTask(index + 1));
    let requestedPage = '';
    let requestedPageSize = '';

    server.use(
      http.get(`${TEST_API_BASE}workspaces/1763/tasking/projects/39/tasks`, ({ request }) => {
        const url = new URL(request.url);

        requestedPage = url.searchParams.get('page') ?? '';
        requestedPageSize = url.searchParams.get('page_size') ?? '';

        return HttpResponse.json({
          tasks: allTasks,
          pagination: {
            page: 1,
            page_size: 1000,
            total: allTasks.length,
          },
        });
      }),
    );

    const tasks = await makeClient().getWorkspaceProjectTasks(1763, 39);

    expect(requestedPage).toBe('1');
    expect(requestedPageSize).toBe('1000');
    expect(tasks).toHaveLength(450);
    expect(tasks[0]).toMatchObject({ id: '13564', label: 'Task #1', taskNumber: 1 });
    expect(tasks[449]).toMatchObject({ id: '14013', label: 'Task #450', taskNumber: 450 });
  });

  it('fetches and combines every API page when a project has more than 1000 tasks', async () => {
    const allTasks = Array.from({ length: 1250 }, (_, index) => makeTask(index + 1));
    const requestedPages: string[] = [];

    server.use(
      http.get(`${TEST_API_BASE}workspaces/1763/tasking/projects/39/tasks`, ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get('page'));
        const pageSize = Number(url.searchParams.get('page_size'));
        const pageStart = (page - 1) * pageSize;

        requestedPages.push(url.searchParams.get('page') ?? '');

        return HttpResponse.json({
          tasks: allTasks.slice(pageStart, pageStart + pageSize),
          pagination: {
            page,
            page_size: pageSize,
            total: allTasks.length,
          },
        });
      }),
    );

    const tasks = await makeClient().getWorkspaceProjectTasks(1763, 39);

    expect(requestedPages).toEqual(['1', '2']);
    expect(tasks).toHaveLength(1250);
    expect(tasks[0]?.taskNumber).toBe(1);
    expect(tasks[1249]?.taskNumber).toBe(1250);
  });
});

describe('WorkspaceProjectsClient.getWorkspaceProjectTaskDetail', () => {
  it('normalizes task feedback returned by the detail endpoint', async () => {
    server.use(
      http.get(
        `${TEST_API_BASE}workspaces/1764/tasking/projects/46/tasks/9`,
        () => HttpResponse.json({
          ...makeTask(9),
          feedback: [{
            reason_category: 'incomplete_mapping',
            notes: 'Complete the missing crossings.',
            created_at: '2026-08-06T10:45:34.533Z',
            created_by_user_id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
            created_by_user_name: 'Ada Lovelace',
          }],
        }),
      ),
    );

    const task = await makeClient().getWorkspaceProjectTaskDetail(1764, 46, 9);

    expect(task.feedback).toEqual([{
      reasonCategory: 'incomplete_mapping',
      notes: 'Complete the missing crossings.',
      createdAt: new Date('2026-08-06T10:45:34.533Z'),
      createdByUserId: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
      createdByUserName: 'Ada Lovelace',
    }]);
  });
});

const TASKING_URL = `${TEST_API_BASE}workspaces/1764/tasking/`;

interface RecordedRequest {
  authorization: string | null;
  body: unknown;
  method: string;
  path: string;
  search: URLSearchParams;
}

/** Answer every tasking request for workspace 1764 with `respond`, recording what was asked. */
function recordRequests(respond: (request: RecordedRequest) => Response | Promise<Response>) {
  const requests: RecordedRequest[] = [];

  server.use(
    http.all(`${TASKING_URL}*`, async ({ request }) => {
      const url = new URL(request.url);
      const text = await request.text();
      const recorded = {
        authorization: request.headers.get('Authorization'),
        body: text ? JSON.parse(text) as unknown : undefined,
        method: request.method,
        path: url.pathname.replace('/workspaces/1764/tasking/', ''),
        search: url.searchParams
      };

      requests.push(recorded);
      return await respond(recorded);
    })
  );

  return requests;
}

function makeProject(overrides: Partial<WorkspaceProjectApiItem> = {}): WorkspaceProjectApiItem {
  return {
    id: 46,
    name: 'Downtown sidewalks',
    status: 'open',
    task_count: 12,
    percent_completed: 25,
    created_by: USER_ID,
    created_by_name: 'Ada Lovelace',
    created_at: '2026-07-01T10:00:00Z',
    updated_at: '2026-07-02T11:30:00Z',
    description: 'Map every curb ramp.',
    ...overrides
  };
}

function makeProjectDetail(overrides: Partial<WorkspaceProjectDetailApiItem> = {}): WorkspaceProjectDetailApiItem {
  return {
    id: 46,
    workspace_id: 1764,
    name: 'Downtown sidewalks',
    instructions: '<p>Map every curb ramp.</p>',
    status: 'draft',
    review_required: true,
    lock_timeout_hours: 4,
    task_boundary_type: 'grid',
    has_aoi: true,
    task_count: 12,
    percent_completed: 25,
    created_by: USER_ID,
    created_by_name: 'Ada Lovelace',
    created_at: '2026-07-01T10:00:00Z',
    updated_at: '2026-07-02T11:30:00Z',
    description: 'Downtown',
    custom_imagery: {
      attribution: { required: false, text: 'Aerial', url: 'https://tiles.test/' },
      description: 'Aerial imagery',
      extent: { max_zoom: 20, polygon: [] },
      icon: '',
      id: 'aerial',
      name: 'Aerial',
      type: 'tms',
      url: 'https://tiles.test/{z}/{x}/{y}.png'
    },
    ...overrides
  };
}

function formatTaskDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WorkspaceProjectsClient requests', () => {
  it('sends a Bearer token with every request', async () => {
    const requests = recordRequests(() => HttpResponse.json(makeProjectDetail()));

    await makeClient().getWorkspaceProjectDetail(1764, 46);
    await makeClient().closeWorkspaceProject(1764, 46);

    expect(requests.map(request => request.authorization)).toEqual(['Bearer test-access-token', 'Bearer test-access-token']);
  });

  it('rejects a non-2xx response with WorkspaceProjectsClientError carrying the Response', async () => {
    recordRequests(() => HttpResponse.json({ detail: 'Boom' }, { status: 500 }));

    const error = await makeClient().getWorkspaceProjectDetail(1764, 46).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorkspaceProjectsClientError);
    expect((error as WorkspaceProjectsClientError).response.status).toBe(500);
  });
});

describe('WorkspaceProjectsClient sorting and paging', () => {
  it('maps each sort to its order', () => {
    const client = makeClient();

    expect(client.getSortQuery('latest')).toEqual({ orderBy: 'created_at', orderByType: 'DESC' });
    expect(client.getSortQuery('unknown' as WorkspaceProjectSort)).toEqual({ orderBy: 'created_at', orderByType: 'DESC' });
    expect(client.getSortQuery('oldest')).toEqual({ orderBy: 'created_at', orderByType: 'ASC' });
    expect(client.getSortQuery('name_asc')).toEqual({ orderBy: 'name', orderByType: 'ASC' });
    expect(client.getSortQuery('name_desc')).toEqual({ orderBy: 'name', orderByType: 'DESC' });
  });

  it('uses pages of 10', () => {
    expect(makeClient().getPageSize()).toBe(10);
  });
});

describe('WorkspaceProjectsClient.getWorkspaceProjects', () => {
  const emptyPage = { results: [], pagination: { page: 2, page_size: 10, total: 0 } };

  it('GETs tasking/projects with the paging and order, adding status and text_search only when set', async () => {
    const requests = recordRequests(() => HttpResponse.json(emptyPage));
    const client = makeClient();
    const query = { page: 2, pageSize: 10, orderBy: 'name', orderByType: 'ASC' } as const;

    await client.getWorkspaceProjects(1764, query);
    await client.getWorkspaceProjects(1764, { ...query, status: 'open', textSearch: 'curb' });

    expect(requests.map(request => request.path)).toEqual(['projects', 'projects']);
    expect(Object.fromEntries(requests[0]!.search)).toEqual({
      page: '2', page_size: '10', order_by: 'name', order_by_type: 'ASC'
    });
    expect(Object.fromEntries(requests[1]!.search)).toEqual({
      page: '2', page_size: '10', order_by: 'name', order_by_type: 'ASC', status: 'open', text_search: 'curb'
    });
  });

  it('normalizes the projects and their pagination', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    recordRequests(() => HttpResponse.json({
      results: [
        makeProject({ id: 1, status: 'open' }),
        makeProject({ id: 2, status: 'done', description: null, created_by_name: null }),
        makeProject({ id: 3, status: 'draft' }),
        makeProject({ id: 4, status: 'archived' as never })
      ],
      pagination: { page: 1, page_size: 10, total: 4 }
    }));

    const result = await makeClient().getWorkspaceProjects(1764, {
      page: 1, pageSize: 10, orderBy: 'created_at', orderByType: 'DESC'
    });

    expect(result.pagination).toEqual({ page: 1, pageSize: 10, total: 4 });
    expect(result.results.map(project => project.status)).toEqual(['in_progress', 'completed', 'draft', 'draft']);
    expect(warn).toHaveBeenCalledWith('Unknown project status "archived" normalized to "draft"');
    expect(result.results[0]).toEqual({
      id: 1,
      workspaceId: 1764,
      name: 'Downtown sidewalks',
      summary: 'Map every curb ramp.',
      description: 'Map every curb ramp.',
      status: 'in_progress',
      taskCount: 12,
      percentCompleted: 25,
      createdBy: USER_ID,
      createdByName: 'Ada Lovelace',
      createdAt: new Date('2026-07-01T10:00:00Z'),
      updatedAt: new Date('2026-07-02T11:30:00Z')
    });
    expect(result.results[1]).toMatchObject({ summary: undefined, description: undefined, createdByName: '' });
  });
});

describe('WorkspaceProjectsClient project detail', () => {
  it('returns the normalized detail', async () => {
    recordRequests(() => HttpResponse.json(makeProjectDetail()));

    await expect(makeClient().getWorkspaceProjectDetail(1764, 46)).resolves.toEqual({
      id: 46,
      workspaceId: 1764,
      name: 'Downtown sidewalks',
      summary: 'Downtown',
      description: 'Downtown',
      status: 'draft',
      taskCount: 12,
      percentCompleted: 25,
      createdBy: USER_ID,
      createdByName: 'Ada Lovelace',
      createdAt: new Date('2026-07-01T10:00:00Z'),
      updatedAt: new Date('2026-07-02T11:30:00Z'),
      instructions: '<p>Map every curb ramp.</p>',
      customImagery: makeProjectDetail().custom_imagery,
      reviewRequired: true,
      lockTimeoutHours: 4,
      taskBoundaryType: 'grid',
      hasAoi: true
    });
  });

  it('defaults instructions to \'\', custom imagery to null and percent completed to 0', async () => {
    recordRequests(() => HttpResponse.json(makeProjectDetail({
      instructions: null,
      custom_imagery: undefined,
      percent_completed: null
    })));

    await expect(makeClient().getWorkspaceProjectDetail(1764, 46)).resolves.toMatchObject({
      instructions: '',
      customImagery: null,
      percentCompleted: 0
    });
  });

  it('activates a project with POST …/activate and returns the normalized detail', async () => {
    const requests = recordRequests(() => HttpResponse.json(makeProjectDetail({
      status: 'open',
      percent_completed: undefined
    })));

    const detail = await makeClient().activateWorkspaceProject(1764, 46);

    expect(requests.map(request => [request.method, request.path])).toEqual([['POST', 'projects/46/activate']]);
    expect(detail).toMatchObject({ id: 46, status: 'in_progress', percentCompleted: 0, instructions: '<p>Map every curb ramp.</p>' });
  });
});

describe('WorkspaceProjectsClient project changes', () => {
  it('PATCHes the snake_case fields given and resolves with the re-fetched detail', async () => {
    const requests = recordRequests(request => request.method === 'PATCH'
      ? HttpResponse.json(makeProjectDetail())
      : HttpResponse.json(makeProjectDetail({ name: 'Renamed' })));
    const payload: WorkspaceProjectUpdatePayload = {
      customImagery: null,
      description: 'Downtown',
      instructions: '<p>New</p>',
      lockTimeoutHours: 6,
      name: 'Renamed',
      reviewRequired: false
    };

    const detail = await makeClient().updateWorkspaceProject(1764, 46, payload);

    expect(requests.map(request => [request.method, request.path])).toEqual([
      ['PATCH', 'projects/46'],
      ['GET', 'projects/46']
    ]);
    expect(requests[0]!.body).toEqual({
      custom_imagery: null,
      description: 'Downtown',
      instructions: '<p>New</p>',
      lock_timeout_hours: 6,
      name: 'Renamed',
      review_required: false
    });
    expect(detail.name).toBe('Renamed');
  });

  it('omits the fields left undefined', async () => {
    const requests = recordRequests(() => HttpResponse.json(makeProjectDetail()));

    await makeClient().updateWorkspaceProject(1764, 46, { name: 'Renamed' } as WorkspaceProjectUpdatePayload);

    expect(requests[0]!.body).toEqual({ name: 'Renamed' });
  });

  it('closes, resets and deletes a project', async () => {
    const requests = recordRequests(() => new HttpResponse(null, { status: 204 }));
    const client = makeClient();

    await client.closeWorkspaceProject(1764, 46);
    await client.resetWorkspaceProject(1764, 46);
    await client.deleteWorkspaceProject(1764, 46);

    expect(requests.map(request => [request.method, request.path])).toEqual([
      ['POST', 'projects/46/close'],
      ['POST', 'projects/46/reset'],
      ['DELETE', 'projects/46']
    ]);
  });
});

describe('WorkspaceProjectsClient.getWorkspaceProjectAoi', () => {
  const geometry = { type: 'Polygon', coordinates: [[[-122.3, 47.6], [-122.29, 47.6], [-122.29, 47.61], [-122.3, 47.6]]] };

  it('returns a Feature with the response geometry and properties', async () => {
    recordRequests(() => HttpResponse.json({ type: 'Feature', geometry, properties: { source: 'upload' } }));

    await expect(makeClient().getWorkspaceProjectAoi(1764, 46))
      .resolves.toEqual({ type: 'Feature', geometry, properties: { source: 'upload' } });
  });

  it('defaults the properties to {}', async () => {
    recordRequests(() => HttpResponse.json({ type: 'Feature', geometry, properties: null }));

    await expect(makeClient().getWorkspaceProjectAoi(1764, 46))
      .resolves.toEqual({ type: 'Feature', geometry, properties: {} });
  });
});

describe('WorkspaceProjectsClient.getWorkspaceProjectTasks pages', () => {
  it('requests the remaining pages at most 4 at a time and concatenates them in page order', async () => {
    const total = 6_500;
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    server.use(
      http.get(`${TASKING_URL}projects/46/tasks`, async ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'));

        events.push(`start ${page}`);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        // The second page answers last, to show the order comes from the page number.
        await delay(page === 2 ? 40 : 5);
        inFlight -= 1;
        events.push(`end ${page}`);

        const first = ((page - 1) * 1000) + 1;
        const count = Math.min(1000, total - first + 1);

        return HttpResponse.json({
          tasks: Array.from({ length: count }, (_, index) => makeTask(first + index)),
          pagination: { page, page_size: 1000, total }
        });
      })
    );

    const tasks = await makeClient().getWorkspaceProjectTasks(1764, 46);
    const started = (page: number) => events.indexOf(`start ${page}`);
    const ended = (page: number) => events.indexOf(`end ${page}`);

    expect(events.slice(0, 2)).toEqual(['start 1', 'end 1']);
    expect(maxInFlight).toBe(4);
    expect([2, 3, 4, 5].every(page => started(page) < ended(2))).toBe(true);
    expect([6, 7].every(page => [2, 3, 4, 5].every(earlier => started(page) > ended(earlier)))).toBe(true);
    expect(tasks).toHaveLength(total);
    expect(tasks.map(task => task.taskNumber)).toEqual(Array.from({ length: total }, (_, index) => index + 1));
  });
});

describe('WorkspaceProjectsClient task normalization', () => {
  const lock = { user_id: 'someone-else', user_name: 'Grace Hopper', locked_at: '2026-07-24T08:00:00Z', expires_at: '2026-07-24T10:00:00Z' };
  const lastMapper = { user_id: USER_ID, user_name: 'Ada Lovelace' };

  async function normalize(...tasks: WorkspaceProjectTaskApiItem[]) {
    server.use(
      http.get(`${TASKING_URL}projects/46/tasks`, () => HttpResponse.json({
        tasks,
        pagination: { page: 1, page_size: 1000, total: tasks.length }
      }))
    );

    return await makeClient().getWorkspaceProjectTasks(1764, 46);
  }

  it('gives each task a string id, a "Task #N" label and its numbers', async () => {
    const [task] = await normalize({ ...makeTask(7), last_mapper: lastMapper });

    expect(task).toEqual({
      id: '13570',
      label: 'Task #7',
      status: 'ready_for_mapping',
      geometry: makeTask(7).geometry,
      taskNumber: 7,
      mapperName: 'Ada Lovelace',
      updatedAt: formatTaskDate('2026-07-23T09:07:38.989055Z'),
      updatedAtIso: '2026-07-23T09:07:38.989055Z',
      lock: null,
      locked: false,
      lastMapperId: USER_ID,
      apiStatus: 'to_map'
    });
  });

  it('maps each API status', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const statuses = ['to_validate', 'to_review', 'more_mapping_needed', 'to_remap', 'done', 'completed', 'to_map'] as const;
    const tasks = await normalize(...statuses.map((status, index) => ({ ...makeTask(index + 1), status })));

    expect(tasks.map(task => task.status)).toEqual([
      'ready_for_validation',
      'ready_for_validation',
      'needs_more_mapping',
      'needs_more_mapping',
      'completed',
      'completed',
      'ready_for_mapping'
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('treats an unknown status as ready for mapping, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [task] = await normalize({ ...makeTask(1), status: 'archived' as never });

    expect(task!.status).toBe('ready_for_mapping');
    expect(warn).toHaveBeenCalledWith('Unknown task status "archived" normalized to "ready_for_mapping"');
  });

  it('marks a task locked while it has a lock, still naming its last mapper', async () => {
    const [mapped, unmapped] = await normalize(
      { ...makeTask(1), lock, last_mapper: lastMapper },
      { ...makeTask(2), lock, last_mapper: null }
    );

    expect(mapped).toMatchObject({ locked: true, lock, mapperName: 'Ada Lovelace', lastMapperId: USER_ID });
    expect(unmapped).toMatchObject({ locked: true, mapperName: 'Unassigned', lastMapperId: null });
  });

  it('keeps an unparsable update time as it came', async () => {
    const [task] = await normalize({ ...makeTask(1), updated_at: 'not a date' });

    expect(task!.updatedAt).toBe('not a date');
    expect(task!.updatedAtIso).toBe('not a date');
  });
});

describe('WorkspaceProjectsClient.getWorkspaceProjectTaskDetail fields', () => {
  it('adds the area, creation time, last mapper name, ISO update time and empty feedback', async () => {
    recordRequests(() => HttpResponse.json({ ...makeTask(9), last_mapper: { user_id: USER_ID, user_name: 'Ada Lovelace' } }));

    await expect(makeClient().getWorkspaceProjectTaskDetail(1764, 46, 9)).resolves.toMatchObject({
      id: '13572',
      areaSquareKilometers: 0.001,
      createdAt: new Date('2026-07-23T09:07:38.988772Z'),
      lastMapperName: 'Ada Lovelace',
      updatedAtIso: '2026-07-23T09:07:38.989055Z',
      feedback: []
    });
  });

  it('gives a null last mapper name when nobody has mapped the task', async () => {
    recordRequests(() => HttpResponse.json(makeTask(9)));

    await expect(makeClient().getWorkspaceProjectTaskDetail(1764, 46, 9))
      .resolves.toMatchObject({ lastMapperName: null, mapperName: 'Unassigned' });
  });
});

describe('WorkspaceProjectsClient roles', () => {
  it('maps the project roles', async () => {
    recordRequests(() => HttpResponse.json({
      results: [{ user_id: USER_ID, user_name: 'Ada Lovelace', role: 'validator', updated_at: '2026-07-03T09:00:00Z' }]
    }));

    await expect(makeClient().getWorkspaceProjectRoles(1764, 46)).resolves.toEqual([{
      id: USER_ID,
      name: 'Ada Lovelace',
      role: 'validator',
      updatedAt: new Date('2026-07-03T09:00:00Z')
    }]);
  });

  it('resolves a user\'s role, null on 404, and rethrows other errors', async () => {
    let status = 200;

    recordRequests(() => status === 200
      ? HttpResponse.json({ user_id: USER_ID, user_name: 'Ada Lovelace', role: 'lead', updated_at: '2026-07-03T09:00:00Z' })
      : HttpResponse.json({ detail: 'Nope' }, { status }));

    const client = makeClient();

    await expect(client.getWorkspaceProjectUserRole(1764, 46, USER_ID)).resolves.toBe('lead');

    status = 404;
    await expect(client.getWorkspaceProjectUserRole(1764, 46, USER_ID)).resolves.toBeNull();

    status = 500;
    await expect(client.getWorkspaceProjectUserRole(1764, 46, USER_ID)).rejects.toBeInstanceOf(WorkspaceProjectsClientError);
  });

  it('adds, updates and deletes a role', async () => {
    const requests = recordRequests(() => new HttpResponse(null, { status: 204 }));
    const client = makeClient();

    await client.addWorkspaceProjectRole(1764, 46, { userId: USER_ID, role: 'validator' });
    await client.updateWorkspaceProjectRole(1764, 46, USER_ID, 'lead');
    await client.deleteWorkspaceProjectRole(1764, 46, USER_ID);

    expect(requests.map(request => [request.method, request.path, request.body])).toEqual([
      ['POST', 'projects/46/roles', { user_id: USER_ID, role: 'validator' }],
      ['PUT', `projects/46/roles/${USER_ID}`, { role: 'lead' }],
      ['DELETE', `projects/46/roles/${USER_ID}`, undefined]
    ]);
  });
});

describe('WorkspaceProjectsClient task actions', () => {
  it('locks a task and returns it normalized', async () => {
    const lock = { user_id: USER_ID, user_name: 'Ada Lovelace', locked_at: '2026-07-24T08:00:00Z', expires_at: '2026-07-24T10:00:00Z' };
    const requests = recordRequests(() => HttpResponse.json({ ...makeTask(3), lock }));

    const task = await makeClient().lockWorkspaceProjectTask(1764, 46, 3);

    expect(requests.map(request => [request.method, request.path])).toEqual([['POST', 'projects/46/tasks/3/lock']]);
    expect(task).toMatchObject({ id: '13566', label: 'Task #3', locked: true, lock });
  });

  it('unlocks a task, forcing it only when asked', async () => {
    const requests = recordRequests(() => new HttpResponse(null, { status: 204 }));
    const client = makeClient();

    await client.unlockWorkspaceProjectTask(1764, 46, 3);
    await client.unlockWorkspaceProjectTask(1764, 46, 3, true);

    expect(requests.map(request => [request.method, request.path, request.search.get('force')])).toEqual([
      ['DELETE', 'projects/46/tasks/3/lock', 'false'],
      ['DELETE', 'projects/46/tasks/3/lock', 'true']
    ]);
  });

  it('submits a task with its feedback, leaving feedback out when there is none', async () => {
    const requests = recordRequests(() => new HttpResponse(null, { status: 204 }));
    const client = makeClient();

    await client.submitWorkspaceProjectTask(1764, 46, 3, {
      done: false,
      feedback: { notes: 'Missing crossings.', reasonCategory: 'incomplete_mapping' }
    });
    await client.submitWorkspaceProjectTask(1764, 46, 3, { done: true });

    expect(requests.map(request => [request.method, request.path, request.body])).toEqual([
      ['POST', 'projects/46/tasks/3/submit', { done: false, feedback: { notes: 'Missing crossings.', reason_category: 'incomplete_mapping' } }],
      ['POST', 'projects/46/tasks/3/submit', { done: true }]
    ]);
  });

  it('submits a task\'s changeset', async () => {
    const requests = recordRequests(() => new HttpResponse(null, { status: 204 }));

    await makeClient().submitWorkspaceProjectTaskChangeset(1764, 46, 3, 777);

    expect(requests.map(request => [request.method, request.path, request.body])).toEqual([
      ['POST', 'projects/46/tasks/3/submit-changeset', { osm_changeset_id: 777 }]
    ]);
  });
});
