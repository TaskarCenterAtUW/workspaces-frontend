import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import {
  useProjectRole,
  useWorkspaceProjectPermissions,
} from '~/composables/useProjectRole';

import type { WorkspaceRole } from '~/types/workspaces';

const getWorkspaceProjectUserRole = vi.hoisted(() => vi.fn());

vi.mock('~/services/index', () => ({
  workspaceProjectsClient: {
    getWorkspaceProjectUserRole,
  },
}));

function projectPermissions(permissions: ReturnType<typeof useWorkspaceProjectPermissions>) {
  return {
    canCreateProject: permissions.canCreateProject.value,
    canDeleteProject: permissions.canDeleteProject.value,
    canEditProjectMetadata: permissions.canEditProjectMetadata.value,
    canManageProjectLifecycle: permissions.canManageProjectLifecycle.value
  };
}

function allProjectPermissions(granted: boolean) {
  return {
    canCreateProject: granted,
    canDeleteProject: granted,
    canEditProjectMetadata: granted,
    canManageProjectLifecycle: granted
  };
}

function access(role: ReturnType<typeof useProjectRole>) {
  return {
    effectiveRole: role.effectiveRole.value,
    isProjectLead: role.isProjectLead.value,
    isExplicitProjectLead: role.isExplicitProjectLead.value,
    canValidate: role.canValidate.value,
    canMap: role.canMap.value,
    canManageContributors: role.canManageContributors.value
  };
}

const LEAD_ACCESS = {
  effectiveRole: 'lead',
  isProjectLead: true,
  canValidate: true,
  canMap: true,
  canManageContributors: true
};

describe('useWorkspaceProjectPermissions', () => {
  it('allows workspace leads and project-group POCs to create projects', () => {
    expect(useWorkspaceProjectPermissions('lead', []).canCreateProject.value).toBe(true);
    expect(useWorkspaceProjectPermissions('contributor', ['poc']).canCreateProject.value).toBe(true);
    expect(useWorkspaceProjectPermissions('contributor', []).canCreateProject.value).toBe(false);
  });

  it('grants create, delete, edit-metadata and lifecycle to a workspace lead', () => {
    const permissions = useWorkspaceProjectPermissions('lead', []);

    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(true));
    expect(permissions.isWorkspaceLead.value).toBe(true);
    expect(permissions.isPoc.value).toBe(false);
  });

  it('grants create, delete, edit-metadata and lifecycle to a project-group POC with any workspace role, or none', () => {
    for (const workspaceRole of ['contributor', 'validator', undefined] as const) {
      const permissions = useWorkspaceProjectPermissions(workspaceRole, ['poc']);

      expect(projectPermissions(permissions)).toEqual(allProjectPermissions(true));
      expect(permissions.isPoc.value).toBe(true);
      expect(permissions.isWorkspaceLead.value).toBe(false);
    }
  });

  it('grants nothing to anyone else', () => {
    const others: Array<[WorkspaceRole | undefined, string[]]> = [
      ['validator', []],
      ['contributor', []],
      [undefined, []],
      ['contributor', ['osw_data_generator', 'flex_data_generator']],
      [undefined, ['member']]
    ];

    for (const [workspaceRole, tdeiRoles] of others) {
      expect(projectPermissions(useWorkspaceProjectPermissions(workspaceRole, tdeiRoles)))
        .toEqual(allProjectPermissions(false));
    }
  });

  it('updates when a workspace-role ref or the TDEI roles change', () => {
    const workspaceRole = ref<WorkspaceRole | undefined>('contributor');
    const tdeiRoles = ref<string[]>([]);
    const permissions = useWorkspaceProjectPermissions(workspaceRole, tdeiRoles);

    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(false));

    workspaceRole.value = 'lead';
    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(true));
    expect(permissions.isWorkspaceLead.value).toBe(true);

    workspaceRole.value = 'validator';
    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(false));

    tdeiRoles.value = ['poc'];
    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(true));
    expect(permissions.isPoc.value).toBe(true);

    tdeiRoles.value = [];
    expect(projectPermissions(permissions)).toEqual(allProjectPermissions(false));
  });

  it('updates when a workspace-role getter changes', () => {
    const workspace = ref<{ role?: WorkspaceRole }>({ role: 'contributor' });
    const permissions = useWorkspaceProjectPermissions(() => workspace.value.role, () => []);

    expect(permissions.canCreateProject.value).toBe(false);

    workspace.value = { role: 'lead' };
    expect(permissions.canCreateProject.value).toBe(true);
  });
});

