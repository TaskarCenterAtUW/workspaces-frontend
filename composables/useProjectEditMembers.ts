// Test outline → generated in test/unit/composables/useProjectEditMembers.test.ts and test/e2e/project-edit.spec.ts
// @test e2e: on the Edit Project page's Team Members section, a failed user search shows an error toast with the API's message, and the results don't say "No users match your search."
// @test e2e: while one member's role change is still saving, the lead can add someone else; that member's role select and Remove, and the page's Cancel, stay disabled until their own change ends, even once the person added meanwhile is done (whose controls come back then); the member's new role still shows after the reload that follows the add, though that list has their old role; if that role change then fails, the member's old role comes back and the person added meanwhile stays listed
// @test e2e: if that role change is saved but the reload after it fails, a warning says "Contributor role updated, but the team list could not be refreshed." and the member keeps showing the new role, though the reload after the add had their old one
// @test unit: editableMembers starts as the initial contributors with an empty e-mail; on mount the project group's users are loaded and matching members take their e-mail and display name; if that load fails, members keep the API's names and no error shows
// @test unit: leadMemberCount counts lead members; isMemberRemovalLocked is true only for a lead; memberRoleOptions (PROJECT_MEMBER_ROLE_OPTIONS) is Validator and Contributor, with no Lead
// @test unit: a non-blank memberSearchQuery sets memberSearchLoading at once and, 250 ms after the last change, sends one search of the project group's users with the trimmed text; results leave out current members, found users fill in matching members' e-mails and names, and loading ends
// @test unit: a blank or whitespace query clears the results and loading without a request; a response or failure for an earlier query, or arriving after unmount, is ignored, and unmount cancels a pending search
// @test unit: a failed search ends loading, clears the results, sets memberSearchFailed until the query changes (so the page doesn't say "No users match your search.") and shows an error toast (the API's message, else "Failed to load workspace users")
// @test unit: getSearchResultRole is "contributor" until updateSearchResultRole sets "validator" or "contributor" for that user; "lead" and other values are ignored
// @test unit: addMember POSTs { user_id, role } with the user's authUid and chosen role, adds them to editableMembers with their e-mail and display name, clears the search query and results, then reloads the members from the API (keeping known e-mails); a current member is not re-added
// @test unit: updateMemberRole shows the new role at once, PUTs it and reloads the members; a failed PUT puts back only that member's old role, keeping changes to other members saved meanwhile; it sends nothing for a lead member, for a "lead" or unknown role, or for the member's current role
// @test unit: while a role change saves, members reloaded after another change (an add, removal or role change) still show its new role, though the reloaded list has the old one; once it ends its result stands: the new role when saved, even if the reload after it fails, else that member's old role alone
// @test unit: removeMember asks first ("Remove Contributor", "Remove <name> from this project?", a danger-styled Remove and Cancel); Cancel sends nothing; Remove DELETEs the role, drops the member and reloads; a lead is never removed: it toasts "At least one lead must remain on the project." without asking
// @test unit: a failed add, role change or removal toasts the API's message, else "Failed to add contributor" / "Failed to update contributor role" / "Failed to remove contributor", and leaves the members as they were; a failed add also keeps the search query and results
// @test unit: if the reload after a saved add, role change or removal fails, the change stays and a warning toast says "Contributor added, but the team list could not be refreshed." / "Contributor role updated, but the team list could not be refreshed." / "Contributor removed, but the team list could not be refreshed."
// @test unit: mutatingMemberIds lists the user's id while their add, role change or removal is in flight, and drops it once that ends, whether it succeeded or failed; when several people are changed at once, each stays listed until their own change ends

import { toast } from 'vue3-toastify';

import { resolveHttpErrorMessage } from '~/services/http';
import { workspaceProjectsClient } from '~/services/index';
import { listProjectGroupUsers } from '~/services/project-wizard-users';

import type { ProjectWizardWorkspaceUser } from '~/types/project-wizard';
import type { WorkspaceProjectContributor, WorkspaceProjectContributorRole } from '~/types/projects';

export interface EditableProjectMember {
  email: string;
  id: string;
  name: string;
  role: WorkspaceProjectContributorRole;
}

const MEMBER_SEARCH_DEBOUNCE_MS = 250;

export const PROJECT_MEMBER_ROLE_OPTIONS: Array<{
  label: string;
  value: WorkspaceProjectContributorRole;
}> = [
  { label: 'Validator', value: 'validator' },
  { label: 'Contributor', value: 'contributor' },
];

