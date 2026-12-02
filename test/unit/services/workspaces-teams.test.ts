import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { WorkspacesClient } from '~/services/workspaces';
import { server } from '../../mocks/server';
import { TEST_API_BASE } from '../../mocks/fixtures';

import type { OsmApiClient } from '~/services/osm';
import type { TdeiClient } from '~/services/tdei';

// Team routes as the team invite QR flow uses them (workspaces-backend
// feature-4680-reduce-qr-codes).
const tdeiClient = {
  sendProtectedRequest: async (
    request: (accessToken: string) => Promise<Response>
  ) => await request('test-access-token'),
  auth: { complete: false, accessToken: '' }
} as unknown as TdeiClient;
const client = new WorkspacesClient(TEST_API_BASE, tdeiClient, {} as unknown as OsmApiClient);
const campaign = { id: '0b6c1f9e-1111-4111-8111-111111111111', code: 'AVI-DNV-AVQC-CA' };

function captureBody(method: 'post' | 'put', path: string, response: () => Response) {
  const bodies: unknown[] = [];
  server.use(http[method](`${TEST_API_BASE}${path}`, async ({ request }) => {
    const text = await request.text();
    bodies.push(text ? JSON.parse(text) : undefined);
    return response();
  }));
  return bodies;
}

// @test unit: createTeam sends campaignId + campaignCode only when a campaign is given
describe('WorkspacesClient.createTeam', () => {
  it('sends only the name without a campaign', async () => {
    const bodies = captureBody('post', 'workspaces/1/teams', () => HttpResponse.json(5, { status: 201 }));

    await expect(client.createTeam(1, 'Team A')).resolves.toBe(5);
    expect(bodies).toEqual([{ name: 'Team A' }]);
  });

  it('sends the campaign id and code together', async () => {
    const bodies = captureBody('post', 'workspaces/1/teams', () => HttpResponse.json(5, { status: 201 }));

    await client.createTeam(1, 'Team A', campaign);
    expect(bodies).toEqual([{ name: 'Team A', campaignId: campaign.id, campaignCode: campaign.code }]);
  });
});

// @test unit: updateTeam leaves the campaign fields out to keep the campaign, sends both null to unlink, and both set to link
describe('WorkspacesClient.updateTeam', () => {
  it.each([
    ['keeps the campaign when none is given', undefined, { name: 'B' }],
    ['unlinks with null', null, { name: 'B', campaignId: null, campaignCode: null }],
    ['links a campaign', campaign, { name: 'B', campaignId: campaign.id, campaignCode: campaign.code }]
  ])('%s', async (_label, value, expected) => {
    const bodies = captureBody('put', 'workspaces/1/teams/2', () => new HttpResponse(null, { status: 204 }));

    await client.updateTeam(1, 2, 'B', value);
    expect(bodies).toEqual([expected]);
  });
});

// @test unit: joinTeam sends {campaignCode} from a QR, and no body for a plain self-join
describe('WorkspacesClient.joinTeam', () => {
  const user = { id: 9, auth_uid: 'u', email: 'e@x', display_name: 'E' };

  it('sends no body without a code', async () => {
    const bodies = captureBody('post', 'workspaces/1/teams/2/members', () => HttpResponse.json(user));

    await client.joinTeam(1, 2);
    expect(bodies).toEqual([undefined]);
  });

  it('sends the campaign code', async () => {
    const bodies = captureBody('post', 'workspaces/1/teams/2/members', () => HttpResponse.json(user));

    await client.joinTeam(1, 2, 'AVI-DNV-AVQC-CA');
    expect(bodies).toEqual([{ campaignCode: 'AVI-DNV-AVQC-CA' }]);
  });
});

// @test unit: getTeamInvite URL-encodes the code into ?code=
describe('WorkspacesClient.getTeamInvite', () => {
  it('passes the code as a query parameter', async () => {
    let code: string | null = null;
    server.use(http.get(`${TEST_API_BASE}workspaces/1/teams/2/invite`, ({ request }) => {
      code = new URL(request.url).searchParams.get('code');
      return HttpResponse.json({ teamId: 2 });
    }));

    await client.getTeamInvite(1, 2, 'a b&c');
    expect(code).toBe('a b&c');
  });
});