describe('useProjectRole', () => {
  beforeEach(() => {
    getWorkspaceProjectUserRole.mockReset();
  });

  it('uses the explicit project role to grant validation access', async () => {
    getWorkspaceProjectUserRole.mockResolvedValue('validator');
    const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

    await role.promise;

    expect(role.effectiveRole.value).toBe('validator');
    expect(role.canValidate.value).toBe(true);
    expect(role.canMap.value).toBe(true);
    expect(role.roleLoadError.value).toBeNull();
  });

  it('keeps workspace lead precedence without making a redundant role request', async () => {
    const role = useProjectRole(1763, '39', 'lead-1', 'lead', []);

    await role.promise;

    expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
    expect(role.effectiveRole.value).toBe('lead');
    expect(role.canManageContributors.value).toBe(true);
  });

  it('exposes project-role request failures instead of silently treating them as no role', async () => {
    const requestError = new Error('Role service unavailable');
    getWorkspaceProjectUserRole.mockRejectedValue(requestError);
    const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

    await role.promise;

    expect(role.roleLoadError.value).toBe(requestError);
    expect(role.canValidate.value).toBe(false);
  });

  describe('lead-level access', () => {
    it('gives a workspace lead effectiveRole "lead" and every permission', async () => {
      const role = useProjectRole(1763, '39', 'lead-1', 'lead', []);

      await role.promise;

      expect(access(role)).toEqual({ ...LEAD_ACCESS, isExplicitProjectLead: false });
      expect(role.isWorkspaceLead.value).toBe(true);
      expect(role.roleLoadError.value).toBeNull();
      expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
    });

    it('gives a project-group POC effectiveRole "lead" and every permission, including managing contributors', async () => {
      const role = useProjectRole(1763, '39', 'poc-1', 'contributor', ['poc']);

      await role.promise;

      expect(access(role)).toEqual({ ...LEAD_ACCESS, isExplicitProjectLead: false });
      expect(role.roleLoadError.value).toBeNull();
      expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
    });

    it('gives a POC lead-level access whatever their workspace role, or none', async () => {
      for (const workspaceRole of ['validator', undefined] as const) {
        const role = useProjectRole(1763, '39', 'poc-1', workspaceRole, ['osw_data_generator', 'poc']);

        await role.promise;

        expect(access(role)).toEqual({ ...LEAD_ACCESS, isExplicitProjectLead: false });
      }

      expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
    });

    it('gives other TDEI roles no lead-level access', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue(null);
      const role = useProjectRole(1763, '39', 'user-1', 'contributor', ['osw_data_generator', 'member']);

      await role.promise;

      expect(role.effectiveRole.value).toBe('contributor');
      expect(role.isProjectLead.value).toBe(false);
      expect(role.canValidate.value).toBe(false);
      expect(role.canManageContributors.value).toBe(false);
    });
  });

  describe('project role', () => {
    it('requests the current user\'s role on this project', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue('contributor');
      const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

      await role.promise;

      expect(getWorkspaceProjectUserRole).toHaveBeenCalledTimes(1);
      expect(getWorkspaceProjectUserRole).toHaveBeenCalledWith(1763, '39', 'user-1');
    });

    it('lets a project validator role raise a workspace contributor to validator', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue('validator');
      const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

      await role.promise;

      expect(access(role)).toEqual({
        effectiveRole: 'validator',
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: true,
        canMap: true,
        canManageContributors: false
      });
    });

    it('replaces the workspace role even when the project role grants less', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue('contributor');
      const role = useProjectRole(1763, '39', 'user-1', 'validator', []);

      await role.promise;

      expect(access(role)).toEqual({
        effectiveRole: 'contributor',
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: false,
        canMap: true,
        canManageContributors: false
      });
    });

    it('gives a project lead lead-level access, contributor management and isExplicitProjectLead', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue('lead');
      const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

      await role.promise;

      expect(access(role)).toEqual({ ...LEAD_ACCESS, isExplicitProjectLead: true });
      expect(role.isWorkspaceLead.value).toBe(false);
    });
  });

  describe('falling back to the workspace role', () => {
    it('applies the workspace role when the user has no project role', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue(null);
      const role = useProjectRole(1763, '39', 'user-1', 'validator', []);

      await role.promise;

      expect(access(role)).toEqual({
        effectiveRole: 'validator',
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: true,
        canMap: true,
        canManageContributors: false
      });
    });

    it('applies the workspace role without a request when there is no current user', async () => {
      const role = useProjectRole(1763, '39', null, 'contributor', []);

      await role.promise;

      expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
      expect(access(role)).toEqual({
        effectiveRole: 'contributor',
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: false,
        canMap: true,
        canManageContributors: false
      });
    });

    it('has no effective role, and cannot map, with neither a workspace nor a project role', async () => {
      getWorkspaceProjectUserRole.mockResolvedValue(null);
      const role = useProjectRole(1763, '39', 'user-1', undefined, []);

      await role.promise;

      expect(access(role)).toEqual({
        effectiveRole: null,
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: false,
        canMap: false,
        canManageContributors: false
      });
    });

    it('has no effective role with no workspace role and no current user', async () => {
      const role = useProjectRole(1763, '39', null, undefined, []);

      await role.promise;

      expect(getWorkspaceProjectUserRole).not.toHaveBeenCalled();
      expect(role.effectiveRole.value).toBeNull();
      expect(role.canMap.value).toBe(false);
    });
  });

  describe('a failed role request', () => {
    it('sets roleLoadError, grants no project-level access, and still resolves the promise', async () => {
      const requestError = new Error('Role service unavailable');
      getWorkspaceProjectUserRole.mockRejectedValue(requestError);
      const role = useProjectRole(1763, '39', 'user-1', 'contributor', []);

      await expect(role.promise).resolves.toBeUndefined();

      expect(role.roleLoadError.value).toBe(requestError);
      expect(access(role)).toEqual({
        effectiveRole: 'contributor',
        isProjectLead: false,
        isExplicitProjectLead: false,
        canValidate: false,
        canMap: true,
        canManageContributors: false
      });
    });
  });
});
