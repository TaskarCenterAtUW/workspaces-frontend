// Test outline → generated in test/unit/composables/loadWorkspace.test.ts
// @test unit: returns the workspace the API sends
// @test unit: turns the API's 404 into a fatal "Workspace not found" 404 that says "This workspace does not exist or you do not have permission to access it."
// @test unit: turns any other failure into a fatal "Failed to load workspace" 500, so the error page shows even after in-app navigation; only a request the caller aborted (through the client it passed) is passed on unchanged
// @test unit: a workspace id that isn't a positive whole number is not found, without asking the API
// @test unit: uses the client it is given

import { workspacesClient } from '~/services/index';
import { WorkspacesClientError } from '~/services/workspaces';

import type { WorkspacesClient } from '~/services/workspaces';
import type { Workspace } from '~/types/workspaces';

/**
 * Loads the workspace a page is about, for a page that cannot render without
 * it. When the user has no such workspace, this throws a fatal 404, so Nuxt
 * shows "Workspace not found" (error.vue) rather than the page failing on the
 * missing workspace and reporting a 500.
 *
 * The API answers 404 both for a workspace that does not exist and for one in
 * a project group the user is not in, so the message covers both. An id that
 * is not a workspace id at all (`/workspace/abc/...`) is not found either.
 *
 * Every other failure is a fatal 500, "Failed to load workspace": Nuxt shows a
 * non-fatal error thrown in setup only during the app's first load, so after
 * in-app navigation (e.g. from the dashboard) the page would be blank. A
 * request the caller aborted is passed on as it is: it was cancelled, not
 * failed, and the caller has to be able to tell.
 */
export async function loadWorkspace(
  workspaceId: number,
  client: WorkspacesClient = workspacesClient
): Promise<Workspace> {
  if (!Number.isInteger(workspaceId) || workspaceId <= 0) {
    throw workspaceNotFoundError();
  }

  try {
    return await client.getWorkspace(workspaceId);
  }
  catch (error: unknown) {
    if (error instanceof WorkspacesClientError && error.response.status === 404) {
      throw workspaceNotFoundError();
    }

    if (error instanceof Error && error.name === 'AbortError') {
      throw error;
    }

    throw createError({
      status: 500,
      statusText: 'Failed to load workspace',
      data: error,
      fatal: true
    });
  }
}

function workspaceNotFoundError() {
  return createError({
    status: 404,
    statusText: 'Workspace not found',
    message: 'This workspace does not exist or you do not have permission to access it.',
    fatal: true
  });
}
