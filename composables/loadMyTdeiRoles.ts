// Test outline → generated in test/unit/composables/loadMyTdeiRoles.test.ts
// @test unit: returns the user's TDEI roles in the project group
// @test unit: turns any failure into a fatal "Failed to load TDEI project group roles" 500, so the error page shows even after in-app navigation
// @test unit: uses the client it is given

import { tdeiUserClient } from '~/services/index';

import type { TdeiUserClient } from '~/services/tdei';

/**
 * Loads the user's TDEI roles in a project group, for a page that decides from them what the
 * user may do there (e.g. create or edit a project) and so cannot render without them.
 *
 * Every failure is fatal, as loadWorkspace's are: Nuxt shows a non-fatal error thrown in setup
 * only during the app's first load, so after in-app navigation the page would be blank.
 */
export async function loadMyTdeiRoles(
  projectGroupId: string,
  client: TdeiUserClient = tdeiUserClient
): Promise<string[]> {
  try {
    return await client.getMyRolesForProjectGroupById(projectGroupId);
  }
  catch (error: unknown) {
    throw createError({
      status: 500,
      statusText: 'Failed to load TDEI project group roles',
      data: error,
      fatal: true
    });
  }
}
