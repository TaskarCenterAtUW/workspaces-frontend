// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { toast } from 'vue3-toastify';
import {
  PROJECT_MEMBER_ROLE_OPTIONS,
  useProjectEditMembers
} from '~/composables/useProjectEditMembers';
import { server } from '../../mocks/server';
import { PROJECT_GROUP_ID, TEST_API_BASE, USER_ID } from '../../mocks/fixtures';

import type { ProjectWizardWorkspaceUser } from '~/types/project-wizard';
import type { WorkspaceProjectContributor, WorkspaceProjectRoleApiItem } from '~/types/projects';
import type { TdeiUserItem } from '~/types/tdei';

// Real clients over MSW: only HTTP is stubbed.
vi.mock('~/services/index', async () => {
  const { WorkspaceProjectsClient } = await import('~/services/projects');
  const { TdeiUserClient } = await import('~/services/tdei');
  const { TEST_API_BASE: base } = await import('../../mocks/fixtures');
  const fakeTdei = {
    sendProtectedRequest: async (request: (accessToken: string) => Promise<Response>) => await request('test-access-token'),
    auth: {}
  } as unknown as import('~/services/tdei').TdeiClient;

  return {
    tdeiUserClient: new TdeiUserClient(`${base}tdei-user/`, fakeTdei),
    workspaceProjectsClient: new WorkspaceProjectsClient(base, fakeTdei)
  };
});

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
mockNuxtImport('useModal', () => () => ({ create }));

const ANN = '44444444-4444-4444-8444-444444444444';
const BOB = '55555555-5555-4555-8555-555555555555';
const CARL = '66666666-6666-4666-8666-666666666666';

const USERS_URL = `${TEST_API_BASE}tdei-user/project-group/:projectGroupId/users`;
const ROLES_URL = `${TEST_API_BASE}workspaces/1/tasking/projects/18/roles`;

function tdeiUser(userId: string, firstName: string, lastName: string): TdeiUserItem {
  return {
    user_id: userId,
    first_name: firstName,
    last_name: lastName,
    email: `${firstName.toLowerCase()}@example.com`,
    username: firstName.toLowerCase(),
    phone: '',
    roles: []
  };
}

// The project group's users in TDEI. Their names differ from the names the roles API
// gives, so tests can tell where a member's name came from.
const TDEI_USERS = [
  tdeiUser(USER_ID, 'Tess', 'Lead'),
  tdeiUser(ANN, 'Ann', 'Andrews'),
  tdeiUser(BOB, 'Bob', 'Baker'),
  tdeiUser(CARL, 'Carl', 'Cole')
];

function roleRow(userId: string, userName: string, role: WorkspaceProjectRoleApiItem['role']): WorkspaceProjectRoleApiItem {
  return { user_id: userId, user_name: userName, role, updated_at: '2026-01-15T12:00:00.000Z' };
}

function contributorFrom(row: WorkspaceProjectRoleApiItem): WorkspaceProjectContributor {
  return { id: row.user_id, name: row.user_name, role: row.role, updatedAt: new Date(row.updated_at) };
}

function asWorkspaceUser(user: TdeiUserItem): ProjectWizardWorkspaceUser {
  return {
    authUid: user.user_id,
    displayName: `${user.first_name} ${user.last_name}`,
    email: user.email,
    role: 'contributor'
  };
}

const bobUser = asWorkspaceUser(TDEI_USERS[2]!);

// A small fake of the backend's roles table.
let serverRoles: WorkspaceProjectRoleApiItem[] = [];
let userSearches: string[] = [];
let roleRequests: string[] = [];

interface Reply {
  status: number;
  body?: unknown;
}

// Requests named in `held` wait until released, then answer as the release says (or
// normally). Requests named in `failing` answer with that error once.
const held = new Set<string>();
const waiting = new Map<string, (reply?: Reply) => void>();
const failing = new Map<string, Reply>();

function hold(key: string) {
  held.add(key);
}

function failNext(key: string, reply: Reply) {
  failing.set(key, reply);
}

