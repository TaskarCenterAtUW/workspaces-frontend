import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProject } from '~/composables/loadProject';
import { WorkspaceProjectsClientError } from '~/services/projects';

import type { WorkspaceProjectsClient } from '~/services/projects';

const getWorkspaceProjectDetail = vi.hoisted(() => vi.fn());

vi.mock('~/services/index', () => ({
  workspaceProjectsClient: {
    getWorkspaceProjectDetail
  }
}));

const project = { id: 18, name: 'Downtown curb ramps' };

function apiError(status: number) {
  return new WorkspaceProjectsClientError(new Response(null, { status }));
}

describe('loadProject', () => {
  beforeEach(() => {
    getWorkspaceProjectDetail.mockReset();
  });

  it('returns the project the API sends', async () => {
    getWorkspaceProjectDetail.mockResolvedValue(project);

    await expect(loadProject(1, '18')).resolves.toBe(project);
    expect(getWorkspaceProjectDetail).toHaveBeenCalledWith(1, '18');
  });

  it('turns the API\'s 404 into a fatal "Project not found" 404', async () => {
    getWorkspaceProjectDetail.mockRejectedValue(apiError(404));

    await expect(loadProject(1, 18)).rejects.toMatchObject({
      status: 404,
      statusText: 'Project not found',
      message: 'This project does not exist or has been deleted.',
      fatal: true
    });
  });

  it.each([500, 403])('turns a %s into a fatal "Failed to load project details" 500', async (status) => {
    const failure = apiError(status);
    getWorkspaceProjectDetail.mockRejectedValue(failure);

    await expect(loadProject(1, 18)).rejects.toMatchObject({
      status: 500,
      statusText: 'Failed to load project details',
      fatal: true,
      data: failure
    });
  });

  it('turns a network failure into a fatal "Failed to load project details" 500', async () => {
    getWorkspaceProjectDetail.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(loadProject(1, 18)).rejects.toMatchObject({
      status: 500,
      statusText: 'Failed to load project details',
      fatal: true
    });
  });

  it.each(['abc', '0', '-2', '1.5', '', Number.NaN])(
    'treats project id %j as not found without asking the API',
    async (projectId) => {
      await expect(loadProject(1, projectId)).rejects.toMatchObject({
        status: 404,
        statusText: 'Project not found',
        fatal: true
      });
      expect(getWorkspaceProjectDetail).not.toHaveBeenCalled();
    }
  );

  it('uses the client it is given', async () => {
    const client = { getWorkspaceProjectDetail: vi.fn().mockResolvedValue(project) };

    await expect(loadProject(1, 18, client as unknown as WorkspaceProjectsClient)).resolves.toBe(project);
    expect(client.getWorkspaceProjectDetail).toHaveBeenCalledWith(1, 18);
    expect(getWorkspaceProjectDetail).not.toHaveBeenCalled();
  });
});