export function useProjectEditMembers(options: {
  initialContributors: WorkspaceProjectContributor[];
  projectGroupId: string;
  projectId: string;
  workspaceId: number;
}) {
  const { create } = useModal();
  const projectContributors = ref(options.initialContributors);
  const knownUsers = ref<ProjectWizardWorkspaceUser[]>([]);
  const memberSearchFailed = ref(false);
  const memberSearchLoading = ref(false);
  const memberSearchQuery = ref('');
  const memberSearchResults = ref<ProjectWizardWorkspaceUser[]>([]);
  const searchResultRoles = ref<Record<string, WorkspaceProjectContributorRole>>({});
  // The users whose add, role change or removal is in flight, each listed until their own change
  // ends, so one change ending doesn't free another person's controls while theirs still saves.
  const mutatingMemberIds = ref<string[]>([]);
  // The new role of each member whose role change is still saving. A list reloaded meanwhile, after
  // someone else's change, may still have their old role, so the new one shows over it until
  // their change ends.
  const pendingRoles = new Map<string, WorkspaceProjectContributorRole>();
  const editableMembers = ref<EditableProjectMember[]>([]);
  let memberSearchDebounce: ReturnType<typeof setTimeout> | undefined;
  let memberSearchRequestId = 0;

  const selectedMemberIds = computed(() =>
    new Set(editableMembers.value.map(member => member.id)),
  );
  const leadMemberCount = computed(() =>
    editableMembers.value.filter(member => member.role === 'lead').length,
  );

  initializeEditableMembers();

  watch(memberSearchQuery, (query) => {
    if (memberSearchDebounce) {
      clearTimeout(memberSearchDebounce);
    }

    memberSearchFailed.value = false;

    if (!query.trim()) {
      memberSearchRequestId += 1;
      memberSearchResults.value = [];
      memberSearchLoading.value = false;
      return;
    }

    memberSearchLoading.value = true;
    const requestId = ++memberSearchRequestId;
    memberSearchDebounce = setTimeout(() => {
      void searchUsers(query, requestId);
    }, MEMBER_SEARCH_DEBOUNCE_MS);
  });

  onMounted(() => void preloadKnownUsers());
  onBeforeUnmount(() => {
    if (memberSearchDebounce) {
      clearTimeout(memberSearchDebounce);
    }
    memberSearchRequestId += 1;
  });

  function initializeEditableMembers() {
    editableMembers.value = projectContributors.value.map((contributor) => {
      const matchedUser = knownUsers.value.find(user => user.authUid === contributor.id);
      return {
        email: matchedUser?.email ?? '',
        id: contributor.id,
        name: matchedUser?.displayName ?? contributor.name,
        role: pendingRoles.get(contributor.id) ?? contributor.role
      };
    });
  }

  function mergeKnownUsers(users: ProjectWizardWorkspaceUser[]) {
    const mergedUsers = new Map(knownUsers.value.map(user => [user.authUid, user]));
    for (const user of users) {
      mergedUsers.set(user.authUid, user);
    }

    knownUsers.value = [...mergedUsers.values()];
    editableMembers.value = editableMembers.value.map((member) => {
      const matchedUser = mergedUsers.get(member.id);
      return matchedUser
        ? { ...member, email: matchedUser.email, name: matchedUser.displayName }
        : member;
    });
  }

  async function preloadKnownUsers() {
    try {
      mergeKnownUsers(await listProjectGroupUsers(options.projectGroupId, 'contributor'));
    }
    catch {
      // Contributor data returned by the project API remains usable without enrichment.
    }
  }

  async function searchUsers(query: string, requestId: number) {
    try {
      const users = await listProjectGroupUsers(options.projectGroupId, 'contributor', query.trim());
      if (requestId !== memberSearchRequestId) return;
      mergeKnownUsers(users);
      memberSearchResults.value = users.filter(user => !selectedMemberIds.value.has(user.authUid));
    }
    catch (error) {
      // Report the failure, so it doesn't read as a search that matched nobody.
      const message = await resolveHttpErrorMessage(error, 'Failed to load workspace users');
      if (requestId !== memberSearchRequestId) return;
      memberSearchResults.value = [];
      memberSearchFailed.value = true;
      toast.error(message);
    }
    finally {
      if (requestId === memberSearchRequestId) memberSearchLoading.value = false;
    }
  }

  async function refreshProjectContributors() {
    projectContributors.value = await workspaceProjectsClient.getWorkspaceProjectRoles(
      options.workspaceId,
      options.projectId,
    );
    initializeEditableMembers();
  }

  async function refreshAfterPersistedMutation(message: string) {
    try {
      await refreshProjectContributors();
    }
    catch {
      toast.warning(message);
    }
  }

  function setMemberMutating(userId: string, mutating: boolean) {
    const others = mutatingMemberIds.value.filter(id => id !== userId);
    mutatingMemberIds.value = mutating ? [...others, userId] : others;
  }

  function getSearchResultRole(userId: string): WorkspaceProjectContributorRole {
    return searchResultRoles.value[userId] ?? 'contributor';
  }

  function updateSearchResultRole(userId: string, nextRole: string | number | null) {
    if (!isAssignableProjectRole(nextRole)) return;
    searchResultRoles.value = { ...searchResultRoles.value, [userId]: nextRole };
  }

  async function addMember(user: ProjectWizardWorkspaceUser) {
    if (selectedMemberIds.value.has(user.authUid)) return;
    const role = getSearchResultRole(user.authUid);
    if (!isAssignableProjectRole(role)) return;
    setMemberMutating(user.authUid, true);
    try {
      await workspaceProjectsClient.addWorkspaceProjectRole(options.workspaceId, options.projectId, {
        role,
        userId: user.authUid,
      });
    }
    catch (error) {
      toast.error(await resolveHttpErrorMessage(error, 'Failed to add contributor'));
      setMemberMutating(user.authUid, false);
      return;
    }

    editableMembers.value = [
      ...editableMembers.value,
      {
        email: user.email,
        id: user.authUid,
        name: user.displayName,
        role,
      },
    ];
    memberSearchQuery.value = '';
    memberSearchResults.value = [];
    await refreshAfterPersistedMutation(
      'Contributor added, but the team list could not be refreshed.',
    );
    setMemberMutating(user.authUid, false);
  }

  async function persistMemberRole(member: EditableProjectMember, nextRole: WorkspaceProjectContributorRole) {
    try {
      await workspaceProjectsClient.updateWorkspaceProjectRole(
        options.workspaceId,
        options.projectId,
        member.id,
        nextRole,
      );
      return true;
    }
    catch (error) {
      toast.error(await resolveHttpErrorMessage(error, 'Failed to update contributor role'));
      return false;
    }
  }

  async function updateMemberRole(member: EditableProjectMember, nextRole: string | number | null) {
    if (
      member.role === 'lead'
      || !isAssignableProjectRole(nextRole)
      || member.role === nextRole
    ) return;

    editableMembers.value = editableMembers.value.map(candidate =>
      candidate.id === member.id ? { ...candidate, role: nextRole } : candidate,
    );
    pendingRoles.set(member.id, nextRole);
    setMemberMutating(member.id, true);
    const persisted = await persistMemberRole(member, nextRole);

    if (!persisted) {
      // Put back only this member's role: other changes saved meanwhile stay.
      pendingRoles.delete(member.id);
      editableMembers.value = editableMembers.value.map(candidate =>
        candidate.id === member.id ? { ...candidate, role: member.role } : candidate
      );
      setMemberMutating(member.id, false);
      return;
    }

    // Saved, so the new role stands, whether or not the reload works.
    await refreshAfterPersistedMutation(
      'Contributor role updated, but the team list could not be refreshed.',
    );
    pendingRoles.delete(member.id);
    setMemberMutating(member.id, false);
  }

  async function removeMember(member: EditableProjectMember) {
    if (isMemberRemovalLocked(member)) {
      toast.error('At least one lead must remain on the project.');
      return;
    }

    const value = await create({
      title: 'Remove Contributor',
      body: `Remove ${member.name} from this project?`,
      okTitle: 'Remove',
      okVariant: 'danger',
      cancelTitle: 'Cancel',
      cancelClass: 'btn-link',
      cancelVariant: null,
    }).show();
    if (!value?.ok) return;

    setMemberMutating(member.id, true);
    try {
      await workspaceProjectsClient.deleteWorkspaceProjectRole(
        options.workspaceId,
        options.projectId,
        member.id,
      );
    }
    catch (error) {
      toast.error(await resolveHttpErrorMessage(error, 'Failed to remove contributor'));
      setMemberMutating(member.id, false);
      return;
    }

    editableMembers.value = editableMembers.value.filter(candidate => candidate.id !== member.id);
    await refreshAfterPersistedMutation(
      'Contributor removed, but the team list could not be refreshed.',
    );
    setMemberMutating(member.id, false);
  }

  function isMemberRemovalLocked(member: EditableProjectMember) {
    return member.role === 'lead';
  }

  return {
    addMember,
    editableMembers,
    getSearchResultRole,
    isMemberRemovalLocked,
    leadMemberCount,
    memberRoleOptions: PROJECT_MEMBER_ROLE_OPTIONS,
    memberSearchFailed,
    memberSearchLoading,
    memberSearchQuery,
    memberSearchResults,
    mutatingMemberIds,
    removeMember,
    updateMemberRole,
    updateSearchResultRole,
  };
}

function isAssignableProjectRole(
  value: unknown,
): value is Exclude<WorkspaceProjectContributorRole, 'lead'> {
  return value === 'validator' || value === 'contributor';
}