async function release(key: string, reply?: Reply) {
  await vi.waitFor(() => expect(waiting.has(key)).toBe(true));
  const respond = waiting.get(key)!;
  waiting.delete(key);
  respond(reply);
}

async function replyFor(key: string): Promise<Reply | undefined> {
  if (held.delete(key)) {
    return await new Promise<Reply | undefined>((resolve) => {
      waiting.set(key, resolve);
    });
  }

  const failure = failing.get(key);
  failing.delete(key);
  return failure;
}

function errorResponse(reply: Reply) {
  return reply.body === undefined
    ? new HttpResponse(null, { status: reply.status })
    : HttpResponse.json(reply.body as Record<string, unknown>, { status: reply.status });
}

function stubApi() {
  server.use(
    http.get(USERS_URL, async ({ request }) => {
      const searchText = new URL(request.url).searchParams.get('searchText') ?? '';
      userSearches.push(searchText);
      const reply = await replyFor(`users:${searchText}`);
      if (reply && reply.status >= 400) return errorResponse(reply);
      const text = searchText.toLowerCase();
      return HttpResponse.json(TDEI_USERS.filter(user =>
        `${user.first_name} ${user.last_name} ${user.email}`.toLowerCase().includes(text)
      ));
    }),
    http.get(ROLES_URL, async () => {
      roleRequests.push('GET');
      const reply = await replyFor('GET');
      if (reply && reply.status >= 400) return errorResponse(reply);
      return HttpResponse.json({ results: serverRoles });
    }),
    http.post(ROLES_URL, async ({ request }) => {
      const body = await request.json() as { user_id: string; role: WorkspaceProjectRoleApiItem['role'] };
      roleRequests.push(`POST ${JSON.stringify(body)}`);
      const reply = await replyFor('POST');
      if (reply && reply.status >= 400) return errorResponse(reply);
      const added = roleRow(body.user_id, 'Bob from API', body.role);
      serverRoles = [...serverRoles, added];
      return HttpResponse.json(added, { status: 201 });
    }),
    http.put(`${ROLES_URL}/:userId`, async ({ params, request }) => {
      const userId = String(params.userId);
      const body = await request.json() as { role: WorkspaceProjectRoleApiItem['role'] };
      roleRequests.push(`PUT ${userId} ${JSON.stringify(body)}`);
      const reply = await replyFor(`PUT ${userId}`);
      if (reply && reply.status >= 400) return errorResponse(reply);
      serverRoles = serverRoles.map(row => row.user_id === userId ? { ...row, role: body.role } : row);
      return HttpResponse.json(serverRoles.find(row => row.user_id === userId)!);
    }),
    http.delete(`${ROLES_URL}/:userId`, async ({ params }) => {
      const userId = String(params.userId);
      roleRequests.push(`DELETE ${userId}`);
      const reply = await replyFor(`DELETE ${userId}`);
      if (reply && reply.status >= 400) return errorResponse(reply);
      serverRoles = serverRoles.filter(row => row.user_id !== userId);
      return new HttpResponse(null, { status: 204 });
    })
  );
}

// Some tests fake setTimeout for the search debounce; waits for stray responses use the real one.
const realSetTimeout = globalThis.setTimeout;

function pause() {
  return new Promise(resolve => realSetTimeout(resolve, 20));
}

const mounted: { unmount(): void }[] = [];
let toastError: ReturnType<typeof vi.spyOn>;
let toastWarning: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  serverRoles = [
    roleRow(USER_ID, 'Tester', 'lead'),
    roleRow(ANN, 'Ann from API', 'contributor'),
    roleRow(CARL, 'Carl from API', 'contributor')
  ];
  userSearches = [];
  roleRequests = [];
  held.clear();
  waiting.clear();
  failing.clear();
  create.mockReset();
  toastError = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id');
  toastWarning = vi.spyOn(toast, 'warning').mockImplementation(() => 'toast-id');
  stubApi();
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  toastError.mockRestore();
  toastWarning.mockRestore();
  vi.useRealTimers();
});

