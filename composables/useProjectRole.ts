// Test outline → generated in test/unit/composables/useProjectRole.test.ts
// @test unit: useWorkspaceProjectPermissions grants create/delete/edit-metadata/lifecycle to a workspace lead or a project-group POC, and to no one else
// @test unit: useWorkspaceProjectPermissions updates when the workspace-role ref/getter or the TDEI roles change
// @test unit: useProjectRole gives a workspace lead, or a project-group POC (TDEI role "poc"), effectiveRole "lead" and every permission, canManageContributors included, without requesting the project role
// @test unit: useProjectRole fetches the project role, which replaces the workspace role on that project (contributor + project validator → canValidate; validator + project contributor → contributor, no canValidate; project lead → canManageContributors and isExplicitProjectLead)
// @test unit: with no project role (null), or no current user (no request made), the workspace role applies; with neither, effectiveRole is null and canMap is false
// @test unit: a failed role request sets roleLoadError, grants no project-level access, and promise still resolves

import { workspaceProjectsClient } from '~/services/index';
import type { MaybeRefOrGetter } from 'vue';
import type { WorkspaceProjectContributorRole } from '~/types/projects';
import type { WorkspaceRole } from '~/types/workspaces';

/**
 * Resolves workspace-level project permissions shared by project navigation and management routes.
 * A TDEI POC is scoped to the owning project group, so callers must supply the roles for that
 * project group rather than the user's roles from an unrelated group.
 */
export function useWorkspaceProjectPermissions(
  workspaceRole: MaybeRefOrGetter<WorkspaceRole | undefined>,
  myTdeiRoles: MaybeRefOrGetter<readonly string[]>,
) {
  const isWorkspaceLead = computed(() => toValue(workspaceRole) === 'lead');
  const isPoc = computed(() => toValue(myTdeiRoles).includes('poc'));
  const hasWorkspaceLeadPrivileges = computed(() =>
    isWorkspaceLead.value || isPoc.value,
  );

  return {
    canCreateProject: hasWorkspaceLeadPrivileges,
    canDeleteProject: hasWorkspaceLeadPrivileges,
    canEditProjectMetadata: hasWorkspaceLeadPrivileges,
    canManageProjectLifecycle: hasWorkspaceLeadPrivileges,
    isPoc,
    isWorkspaceLead,
  };
}

/**
 * Resolves the current user's effective role for a project.
 *
 * Effective role precedence:
 *   - workspace role = 'lead', or TDEI role 'poc' → effective = 'lead' (always wins)
 *   - otherwise → project role if set, else workspace role
 *
 * Like useWorkspaceProjectPermissions, callers must supply the TDEI roles for the
 * project group that owns the workspace.
 *
 * Returns reactive computed flags for all permission checks needed across the project UI.
 */
export function useProjectRole(
  workspaceId: number,
  projectId: string,
  currentUserId: string | null,
  workspaceRole: WorkspaceRole | undefined,
  myTdeiRoles: readonly string[]
) {
  // Fetch the user's explicit project-level role. Returns null if none is assigned (404).
  const projectRole = ref<WorkspaceProjectContributorRole | null>(null);
  const roleLoadError = ref<unknown>(null);

  // A workspace lead or a project-group POC leads every project in the workspace.
  const hasLeadPrivileges = workspaceRole === 'lead' || myTdeiRoles.includes('poc');

  /**
   * A workspace lead or project-group POC is always 'lead'. For anyone else, a
   * project role replaces their workspace role on this project, even when it grants
   * less (a workspace validator who is a project contributor is a contributor here).
   * Without a project role, the workspace role applies.
   */
  const effectiveRole = computed<WorkspaceRole | WorkspaceProjectContributorRole | null>(() => {
    if (hasLeadPrivileges) {
      return 'lead';
    }

    return projectRole.value ?? workspaceRole ?? null;
  });

  /** User has lead-level access on this project (workspace lead, project-group POC, or project lead). */
  const isProjectLead = computed(() => effectiveRole.value === 'lead');

  /** User is a workspace-level lead (stricter than isProjectLead). */
  const isWorkspaceLead = computed(() => workspaceRole === 'lead');

  /** User can validate tasks (validator or lead effective role). */
  const canValidate = computed(() =>
    effectiveRole.value === 'lead' || effectiveRole.value === 'validator',
  );

  /** User can map tasks (any recognised role). */
  const canMap = computed(() =>
    effectiveRole.value === 'lead'
    || effectiveRole.value === 'validator'
    || effectiveRole.value === 'contributor',
  );

  /**
   * User can add or update project contributor role assignments.
   * Requires workspace lead, project-group POC, or project lead.
   */
  const canManageContributors = computed(() =>
    hasLeadPrivileges || projectRole.value === 'lead'
  );

  const isExplicitProjectLead = computed(() => projectRole.value === 'lead');

  const promise = (async () => {
    if (currentUserId && !hasLeadPrivileges) {
      try {
        projectRole.value = await workspaceProjectsClient.getWorkspaceProjectUserRole(
          workspaceId,
          projectId,
          currentUserId,
        );
      }
      catch (error) {
        roleLoadError.value = error;
        projectRole.value = null;
      }
    }
  })();

  return {
    effectiveRole,
    isProjectLead,
    isWorkspaceLead,
    isExplicitProjectLead,
    canValidate,
    canMap,
    canManageContributors,
    promise,
    roleLoadError,
  };
}
