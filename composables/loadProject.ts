// Test outline → generated in test/unit/composables/loadProject.test.ts
// @test unit: returns the project the API sends
// @test unit: turns the API's 404 into a fatal "Project not found" 404 that says "This project does not exist or has been deleted."
// @test unit: turns any other failure into a fatal "Failed to load project details" 500, so the error page shows even after in-app navigation
// @test unit: a project id that isn't a positive whole number (e.g. "abc") is not found, without asking the API
// @test unit: uses the client it is given

import { workspaceProjectsClient } from '~/services/index';
import { WorkspaceProjectsClientError } from '~/services/projects';

import type { WorkspaceProjectsClient } from '~/services/projects';
import type { WorkspaceProjectDetail } from '~/types/projects';
import type { WorkspaceId } from '~/types/workspaces';

/**
 * Loads the project a page is about, for a page that cannot render without it. As with
 * loadWorkspace, a project the API answers 404 to (none with that id in the workspace, or one
 * that was deleted) throws a fatal 404, so Nuxt shows "Project not found" (error.vue) rather
 * than a 500. An id that is not a project id at all (`/projects/abc`) is not found either.
 *
 * Every error is fatal: Nuxt shows a non-fatal error thrown in setup only during the app's
 * first load, so after in-app navigation (e.g. from the Projects list) the page would be blank.
 */
export async function loadProject(
  workspaceId: WorkspaceId,
  projectId: number | string,
  client: WorkspaceProjectsClient = workspaceProjectsClient
): Promise<WorkspaceProjectDetail> {
  const id = Number(projectId);

  if (!Number.isInteger(id) || id <= 0) {
    throw projectNotFoundError();
  }

  try {
    return await client.getWorkspaceProjectDetail(workspaceId, projectId);
  }
  catch (error: unknown) {
    if (error instanceof WorkspaceProjectsClientError && error.response.status === 404) {
      throw projectNotFoundError();
    }

    throw createError({
      status: 500,
      statusText: 'Failed to load project details',
      data: error,
      fatal: true
    });
  }
}

function projectNotFoundError() {
  return createError({
    status: 404,
    statusText: 'Project not found',
    message: 'This project does not exist or has been deleted.',
    fatal: true
  });
}