async function mountMembers(initialContributors = serverRoles.map(contributorFrom)) {
  let members!: ReturnType<typeof useProjectEditMembers>;
  const Host = defineComponent({
    setup() {
      members = useProjectEditMembers({
        initialContributors,
        projectGroupId: PROJECT_GROUP_ID,
        projectId: '18',
        workspaceId: 1
      });
      return () => h('div');
    }
  });
  const wrapper = await mountSuspended(Host);
  mounted.push(wrapper);
  return { members, wrapper };
}

type Members = ReturnType<typeof useProjectEditMembers>;

// Mount, and let the on-mount user preload finish.
async function mountLoaded() {
  const result = await mountMembers();
  await vi.waitFor(() => expect(result.members.editableMembers.value[1]?.email).toBe('ann@example.com'));
  return result;
}

function shown(members: Members) {
  return members.editableMembers.value.map(member => `${member.name}:${member.role}`);
}

function member(members: Members, id: string) {
  return members.editableMembers.value.find(candidate => candidate.id === id)!;
}

// The busy members' ids, sorted: the order they're listed in means nothing.
function busyIds(members: Members) {
  return [...members.mutatingMemberIds.value].sort();
}

function resultIds(members: Members) {
  return members.memberSearchResults.value.map(user => user.authUid);
}

async function searchFor(members: Members, query: string) {
  members.memberSearchQuery.value = query;
  await nextTick();
  await vi.advanceTimersByTimeAsync(250);
}

function confirmWith(ok: boolean) {
  create.mockReturnValue({ show: vi.fn().mockResolvedValue({ ok }) });
}

