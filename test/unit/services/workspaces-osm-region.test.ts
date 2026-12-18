import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { WorkspacesClient } from '~/services/workspaces';
import { server } from '../../mocks/server';
import { PROJECT_GROUP_ID, TEST_API_BASE } from '../../mocks/fixtures';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';
import type { WorkspaceOsmRegionCreation } from '~/types/workspaces';

const tdeiClient = {
  sendProtectedRequest: async (
    request: (accessToken: string) => Promise<Response>
  ) => await request('test-access-token'),
  auth: { complete: false, accessToken: '', subject: 'user-uuid', displayName: 'Tester' }
} as unknown as TdeiClient;
const osmClient = {} as unknown as OsmApiClient;

const request: WorkspaceOsmRegionCreation = {
  title: 'Downtown Seattle',
  type: 'osw',
  tdeiProjectGroupId: PROJECT_GROUP_ID,
  boundary: {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[-122.34, 47.6], [-122.33, 47.6], [-122.33, 47.61], [-122.34, 47.6]]] },
    properties: {}
  },
  boundarySource: 'search',
  placeName: 'Seattle'
};

function makeClient() {
  return new WorkspacesClient(TEST_API_BASE, tdeiClient, osmClient);
}

describe('WorkspacesClient.createWorkspaceFromOsmRegion', () => {
  it('posts the region with the creator and returns the workspace and job IDs', async () => {
    let body: unknown;

    server.use(
      http.post(`${TEST_API_BASE}workspaces/from-osm`, async ({ request: received }) => {
        body = await received.json();
        return HttpResponse.json({ workspaceId: 42, jobId: 9 }, { status: 202 });
      })
    );

    await expect(makeClient().createWorkspaceFromOsmRegion(request))
      .resolves.toEqual({ workspaceId: 42, jobId: 9 });
    expect(body).toEqual({ ...request, createdBy: 'user-uuid', createdByName: 'Tester' });
  });

  it('accepts an `id` and no job ID', async () => {
    server.use(
      http.post(`${TEST_API_BASE}workspaces/from-osm`, () => HttpResponse.json({ id: 43 }, { status: 201 }))
    );

    await expect(makeClient().createWorkspaceFromOsmRegion(request)).resolves.toEqual({ workspaceId: 43 });
  });

  it.each([
    ['a missing ID', {}],
    ['a string ID', { workspaceId: '42' }],
    ['a non-integer ID', { workspaceId: 4.2 }]
  ])('rejects %s in a successful response', async (_label, responseBody) => {
    server.use(
      http.post(`${TEST_API_BASE}workspaces/from-osm`, () => HttpResponse.json(responseBody, { status: 201 }))
    );

    await expect(makeClient().createWorkspaceFromOsmRegion(request)).rejects.toThrow('valid integer workspace ID');
  });

  it('throws on an API error', async () => {
    server.use(
      http.post(`${TEST_API_BASE}workspaces/from-osm`, () => HttpResponse.json({ detail: 'nope' }, { status: 422 }))
    );

    await expect(makeClient().createWorkspaceFromOsmRegion(request)).rejects.toThrow();
  });
});
