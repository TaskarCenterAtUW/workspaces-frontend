import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMyTdeiRoles } from '~/composables/loadMyTdeiRoles';
import { TdeiUserClientError } from '~/services/tdei';

import type { TdeiUserClient } from '~/services/tdei';

const getMyRolesForProjectGroupById = vi.hoisted(() => vi.fn());

vi.mock('~/services/index', () => ({
  tdeiUserClient: {
    getMyRolesForProjectGroupById
  }
}));

const PROJECT_GROUP_ID = '11111111-1111-1111-1111-111111111111';

describe('loadMyTdeiRoles', () => {
  beforeEach(() => {
    getMyRolesForProjectGroupById.mockReset();
  });

  it('returns the user\'s TDEI roles in the project group', async () => {
    getMyRolesForProjectGroupById.mockResolvedValue(['poc', 'osw_data_generator']);

    await expect(loadMyTdeiRoles(PROJECT_GROUP_ID)).resolves.toEqual(['poc', 'osw_data_generator']);
    expect(getMyRolesForProjectGroupById).toHaveBeenCalledWith(PROJECT_GROUP_ID);
  });

  it.each([500, 403, 404])('turns a %s into a fatal "Failed to load TDEI project group roles" 500', async (status) => {
    const failure = new TdeiUserClientError(new Response(null, { status }));
    getMyRolesForProjectGroupById.mockRejectedValue(failure);

    await expect(loadMyTdeiRoles(PROJECT_GROUP_ID)).rejects.toMatchObject({
      status: 500,
      statusText: 'Failed to load TDEI project group roles',
      fatal: true,
      data: failure
    });
  });

  it('turns a network failure into a fatal "Failed to load TDEI project group roles" 500', async () => {
    const failure = new TypeError('Failed to fetch');
    getMyRolesForProjectGroupById.mockRejectedValue(failure);

    await expect(loadMyTdeiRoles(PROJECT_GROUP_ID)).rejects.toMatchObject({
      status: 500,
      statusText: 'Failed to load TDEI project group roles',
      fatal: true,
      data: failure
    });
  });

  it('uses the client it is given', async () => {
    const client = { getMyRolesForProjectGroupById: vi.fn().mockResolvedValue(['poc']) };

    await expect(loadMyTdeiRoles(PROJECT_GROUP_ID, client as unknown as TdeiUserClient)).resolves.toEqual(['poc']);
    expect(client.getMyRolesForProjectGroupById).toHaveBeenCalledWith(PROJECT_GROUP_ID);
    expect(getMyRolesForProjectGroupById).not.toHaveBeenCalled();
  });
});