describe('useProjectEditMembers', () => {
  // @test unit: editableMembers starts as the initial contributors with an empty e-mail; on mount the project group's users are loaded and matching members take their e-mail and display name; if that load fails, members keep the API's names and no error shows
  it('starts from the initial contributors, then fills in e-mails and names from the project group', async () => {
    hold('users:');
    const { members } = await mountMembers();

    expect(members.editableMembers.value).toEqual([
      { email: '', id: USER_ID, name: 'Tester', role: 'lead' },
      { email: '', id: ANN, name: 'Ann from API', role: 'contributor' },
      { email: '', id: CARL, name: 'Carl from API', role: 'contributor' }
    ]);

    await release('users:');

    await vi.waitFor(() => expect(members.editableMembers.value).toEqual([
      { email: 'tess@example.com', id: USER_ID, name: 'Tess Lead', role: 'lead' },
      { email: 'ann@example.com', id: ANN, name: 'Ann Andrews', role: 'contributor' },
      { email: 'carl@example.com', id: CARL, name: 'Carl Cole', role: 'contributor' }
    ]));
    expect(userSearches).toEqual(['']);
  });

  it('keeps the API\'s names, quietly, when the project group\'s users can\'t be loaded', async () => {
    hold('users:');
    const { members } = await mountMembers();

    await release('users:', { status: 500 });
    await vi.waitFor(() => expect(waiting.size).toBe(0));
    await pause();

    expect(shown(members)).toEqual(['Tester:lead', 'Ann from API:contributor', 'Carl from API:contributor']);
    expect(members.editableMembers.value.map(candidate => candidate.email)).toEqual(['', '', '']);
    expect(toastError).not.toHaveBeenCalled();
  });

  // @test unit: leadMemberCount counts lead members; isMemberRemovalLocked is true only for a lead; memberRoleOptions (PROJECT_MEMBER_ROLE_OPTIONS) is Validator and Contributor, with no Lead
  it('counts leads, locks only leads against removal, and offers Validator and Contributor', async () => {
    const { members } = await mountMembers([
      ...serverRoles.map(contributorFrom),
      contributorFrom(roleRow(BOB, 'Bob', 'lead'))
    ]);

    expect(members.leadMemberCount.value).toBe(2);
    expect(members.isMemberRemovalLocked(member(members, USER_ID))).toBe(true);
    expect(members.isMemberRemovalLocked(member(members, ANN))).toBe(false);
    expect(members.memberRoleOptions).toEqual([
      { label: 'Validator', value: 'validator' },
      { label: 'Contributor', value: 'contributor' }
    ]);
    expect(PROJECT_MEMBER_ROLE_OPTIONS).toBe(members.memberRoleOptions);
  });

  // @test unit: a non-blank memberSearchQuery sets memberSearchLoading at once and, 250 ms after the last change, sends one search of the project group's users with the trimmed text; results leave out current members, found users fill in matching members' e-mails and names, and loading ends
  it('searches once, 250 ms after the last change, with the trimmed text', async () => {
    // No preload enrichment yet, so the search is what fills in Ann's details.
    hold('users:');
    const { members } = await mountMembers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    members.memberSearchQuery.value = 'a';
    await nextTick();
    expect(members.memberSearchLoading.value).toBe(true);
    await vi.advanceTimersByTimeAsync(200);

    members.memberSearchQuery.value = '  an  ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(249);
    expect(userSearches).toEqual(['']);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(members.memberSearchLoading.value).toBe(false));

    // Only Ann matches "an": as a member she is left out of the results, but takes her
    // e-mail and name from them.
    expect(userSearches).toEqual(['', 'an']);
    expect(resultIds(members)).toEqual([]);
    expect(member(members, ANN)).toMatchObject({ email: 'ann@example.com', name: 'Ann Andrews' });

    await searchFor(members, 'b');
    await vi.waitFor(() => expect(members.memberSearchLoading.value).toBe(false));
    expect(userSearches).toEqual(['', 'an', 'b']);
    expect(resultIds(members)).toEqual([BOB]);
    expect(members.memberSearchResults.value[0]).toEqual(bobUser);
  });

  // @test unit: a blank or whitespace query clears the results and loading without a request; a response or failure for an earlier query, or arriving after unmount, is ignored, and unmount cancels a pending search
  it('clears the results for a blank query, without a request', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(resultIds(members)).toEqual([BOB]));

    members.memberSearchQuery.value = 'bo';
    await nextTick();
    expect(members.memberSearchLoading.value).toBe(true);
    members.memberSearchQuery.value = '   ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(500);

    expect(resultIds(members)).toEqual([]);
    expect(members.memberSearchLoading.value).toBe(false);
    expect(userSearches).toEqual(['', 'bob']);
  });

  it('ignores a response or a failure for an earlier query', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    hold('users:ann');
    await searchFor(members, 'ann');
    await vi.waitFor(() => expect(waiting.has('users:ann')).toBe(true));
    hold('users:carl');
    await searchFor(members, 'carl');
    await vi.waitFor(() => expect(waiting.has('users:carl')).toBe(true));
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(resultIds(members)).toEqual([BOB]));

    await release('users:ann', { status: 200 });
    await release('users:carl', { status: 503, body: { message: 'TDEI user service unavailable' } });
    await pause();

    expect(resultIds(members)).toEqual([BOB]);
    expect(members.memberSearchLoading.value).toBe(false);
    expect(members.memberSearchFailed.value).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('ignores a response or a failure that arrives after unmount', async () => {
    const { members, wrapper } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    hold('users:bob');
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(waiting.has('users:bob')).toBe(true));

    wrapper.unmount();
    await release('users:bob');
    await pause();

    expect(resultIds(members)).toEqual([]);

    const second = await mountLoaded();
    hold('users:carl');
    await searchFor(second.members, 'carl');
    await vi.waitFor(() => expect(waiting.has('users:carl')).toBe(true));
    second.wrapper.unmount();
    await release('users:carl', { status: 500 });
    await pause();

    expect(second.members.memberSearchFailed.value).toBe(false);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('cancels a pending search on unmount', async () => {
    const { members, wrapper } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    members.memberSearchQuery.value = 'bob';
    await nextTick();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(500);

    expect(userSearches).toEqual(['']);
  });

  // @test unit: a failed search ends loading, clears the results, sets memberSearchFailed until the query changes (so the page doesn't say "No users match your search.") and shows an error toast (the API's message, else "Failed to load workspace users")
  it('reports a failed search with the API\'s message, rather than as no matches', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(resultIds(members)).toEqual([BOB]));

    failNext('users:bo', { status: 503, body: { message: 'TDEI user service unavailable' } });
    await searchFor(members, 'bo');

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('TDEI user service unavailable'));
    expect(members.memberSearchLoading.value).toBe(false);
    expect(resultIds(members)).toEqual([]);
    expect(members.memberSearchFailed.value).toBe(true);

    members.memberSearchQuery.value = 'b';
    await nextTick();
    expect(members.memberSearchFailed.value).toBe(false);
  });

  it('falls back to "Failed to load workspace users" when the API gives no message', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    failNext('users:bob', { status: 500 });
    await searchFor(members, 'bob');

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to load workspace users'));
    expect(members.memberSearchFailed.value).toBe(true);
    expect(members.memberSearchLoading.value).toBe(false);
  });

  // @test unit: getSearchResultRole is "contributor" until updateSearchResultRole sets "validator" or "contributor" for that user; "lead" and other values are ignored
  it('remembers a role picked for a search result, ignoring lead and unknown roles', async () => {
    const { members } = await mountMembers();
    expect(members.getSearchResultRole(BOB)).toBe('contributor');

    members.updateSearchResultRole(BOB, 'validator');
    expect(members.getSearchResultRole(BOB)).toBe('validator');
    expect(members.getSearchResultRole(CARL)).toBe('contributor');

    members.updateSearchResultRole(BOB, 'lead');
    members.updateSearchResultRole(BOB, 'admin');
    members.updateSearchResultRole(BOB, null);
    members.updateSearchResultRole(BOB, 3);
    expect(members.getSearchResultRole(BOB)).toBe('validator');

    members.updateSearchResultRole(BOB, 'contributor');
    expect(members.getSearchResultRole(BOB)).toBe('contributor');
  });

  // @test unit: addMember POSTs { user_id, role } with the user's authUid and chosen role, adds them to editableMembers with their e-mail and display name, clears the search query and results, then reloads the members from the API (keeping known e-mails); a current member is not re-added
  it('adds a member, then reloads the list from the API', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(resultIds(members)).toEqual([BOB]));
    members.updateSearchResultRole(BOB, 'validator');

    await members.addMember(bobUser);

    expect(roleRequests).toEqual([`POST {"user_id":"${BOB}","role":"validator"}`, 'GET']);
    expect(members.memberSearchQuery.value).toBe('');
    expect(resultIds(members)).toEqual([]);
    // The reloaded list, with names and e-mails from the project group's users.
    expect(members.editableMembers.value).toEqual([
      { email: 'tess@example.com', id: USER_ID, name: 'Tess Lead', role: 'lead' },
      { email: 'ann@example.com', id: ANN, name: 'Ann Andrews', role: 'contributor' },
      { email: 'carl@example.com', id: CARL, name: 'Carl Cole', role: 'contributor' },
      { email: 'bob@example.com', id: BOB, name: 'Bob Baker', role: 'validator' }
    ]);
  });

  it('lists the added member at once, before the reload arrives', async () => {
    const { members } = await mountLoaded();
    hold('GET');

    const adding = members.addMember({ ...bobUser, displayName: 'Bobby' });
    await vi.waitFor(() => expect(waiting.has('GET')).toBe(true));

    expect(member(members, BOB)).toEqual({ email: 'bob@example.com', id: BOB, name: 'Bobby', role: 'contributor' });
    await release('GET');
    await adding;
  });

  it('doesn\'t add someone who is already a member', async () => {
    const { members } = await mountLoaded();

    await members.addMember(asWorkspaceUser(TDEI_USERS[1]!));

    expect(roleRequests).toEqual([]);
    expect(members.mutatingMemberIds.value).toEqual([]);
  });

  // @test unit: updateMemberRole shows the new role at once, PUTs it and reloads the members; a failed PUT puts back only that member's old role, keeping changes to other members saved meanwhile; it sends nothing for a lead member, for a "lead" or unknown role, or for the member's current role
  it('shows a role change at once, saves it and reloads', async () => {
    const { members } = await mountLoaded();
    hold(`PUT ${ANN}`);

    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));
    expect(member(members, ANN).role).toBe('validator');

    await release(`PUT ${ANN}`);
    await changing;

    expect(roleRequests).toEqual([`PUT ${ANN} {"role":"validator"}`, 'GET']);
    expect(member(members, ANN)).toEqual({ email: 'ann@example.com', id: ANN, name: 'Ann Andrews', role: 'validator' });
  });

  it('puts back only that member\'s role when the save fails, keeping a member added meanwhile', async () => {
    const { members } = await mountLoaded();
    hold(`PUT ${ANN}`);
    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));

    await members.addMember(bobUser);
    // The reload after the add still has Ann's old role; her new one shows until her change ends.
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:validator', 'Carl Cole:contributor', 'Bob Baker:contributor']);

    await release(`PUT ${ANN}`, { status: 504, body: { detail: 'Gateway timeout' } });
    await changing;

    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:contributor', 'Carl Cole:contributor', 'Bob Baker:contributor']);
    expect(toastError).toHaveBeenCalledWith('Gateway timeout');
  });

  it('keeps another member\'s role saved meanwhile when a role change fails', async () => {
    const { members } = await mountLoaded();
    hold(`PUT ${ANN}`);
    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));

    await members.updateMemberRole(member(members, CARL), 'validator');
    expect(member(members, CARL).role).toBe('validator');
    expect(member(members, ANN).role).toBe('validator');

    await release(`PUT ${ANN}`, { status: 500 });
    await changing;

    expect(member(members, ANN).role).toBe('contributor');
    expect(member(members, CARL).role).toBe('validator');
  });

  it('sends nothing for a lead, a lead or unknown role, or the current role', async () => {
    const { members } = await mountLoaded();

    await members.updateMemberRole(member(members, USER_ID), 'contributor');
    await members.updateMemberRole(member(members, ANN), 'lead');
    await members.updateMemberRole(member(members, ANN), 'admin');
    await members.updateMemberRole(member(members, ANN), null);
    await members.updateMemberRole(member(members, ANN), 'contributor');

    expect(roleRequests).toEqual([]);
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:contributor', 'Carl Cole:contributor']);
  });

  // @test unit: while a role change saves, members reloaded after another change (an add, removal or role change) still show its new role, though the reloaded list has the old one; once it ends its result stands: the new role when saved, even if the reload after it fails, else that member's old role alone
  it.each<[string, (members: Members) => Promise<void>]>([
    ['an add', members => members.addMember(bobUser)],
    ['a removal', members => members.removeMember(member(members, CARL))],
    ['a role change', members => members.updateMemberRole(member(members, CARL), 'validator')]
  ])('keeps showing a role change still saving when the members are reloaded after %s', async (_, change) => {
    const { members } = await mountLoaded();
    confirmWith(true);
    hold(`PUT ${ANN}`);
    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));

    await change(members);

    // That change's reload has Ann's old role: her save hasn't reached the API yet.
    expect(roleRequests.filter(request => request === 'GET')).toHaveLength(1);
    expect(serverRoles.find(row => row.user_id === ANN)!.role).toBe('contributor');
    expect(member(members, ANN).role).toBe('validator');

    await release(`PUT ${ANN}`);
    await changing;

    expect(member(members, ANN).role).toBe('validator');
  });

  it('keeps the new role once saved, even if the reload after it fails', async () => {
    const { members } = await mountLoaded();
    hold(`PUT ${ANN}`);
    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));
    await members.addMember(bobUser);

    failNext('GET', { status: 500 });
    await release(`PUT ${ANN}`);
    await changing;

    expect(toastWarning).toHaveBeenLastCalledWith('Contributor role updated, but the team list could not be refreshed.');
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:validator', 'Carl Cole:contributor', 'Bob Baker:contributor']);
  });

  it('shows the API\'s role in later reloads once a role change has ended', async () => {
    const { members } = await mountLoaded();

    // A failed change: the reload after Carl's change shows Ann's role from the API.
    failNext(`PUT ${ANN}`, { status: 500 });
    await members.updateMemberRole(member(members, ANN), 'validator');
    await members.updateMemberRole(member(members, CARL), 'validator');
    expect(member(members, ANN).role).toBe('contributor');

    // A saved change that someone else then undoes: the next reload shows that too.
    await members.updateMemberRole(member(members, ANN), 'validator');
    serverRoles = serverRoles.map(row => (row.user_id === ANN ? { ...row, role: 'contributor' } : row));
    await members.updateMemberRole(member(members, CARL), 'contributor');
    expect(member(members, ANN).role).toBe('contributor');
  });

  // @test unit: removeMember asks first ("Remove Contributor", "Remove <name> from this project?", a danger-styled Remove and Cancel); Cancel sends nothing; Remove DELETEs the role, drops the member and reloads; a lead is never removed: it toasts "At least one lead must remain on the project." without asking
  it('asks before removing, and sends nothing on Cancel', async () => {
    const { members } = await mountLoaded();
    confirmWith(false);

    await members.removeMember(member(members, ANN));

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Remove Contributor',
      body: 'Remove Ann Andrews from this project?',
      okTitle: 'Remove',
      okVariant: 'danger',
      cancelTitle: 'Cancel'
    }));
    expect(roleRequests).toEqual([]);
    expect(member(members, ANN)).toBeDefined();
  });

  it('removes a member on Remove, then reloads', async () => {
    const { members } = await mountLoaded();
    confirmWith(true);
    hold('GET');

    const removing = members.removeMember(member(members, ANN));
    await vi.waitFor(() => expect(waiting.has('GET')).toBe(true));
    expect(member(members, ANN)).toBeUndefined();

    await release('GET');
    await removing;

    expect(roleRequests).toEqual([`DELETE ${ANN}`, 'GET']);
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Carl Cole:contributor']);
  });

  it('never removes a lead', async () => {
    const { members } = await mountLoaded();

    await members.removeMember(member(members, USER_ID));

    expect(toastError).toHaveBeenCalledWith('At least one lead must remain on the project.');
    expect(create).not.toHaveBeenCalled();
    expect(roleRequests).toEqual([]);
  });

  // @test unit: a failed add, role change or removal toasts the API's message, else "Failed to add contributor" / "Failed to update contributor role" / "Failed to remove contributor", and leaves the members as they were; a failed add also keeps the search query and results
  it('reports a failed add and keeps the search, so the lead can retry', async () => {
    const { members } = await mountLoaded();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await searchFor(members, 'bob');
    await vi.waitFor(() => expect(resultIds(members)).toEqual([BOB]));

    failNext('POST', {
      status: 409,
      body: { detail: 'This user is already assigned a role on the project. Use PATCH to change their role.' }
    });
    await members.addMember(bobUser);

    expect(toastError).toHaveBeenCalledWith('This user is already assigned a role on the project. Use PATCH to change their role.');
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:contributor', 'Carl Cole:contributor']);
    expect(members.memberSearchQuery.value).toBe('bob');
    expect(resultIds(members)).toEqual([BOB]);

    failNext('POST', { status: 500 });
    await members.addMember(bobUser);
    expect(toastError).toHaveBeenLastCalledWith('Failed to add contributor');
  });

  it('reports a failed role change and puts the role back', async () => {
    const { members } = await mountLoaded();

    failNext(`PUT ${ANN}`, { status: 422, body: { detail: 'Not allowed' } });
    await members.updateMemberRole(member(members, ANN), 'validator');
    expect(toastError).toHaveBeenLastCalledWith('Not allowed');
    expect(member(members, ANN).role).toBe('contributor');

    failNext(`PUT ${ANN}`, { status: 500 });
    await members.updateMemberRole(member(members, ANN), 'validator');
    expect(toastError).toHaveBeenLastCalledWith('Failed to update contributor role');
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:contributor', 'Carl Cole:contributor']);
    expect(roleRequests.filter(request => request === 'GET')).toEqual([]);
  });

  it('reports a failed removal and keeps the member', async () => {
    const { members } = await mountLoaded();
    confirmWith(true);

    failNext(`DELETE ${ANN}`, { status: 404, body: { detail: 'No such role' } });
    await members.removeMember(member(members, ANN));
    expect(toastError).toHaveBeenLastCalledWith('No such role');

    failNext(`DELETE ${ANN}`, { status: 500 });
    await members.removeMember(member(members, ANN));
    expect(toastError).toHaveBeenLastCalledWith('Failed to remove contributor');
    expect(shown(members)).toEqual(['Tess Lead:lead', 'Ann Andrews:contributor', 'Carl Cole:contributor']);
  });

  // @test unit: if the reload after a saved add, role change or removal fails, the change stays and a warning toast says "Contributor added, but the team list could not be refreshed." / "Contributor role updated, but the team list could not be refreshed." / "Contributor removed, but the team list could not be refreshed."
  it('keeps a saved change and warns when the reload after it fails', async () => {
    const { members } = await mountLoaded();
    confirmWith(true);

    failNext('GET', { status: 500 });
    await members.addMember(bobUser);
    expect(toastWarning).toHaveBeenLastCalledWith('Contributor added, but the team list could not be refreshed.');
    expect(member(members, BOB)).toMatchObject({ name: 'Bob Baker', role: 'contributor' });

    failNext('GET', { status: 500 });
    await members.updateMemberRole(member(members, ANN), 'validator');
    expect(toastWarning).toHaveBeenLastCalledWith('Contributor role updated, but the team list could not be refreshed.');
    expect(member(members, ANN).role).toBe('validator');

    failNext('GET', { status: 500 });
    await members.removeMember(member(members, CARL));
    expect(toastWarning).toHaveBeenLastCalledWith('Contributor removed, but the team list could not be refreshed.');
    expect(member(members, CARL)).toBeUndefined();
    expect(toastError).not.toHaveBeenCalled();
  });

  // @test unit: mutatingMemberIds lists the user's id while their add, role change or removal is in flight, and drops it once that ends, whether it succeeded or failed; when several people are changed at once, each stays listed until their own change ends
  it.each<[string, string, string, (members: Members) => Promise<void>]>([
    ['an add', 'POST', BOB, members => members.addMember(bobUser)],
    ['a role change', `PUT ${ANN}`, ANN, members => members.updateMemberRole(member(members, ANN), 'validator')],
    ['a removal', `DELETE ${ANN}`, ANN, members => members.removeMember(member(members, ANN))]
  ])('marks the member busy during %s, whether it succeeds or fails', async (_, key, id, mutate) => {
    const { members } = await mountLoaded();
    confirmWith(true);
    expect(members.mutatingMemberIds.value).toEqual([]);

    hold(key);
    const failingRun = mutate(members);
    await vi.waitFor(() => expect(waiting.has(key)).toBe(true));
    expect(members.mutatingMemberIds.value).toEqual([id]);
    await release(key, { status: 500 });
    await failingRun;
    expect(members.mutatingMemberIds.value).toEqual([]);

    hold(key);
    const succeedingRun = mutate(members);
    await vi.waitFor(() => expect(waiting.has(key)).toBe(true));
    expect(members.mutatingMemberIds.value).toEqual([id]);
    await release(key);
    await succeedingRun;
    expect(members.mutatingMemberIds.value).toEqual([]);
  });

  it('keeps each member busy until their own change ends, when several are changed at once', async () => {
    const { members } = await mountLoaded();
    confirmWith(true);
    hold(`PUT ${ANN}`);
    hold(`DELETE ${CARL}`);
    hold('POST');

    const changing = members.updateMemberRole(member(members, ANN), 'validator');
    await vi.waitFor(() => expect(waiting.has(`PUT ${ANN}`)).toBe(true));
    const removing = members.removeMember(member(members, CARL));
    await vi.waitFor(() => expect(waiting.has(`DELETE ${CARL}`)).toBe(true));
    const adding = members.addMember(bobUser);
    await vi.waitFor(() => expect(waiting.has('POST')).toBe(true));
    expect(busyIds(members)).toEqual([ANN, BOB, CARL]);

    // Carl's removal ends first, and only Carl is free again.
    await release(`DELETE ${CARL}`);
    await removing;
    expect(busyIds(members)).toEqual([ANN, BOB]);

    // A failed add frees only Bob.
    await release('POST', { status: 500 });
    await adding;
    expect(busyIds(members)).toEqual([ANN]);

    await release(`PUT ${ANN}`);
    await changing;
    expect(busyIds(members)).toEqual([]);
  });
});
