import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { listProjectGroupUsers, normalizeProjectGroupUser } from '~/services/project-wizard-users';
import { TdeiUserClientError } from '~/services/tdei';
import { server } from '../../mocks/server';
import type { TdeiUserItem } from '~/types/tdei';

// Hoisted, because the vi.mock factory below runs before this module's other statements.
const TDEI_USER_API_URL = vi.hoisted(() => 'http://api.test/tdei-user/');
const PROJECT_GROUP_ID = '11111111-1111-1111-1111-111111111111';

// A real TDEI user client with a signed-in session, so requests go over HTTP to MSW.
vi.mock('~/services/index', async () => {
  const { TdeiAuthStore, TdeiClient, TdeiUserClient } = await import('~/services/tdei');
  const auth = new TdeiAuthStore('project-wizard-users-test');
  auth.subject = 'user-1';
  auth.accessToken = 'access-token';
  auth.refreshToken = 'refresh-token';
  auth.expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  auth.refreshExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

  return {
    tdeiUserClient: new TdeiUserClient(TDEI_USER_API_URL, new TdeiClient('http://api.test/tdei/', auth))
  };
});

function user(overrides: Partial<TdeiUserItem>): TdeiUserItem {
  return {
    user_id: 'u1',
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    username: 'ada',
    phone: '',
    roles: [],
    ...overrides
  };
}

// Serves the project group's users and records each request's URL.
function serveProjectGroupUsers(users: TdeiUserItem[]) {
  const requests: URL[] = [];

  server.use(
    http.get(`${TDEI_USER_API_URL}project-group/:projectGroupId/users`, ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json(users);
    })
  );

  return requests;
}

describe('normalizeProjectGroupUser displayName', () => {
  it('joins first and last name', () => {
    expect(normalizeProjectGroupUser(user({})).displayName).toBe('Ada Lovelace');
  });

  it('never renders "null" when the first name is null', () => {
    expect(normalizeProjectGroupUser(user({ first_name: null })).displayName).toBe('Lovelace');
  });

  it('never renders "null" when the last name is null', () => {
    expect(normalizeProjectGroupUser(user({ last_name: null })).displayName).toBe('Ada');
  });

  it('falls back to username when both names are null', () => {
    expect(normalizeProjectGroupUser(user({ first_name: null, last_name: null })).displayName).toBe('ada');
  });

  it('falls back to email when names and username are empty', () => {
    const result = normalizeProjectGroupUser(user({ first_name: null, last_name: '', username: '' }));
    expect(result.displayName).toBe('ada@example.com');
  });

  it('skips an empty first or last name', () => {
    expect(normalizeProjectGroupUser(user({ first_name: '' })).displayName).toBe('Lovelace');
    expect(normalizeProjectGroupUser(user({ last_name: '' })).displayName).toBe('Ada');
  });

  it('falls back to username when both names are empty', () => {
    expect(normalizeProjectGroupUser(user({ first_name: '', last_name: '' })).displayName).toBe('ada');
  });
});

describe('normalizeProjectGroupUser fields', () => {
  it('maps user_id to authUid, keeps email, and defaults the role to contributor', () => {
    expect(normalizeProjectGroupUser(user({ user_id: 'user-42', email: 'grace@example.com' }))).toMatchObject({
      authUid: 'user-42',
      displayName: 'Ada Lovelace',
      email: 'grace@example.com',
      role: 'contributor'
    });
  });

  it('uses the given role', () => {
    expect(normalizeProjectGroupUser(user({}), 'validator').role).toBe('validator');
    expect(normalizeProjectGroupUser(user({}), 'lead').role).toBe('lead');
  });
});

describe('listProjectGroupUsers', () => {
  const users = [
    user({ user_id: 'user-1' }),
    user({ user_id: 'user-2', first_name: 'Grace', last_name: 'Hopper', email: 'grace@example.com', username: 'grace' })
  ];

  it('requests the project group\'s users with an empty search text by default', async () => {
    const requests = serveProjectGroupUsers(users);

    await listProjectGroupUsers(PROJECT_GROUP_ID);

    expect(requests).toHaveLength(1);
    expect(requests[0]!.pathname).toBe(`/tdei-user/project-group/${PROJECT_GROUP_ID}/users`);
    expect(requests[0]!.searchParams.get('searchText')).toBe('');
  });

  it('requests the project group\'s users with the given search text', async () => {
    const requests = serveProjectGroupUsers(users);

    await listProjectGroupUsers(PROJECT_GROUP_ID, 'validator', 'grace hopper');

    expect(requests).toHaveLength(1);
    expect(requests[0]!.pathname).toBe(`/tdei-user/project-group/${PROJECT_GROUP_ID}/users`);
    expect(requests[0]!.searchParams.get('searchText')).toBe('grace hopper');
  });

  it('normalizes each user with the default contributor role', async () => {
    serveProjectGroupUsers(users);

    const result = await listProjectGroupUsers(PROJECT_GROUP_ID);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      authUid: 'user-1',
      displayName: 'Ada Lovelace',
      email: 'ada@example.com',
      role: 'contributor'
    });
    expect(result[1]).toMatchObject({
      authUid: 'user-2',
      displayName: 'Grace Hopper',
      email: 'grace@example.com',
      role: 'contributor'
    });
  });

  it('normalizes each user with the given role', async () => {
    serveProjectGroupUsers(users);

    const result = await listProjectGroupUsers(PROJECT_GROUP_ID, 'validator', 'a');

    expect(result.map(item => [item.authUid, item.role])).toEqual([
      ['user-1', 'validator'],
      ['user-2', 'validator']
    ]);
  });

  it('returns an empty list when the project group has no matching users', async () => {
    serveProjectGroupUsers([]);

    await expect(listProjectGroupUsers(PROJECT_GROUP_ID, 'contributor', 'nobody')).resolves.toEqual([]);
  });

  it('propagates a failed user request', async () => {
    server.use(
      http.get(`${TDEI_USER_API_URL}project-group/:projectGroupId/users`, () =>
        new HttpResponse(null, { status: 500, statusText: 'Server Error' })
      )
    );

    const error = await listProjectGroupUsers(PROJECT_GROUP_ID).catch(e => e);

    expect(error).toBeInstanceOf(TdeiUserClientError);
    expect(error.response.status).toBe(500);
  });
});
